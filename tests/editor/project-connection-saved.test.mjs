// The connection chosen for a project stays chosen after closing, locking and restarting.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEditorHandler } from '../../src/editor/server/handler.js';
import { newGatewaySecret, startGateway } from '../../src/shared/server/suite/gateway.js';
import { createProjectConnections } from '../../src/editor/server/knxip/project-connections.js';

const A = 'tunnel:192.0.2.10:3671';
const B = 'routing:en0';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'project-connection-'));
let file; let n = 0;
beforeEach(() => { file = path.join(root, String(n++), 'project-connections.json'); });
after(() => fs.rmSync(root, { recursive: true, force: true }));
const store = (o) => createProjectConnections({ file, ...o });

test('closing keeps the saved choice, a restart too, each project on its own', () => {
  const c = store();
  c.set('p1', A);
  c.set('p2', B);
  c.forget('p1');
  assert.deepEqual(c.choices(), { p2: B });
  assert.equal(c.get('p1'), A);
  const next = store();
  assert.deepEqual(next.choices('p1'), { p1: A });
  assert.equal(next.get('p3'), null);
});

test('a late query for a closed project does not bring it back into memory', () => {
  const open = new Set(['p1']);
  const c = store({ isOpen: (p) => open.has(p) });
  c.set('p1', A);
  open.delete('p1');
  c.forget('p1');
  assert.deepEqual(c.choices('p1'), { p1: A });
  assert.deepEqual(c.choices(), {});
});

test('"Automatic" and deleting the project remove the saved choice', () => {
  const c = store();
  c.set('p1', A);
  c.set('p1', 'auto');
  c.set('p2', A);
  c.remove('p2');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
});

test('a damaged file or an invalid entry means Automatic, the next choice is saved again', () => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const text of ['[]', '{"p1":7}', '{"p1":"tunnel:x"}', '{"p1":"auto"}', '{']) {
    fs.writeFileSync(file, text);
    assert.equal(store().get('p1'), null, text);
  }
  store().set('p1', A);
  assert.equal(store().get('p1'), A);
});

test('over HTTP: choose, close, query again, lock, delete', async () => {
  const dataDir = path.join(root, 'http');
  const secret = newGatewaySecret();
  const editor = createEditorHandler({ dataDir, gatewaySecret: secret, masterFetch: null, log: () => {}, extra: { discovery: { search: async () => ({ devices: [], interfaces: [] }) }, onlineFetch: async () => { throw new Error('offline'); } } });
  const front = await startGateway({ host: '127.0.0.1', port: 0, password: 'test', throttle: false, loginFirst: true, startDir: dataDir, apps: [{ name: 'editor', prefix: '/editor', secret, handler: editor.handler, ready: () => true, ownAuth: editor.ownAuth }] });
  try {
    const { projects } = editor.app.locals;
    projects.masterSource.official = async () => ({ master: { data: Buffer.from('<KNX xmlns="http://knx.org/xml/project/23"><MasterData Version="1" /></KNX>') } });
    const prj = projects.createProject({ name: 'Test' }).id;
    const call = async (method, url, body) => {
      const r = await fetch(`http://127.0.0.1:${front.port}/editor/api/${url}`, { method, headers: { Authorization: 'Bearer test', 'X-OpenKNX-Window': 'w1', 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
      assert.ok(r.status < 300, `${method} ${url}: ${r.status}`);
      return r.json();
    };
    const url = `diagnostics/projects/${prj}/connection`;
    await call('POST', `projects/${prj}/edit-session`, {});
    await call('PUT', url, { key: A });
    assert.equal((await call('GET', url)).chosen, A);
    await call('POST', `projects/${prj}/close`, {});
    assert.equal((await call('GET', url)).chosen, A, 'after closing');
    await call('POST', `projects/${prj}/lock`, {});
    assert.equal((await call('GET', url)).chosen, A, 'after locking');
    await call('DELETE', `projects/${prj}`);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'editor', 'project-connections.json'), 'utf8')), {});
  } finally { front.server.closeAllConnections?.(); await front.close(); await editor.app.locals.toolLanes?.closeAll(); await editor.close(); }
});
