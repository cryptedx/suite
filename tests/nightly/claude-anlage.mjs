// Editor, Testprojekt und virtuelle Anlage auf 127.0.0.1 für die Bus-Tests des Claude-Zugangs. Die Gerätesuche ist ein Platzhalter und sendet nichts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEditorHandler } from '../../src/editor/server/handler.js';
import { newGatewaySecret, startGateway } from '../../src/shared/server/suite/gateway.js';
import { newKey } from '../../src/editor/server/claude/signature.js';
import { createProducts, startPlant } from '../../src/virtual/index.mjs';
import { anfrage } from '../../nightly/claude-zugang.mjs';

export const PASSWORT = 'app-passwort';
export const ADRESSE = '14.1.5';

// Eigene, kleine Stammdaten statt der echten von KNX: Die Ladeschritte bringt das Testprodukt selbst mit
const LADEZUSTAENDE = [['GroupAddressTable', 1], ['GroupAssociationTable', 2], ['GroupObjectTable', 3], ['Application', 4], ['Peiprog', 5]].map(([name, objekt]) => `<Resource Name="${name}LoadControl" Access="remote"><Location AddressSpace="SystemProperty" InterfaceObjectRef="${objekt}" PropertyID="5" /><ResourceType Length="1" /></Resource>`).join('');
const ENTLADEN = `<Procedure ProcedureType="Unload" ProcedureSubType="all" Access="remote"><LdCtrlConnect />${[4, 3, 2, 1].map((i) => `<LdCtrlUnload LsmIdx="${i}" />`).join('')}<LdCtrlDisconnect /></Procedure>`;
const STAMMDATEN = `<KNX xmlns="http://knx.org/xml/project/23"><MasterData Version="1"><MaskVersions><MaskVersion Id="MV-07B0" MaskVersion="1968" Name="7.0" ManagementModel="SystemB" MediumTypeRefId="MT-0"><HawkConfigurationData><Features /><Resources>${LADEZUSTAENDE}</Resources><Procedures>${ENTLADEN}</Procedures></HawkConfigurationData></MaskVersion></MaskVersions></MasterData></KNX>`;

export async function starteAnlage({ produkt = 'afb4v10', datei = 'testdevice-07b0-def', ui = undefined, fenster = true, timing = undefined, fremde = [], produktDatei = null, extra = {} } = {}) {
  const x = { key: newKey(), gefunden: [] };
  const schluessel = { read: async () => x.key, readNow: () => x.key, create: async () => { x.key = newKey(); }, remove: async () => { x.key = null; return true; } };
  x.ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-bus-test-'));
  const anlage = await startPlant({
    format: 'openknx-virtual', formatVersion: 1, name: 'Testanlage', area: 14, interface: { host: '127.0.0.1' }, lines: [{ id: '14.1' }],
    couplers: [{ id: 'router', kind: 'ipRouter', mask: '091A', style: 'new', ia: '14.0.0', serial: '00FA091A0001', tunnels: 4 }, { id: 'lk', kind: 'line', mask: '0912', style: 'new', ia: '14.1.0', serial: '00FA09120001' }],
    devices: [{ id: 'g', line: '14.1', product: produkt, serial: '00FA07B00001', ia: ADRESSE, preload: 'loaded' }, ...fremde.map((ia, i) => ({ id: `fremd${i}`, line: '14.1', product: produkt, serial: `00FA07B0010${i}`, ia, preload: 'loaded' }))],
  }, { products: createProducts({ manifest: 'src/virtual/products/manifest.json' }), log: () => {} });
  const router = anlage.routers[0].sim;
  assert.equal(router.host, '127.0.0.1');
  x.router = router;
  x.bus = router.line;
  assert.equal(typeof x.bus.observe, 'function');
  x.geraete = anlage.plant.devices.map((d) => d.dummy);
  [x.geraet] = x.geraete;
  x.verbindung = `tunnel:127.0.0.1:${router.port}`;
  x.gefunden = [{ control: { ip: '127.0.0.1', port: router.port }, name: 'Testrouter', families: [{ id: 2, version: 1 }, { id: 4, version: 1 }], secured: [], found: ['127.0.0.1'], via: [], individualAddress: '14.0.0' }];
  const secret = newGatewaySecret();
  const editor = createEditorHandler({ dataDir: x.ordner, ui, gatewaySecret: secret, claudeKey: schluessel, masterFetch: null, log: () => {}, extra: { ...extra, timing, discovery: { search: async () => ({ devices: x.gefunden, interfaces: [] }) }, onlineFetch: async () => { throw new Error('kein Netz'); } } });
  const front = await startGateway({ host: '127.0.0.1', port: 0, password: PASSWORT, throttle: false, loginFirst: true, startDir: x.ordner, apps: [{ name: 'editor', prefix: '/editor', secret, handler: editor.handler, ready: () => true, ownAuth: editor.ownAuth }] });
  x.port = front.port;
  x.L = editor.app.locals;
  x.projects = x.L.projects;
  x.app = async (method, pfad, body = {}) => {
    const r = await fetch(`http://127.0.0.1:${front.port}/editor/api/${pfad}`, { method, headers: { Authorization: `Bearer ${PASSWORT}`, 'X-OpenKNX-Window': 'fenster-1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok(r.status < 300, `${method} ${pfad}: ${r.status}`);
  };
  x.projects.masterSource.official = async () => ({ master: { data: Buffer.from(STAMMDATEN) } });
  x.prj = x.projects.createProject({ name: 'Testprojekt' }).id;
  const { entry } = x.projects.addToCatalog(x.prj, { buffer: produktDatei ?? fs.readFileSync(`src/virtual/products/${datei}.knxprod`), fileName: 'test.knxprod' });
  x.dev = x.projects.addDevice(x.prj, { pid: entry.id, appId: entry.apps?.[0]?.id ?? entry.appId, name: 'Testgerät', address: ADRESSE }).id;
  await x.L.monitor.run();
  if (fenster) await x.app('POST', `projects/${x.prj}/edit-session`);
  x.recht = (rechte) => x.app('PUT', `claude-access/${x.prj}`, rechte);
  x.suche = async (geraete) => { x.gefunden = geraete; await x.L.monitor.run(); };
  x.claude = async (aktion, args = {}) => { const { ok, inhalt } = await anfrage(x.key, front.port, { aktion, projekt: x.prj, ...args }); return { ok, ...inhalt }; };
  x.gut = async (...a) => { const r = await x.claude(...a); assert.equal(r.ok, true, JSON.stringify(r)); return r; };
  x.abgelehnt = async (code, ...a) => { const r = await x.claude(...a); assert.deepEqual([r.ok, r.code], [false, code], JSON.stringify(r)); return r; };
  x.ende = async () => { front.server.closeAllConnections?.(); await front.close(); await x.L.toolLanes.closeAll(); await editor.close(); await anlage.stop(); fs.rmSync(x.ordner, { recursive: true, force: true }); };
  return x;
}
