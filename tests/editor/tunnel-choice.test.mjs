// Fest gewählter Tunnel einer Verbindung. Nur gegen die virtuelle Schnittstelle auf 127.0.0.1, Zugänge und Namen sind erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startSim } from '../../src/virtual/index.mjs';
import { ipSecureLayout } from '../../src/editor/core/ip-secure-steps.js';
import { createBus } from '../../src/editor/server/knxip/bus.js';
import { createBusHub } from '../../src/editor/server/knxip/bus-hub.js';
import { openToolLink } from '../../src/editor/server/knxip/tool-link.js';
import { busFailure } from '../../src/editor/server/knxip/routes.js';
import { openLink } from '../../src/devices/filetransfer/link.mjs';
import { projectSecureAccess } from '../../src/devices/projects/project-secure-access.mjs';
import { createConnectionStore } from '../../src/shared/server/knxip/connections.js';
import { createConnectionTester } from '../../src/shared/server/knxip/connection-test.js';
import { createMonitor } from '../../src/shared/server/knxip/monitor.js';
import { createSecureAccess } from '../../src/shared/server/knxip/secure-access.js';
import { createTunnelChoices, tunnelChoices } from '../../src/shared/server/knxip/tunnel-choices.js';
import { searchExtendedAt } from '../../src/shared/server/knxip/tunnel-occupancy.js';
import { openSecureSocket } from '../../src/shared/server/knx-secure/ip-secure-tunnel.js';
import { accessChain } from '../../src/shared/server/knx-secure/secure-attempts.js';
import { passwordHash, deviceAuthenticationCode } from '../../src/shared/server/knx-secure/ip-secure-wire.js';
import { tunnelOptions, connectionProblem } from '../../src/shared/ui/connections-section.js';
import { format } from '../../src/shared/core/i18n.js';

const BEISPIEL = '192.0.2.10';
const suche = ({ port }) => searchExtendedAt({ ip: '127.0.0.1', port, createUdp: () => dgram.createSocket('udp4') });
const passwort = (user) => `erfunden-${user}`;
const reihe = (n) => Array.from({ length: n }, (_, i) => i + 1);

/** Virtuelle Schnittstelle mit `anzahl` Tunneln; `platz` sagt, welchen Platz ein Benutzer bekommt. */
async function schnittstelle(t, anzahl, { platz = (user) => user - 1, gesichert = true } = {}) {
  const sim = await startSim({
    host: '127.0.0.1', port: 0, tunnels: anzahl,
    ...(gesichert && { secureIp: {
      familyVersion: (f) => (f === 4 ? 1 : 0), securedFamilies: () => [[4, 1]], tunnelAddressIndices: (user) => new Set([platz(user)]),
      deviceAuthCode: () => deviceAuthenticationCode('erfunden-code'), passwordHash: (user) => (user >= 2 && user <= anzahl + 1 ? passwordHash(passwort(user)) : null),
    } }),
  });
  t.after(() => sim.stop());
  assert.equal(sim.host, '127.0.0.1');
  assert.equal(sim.slots().length, anzahl);
  return sim;
}
const zugaenge = (anzahl, { namen = {}, ohne = [] } = {}) => accessChain(reihe(anzahl).filter((slot) => !ohne.includes(slot)).map((slot) => ({
  user: slot + 1, password: passwort(slot + 1), authCode: 'erfunden-code', tunnels: [`1.1.${200 + slot}`], seats: [{ slot, name: namen[slot] ?? null }], ...(namen[slot] === 'reserviert' && { reserved: true }),
})));

function app(t, sim, { liste, tunnel = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tunnel-choice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'connections.json');
  // Von Hand geschrieben: Eintippen lässt sich 127.0.0.1 in der App nicht
  const eintrag = { id: 'v1', name: 'Test', ip: '127.0.0.1', port: sim.port, nat: false, protocol: 'auto', ...(tunnel && { tunnel }) };
  const waehle = (user) => fs.writeFileSync(file, JSON.stringify({ connections: [{ ...eintrag, tunnel: user }] }));
  waehle(tunnel);
  const connections = createConnectionStore({ file });
  const secureAccess = createSecureAccess({ projectSource: () => liste });
  const hub = createBusHub({ timing: { settleMs: 0, disconnectMs: 300 }, secureAccess: (tg) => secureAccess.resolve(tg), tunnelOf: connections.tunnelOf });
  const ziel = { key: `tunnel:127.0.0.1:${sim.port}`, kind: 'tunnel', ip: '127.0.0.1', port: sim.port, secured: true, serial: '00FAAF1E0001', hostIa: '1.1.0' };
  const offen = [];
  t.after(async () => { for (const h of offen) h.release(); await hub.settled(); });
  const verbinde = async (extra = {}) => { const h = hub.attach({ ...ziel, ...extra }, {}); await h.ready; offen.push(h); return h; };
  return { waehle, secureAccess, ziel, verbinde };
}
const platzVon = (sim, h) => sim.slots().findIndex((x) => x.ia === h.conn.ia) + 1;
const benutzer = (sim) => sim.sessions().map((s) => s.user);
const scheitert = async (p) => { const e = await p.then(() => null, (x) => x); assert.ok(e, 'müsste scheitern'); return { code: e.code, detail: e.detail, params: e.params, text: busFailure({ t: format }, e)?.error }; };

for (const anzahl of [1, 4, 10]) {
  test(`${anzahl} Tunnel: Die App nimmt genau den gewählten, auch wenn andere frei sind`, async (t) => {
    const sim = await schnittstelle(t, anzahl);
    const { verbinde } = app(t, sim, { liste: zugaenge(anzahl), tunnel: anzahl + 1 });
    const h = await verbinde();
    assert.equal(platzVon(sim, h), anzahl);
    assert.deepEqual(benutzer(sim), [anzahl + 1]);
  });
  test(`${anzahl} Tunnel: Alle stehen zur Wahl`, async (t) => {
    const sim = await schnittstelle(t, anzahl);
    const wahl = createTunnelChoices({ secureAccess: createSecureAccess({}), search: suche });
    const r = await wahl({ ip: BEISPIEL, port: sim.port });
    assert.equal(r.state, 'secure');
    assert.deepEqual(r.tunnels.map((x) => [x.user, x.seats[0].slot]), reihe(anzahl).map((n) => [n + 1, n]));
    assert.equal(tunnelOptions(r.tunnels).length, anzahl + 1);
  });
}

test('Automatisch: wie bisher der erste freie, reservierte nie', async (t) => {
  const sim = await schnittstelle(t, 4);
  const { verbinde } = app(t, sim, { liste: zugaenge(4, { namen: { 1: 'reserviert' } }) });
  assert.equal(platzVon(sim, await verbinde()), 2);
});

test('belegt: klare Meldung, kein anderer Tunnel und keine Frage nach einem anderen Zugang', async (t) => {
  const sim = await schnittstelle(t, 4);
  const andere = app(t, sim, { liste: zugaenge(4), tunnel: 3 });
  await andere.verbinde();
  const { verbinde, secureAccess } = app(t, sim, { liste: zugaenge(4), tunnel: 3 });
  const e = await scheitert(verbinde());
  assert.deepEqual([e.code, e.detail, e.params], ['status', 'E_NO_MORE_CONNECTIONS', { users: [3], fixedTunnel: true }]);
  assert.match(e.text, /Tunnel von Benutzer 3 fest gewählt.*belegt/);
  assert.equal(secureAccess.ram.pending(), null);
  assert.equal(sim.channels().length, 1);
});

test('ohne Zugang: klare Meldung, die Frage danach nennt den Benutzer', async (t) => {
  const sim = await schnittstelle(t, 4);
  const { verbinde, secureAccess, ziel } = app(t, sim, { liste: zugaenge(4, { ohne: [2] }), tunnel: 3 });
  const e = await scheitert(verbinde());
  assert.equal(e.code, 'secureNoAccess');
  assert.match(e.text, /Tunnel von Benutzer 3 fest gewählt.*kein Zugang bekannt/);
  assert.equal(secureAccess.ram.pending().tunnelUser, 3);
  secureAccess.ram.set(ziel, { user: 4, password: passwort(4), authCode: 'erfunden-code' });
  assert.equal((await scheitert(verbinde())).code, 'secureNoAccess', 'ein eingetippter anderer Zugang zählt nicht');
  secureAccess.ram.set(ziel, { user: 3, password: passwort(3), authCode: 'erfunden-code' });
  assert.equal(platzVon(sim, await verbinde()), 2);
});

test('nachträglich reserviert: Die App nimmt ihn nicht mehr und auch keinen anderen', async (t) => {
  const sim = await schnittstelle(t, 4);
  const { verbinde, secureAccess } = app(t, sim, { liste: zugaenge(4, { namen: { 2: 'reserviert' } }), tunnel: 3 });
  assert.match((await scheitert(verbinde())).text, /reserviert/);
  assert.equal(secureAccess.ram.pending(), null, 'keine Frage nach dem Zugang');
  assert.equal(sim.channels().length, 0);
});

test('andere Adresse als im Projekt: Die Verbindung steht trotzdem', async (t) => {
  const sim = await schnittstelle(t, 4, { platz: (user) => user });
  const { verbinde } = app(t, sim, { liste: zugaenge(4), tunnel: 4 });
  assert.equal(platzVon(sim, await verbinde()), 4);
  assert.deepEqual(benutzer(sim), [4]);
});

test('noch nicht als gesichert erkannt: kein ungesicherter Versuch, UDP wird abgelehnt', async (t) => {
  const sim = await schnittstelle(t, 4, { gesichert: false });
  const { verbinde } = app(t, sim, { liste: zugaenge(4), tunnel: 3 });
  assert.ok(await scheitert(verbinde({ secured: false })));
  assert.equal((await scheitert(verbinde({ secured: false, protocol: 'udp' }))).code, 'secureNeedsTcp');
  assert.equal(sim.ipFrames('CONNECT_REQUEST').length, 0);
});

test('neu gewählt: Die nächste Verbindung nimmt den neuen Tunnel', async (t) => {
  const sim = await schnittstelle(t, 4);
  const { verbinde, waehle } = app(t, sim, { liste: zugaenge(4), tunnel: 3 });
  await verbinde();
  waehle(5);
  await verbinde();
  assert.deepEqual(benutzer(sim).sort(), [3, 5]);
});

test('Gerätemanager: gleiche Regel', async (t) => {
  const sim = await schnittstelle(t, 4);
  const { secureAccess, ziel } = app(t, sim, { liste: zugaenge(4, { ohne: [3] }) });
  const link = await openLink({ target: { ...ziel, tunnelUser: 5 }, secureAccess });
  assert.deepEqual(benutzer(sim), [5]);
  link.close();
  const e = await openLink({ target: { ...ziel, tunnelUser: 4 }, secureAccess }).then(() => null, (x) => x);
  assert.deepEqual([e?.code, e?.params], ['secureNoAccess', { tunnelUser: 4 }]);
});

test('Verbindungstest prüft den gewählten Tunnel', async (t) => {
  const sim = await schnittstelle(t, 4);
  const { secureAccess, ziel } = app(t, sim, { liste: zugaenge(4) });
  const tester = createConnectionTester({ accessCandidates: () => secureAccess.candidates(ziel), createUdp: () => { throw new Error('kein Netz'); }, openTcp: async () => { throw new Error('kein Netz'); }, openSecure: (o) => openSecureSocket({ ...o, ip: '127.0.0.1' }) });
  const r = await tester.test({ ip: BEISPIEL, port: sim.port, tunnel: 4 });
  assert.deepEqual([r.ok, r.user, r.attempts.length], [true, 4, 1]);
});

test('Auswahl: Namen aus dem Projekt, reserviert nicht wählbar, geteilte Passwörter zusammen', () => {
  const xml = `<KNX><Project><Installations><Installation><Topology><Area Address="1"><Line Address="1"><DeviceInstance Address="5" SerialNumber="${Buffer.from('00FAAF1E0001', 'hex').toString('base64')}">
<Security DeviceAuthenticationCode="erfunden-code" />
<BusInterfaces><BusInterface RefId="M_BI-1" Name="Home Assistant" Password="a" /><BusInterface RefId="M_BI-2" Name="Programmieren" Password="b" /></BusInterfaces>
</DeviceInstance></Line></Area></Topology></Installation></Installations></Project></KNX>`;
  const liste = projectSecureAccess(xml).access('00FAAF1E0001');
  return createSecureAccess({ projectSource: () => liste }).tunnels({}).then((bekannt) => {
    const wahl = tunnelChoices(bekannt, 3);
    assert.deepEqual(tunnelOptions(wahl).map((o) => [o.value, o.label, !!o.disabled]), [
      ['', 'Automatisch', false], ['2', 'Home Assistant (Benutzer 2) – reserviert', true], ['3', 'Programmieren (Benutzer 3)', false], ['4', 'Tunnel 3 (Benutzer 4)', false],
    ]);
    const geteilt = tunnelChoices([{ user: 2, seats: [{ slot: 1 }, { slot: 2 }, { slot: 3 }] }], 4);
    assert.deepEqual(geteilt.map((x) => [x.user, x.seats.length]), [[2, 3]], 'der Benutzer von Platz 4 ist unbekannt');
    assert.ok(!JSON.stringify(wahl).includes('password'));
  });
});

test('Auswahl: ungesichert oder unbekannt bleibt nur „Automatisch“, eine gespeicherte Wahl geht nicht verloren', async (t) => {
  const sim = await schnittstelle(t, 4, { gesichert: false });
  const wahl = createTunnelChoices({ secureAccess: createSecureAccess({ projectSource: () => zugaenge(4) }), search: suche });
  assert.deepEqual(await wahl({ ip: BEISPIEL, port: sim.port }), { state: 'plain', tunnels: [] });
  const stumm = createTunnelChoices({ secureAccess: createSecureAccess({}), search: async () => ({ dev: null }) });
  assert.deepEqual(await stumm({ ip: BEISPIEL, port: 9 }), { state: 'unknown', tunnels: [] });
  const alt = createTunnelChoices({ getResult: () => ({ devices: [{ control: { ip: BEISPIEL, port: 3671 }, families: [{ id: 2, version: 1 }, { id: 4, version: 1 }], secured: [], tunnelling: null }] }), search: async () => ({ dev: null }) });
  assert.equal((await alt({ ip: BEISPIEL, port: 3671 })).state, 'plain', 'ältere Schnittstelle ohne erweiterte Suche');
  assert.deepEqual(await stumm({ ip: 'x', port: 9 }), { state: 'unknown', tunnels: [] });
  assert.deepEqual(tunnelOptions([]).map((o) => o.value), ['']);
  assert.deepEqual(tunnelOptions([], 5).map((o) => o.value), ['', '5']);
  assert.match(connectionProblem({ ip: '192.0.2.1', port: 3671, tunnel: '3', protocol: 'udp' }), /TCP/);
});

test('Speichern: Tunnel prüfen, behalten und wieder auf „Automatisch“ stellen', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tunnel-choice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const connections = createConnectionStore({ file: path.join(dir, 'connections.json') });
  const eintrag = connections.add({ name: 'Test', ip: BEISPIEL, port: 3671, tunnel: 11 });
  const key = `tunnel:${BEISPIEL}:3671`;
  assert.equal(connections.tunnelOf(key), 11);
  assert.equal(connections.update(eintrag.id, { name: 'Neu' }).tunnel, 11);
  for (const falsch of [1, 128, 2.5, '3', true]) assert.throws(() => connections.update(eintrag.id, { tunnel: falsch }), /tunnel/);
  assert.ok(!('tunnel' in connections.update(eintrag.id, { tunnel: null })));
  assert.equal(connections.tunnelOf(key), null);
});

test('Gerätemanager und Editor zählen die Benutzer gleich, auch bei gleichen oder fehlenden Passwörtern', () => {
  for (const [verwaltung, passwoerter] of [['m', ['a', 'b', 'c']], ['m', ['a', 'a', 'b']], ['m', ['a', '', 'b']], ['m', ['a', null, 'b']], ['m', ['a', 'm', 'b']], ['', ['a', '', 'b']]]) {
    const xml = `<KNX><Installation><Topology><Area Address="1"><Line Address="1"><DeviceInstance Address="5" SerialNumber="${Buffer.from('00FAAF1E0001', 'hex').toString('base64')}">
<Security DeviceManagementPassword="${verwaltung}" DeviceAuthenticationCode="erfunden-code" />
<BusInterfaces>${passwoerter.map((p, i) => (p === null ? '' : `<BusInterface RefId="M_BI-${i + 1}" Password="${p}" />`)).join('')}</BusInterfaces>
<AdditionalAddresses>${passwoerter.map((_, i) => `<Address Address="${201 + i}" />`).join('')}</AdditionalAddresses>
</DeviceInstance></Line></Area></Topology></Installation></KNX>`;
    const a = projectSecureAccess(xml).access('00FAAF1E0001');
    const editor = ipSecureLayout({ managementPassword: verwaltung, tunnels: passwoerter.map((password, i) => ({ index: i + 1, tunneling: true, address: 201 + i, password })) }).slotUsers;
    const hier = Object.fromEntries([a, ...(a.alternatives ?? [])].flatMap((x) => x.seats.map((s) => [s.slot, x.user])));
    for (const [slot, user] of Object.entries(hier)) assert.equal(user, editor[slot], `${passwoerter} Platz ${slot}`);
    assert.equal(Object.keys(hier).length, passwoerter.filter(Boolean).length);
  }
});

test('Schnittstelle länger still: Mit festem Tunnel bleibt es bei ihr, automatisch wie bisher', async (t) => {
  const andere = '192.0.2.20';
  for (const tunnel of [3, null]) {
    let zeit = 0;
    const eigene = [{ id: 'v1', name: 'Test', ip: BEISPIEL, port: 3671, nat: false, protocol: 'auto', ...(tunnel && { tunnel }) }];
    const active = `tunnel:${BEISPIEL}:3671`;
    const connections = { list: () => eigene, getActive: () => active, snapshot: () => ({ connections: eigene, active, monitors: {} }) };
    const gefunden = { name: 'Andere', control: { ip: andere, port: 3671 }, families: [{ id: 4, version: 1 }], found: [], via: [], tunnelling: { slots: [] } };
    const monitor = createMonitor({ connections, discovery: { search: async () => ({ devices: [gefunden], interfaces: [] }) }, now: () => zeit });
    t.after(() => monitor.stop());
    await monitor.run();
    assert.equal(monitor.state().active, active);
    zeit = 3_600_000;
    assert.equal(monitor.state().active, tunnel ? active : `tunnel:${andere}:3671`);
  }
});

test('Automatische Schnittstelle: Ist ihr fester Tunnel belegt, kommt genau diese Meldung und keine andere Schnittstelle', async (t) => {
  const versucht = [];
  const key = (n) => `tunnel:192.0.2.${n}:3671`;
  const devices = [1, 2, 3].map((n) => ({ name: `S${n}`, control: { ip: `192.0.2.${n}`, port: 3671 }, families: [{ id: 4, version: 1 }], found: [], via: [], tunnelling: { slots: [] } }));
  const hub = {
    ...createBusHub({}),
    tunnelOf: (k) => (k === key(2) ? 3 : null),
    attach: (tg) => {
      versucht.push(tg.key);
      const e = Object.assign(new Error('x'), tg.key === key(2) ? { code: 'status', detail: 'E_NO_MORE_CONNECTIONS', params: { users: [3], fixedTunnel: true } } : { code: 'timeout', detail: '' });
      return { ready: Promise.reject(e), release() {}, key: tg.key };
    },
  };
  const monitor = { state: () => ({ active: key(1), result: { devices, interfaces: [] }, monitors: {}, projects: {} }), needUsb() {} };
  const bus = createBus({ monitor, hub, autoKeys: () => [key(1), key(2), key(3)] });
  t.after(() => bus.close?.());
  await bus.start().catch(() => {});
  assert.deepEqual(versucht, [key(1), key(2)]);
  const { error } = bus.status();
  assert.equal(error.code, 'status');
  assert.equal(error.params.fixedTunnel, true);
});

for (const mitMonitor of [false, true]) test(`Neue Tunneladresse: Der laufende Tunnel behält die alte, erst nach dem Neuöffnen gilt die neue${mitMonitor ? ', auch bei laufendem Gruppenmonitor' : ''}`, async (t) => {
  const sim = await startSim({ host: '127.0.0.1', port: 0, tunnels: 1 });
  t.after(() => sim.stop());
  const key = `tunnel:127.0.0.1:${sim.port}`;
  const geraet = { name: 'Test', control: { ip: '127.0.0.1', port: sim.port }, families: [{ id: 2, version: 1 }, { id: 4, version: 1 }], found: [], via: [], tunnelling: { slots: [] } };
  const monitor = { state: () => ({ active: key, result: { devices: [geraet], interfaces: [] }, monitors: {}, projects: {} }), needUsb() {} };
  const hub = createBusHub({ timing: { settleMs: 0, disconnectMs: 300 } });
  const bus = createBus({ monitor, hub });
  if (mitMonitor) await bus.start();
  const lease = await bus.acquire({ key });
  t.after(async () => { lease.release(); bus.close?.(); await hub.settled(); });
  const alt = bus.link();
  const alteAdresse = alt.ia;
  const neueAdresse = alteAdresse + 7;
  sim.tunnelIas.splice(0, 1, neueAdresse);
  assert.equal(bus.link().ia, alteAdresse);
  const verloren = new Promise((ok) => { alt.listen(() => {}, ok); });
  bus.renew();
  assert.equal((await verloren).code, 'closed');
  // Wie beim Laden (whileLost in program.js): anstoßen und erneut fragen, bis der neue Tunnel steht
  let neu = null;
  for (const ende = Date.now() + 5000; !neu && Date.now() < ende;) {
    bus.reconcile();
    await new Promise((ok) => { setTimeout(ok, 20); });
    neu = await openToolLink(bus).catch(() => null);
  }
  assert.equal(neu?.link.ia, neueAdresse);
  assert.equal(sim.channels().length, 1);
  assert.equal(bus.status().running, mitMonitor);
  assert.equal(bus.status().reconnect ?? null, null);
});
