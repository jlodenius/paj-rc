import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink, link, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createConnector } from '../dist/src/connector.js';
import { startDaemon } from '../dist/src/daemon.js';
import { readProjectImage } from '../dist/src/attachments.js';

const png = () => readFile(new URL('../dist/public/icons/icon-192.png', import.meta.url));

test('relative attachments stay inside the project and retain raster limits', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'paj-rc-image-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const project = join(dir, 'project');
  await mkdir(project);
  const bytes = await png();
  await writeFile(join(project, 'picture.png'), bytes);
  await writeFile(join(dir, 'private.png'), bytes);
  await symlink('../private.png', join(project, 'outside.png'));
  await writeFile(join(project, 'fake.png'), '<svg/>');
  await writeFile(join(project, 'large.png'), Buffer.alloc(1024 * 1024 + 1));
  const image = await readProjectImage(project, 'picture.png', 'Image');
  assert.deepEqual(image, { mimeType: 'image/png', data: bytes.toString('base64'), caption: 'Image' });
  for (const unsafe of ['../private.png', '/var/private.png', 'outside.png', 'fake.png', 'large.png'])
    await assert.rejects(readProjectImage(project, unsafe));
});

test('/tmp attachments reject links and retain raster limits', async t => {
  const dir = await mkdtemp('/tmp/paj-rc-image-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'screen.png');
  const bytes = await png();
  await writeFile(path, bytes);
  const image = await readProjectImage(join(dir, 'no-git-required'), path);
  assert.equal(image.data, bytes.toString('base64'));
  await symlink(path, join(dir, 'symlink.png'));
  await link(path, join(dir, 'hardlink.png'));
  await writeFile(join(dir, 'large.png'), Buffer.alloc(1024 * 1024 + 1));
  for (const name of ['symlink.png', 'hardlink.png', 'screen.png', 'large.png'])
    await assert.rejects(readProjectImage(dir, join(dir, name)));
});

test('paired browser can fetch an explicitly attached image, never from another session or after logout', async t => {
  const runtimeDir = await mkdtemp(join(tmpdir(), 'paj-rc-image-'));
  t.after(() => rm(runtimeDir, { recursive: true, force: true }));
  const identity = { id: randomUUID(), pid: process.pid, piSessionId: randomUUID(), role: 'primary' };
  const other = { ...identity, id: randomUUID(), piSessionId: randomUUID() };
  const config = { version: 1, port: 0, idleTimeoutMs: 30000, allowedOrigins: [],
    pairingKey: randomBytes(32).toString('base64url'), pajCommand: 'unused' };
  const daemon = await startDaemon(config, { paths: { runtimeDir, socketPath: join(runtimeDir, 'rc.sock') },
    listSessions: async () => [identity, other] });
  const connects = [];
  t.after(async () => { for (const conn of connects) conn.close(); await daemon.close(); });
  const connect = (who, generation) => new Promise(resolve => {
    const connector = createConnector({ adapter: { identity: who, generation, eligible: () => true,
      state: () => ({ busy: false, runId: null, editorBusy: false, terminalRequired: false }),
      subscribe: () => () => {} }, socketPath: daemon.socketPath, ensureService() {},
      onStatus: status => { if (status === 'connected') resolve(connector); } });
    connects.push(connector);
    connector.start();
  });
  const request = (path, init = {}) => fetch(daemon.address + path, { ...init,
    headers: { Origin: daemon.address, ...init.headers } });
  const login = await request('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: config.pairingKey }) });
  const headers = { Cookie: login.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': (await login.json()).csrfToken };
  const connector = await connect(identity, 'generation');
  await connect(other, 'generation');
  const bytes = await png();
  const image = { mimeType: 'image/png', data: bytes.toString('base64'), caption: '<b>Preview</b>' };
  await assert.rejects(connector.attachImage({ ...image, mimeType: 'image/svg+xml' }));
  await connector.attachImage(image);
  const base = `/api/sessions/${identity.id}/attachments`;
  const query = '?generation=generation';
  const res = await request(base + query, { headers });
  assert.equal(res.status, 200);
  const { attachments } = await res.json();
  assert.equal(attachments.length, 1);
  assert.ok(Number.isSafeInteger(attachments[0].timestamp));
  assert.deepEqual(attachments.map(({ id, timestamp, ...attachment }) => attachment), [{ mimeType: image.mimeType, caption: image.caption }]);
  const path = `${base}/${attachments[0].id}`;
  assert.equal((await request(path + query)).status, 401);
  assert.equal((await request(path + '?generation=old', { headers })).status, 404);
  assert.equal((await request(path.replace(identity.id, other.id) + query, { headers })).status, 404);
  const fetched = await request(path + query, { headers });
  assert.equal(fetched.headers.get('content-type'), 'image/png');
  assert.equal(fetched.headers.get('cache-control'), 'no-store');
  assert.equal(fetched.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), bytes);
  assert.equal((await request('/api/logout', { method: 'POST', headers })).status, 200);
  assert.equal((await request(path + query, { headers })).status, 401);
});
