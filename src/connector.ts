import { createConnection } from "node:net";
import { randomUUID } from "node:crypto";
import type { validateAttachment } from "./attachments.js";

import type { Socket } from "node:net";
import type { createSessionAdapter } from "./session.js";

type Adapter = ReturnType<typeof createSessionAdapter>;
interface ConnectorOptions {
  adapter: Adapter;
  socketPath: string;
  ensureService: () => unknown;
  connect?: typeof createConnection;
  heartbeatMs?: number;
  handshakeMs?: number;
  retryInitialMs?: number;
  retryMaxMs?: number;
  onStatus?: (status: string) => void;
}

const MAX_FRAME = 2 * 1024 * 1024;

export function createConnector({
  adapter,
  socketPath,
  ensureService,
  connect = createConnection,
  heartbeatMs = 5000,
  handshakeMs = 5000,
  retryInitialMs = 250,
  retryMaxMs = 30000,
  onStatus = () => {},
}: ConnectorOptions) {
  let socket: Socket;
  let stopped = true;
  let acknowledged = false;
  let retryTimer: ReturnType<typeof setTimeout>;
  let heartbeat: ReturnType<typeof setInterval>;
  let handshake: ReturnType<typeof setTimeout>;
  let retryMs = retryInitialMs;
  let attempt = 0;
  let unsubscribe: () => unknown;
  let attachment: { id: string; finish(error?: string): void } | undefined;

  const status = (value: string) => {
    try {
      onStatus(value);
    } catch {}
  };
  const send = (frame: unknown) => {
    if (!socket || socket.destroyed || !socket.writable) return false;
    const line = JSON.stringify(frame) + "\n";
    if (
      Buffer.byteLength(line) > MAX_FRAME ||
      socket.writableLength > MAX_FRAME
    ) {
      socket.destroy();
      return false;
    }
    socket.write(line);
    return true;
  };
  const schedule = () => {
    if (stopped || retryTimer || !adapter.eligible()) return;
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void open();
    }, retryMs);
    retryTimer.unref?.();
    retryMs = Math.min(retryMaxMs, Math.max(retryInitialMs, retryMs * 2));
  };
  async function open() {
    if (stopped || !adapter.eligible()) return;
    const currentAttempt = ++attempt;
    status("connecting");
    try {
      await ensureService();
      if (stopped || currentAttempt !== attempt || !adapter.eligible()) return;
      const current = connect({ path: socketPath });
      socket = current;
      acknowledged = false;
      let buffer = Buffer.alloc(0);
      current.on("error", () => {});
      handshake = setTimeout(() => current.destroy(), handshakeMs);
      handshake.unref?.();
      current.on("connect", () => {
        if (!adapter.eligible()) return current.destroy();
        send({
          type: "register",
          protocol: 1,
          generation: adapter.generation,
          messageImages: true,
          identity: adapter.identity,
          state: adapter.state(),
          seq: adapter.seq,
        });
      });
      current.on("data", (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        let newline;
        while ((newline = buffer.indexOf(10)) !== -1) {
          if (newline > MAX_FRAME) return current.destroy();
          const line = buffer.subarray(0, newline);
          buffer = buffer.subarray(newline + 1);
          let frame;
          try {
            frame = JSON.parse(line.toString("utf8"));
          } catch {
            return current.destroy();
          }
          if (!acknowledged) {
            if (
              frame?.type !== "registered" ||
              frame.protocol !== 1 ||
              !adapter.eligible()
            ) {
              return current.destroy();
            }
            acknowledged = true;
            clearTimeout(handshake);
            retryMs = retryInitialMs;
            status("connected");
            heartbeat = setInterval(() => {
              if (!adapter.eligible()) current.destroy();
              else send({ type: "heartbeat" });
            }, heartbeatMs);
            heartbeat.unref?.();
            continue;
          }
          if (frame?.type === "attachment-result") {
            if (attachment?.id === frame.id)
              attachment.finish(
                frame.ok === true
                  ? undefined
                  : "Paj RC did not accept the image",
              );
            continue;
          }
          if (
            frame?.type !== "request" ||
            typeof frame.id !== "string" ||
            frame.id.length > 128 ||
            ![
              "snapshot",
              "commands",
              "messageImage",
              "prompt",
              "abort",
            ].includes(frame.method)
          ) {
            return current.destroy();
          }
          try {
            const result = adapter[
              frame.method as
                "snapshot" | "commands" | "messageImage" | "prompt" | "abort"
            ](frame.params);
            send({ type: "response", id: frame.id, ok: true, result });
          } catch (error) {
            send({
              type: "response",
              id: frame.id,
              ok: false,
              error: {
                code: error.code ?? "invalid_request",
                message: String(error.message ?? "Request failed").slice(
                  0,
                  512,
                ),
              },
            });
          }
        }
        if (buffer.length > MAX_FRAME) current.destroy();
      });
      current.on("close", () => {
        if (socket !== current) return;
        socket = undefined;
        attachment?.finish(
          "Image delivery is unconfirmed; check the app before retrying",
        );
        acknowledged = false;
        clearInterval(heartbeat);
        clearTimeout(handshake);
        status("disconnected");
        schedule();
      });
    } catch {
      status("unavailable");
      schedule();
    }
  }
  return {
    attachImage(image: ReturnType<typeof validateAttachment>) {
      if (!acknowledged || !adapter.eligible() || attachment)
        return Promise.reject(
          new Error("Paj RC is not ready to attach an image"),
        );
      return new Promise<void>((resolve, reject) => {
        const id = randomUUID();
        const timer = setTimeout(
          () =>
            attachment?.finish(
              "Image delivery is unconfirmed; check the app before retrying",
            ),
          5000,
        );
        timer.unref();
        attachment = {
          id,
          finish(error) {
            clearTimeout(timer);
            attachment = undefined;
            if (error) reject(new Error(error));
            else resolve();
          },
        };
        if (!send({ type: "attach-image", id, image }))
          attachment?.finish("Paj RC could not send the image");
      });
    },
    start() {
      if (!stopped) return;
      stopped = false;
      unsubscribe = adapter.subscribe((frame) => {
        if (acknowledged && adapter.eligible()) send(frame);
      });
      void open();
    },
    close() {
      if (stopped) return;
      stopped = true;
      attempt++;
      clearTimeout(retryTimer);
      clearTimeout(handshake);
      clearInterval(heartbeat);
      retryTimer = undefined;
      unsubscribe?.();
      acknowledged = false;
      attachment?.finish(
        "Image delivery is unconfirmed; check the app before retrying",
      );
      socket?.destroy();
      socket = undefined;
    },
  };
}
