// Kennt die App den Zugang einer Schnittstelle, verbindet sie sich nur gesichert, auch wenn die Suche etwas anderes sagt.
// Nur gegen die virtuelle Schnittstelle auf 127.0.0.1, Zugänge und Schlüssel sind erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startSim } from '../../src/virtual/index.mjs';
import { createProjects } from '../../src/editor/server/store/projects.js';
import { createSecurity } from '../../src/editor/server/store/projects/security.js';
import { createBus } from '../../src/editor/server/knxip/bus.js';
import { createBusHub } from '../../src/editor/server/knxip/bus-hub.js';
import { createRoutingSecure } from '../../src/editor/server/knxip/routing-secure.js';
import { targetFromSearch } from '../../src/editor/server/knxip/bus-target.js';
import { busFailure } from '../../src/editor/server/knxip/routes.js';
import { connectionTargetOf, openTunnelLink } from '../../src/devices/filetransfer/tunnel-link.mjs';
import { openRoutingLink } from '../../src/devices/filetransfer/routing-link.mjs';
import { createBackbone } from '../../src/devices/server/backbone.mjs';
import { asManaged } from '../../src/devices/server/files.mjs';
import { projectSecureAccess } from '../../src/devices/projects/project-secure-access.mjs';
import { createSecureAccess } from '../../src/shared/server/knxip/secure-access.js';
import { createSecureAccess as createEditorAccess } from '../../src/editor/server/knxip/secure-access.js';
import { createConnectionTester, accessCandidatesFor } from '../../src/shared/server/knxip/connection-test.js';
import { openSecureSocket } from '../../src/shared/server/knx-secure/ip-secure-tunnel.js';
import { speaksPlainOnly } from '../../src/shared/server/knx-secure/secure-attempts.js';
import { openTcpSocket } from '../../src/shared/server/knxip/tcp-socket.js';
import { passwordHash, deviceAuthenticationCode } from '../../src/shared/server/knx-secure/ip-secure-wire.js';
import { format } from '../../src/shared/core/i18n.js';

const SERIAL = '00FAAF1E0001';
const ZUGANG = { user: 2, password: 'erfunden', authCode: 'erfunden-code' };
const bund = (a = ZUGANG) => ({ findInterface: ({ purpose }) => (a && (purpose === 'management') === (a.user === 1) ? { ...a } : null) });
const sicher = { familyVersion: (f) => (f === 4 ? 1 : 0), securedFamilies: () => [[4, 1]], tunnelAddressIndices: () => new Set([1]), deviceAuthCode: () => deviceAuthenticationCode('erfunden-code'), passwordHash: (u) => (u === 2 ? passwordHash('erfunden') : null) };

async function schnittstelle(t, { gesichert, secureIp = sicher }) {
  const sim = await startSim({ host: '127.0.0.1', port: 0, tunnels: 1, ...(gesichert && { secureIp }) });
  t.after(() => sim.stop());
  // `secured: false`: Die Suche meldet die Schnittstelle als ungesichert
  return { sim, ziel: { key: `tunnel:127.0.0.1:${sim.port}`, kind: 'tunnel', ip: '127.0.0.1', port: sim.port, secured: false, serial: SERIAL, hostIa: '1.1.5', occupancy: null } };
}
const timing = { settleMs: 0, disconnectMs: 300, connectMs: 800, secure: { connectMs: 800, responseMs: 300 } };
const wege = {
  Editor: async (t, ziel, access) => {
    const hub = createBusHub({ timing, secureAccess: (tg) => access.resolve(tg), secureKnown: (tg) => access.knows(tg) });
    const h = hub.attach(ziel, {});
    t.after(async () => { h.release(); await hub.settled(); });
    await h.ready;
  },
  Gerätemanager: async (t, ziel, access) => { const l = await openTunnelLink({ target: ziel, secureAccess: access, timing, securedKeys: new Set() }); t.after(() => l.close()); },
};

for (const [name, verbinde] of Object.entries(wege)) {
  test(`${name}: bekannter Zugang, die Verbindung ist gesichert`, async (t) => {
    const { sim, ziel } = await schnittstelle(t, { gesichert: true });
    await verbinde(t, ziel, createSecureAccess({ keyring: bund() }));
    assert.deepEqual(sim.sessions().map((s) => s.user), [2]);
  });
  test(`${name}: Nimmt die Gegenstelle nur ungesichert an, bricht die App ab und sagt, wie es trotzdem geht`, async (t) => {
    for (const protocol of [null, 'auto', 'tcp']) {
      const { sim, ziel } = await schnittstelle(t, { gesichert: false });
      const access = createSecureAccess({ keyring: bund() });
      await assert.rejects(verbinde(t, { ...ziel, protocol }, access), (e) => e.code === 'secureExpected' && (name === 'Editor' ? /Protokoll UDP/.test(busFailure({ t: format }, e).error) : asManaged(e).code === 'secureExpected'));
      assert.equal(sim.channels().length, 0);
      assert.equal(access.ram.pending(), null, 'keine Frage nach dem Passwort');
    }
  });
  test(`${name}: Wer ausdrücklich UDP wählt oder keinen Zugang hat, verbindet wie bisher`, async (t) => {
    for (const [protocol, keyring] of [['udp', bund()], [null, bund(null)], [null, bund({ ...ZUGANG, user: 1 })]]) {
      const { sim, ziel } = await schnittstelle(t, { gesichert: false });
      const access = createSecureAccess({ keyring });
      await verbinde(t, { ...ziel, protocol }, access);
      assert.equal(sim.channels().length, 1);
      assert.equal(access.ram.pending(), null);
    }
  });
  test(`${name}: Meldet die Suche sie als gesichert, bleibt ein geschlossener Port ein Verbindungsfehler`, async (t) => {
    const ziel = { key: 'tunnel:127.0.0.1:1', kind: 'tunnel', ip: '127.0.0.1', port: 1, secured: true, serial: SERIAL, hostIa: '1.1.5', occupancy: null };
    await assert.rejects(verbinde(t, ziel, createSecureAccess({ keyring: bund() })), (e) => e.code === 'connect');
  });
}

test('knows: eingegebener Zugang zählt, einer aus dem Projekt erst nach dem Laden', async () => {
  const tg = { key: 'tunnel:192.0.2.1:3671', serial: SERIAL };
  const access = createSecureAccess({});
  assert.equal(await access.knows(tg), false);
  assert.equal(access.ram.pending(), null);
  access.ram.set(tg, { user: 3, password: 'x' });
  assert.equal(await access.knows(tg), true);
  assert.equal(await createSecureAccess({ projectSource: () => ({ ...ZUGANG }) }).knows(tg), false);
  assert.equal(await createSecureAccess({ projectSource: () => ({ ...ZUGANG, loaded: true }) }).knows(tg), true);
  assert.equal(await createSecureAccess({ projectSource: () => ({ ...ZUGANG, user: 1, loaded: true }) }).knows(tg), false, 'nur die Verwaltung ist gesichert, Tunnel dürfen offen sein');
  assert.equal(await createSecureAccess({ projectSource: () => ({ ...ZUGANG, reserved: true, loaded: true }) }).knows(tg), true, 'auch ein reservierter Tunnel zeigt, dass sie gesichert ist');
});

test('knows: ein stillgelegter Zugang zählt wie einer aus dem Projekt erst nach dem Laden', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stillgelegt-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const tg = { key: 'tunnel:192.0.2.1:3671', serial: SERIAL };
  const kennt = (a) => createEditorAccess({ dataDir, retiredAccess: () => ({ ...a }) }).knows(tg);
  assert.equal(await kennt({ ...ZUGANG, loaded: false }), false, 'sonst käme die App nicht mehr an eine Schnittstelle, deren Tunnel nie gesichert waren');
  assert.equal(await kennt({ ...ZUGANG, loaded: true }), true);
});

for (const [tunnelUser, busmon, zusatz] of [[null, false, ''], [2, false, ', auch mit fest gewähltem Tunnel'], [null, true, ', auch im Busmonitor']]) test(`Editor: Hat die App die Sicherheit selbst ausgeschaltet, verbindet sie sich wieder ungesichert${zusatz}`, async (t) => {
  const { sim, ziel } = await schnittstelle(t, { gesichert: false });
  const access = createSecureAccess({ keyring: bund() });
  const hub = createBusHub({ timing, secureAccess: (tg) => access.resolve(tg), secureKnown: (tg) => access.knows(tg), ...(tunnelUser && { tunnelOf: () => tunnelUser }) });
  t.after(() => hub.settled());
  const verbinde = async () => { const h = hub.attach(ziel, { busmon }); try { await h.ready; return sim.channels().length; } finally { h.release(); await hub.settled(); } };
  await assert.rejects(verbinde());
  hub.noteReset(ziel.key, { emptyUsers: true });
  assert.equal(await verbinde(), 1);
});

test('Editor: Nach einer wieder gesicherten Verbindung gilt die Ausnahme auch im Busmonitor nicht mehr', async (t) => {
  const { sim, ziel } = await schnittstelle(t, { gesichert: true });
  const access = createSecureAccess({ keyring: bund() });
  const hub = createBusHub({ timing, secureAccess: (tg) => access.resolve(tg), secureKnown: (tg) => access.knows(tg) });
  t.after(() => hub.settled());
  hub.noteReset(ziel.key);
  const h = hub.attach(ziel, {});
  await h.ready;
  h.release();
  await hub.settled();
  await sim.stop();
  const offen = await schnittstelle(t, { gesichert: false });
  const m = hub.attach({ ...offen.ziel, key: ziel.key }, { busmon: true });
  t.after(() => m.release());
  await assert.rejects(m.ready, (e) => e.code === 'secureExpected');
});

test('Editor: Antwortet die Schnittstelle nach dem Ausschalten nicht auf die Suche, gilt sie als gesichert', async (t) => {
  const { sim, ziel } = await schnittstelle(t, { gesichert: false });
  const access = createSecureAccess({ keyring: bund() });
  sim.faults.noSearch = true;
  const hub = createBusHub({ timing: { ...timing, probeMs: 200 }, secureAccess: (tg) => access.resolve(tg), secureKnown: (tg) => access.knows(tg) });
  hub.noteReset(ziel.key);
  const h = hub.attach(ziel, {});
  t.after(async () => { h.release(); await hub.settled(); });
  await assert.rejects(h.ready, (e) => e.code === 'secureExpected');
  assert.equal(sim.channels().length, 0);
});

test('Editor: Auch nach dem Ausschalten fragt die App nach einem Zugang zum freien Tunnel', async (t) => {
  const { ziel } = await schnittstelle(t, { gesichert: true });
  const gefragt = [];
  const zugang = () => ({ ...ZUGANG, reservedTunnels: ['1.1.7'], askMore: (x) => gefragt.push(x.free) });
  const neuerHub = () => { const hub = createBusHub({ timing, secureAccess: zugang, secureKnown: () => true }); t.after(() => hub.settled()); return hub; };
  const belegt = neuerHub().attach(ziel, {});
  t.after(() => belegt.release());
  await belegt.ready;
  const hub = neuerHub();
  hub.noteReset(ziel.key, { emptyUsers: true });
  const h = hub.attach({ ...ziel, occupancy: [{ address: '1.1.7', free: true }, { address: '1.1.8', free: true }] }, {});
  t.after(() => h.release());
  await assert.rejects(h.ready);
  assert.deepEqual(gefragt, [['1.1.8']]);
});

test('Editor: Auch nach dem Ausschalten sagt die Meldung, dass der fest gewählte Tunnel belegt ist', async (t) => {
  const { ziel } = await schnittstelle(t, { gesichert: true });
  const access = createSecureAccess({ keyring: bund() });
  const neuerHub = () => { const hub = createBusHub({ timing, secureAccess: (tg) => access.resolve(tg), secureKnown: (tg) => access.knows(tg), tunnelOf: () => 2 }); t.after(() => hub.settled()); return hub; };
  const belegt = neuerHub().attach(ziel, {});
  t.after(() => belegt.release());
  await belegt.ready;
  const hub = neuerHub();
  hub.noteReset(ziel.key, { emptyUsers: true });
  const h = hub.attach(ziel, {});
  t.after(() => h.release());
  await assert.rejects(h.ready, (e) => { assert.equal(e.params?.fixedTunnel, true, `${e.code} ${JSON.stringify(e.params)}`); return true; });
});

test('Editor: Bleibt die Schnittstelle nach dem Ausschalten gesichert, verbindet die App sich nur gesichert', async (t) => {
  // Meldet sich als gesichert, nähme aber auch Ungesichertes an: Die App darf es gar nicht erst versuchen
  const { sim, ziel } = await schnittstelle(t, { gesichert: true, secureIp: { ...sicher, familyVersion: () => 0 } });
  const access = createSecureAccess({ keyring: bund() });
  const hub = createBusHub({ timing, secureAccess: (tg) => access.resolve(tg), secureKnown: (tg) => access.knows(tg) });
  hub.noteReset(ziel.key);
  const h = hub.attach(ziel, {});
  t.after(async () => { h.release(); await hub.settled(); });
  await h.ready;
  assert.deepEqual(sim.sessions().map((x) => x.user), [2]);
});

const xmlOf = ({ config = 'true', hash = 'aGFzaA==', schluessel = KEY } = {}) => `<KNX><Project><Installations><Installation IPRoutingBackboneKey="${KEY}"><Topology><Area Address="1"><Line Address="1"><DeviceInstance Id="e1" Address="5" SerialNumber="${Buffer.from(SERIAL, 'hex').toString('base64')}" MediumConfigLoaded="${config}">
<Security DeviceManagementPassword="erfunden-1" ${hash ? `LoadedDeviceManagementPasswordHash="${hash}"` : ''} ${schluessel ? `LoadedIPRoutingBackboneKey="${schluessel}"` : ''} />
<AdditionalAddresses><Address Address="201" /><Address Address="202" /></AdditionalAddresses>
<BusInterfaces><BusInterface RefId="M_BI-1" Password="erfunden-2" /><BusInterface RefId="M_BI-2" Password="erfunden-2" /></BusInterfaces>
</DeviceInstance></Line></Area></Topology></Installation></Installations></Project></KNX>`;
const KEY = Buffer.alloc(16, 7).toString('base64');
const ANDERER = Buffer.alloc(16, 8).toString('base64');

test('Gerätemanager: Das Projekt sagt, was geladen ist', () => {
  const laden = (o) => { const p = projectSecureAccess(xmlOf(o)); assert.equal(p.access(SERIAL, { purpose: 'management' }).loaded, p.access(SERIAL).loaded); return [p.access(SERIAL).loaded === true, p.backbone.loaded]; };
  assert.deepEqual(laden(), [true, true]);
  assert.deepEqual(laden({ config: 'false' }), [false, true]);
  assert.deepEqual(laden({ hash: '' }), [false, true]);
  assert.deepEqual(laden({ schluessel: '' }), [true, false]);
  assert.deepEqual(laden({ schluessel: ANDERER }), [true, false], 'ein erneuerter Schlüssel ist noch nicht geladen');
});

test('Editor: Das Projekt sagt, was geladen ist', async (t) => {
  const { parseXml } = await import('../../src/shared/core/xml.js');
  const laden = async (o = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bekannt-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const device = { id: 'd1', address: '1.1.5', serialNumber: SERIAL, secureCommissioning: true, ets: { id: 'e1' }, loaded: { config: o.config !== 'false' }, tunnels: [{ address: 201, bus: 'b1', busType: 'Tunneling', hasPassword: true }] };
    const s = createSecurity({
      retiredAccess: new Map(), dirOf: () => dir, listProjects: () => [{ id: 'x', locked: false }], warmProducts: async () => {}, xmlProjectBare: () => ({ id: 'x', devices: [device] }), rawTree: () => parseXml(xmlOf(o)),
      rawInfo: () => ({ devices: new Map([['e1', { ipSecurity: { managementPassword: 'erfunden-1' } }]]) }), rawExtras: () => new Map([['e1', { busInterfaces: [{ refId: 'b1', password: 'erfunden-2' }] }]]),
    });
    return [(await s.interfaceAccessOfAsync(SERIAL)).loaded === true, s.backboneLoadedOf('x')];
  };
  assert.deepEqual(await laden(), [true, true]);
  assert.deepEqual(await laden({ config: 'false' }), [false, true]);
  assert.deepEqual(await laden({ hash: '' }), [false, true]);
  assert.deepEqual(await laden({ schluessel: ANDERER }), [true, false]);
});

const key = Uint8Array.from(Buffer.from(KEY, 'base64'));
test('Routing im Editor: Der geladene Schlüssel des Projekts gilt auch gegen die Suche, der allgemeine nicht', () => {
  const lies = ({ mode = 'auto', projekt = key, loaded = true, allgemein = null, secured = false }) => createRoutingSecure({
    projects: { exists: () => true, backboneModeOf: () => mode, backboneKeyOf: () => projekt, backboneLoadedOf: () => loaded, lockState: () => null, listProjects: () => [] },
    keyring: { backboneKey: () => allgemein }, projectOf: () => 'x', secured: () => secured }).key({ key: 'routing:en0' });
  assert.deepEqual(lies({}), key);
  assert.equal(lies({ loaded: false }), null);
  assert.deepEqual(lies({ loaded: false, secured: true }), key);
  assert.equal(lies({ mode: 'off' }), null);
  assert.equal(lies({ projekt: null, allgemein: key }), null);
  assert.deepEqual(lies({ projekt: null, allgemein: key, secured: true }), key);
});

test('Routing im Gerätemanager: dieselbe Regel, und die Verbindung fragt danach', async () => {
  const lies = ({ mode = 'auto', projekt = key, loaded = true, allgemein = null, secured = false }) => createBackbone({ projects: { backbone: () => ({ mode, key: projekt, loaded }) }, keyring: { backboneKey: () => allgemein } }).key({ secured });
  assert.deepEqual(lies({}), key);
  assert.equal(lies({ loaded: false }), null);
  assert.deepEqual(lies({ loaded: false, secured: true }), key);
  assert.equal(lies({ mode: 'off' }), null);
  assert.equal(lies({ projekt: null, allgemein: key }), null);
  assert.deepEqual(lies({ projekt: null, allgemein: key, secured: true }), key);
  const gefragt = [];
  const target = { key: 'routing:x', kind: 'routing', name: 'x', address: '127.0.0.1', secured: false };
  // Der Socket scheitert sofort: Es geht nichts ins Netz
  await assert.rejects(openRoutingLink({ target, routingKey: (tg) => { gefragt.push(tg); return key; }, createSocket: () => { throw new Error('gesperrt'); } }));
  assert.deepEqual(gefragt, [target]);
});

test('Verbindungstest: probiert den bekannten Zugang, bevor er ungesichert verbindet', async (t) => {
  const { sim } = await schnittstelle(t, { gesichert: false });
  const secureAccess = createSecureAccess({ keyring: bund() });
  const getResult = () => ({ devices: [{ control: { ip: '192.0.2.10', port: sim.port }, serial: SERIAL, individualAddress: '1.1.5' }] });
  const tester = createConnectionTester({ timing: { connectMs: 400, describeMs: 50, pauseMs: 0 }, accessCandidates: accessCandidatesFor({ secureAccess, getResult }),
    openSecure: (o) => openSecureSocket({ ...o, ip: '127.0.0.1' }), openTcp: (o) => openTcpSocket({ ...o, ip: '127.0.0.1' }), createUdp: () => { throw new Error('gesperrt'); } });
  const r = await tester.test({ ip: '192.0.2.10', port: sim.port, protocol: 'tcp' });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'secureExpected');
  // Ein nur für diese Sitzung eingegebener Zugang wird ebenso probiert
  const sitzung = createSecureAccess({});
  sitzung.ram.set({ key: `tunnel:192.0.2.10:${sim.port}`, serial: SERIAL, hostIa: '1.1.5', purpose: 'tunnel' }, { user: 2, password: 'erfunden' });
  assert.deepEqual((await sitzung.candidates({ key: `tunnel:192.0.2.10:${sim.port}`, serial: SERIAL, hostIa: '1.1.5' })).map((a) => [a.user, a.source]), [[2, 'dialog']]);
});

test('Startet die Schnittstelle neu, verbindet sich der Gruppenmonitor danach wieder gesichert', async (t) => {
  const { sim, ziel } = await schnittstelle(t, { gesichert: true });
  const geraet = { name: 'Test', control: { ip: '127.0.0.1', port: sim.port }, serial: SERIAL, families: [{ id: 4, version: 2 }], secured: [], found: [], via: [], tunnelling: { slots: [] } };
  const monitor = { state: () => ({ active: ziel.key, result: { devices: [geraet], interfaces: [] }, monitors: {}, projects: {} }), needUsb() {} };
  const access = createSecureAccess({ keyring: bund() });
  const hub = createBusHub({ timing: { ...timing, probeMs: 10 }, secureAccess: (tg) => access.resolve(tg), secureKnown: (tg) => access.knows(tg) });
  const bus = createBus({ monitor, hub, timing: { reconnectFirstMs: 20, reconnectMaxMs: 50 } });
  t.after(async () => { bus.close?.(); await hub.settled(); });
  const fehler = [];
  const attach = hub.attach;
  hub.attach = (...a) => { const h = attach(...a); h.ready.catch((e) => fehler.push(e.code)); return h; };
  await bus.start();
  await sim.stop();
  for (let i = 0; i < 100 && !fehler.length; i++) await new Promise((r) => setTimeout(r, 30));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(fehler[0], 'secureExpected');
  assert.equal(bus.status().running, true, 'gibt nicht auf, solange sie neu startet');
  const neu = await startSim({ host: '127.0.0.1', port: sim.port, tunnels: 1, secureIp: sicher });
  t.after(() => neu.stop());
  for (let i = 0; i < 100 && !neu.sessions()[0]?.user; i++) await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(neu.sessions().map((s) => s.user), [2]);
});

test('Kann die Schnittstelle laut Suche nur UDP, nennt auch eine Zeitüberschreitung den Ausweg', () => {
  const stumm = { code: 'timeout', detail: 'connect' };
  const st = (version) => ({ active: 'tunnel:192.0.2.1:3671', result: { devices: [{ control: { ip: '192.0.2.1', port: 3671 }, families: [{ id: 4, version }] }], interfaces: [] } });
  for (const lies of [(s) => targetFromSearch(s, s.active, new Map()), connectionTargetOf]) {
    assert.equal(speaksPlainOnly(stumm, lies(st(1))), true);
    assert.equal(speaksPlainOnly(stumm, lies(st(2))), false);
  }
  assert.equal(speaksPlainOnly({ code: 'secureLogin' }, { tunnelVersion: 1 }), false);
});

// Fehlt eine dieser Stellen, läuft alles weiter, nur ohne die Regel. Ein Start der ganzen App im Test würde das Netz absuchen.
test('die Regeln sind in beiden Apps angeschlossen', () => {
  const lies = (datei) => fs.readFileSync(new URL(`../../src/${datei}`, import.meta.url), 'utf8');
  const hub = lies('editor/server/app.js').split('\n').find((z) => z.includes('= createBusHub('));
  assert.match(hub, /secureKnown: \(tg\) => secureAccess\.knows\(tg\)/);
  assert.match(lies('editor/server/knxip/bus-tunnel.js'), /speaksPlainOnly\(e, tg\)/);
  assert.match(lies('devices/filetransfer/tunnel-link.mjs'), /speaksPlainOnly\(e, target\)/);
  assert.match(lies('shared/server/knxip/connection-test.js'), /speaksPlainOnly\(last, \{ tunnelVersion: caps && !caps\.tcp \? 1 : null \}\)/);
  assert.match(lies('devices/server/http.mjs'), /backboneKey = \(target\) => backbone\.key\(target\)/);
  assert.match(lies('editor/server/knxip/routes.js'), /createSecureAccessSessionApi\(\{[^}]*authCodeOf: secureAccess\.authCodeOf/);
  assert.match(lies('shared/ui/secure-access-prompt.js'), /authCodeKnown: pending\.authCodeKnown === true/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bekannt-'));
  try { assert.equal(typeof createProjects({ dataDir: dir, catalog: {} }).backboneLoadedOf, 'function'); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
