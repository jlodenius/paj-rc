import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { validateImages } from "./images.js";

export const MAX_ATTACHMENT_BYTES = 1024 * 1024;
export const MAX_ATTACHMENTS_PER_SESSION = 8;
export const MAX_ATTACHMENTS_TOTAL_BYTES = 32 * MAX_ATTACHMENT_BYTES;

export class ProjectImagePathError extends Error {}

function inside(root: string, path: string) {
  const name = relative(root, path);
  return (
    name !== "" &&
    name !== ".." &&
    !name.startsWith(`..${sep}`) &&
    !isAbsolute(name)
  );
}

export function validateAttachment(value: unknown) {
  if (!value || typeof value !== "object")
    throw new Error("Invalid image attachment");
  const { caption, mimeType, data } = value as Record<string, unknown>;
  if (
    typeof caption !== "string" ||
    caption.length > 240 ||
    /[\x00-\x1f\x7f]/u.test(caption)
  )
    throw new Error("Use a plain caption of at most 240 characters");
  const [image] = validateImages([{ mimeType, data }], MAX_ATTACHMENT_BYTES);
  return { ...image, caption: caption.trim() };
}

export async function readProjectImage(
  project: string,
  path: string,
  caption = "",
) {
  if (
    typeof path !== "string" ||
    !path ||
    path.length > 4096 ||
    isAbsolute(path) ||
    /[\x00-\x1f\x7f]/u.test(path)
  )
    throw new ProjectImagePathError("Use a project-relative image path");
  const root = await realpath(project);
  const candidate = resolve(root, path);
  if (!inside(root, candidate))
    throw new ProjectImagePathError("Image must be inside the project");
  const source = await realpath(candidate);
  if (!inside(root, source))
    throw new ProjectImagePathError("Image must be inside the project");
  const file = await open(
    source,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    // Verify the opened object, not just the pathname checked before open.
    const descriptor = `/proc/self/fd/${file.fd}`;
    if (!inside(root, await realpath(descriptor)))
      throw new ProjectImagePathError("Image must be inside the project");
    const before = await file.stat();
    if (
      !before.isFile() ||
      before.size < 1 ||
      before.size > MAX_ATTACHMENT_BYTES
    )
      throw new Error("Image must be a regular file no larger than 1 MiB");
    const buffer = Buffer.alloc(before.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(
        buffer,
        offset,
        buffer.length - offset,
        offset,
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await file.stat();
    if (
      offset !== before.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      !inside(root, await realpath(descriptor))
    )
      throw new Error("Image changed while reading; save it before attaching");
    const bytes = buffer.subarray(0, offset);
    const mimeType = bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      ? "image/png"
      : bytes[0] === 255 && bytes[1] === 216
        ? "image/jpeg"
        : bytes.toString("ascii", 0, 4) === "RIFF" &&
            bytes.toString("ascii", 8, 12) === "WEBP"
          ? "image/webp"
          : undefined;
    return validateAttachment({
      mimeType,
      data: bytes.toString("base64"),
      caption,
    });
  } finally {
    await file.close();
  }
}
