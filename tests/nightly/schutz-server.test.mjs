// Der Schutz im laufenden Server: Stand über eine Route, Schalten nur im selben Prozess, der Text in keinem Speicher, und nie zugleich mit anderer Arbeit am Bus.
// Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1, das Modul spielt der Test.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildGroupCemi, CEMI, parseCemi } from '../../src/shared/core/cemi.js';
import { createConnectionOf } from '../../src/editor/server/guard/index.js';
import { isGuardPassword } from '../../src/editor/server/guard/known.js';
import { lockedRefs } from '../../src/editor/server/claude/secrets.js';
import { ADRESSE, PASSWORT as ANMELDUNG, starteAnlage } from './claude-anlage.mjs';
import { KO, mitSchutz, MODUL, P, PASSWORT } from './schutz-produkt.mjs';

const IA = (14 << 12) | (1 << 8) | 5;
const NUMMER = { ein: (5 << 11) | (5 << 8), text: ((5 << 11) | (5 << 8)) + 3, status: ((5 << 11) | (5 << 8)) + 10, licht: ((5 << 11) | (5 << 8)) + 20 };
const HEX = Buffer.from(PASSWORT).toString('hex');
let x; let L; let prj; let guard; let an; let stumm; let gesendet = []; const ga = {};

const vomModul = (dst, data, service = 'write') => x.router.send(buildGroupCemi({ code: CEMI.L_DATA_REQ, src: IA, dst, service, data, small: true }), IA);
const http = async (method, pfad, body) => {
  const r = await fetch(`http://127.0.0.1:${x.port}/editor/api/${pfad}`, { method, headers: { Authorization: `Bearer ${ANMELDUNG}`, 'X-OpenKNX-Window': 'fenster-1', 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const stand = async () => { const { body } = await http('GET', `guard/${prj}`); return [body.state, body.reason]; };
const bis = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 20); }); } assert.fail('kam nicht'); };
const nurJetzt = async (ziel, name, wert, tu) => { const vorher = ziel[name]; ziel[name] = wert; try { return await tu(); } finally { ziel[name] = vorher; } };

before(async () => {
  x = await starteAnlage({ produktDatei: mitSchutz(), timing: { guard: { readMs: 300, switchMs: 500 } }, extra: { guardKnown: [MODUL] } });
  ({ L, prj } = x);
  const { projects } = x;
  const haupt = projects.addGroupAddress(prj, { parent: null, name: 'Haus', address: 5 });
  const mitte = projects.addGroupAddress(prj, { parent: haupt.id, name: 'Modus', address: 5 });
  // Namen und Datentypen klingen mit Absicht harmlos: Gesperrt sein muss es trotzdem
  for (const [k, address, dpt] of [['ein', 0, 'DPST-1-1'], ['text', 3, 'DPST-16-0'], ['status', 10, 'DPST-1-11'], ['licht', 20, 'DPST-1-1']]) {
    ga[k] = projects.addGroupAddress(prj, { parent: mitte.id, name: k, address }).id;
    projects.updateGroupAddress(prj, ga[k], { dpt });
  }
  projects.putDeviceState(prj, x.dev, { values: { [P.passwort]: PASSWORT } });
  for (const k of ['ein', 'text', 'status']) projects.linkDevice(prj, x.dev, { com: KO[k], gas: [ga[k]] });
  projects.setLoaded(prj, x.dev, { set: ['address', 'application', 'parameters', 'groups', 'config'] });
  await x.app('PATCH', 'settings', { telegramLog: true });
  guard = L.guard;
  x.bus.observe((cemi) => {
    const t = parseCemi(cemi);
    if (!t?.group || t.src === IA || t.dst < NUMMER.ein || t.dst > NUMMER.licht) return;
    gesendet.push([Object.keys(NUMMER).find((k) => NUMMER[k] === t.dst), t.service]);
    if (stumm) return;
    if (t.dst === NUMMER.ein) an = true;
    if (t.dst === NUMMER.text) { if (Buffer.from(t.data).toString() !== PASSWORT) return; an = false; }
    setTimeout(() => vomModul(NUMMER.status, [Number(an)], t.service === 'read' ? 'response' : 'write'), 5);
  });
});
beforeEach(() => { gesendet = []; an = true; stumm = false; });
after(() => x?.ende());

test('ohne feste Verbindung wird nichts gesendet', async () => {
  assert.deepEqual(await stand(), ['unclear', 'notRead']);
  const r = await http('POST', `guard/${prj}/read`);
  assert.deepEqual([r.body.state, r.body.result], ['unclear', { ok: false, reason: 'noConnection' }]);
  assert.deepEqual(gesendet, []);
});

test('lesen und schalten: Der Stand kommt vom Modul, jede Änderung als Ereignis', async () => {
  await x.app('PUT', `diagnostics/projects/${prj}/connection`, { key: x.verbindung });
  const ereignisse = [];
  await nurJetzt(L.events, 'send', (type, data) => ereignisse.push([type, data]), async () => {
    const r = await http('POST', `guard/${prj}/read`);
    assert.deepEqual([r.status, r.body.state, r.body.result, r.body.module.address], [200, 'on', { ok: true }, ADRESSE], JSON.stringify(r.body));
    assert.deepEqual(await guard.set(prj, 'off'), { ok: true });
    assert.deepEqual(await stand(), ['off', null]);
    assert.deepEqual(await guard.set(prj, 'on'), { ok: true });
    assert.deepEqual(await stand(), ['on', null]);
  });
  assert.deepEqual(gesendet, [['status', 'read'], ['text', 'write'], ['ein', 'write']]);
  assert.ok(ereignisse.filter(([type]) => type === 'guard').length >= 3);
  assert.ok(ereignisse.filter(([type]) => type === 'guard').every(([, d]) => JSON.stringify(d) === JSON.stringify({ prj })), 'das Ereignis sagt nur, wo sich etwas tat');
});

test('schalten geht über keine Adresse des Servers', async () => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) for (const rest of ['', '/off', '/on', '/set', '/cancel']) {
    const r = await http(method, `guard/${prj}${rest}`, { action: 'off' });
    assert.ok(r.status >= 400, `${method} ${rest}: ${r.status}`);
  }
  assert.deepEqual(gesendet, []);
  assert.equal((await http('GET', 'guard/gibtesnicht')).status, 404);
});

test('der Text steht in keinem Speicher und keiner Antwort, auch wenn ein anderes Gerät ihn sendet', async () => {
  await L.bus.start({ project: prj });
  await bis(() => L.bus.holds());
  assert.deepEqual(await guard.set(prj, 'off'), { ok: true });
  stumm = true; // sonst meldete das Modul danach noch einmal „aus“
  x.router.send(buildGroupCemi({ code: CEMI.L_DATA_REQ, src: 0x1e07, dst: NUMMER.text, service: 'write', data: [...Buffer.from(PASSWORT)] }), 0x1e07);
  vomModul(NUMMER.status, [1]);
  await bis(async () => (await stand())[0] === 'on'); // so lange, bis alles davor auch durch ist: Der Gruppenmonitor hört den Stand mit
  await L.telegramLog.flush();
  const mitschnitt = JSON.stringify(L.bus.telegrams(0));
  assert.ok(mitschnitt.includes(Buffer.alloc(14).toString('hex')) || mitschnitt.includes(Array(14).fill(0).join(',')), `das Telegramm selbst ist da, nur ohne Text: ${mitschnitt.slice(0, 600)}`);
  const speicher = [mitschnitt, JSON.stringify(L.toolLanes.all().map((b) => b.telegrams(0)))];
  for (const pfad of [`guard/${prj}`, 'diagnostics/telegram-log/actions']) speicher.push(JSON.stringify((await http('GET', pfad)).body));
  const dateien = [];
  (function lies(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) lies(f); else if (/log|txt/i.test(e.name)) dateien.push(fs.readFileSync(f, 'latin1')); } })(x.ordner);
  assert.ok(dateien.some((d) => d.includes('guard-off')), 'das Protokoll läuft mit');
  for (const s of [...speicher, ...dateien]) for (const verboten of [PASSWORT, HEX, HEX.toUpperCase(), HEX.match(/../g).join(' '), HEX.toUpperCase().match(/../g).join(' '), [...Buffer.from(PASSWORT)].join(',')]) assert.equal(s.includes(verboten), false, `gefunden: ${s.slice(Math.max(0, s.indexOf(verboten) - 200), s.indexOf(verboten))}`);
});

test('nie zugleich mit anderer Arbeit am Bus', async () => {
  for (const name of ['program', 'programQueue', 'online', 'device', 'lineScan', 'progModeSearch', 'groupSend']) {
    await nurJetzt(L[name], 'busy', () => true, async () => assert.deepEqual(await guard.set(prj, 'on'), { ok: false, reason: 'busy' }, name));
  }
  await nurJetzt(L.testRuns, 'runningProjects', () => [prj], async () => assert.deepEqual(await guard.set(prj, 'on'), { ok: false, reason: 'busy' }, 'Testlauf'));
  assert.deepEqual(gesendet, []);
  // Auch nicht, während ein KI-Programm am Bus liest
  await x.recht({ right: 'lesen', bus: 'programmieren' });
  await x.recht({ extra: { name: 'werte', on: true } });
  const { freigabe } = await x.gut('werteLesen', { gruppenadressen: [ga.licht] });
  const lesen = x.gut('werteLesen', { gruppenadressen: [ga.licht], freigabe });
  await bis(() => gesendet.length);
  assert.deepEqual(await guard.set(prj, 'on'), { ok: false, reason: 'busy' }, 'MCP');
  await lesen; // wartet, bis keine Antwort mehr kommt
  assert.deepEqual(guard.check(prj, 'on'), { ok: true });
  gesendet = [];
  stumm = true;
  const laeuft = guard.set(prj, 'on');
  assert.equal(guard.busy(), true);
  assert.throws(() => L.program.start({ kind: 'restart', project: prj, items: [{ id: x.dev, address: ADRESSE }] }), { code: 'busy' });
  await x.recht({ right: 'lesen', bus: 'auslesen' });
  await x.abgelehnt('busBelegt', 'geraetAuslesen', { adresse: ADRESSE });
  assert.equal(x.projects.prepareVeto(prj), true);
  guard.cancel(prj);
  await laeuft;
  assert.equal(guard.busy(), false);
});

test('über MCP ist jede Adresse des Schutzes tabu, der Rest nicht', async () => {
  await x.recht({ right: 'lesen', bus: 'programmieren' });
  for (const name of ['senden', 'werte']) await x.recht({ extra: { name, on: true } });
  await x.abgelehnt('gesperrterWert', 'werteLesen', { gruppenadressen: [ga.text] });
  await x.gut('werteLesen', { gruppenadressen: [ga.status] });
  for (const [k, wert] of [['ein', true], ['status', false], ['text', 'x']]) await x.abgelehnt('nurImFenster', 'telegrammSenden', { gruppenadresse: ga[k], wert });
  await x.gut('telegrammSenden', { gruppenadresse: ga.licht, wert: true });
  // Auch nicht auf dem Umweg, die Verknüpfung erst zu lösen: Im Gerät gilt sie weiter. Die Adresse ist frisch, damit sie noch keine Prüfung gesehen hat
  await x.recht({ right: 'aendern', bus: 'programmieren' });
  const mitte = x.projects.addGroupAddress(prj, { parent: x.projects.addGroupAddress(prj, { parent: null, name: 'Frisch', address: 6 }).id, name: 'Frisch', address: 0 });
  const frisch = x.projects.addGroupAddress(prj, { parent: mitte.id, name: 'frisch', address: 1 }).id;
  x.projects.updateGroupAddress(prj, frisch, { dpt: 'DPST-1-1' });
  x.projects.linkDevice(prj, x.dev, { com: KO.ein, gas: [ga.ein, frisch] });
  await x.gut('verknuepfungLoesen', { geraet: x.dev, ko: KO.ein, gruppenadresse: frisch });
  try { await x.abgelehnt('nurImFenster', 'telegrammSenden', { gruppenadresse: frisch, wert: true }); } finally { x.projects.linkDevice(prj, x.dev, { com: KO.ein, gas: [ga.ein] }); x.projects.setLoaded(prj, x.dev, { set: ['groups'] }); }
  assert.deepEqual(gesendet, []);
});

test('über MCP: Ist der Schutz an, sagt es das Vorbereiten, und verweist auf das Fenster', async () => {
  await x.recht({ right: 'lesen', bus: 'programmieren' });
  await x.recht({ extra: { name: 'neustart', on: true } });
  for (const [soll, da] of [['on', true], ['off', false]]) {
    an = soll === 'on';
    await guard.read(prj);
    assert.equal((await stand())[0], soll);
    for (const r of [await x.gut('programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' }), await x.gut('geraetNeustarten', { adresse: ADRESSE })]) assert.equal(/nur der Nutzer im Fenster/.test(r.schutz ?? ''), da, JSON.stringify(r));
  }
});

test('über MCP bleibt das Passwort des echten Moduls gesperrt, gleich wie sein Feld heißt', () => {
  const app = 'M-0083_A-0050-10-44AC';
  const model = { params: { [`${app}_P-25_R-25`]: { name: 'Befehl', text: 'Befehl', type: 't' }, [`${app}_P-26_R-26`]: { name: 'Farbe', text: 'Farbe', type: 't' } }, types: { t: { kind: 'text' } }, dynamic: [] };
  assert.deepEqual([...lockedRefs(model)], [`${app}_P-25_R-25`]);
  assert.equal(isGuardPassword('M-00831_A-0050-10-44AC_P-25_R-25'), false);
});

test('andere Verbindung oder gesperrtes Projekt: Der alte Stand gilt nicht mehr', async () => {
  await http('POST', `guard/${prj}/read`);
  assert.deepEqual(await stand(), ['on', null]);
  const ereignisse = [];
  await nurJetzt(L.events, 'send', (type) => ereignisse.push(type), () => x.app('PUT', `diagnostics/projects/${prj}/connection`, { key: null }));
  assert.ok(ereignisse.includes('guard'));
  await x.app('PUT', `diagnostics/projects/${prj}/connection`, { key: x.verbindung });
  assert.deepEqual(await stand(), ['unclear', 'notRead']);
  await http('POST', `guard/${prj}/read`);
  L.projectConnections.forget(prj);
  assert.deepEqual(await stand(), ['unclear', 'notRead']);
});

test('ein gesperrtes Projekt hat keinen Schutz, statt einen Fehler zu melden, der wie eine tote Verbindung aussieht', async () => {
  const zu = x.projects.createProject({ name: 'Zu' }).id;
  await x.projects.setPassword(zu, { newPassword: 'Erfunden-123!' });
  await x.projects.lockProject(zu);
  assert.equal(x.projects.lockState(zu).locked, true);
  const r = await http('GET', `guard/${zu}`);
  assert.deepEqual([r.status, r.body], [200, { module: null }]);
  assert.equal((await http('GET', 'guard/gibtesnicht')).status, 404);
});

test('nur eine erreichbare, für das Projekt feste Verbindung zählt', () => {
  const key = 'tunnel:127.0.0.1:1';
  const devices = [{ name: 'T', control: { ip: '127.0.0.1', port: 1 }, families: [{ id: 4, version: 1 }], found: [], via: [], tunnelling: { slots: [] } }];
  const von = (own, fixed = key) => createConnectionOf({ monitor: { state: () => ({ result: { devices, interfaces: [] }, projects: { p: own } }) }, fixedOf: () => fixed })('p');
  assert.equal(von({ active: key, chosen: key }), key);
  assert.equal(von({ active: key }), key);
  assert.deepEqual([von({ active: key }, null), von({ active: key, chosen: key, unreachable: true }), von({ active: 'tunnel:127.0.0.1:2', chosen: 'tunnel:127.0.0.1:2' }), von(undefined)], [null, null, null, null]);
});

test('beim Beenden hört ein laufender Auftrag auf, danach beginnt keiner mehr', async () => {
  await x.app('PUT', `diagnostics/projects/${prj}/connection`, { key: x.verbindung });
  stumm = true;
  const laeuft = guard.read(prj);
  await guard.close();
  assert.deepEqual(await laeuft, { ok: false, reason: 'cancelled' });
  assert.deepEqual(await guard.read(prj), { ok: false, reason: 'cancelled' });
});
