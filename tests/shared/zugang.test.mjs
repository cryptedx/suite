// Zugangsprüfung und Router müssen denselben Pfad sehen, und ohne Passwort zählt der Rechnername.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createAccess } from '../../src/shared/server/access/access.js';
import { requestPathname } from '../../src/shared/server/access/api-path.js';
import { startHttp } from '../../src/virtual/control/http.mjs';
import { startGateway } from '../../src/shared/server/suite/gateway.js';
import { createApiGuard } from '../../src/editor/server/api-guard.js';

const PW = 'nur-fuer-den-test';
const holen = (port, path, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
  req.on('error', reject);
  req.end();
});

test('nur gewöhnliche Pfade gelten, und sie kommen bereinigt heraus', () => {
  assert.equal(requestPathname('/api/x?y=1#z'), '/api/x');
  assert.equal(requestPathname('/./api/x'), '/api/x');
  assert.equal(requestPathname('/a/../api/x'), '/api/x');
  assert.equal(requestPathname('/a?b=\\c'), '/a');
  for (const p of ['//x/api/x', 'http://x/api/x', '/\\x/api/x', '\\x', '/a\\..\\api/x', '*', '', 'api/x']) assert.equal(requestPathname(p), null, p);
});

test('jede Schreibweise eines API-Pfads braucht das Passwort', () => {
  const a = createAccess({ password: PW });
  const frage = (p, h = {}) => a.check('GET', p, { host: 'localhost', ...h }, '127.0.0.1');
  for (const p of ['/api/managed', '/./api/managed', '/a/../api/managed', '/%2e/api/managed']) assert.equal(frage(p)?.status, 401, p);
  for (const p of ['//x/api/managed', 'http://x/api/managed', '/\\x/api/managed']) assert.equal(frage(p)?.status, 400, p);
  assert.equal(frage('/index.html'), null);
  assert.equal(frage('/api/managed', { authorization: `Bearer ${PW}` }), null);
  assert.deepEqual(frage('/api/auth'), { auth: { required: true, ok: false } });
});

test('Virtual antwortet auf fremde Schreibweisen mit einem Fehler statt mit Daten', async (t) => {
  const control = { onEvent: () => () => {} };
  const s = await startHttp(control, { port: 0, password: PW });
  t.after(() => s.close());
  assert.equal(await holen(s.port, '/api/state'), 401);
  assert.equal(await holen(s.port, '/./api/state'), 401);
  for (const p of ['//x/api/state', 'http://x/api/state', '//']) assert.equal(await holen(s.port, p), 400, p);
});

test('ohne Passwort gelten nur eigene Namen, mit Passwort jeder', () => {
  const frage = (o, host) => createAccess(o).check('GET', '/api/x', { host }, '127.0.0.1')?.status ?? 200;
  for (const host of ['localhost:1', '127.0.0.1:1', '192.0.2.7', '[::1]:1']) assert.equal(frage({}, host), 200, host);
  assert.equal(frage({}, 'fremd.example'), 403);
  assert.equal(frage({ allowedHosts: ['haus.example'] }, 'haus.example'), 200);
  assert.equal(frage({ password: PW }, 'fremd.example'), 401);
});

test('hinter dem Eingang der Suite prüft nur dieser den Namen', () => {
  const a = createAccess({ gatewaySecret: 's'.repeat(40), passwordByGateway: true });
  assert.equal(a.check('GET', '/api/x', { host: 'haus.example', 'x-openknx-gateway': 's'.repeat(40) }, '127.0.0.1'), null);
});

test('der Eingang der Suite lehnt ohne Passwort fremde Namen ab', async (t) => {
  const start = async (o) => {
    const g = await startGateway({ host: '127.0.0.1', port: 0, loginFirst: true, throttle: false, apps: [{ name: 'editor', prefix: '/editor', handler: (req, res) => res.end('ok'), ready: () => true }], ...o });
    t.after(() => { g.closeAll?.(); return g.close(); });
    return g.port;
  };
  const offen = await start({});
  assert.equal(await holen(offen, '/editor/api/x'), 200);
  assert.equal(await holen(offen, '/editor/api/x', { host: 'fremd.example' }), 403);
  assert.equal(await holen(offen, '/', { host: 'fremd.example' }), 403);
  const ws = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: offen, path: '/_clients', headers: { host: 'fremd.example', origin: 'http://fremd.example', connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGVzdHRlc3R0ZXN0dGVzdA==' } });
    req.on('response', (r) => { r.resume(); resolve(r.statusCode); }); req.on('upgrade', (r, s) => { s.destroy(); resolve(101); }); req.on('error', reject); req.end();
  });
  assert.equal(ws, 403);
  assert.equal(await holen(await start({ allowedHosts: ['haus.example'] }), '/editor/api/x', { host: 'haus.example' }), 200);
  assert.equal(await holen(await start({ password: PW }), '/editor/api/x', { host: 'haus.example' }), 401);
});

test('der Editor allein ohne Passwort prüft den Namen ebenso', () => {
  const frage = (o, host) => { let s = 200; const res = { status(n) { s = n; return this; }, type() { return this; }, send() {} }; createApiGuard({ allowedHosts: [], ...o })({ method: 'GET', url: '/x', originalUrl: '/api/x', path: '/x', headers: { host } }, res, () => {}); return s; };
  assert.equal(frage({ strictHost: true }, 'fremd.example'), 403);
  assert.equal(frage({ strictHost: true }, 'localhost:1'), 200);
  assert.equal(frage({}, 'fremd.example'), 200);
});
