// Editor mit erfundenem Projekt für die Tests des MCP-Zugangs ohne Bus: Er wird gebaut, aber nicht gestartet, und die Gerätesuche wirft.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEditorHandler } from '../../src/editor/server/handler.js';
import { newKey } from '../../src/editor/server/claude/signature.js';
import { newGatewaySecret, startGateway } from '../../src/shared/server/suite/gateway.js';
import { anfrage } from '../../nightly/claude-zugang.mjs';

const PASSWORT = 'app-passwort';
export const produktDatei = (name) => fs.readFileSync(`src/virtual/products/${name}.knxprod`);

// `produkte`: { kuerzel: Buffer }, `geraete`: [{ produkt: kuerzel, name, address }]
export async function starteProjekt({ produkte, geraete }) {
  const x = { ordner: fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-projekt-test-')), key: newKey() };
  const schluessel = { read: async () => x.key, readNow: () => x.key, create: async () => {}, remove: async () => true };
  const keinBus = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => { throw new Error(`Bus: ${String(k)}`); }) });
  const secret = newGatewaySecret();
  const editor = createEditorHandler({ dataDir: x.ordner, gatewaySecret: secret, claudeKey: schluessel, masterFetch: null, log: () => {}, extra: { discovery: keinBus, onlineFetch: async () => { throw new Error('kein Netz'); } } });
  const front = await startGateway({ host: '127.0.0.1', port: 0, password: PASSWORT, throttle: false, loginFirst: true, startDir: x.ordner, apps: [{ name: 'editor', prefix: '/editor', secret, handler: editor.handler, ready: () => true, ownAuth: editor.ownAuth }] });
  x.port = front.port;
  x.locals = editor.app.locals;
  x.projects = x.locals.projects;
  x.prj = x.projects.createProject({ name: 'Testprojekt' }).id;
  const apps = Object.fromEntries(Object.entries(produkte).map(([k, buffer]) => {
    const { entry } = x.projects.addToCatalog(x.prj, { buffer, fileName: `${k}.knxprod` });
    return [k, { pid: entry.id, appId: entry.apps?.[0]?.id ?? entry.appId }];
  }));
  x.dev = Object.fromEntries(geraete.map(({ produkt, ...d }) => [d.name, x.projects.addDevice(x.prj, { ...apps[produkt], ...d }).id]));
  x.fenster = async (method, pfad, body) => {
    const r = await fetch(`http://127.0.0.1:${front.port}/editor/api/${pfad}`, { method, headers: { Authorization: `Bearer ${PASSWORT}`, 'X-OpenKNX-Window': 'fenster-1', 'Content-Type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    const text = await r.text();
    assert.ok(r.status < 300, `${method} ${pfad}: ${r.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  await x.fenster('PUT', `claude-access/${x.prj}`, { right: 'aendern' });
  await x.fenster('POST', `projects/${x.prj}/edit-session`, {});
  x.claude = async (aktion, args = {}) => { const { ok, inhalt } = await anfrage(x.key, front.port, { aktion, projekt: x.prj, ...args }); return { ok, ...inhalt }; };
  x.gut = async (...a) => { const r = await x.claude(...a); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 2000)); return r; };
  x.abgelehnt = async (code, ...a) => { const r = await x.claude(...a); assert.deepEqual([r.ok, r.code], [false, code], JSON.stringify(r).slice(0, 2000)); return r; };
  x.ende = async () => { front.server.closeAllConnections?.(); await front.close(); await editor.close(); fs.rmSync(x.ordner, { recursive: true, force: true }); };
  return x;
}

// Projektfunktionen für genau ein Gerät `g` mit erfundener Applikation. Speichern kann es nicht.
export function erfundenesGeraet(vorlage, { values = {}, links = {} } = {}) {
  const d = { id: 'g', pid: 'x', appId: vorlage.id, name: 'Erfunden', address: '1.1.1', links };
  return { readProjectShared: () => ({ devices: [d], groupAddresses: [] }), getDeviceState: () => ({ values }), localizedTemplate: () => ({ template: true, ...vorlage }), currentComs: () => ({}) };
}
