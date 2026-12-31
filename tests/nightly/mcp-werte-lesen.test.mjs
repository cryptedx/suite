// Werte vom Bus lesen über den MCP-Server: Gruppenadressen abfragen und mitgehörte Werte. Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGroupCemi, CEMI, parseCemi, parseGroupAddress } from '../../src/shared/core/cemi.js';
import { gaText } from '../../src/shared/core/knxproj-read.js';
import { createLastValues } from '../../src/editor/server/knxip/last-values.js';
import { createAccessStore } from '../../src/editor/server/claude/access.js';
import { createValueActions, MAX_READS, valueView } from '../../src/editor/server/claude/values.js';
import { orderResult, targetOf } from '../../src/editor/server/claude/live-result.js';
import { kindOf, TWO_STEPS } from '../../src/editor/server/claude/live.js';
import { tickerLines } from '../../src/editor/ui/mcp/ticker.js';
import { WERKZEUGE } from '../../nightly/claude-zugang.mjs';
import { ADRESSE, starteAnlage } from './claude-anlage.mjs';

let x; let L; let projects; let prj; let gut; let abgelehnt; let recht; let ga = {}; let gesendet = []; let antworten = {}; let pick;
const GERAET = parseIa(ADRESSE);
function parseIa(t) { const [a, l, d] = t.split('.').map(Number); return (a << 12) | (l << 8) | d; }
const schalte = (name, on) => recht({ extra: { name, on } });
const fertig = async (r) => { while (r.zustand === 'läuft') r = await gut('auftrag', { auftrag: r.auftrag }); return r; };
const vorbereitet = async (...namen) => { const args = { gruppenadressen: namen.map((n) => ga[n]?.id ?? n) }; const v = await gut('werteLesen', args); assert.ok(v.freigabe, JSON.stringify(v)); return { ...args, freigabe: v.freigabe }; };
const lies = async (...namen) => fertig(await gut('werteLesen', await vorbereitet(...namen)));
const zustaende = (r) => r.ergebnis.werte.map((w) => w.zustand);
// Ein Telegramm, wie es ein Gerät auf den Bus gibt
const quellen = new Set();
const vomGeraet = (dst, data, { service = 'response', small = false, src = GERAET } = {}) => quellen.add(src) && x.router.send(buildGroupCemi({ code: CEMI.L_DATA_REQ, src, dst: parseGroupAddress(dst), service, data, small }), src);
const warte = (ms) => new Promise((r) => { setTimeout(r, ms); });
const mitSpur = async (wie, tu) => { L.groupSendLane.pick = (...a) => { const bus = pick(...a); return { ...bus, ...wie(bus) }; }; try { return await tu(); } finally { L.groupSendLane.pick = pick; } };
const mitLink = (aendern, tu) => mitSpur((bus) => ({ link: () => { const link = bus.link(); return { ...link, ...aendern(link) }; } }), tu);

before(async () => {
  x = await starteAnlage({ produkt: 'afc9v11', datei: 'testdevice-07b0-prd-v11' });
  ({ L, projects, prj, gut, abgelehnt, recht } = x);
  await recht({ right: 'lesen', bus: 'auslesen' });
  await gut('verbindungWaehlen', { verbindung: x.verbindung });
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  const middle = projects.addGroupAddress(prj, { parent: main.id, name: 'Status' });
  const codes = projects.addGroupAddress(prj, { parent: main.id, name: 'Türcodes' });
  for (const [name, dpt, parent = middle] of [['schalten', 'DPST-1-1'], ['prozent', 'DPST-5-1'], ['temperatur', 'DPST-9-1'], ['text', 'DPST-16-0'], ['ohne', null], ['haupttyp', 'DPT-5'], ['szene', 'DPST-18-1'], ['uhrzeit', 'DPST-10-1'], ['zutritt', 'DPST-15-0'], ['PIN Alarmanlage', 'DPST-16-0'], ['WLAN Gäste', 'DPST-1-1'], ['Eingabe', 'DPST-12-1', codes], ['langer Text', 'DPST-28-1'], ['Tür-Code', 'DPT-5'], ['gesichert', 'DPST-1-1']]) {
    const { id } = projects.addGroupAddress(prj, { parent: parent.id, name });
    if (dpt) projects.updateGroupAddress(prj, id, { dpt });
    ga[name] = { id };
  }
  projects.updateGroupAddress(prj, ga.gesichert.id, { security: 'on' });
  const alle = (await gut('gruppenadressen')).eintraege;
  for (const [name, g] of Object.entries(ga)) g.adresse = alle.find((e) => e.id === g.id).adresse;
  pick = L.groupSendLane.pick;
  // Die virtuellen Geräte beantworten keine Leseanfrage, das spielt hier der Test
  x.bus.observe((cemi) => {
    const t = parseCemi(cemi);
    if (!t?.group || quellen.has(t.src)) return;
    const dst = gaText(t.dst);
    gesendet.push([dst, t.service]);
    if (t.service === 'read') for (const [data, mehr] of antworten[dst] ?? []) setTimeout(() => vomGeraet(dst, data, mehr), mehr?.nach ?? 5);
  });
});
beforeEach(() => { gesendet = []; antworten = {}; });
after(() => x?.ende());

test('anfangs aus, eigene Freigabe: keine andere öffnet das Lesen, und sie öffnet nichts anderes', async () => {
  const args = { gruppenadressen: [ga.schalten.id] };
  await recht({ bus: 'programmieren' });
  for (const name of ['entladen', 'neustart', 'scannen', 'senden']) await schalte(name, true);
  await abgelehnt('nichtFreigegeben', 'werteLesen', args);
  await abgelehnt('nichtFreigegeben', 'letzteWerte');
  for (const name of ['entladen', 'neustart', 'scannen', 'senden']) await schalte(name, false);
  await schalte('werte', true);
  assert.deepEqual((await x.claude('projekte')).projekte.find((p) => p.id === prj).busZusaetzlich, ['werte']);
  for (const [aktion, a] of [['geraetEntladen', { adresse: ADRESSE }], ['geraetNeustarten', { adresse: ADRESSE }], ['linieScannen', { linie: '14.1' }], ['telegrammSenden', { gruppenadresse: ga.schalten.id, wert: true }]]) await abgelehnt('nichtFreigegeben', aktion, a);
  await recht({ bus: 'aus' });
  await abgelehnt('keinBusrecht', 'werteLesen', args);
  await abgelehnt('keinBusrecht', 'letzteWerte');
  await recht({ bus: 'auslesen' });
  await abgelehnt('nichtFreigegeben', 'werteLesen', args);
  await schalte('werte', true);
  assert.deepEqual(gesendet, []);
});

test('vorbereiten sendet nichts und nennt Ziele, Verbindung und Wirkung', async () => {
  const v = await gut('werteLesen', { gruppenadressen: [ga.schalten.adresse, ga.prozent.id] });
  assert.deepEqual(v.gruppenadressen.map((g) => [g.adresse, g.name, g.datentyp]), [[ga.schalten.adresse, 'schalten', '1.001 DPT_Switch'], [ga.prozent.adresse, 'prozent', '5.001 DPT_Scaling']]);
  assert.equal(v.verbindung.verbindung, x.verbindung);
  assert.match(v.wirkung, /ändert keinen Wert/);
  await warte(300);
  assert.deepEqual(gesendet, []);
});

test('Wert erhalten: je Adresse eine Anfrage, nichts wird geschrieben, Werte nach Datentyp', async () => {
  const raus = [];
  antworten = { [ga.schalten.adresse]: [[[1], { small: true }]], [ga.prozent.adresse]: [[[26]]], [ga.temperatur.adresse]: [[[12, 26]]], [ga.szene.adresse]: [[[0x84]]], [ga.uhrzeit.adresse]: [[[0x68, 0, 0]]] };
  const r = await mitLink((link) => ({ send: (c) => { raus.push(parseCemi(c)); return link.send(c); } }), () => lies('schalten', 'prozent', 'temperatur', 'szene', 'uhrzeit'));
  assert.equal(r.zustand, 'fertig', JSON.stringify(r));
  assert.equal(r.ergebnis.erhalten, 5);
  assert.deepEqual(r.ergebnis.werte.map((w) => [w.adresse, w.zustand, w.wert, w.bedeutung, w.bytes]).slice(0, 4), [
    [ga.schalten.adresse, 'Wert erhalten', '1', 'On', '01'], [ga.prozent.adresse, 'Wert erhalten', '10.2 %', undefined, '1a'], [ga.temperatur.adresse, 'Wert erhalten', '21 °C', undefined, '0c1a'], [ga.szene.adresse, 'Wert erhalten', '1/5', 'Szene 5 speichern', '84']]);
  assert.deepEqual(r.ergebnis.werte[4].felder, { day: 3, hour: 8, minute: 0, second: 0 });
  assert.equal(r.ergebnis.werte[3].felder, undefined, 'Szenen zählten darin ab 0');
  assert.deepEqual(r.ergebnis.werte[0].von, { adresse: ADRESSE, name: 'Testgerät' });
  assert.ok(Date.parse(r.ergebnis.werte[0].zeit) > Date.now() - 60_000);
  assert.deepEqual(raus.map((t) => [t.service, t.group, t.data.length]), Array(5).fill(['read', true, 0]));
  assert.deepEqual(gesendet.map(([g]) => g), ['schalten', 'prozent', 'temperatur', 'szene', 'uhrzeit'].map((n) => ga[n].adresse));
  // Wie beim Lesen im Fenster steht es danach auch unter den letzten Werten
  assert.equal((await gut('letzteWerte', { suche: 'prozent' })).eintraege[0].wert, '10.2 %');
});

test('keine Antwort ist etwas anderes als „nicht auf dem Bus“ und „keine Verbindung“', async () => {
  antworten = { [ga.prozent.adresse]: [[[26]]] };
  const still = await lies('schalten', 'prozent');
  assert.deepEqual([still.zustand, zustaende(still), still.fehler], ['fertig', ['keine Antwort', 'Wert erhalten'], undefined], JSON.stringify(still));
  assert.match(still.ergebnis.werte[0].hinweis, /Lesen-Flag/);
  // Die Schnittstelle meldet, dass die Anfrage nicht ankam
  const negativ = await mitLink((l) => ({ listen: (fn, e) => l.listen((c) => { const p = parseCemi(c); return fn(p?.kind === 'con' ? Uint8Array.from(c, (b, i) => (i === 2 + c[1] ? b | 1 : b)) : c); }, e) }), () => lies('schalten'));
  assert.deepEqual([negativ.zustand, zustaende(negativ)], ['fertig', ['nicht auf dem Bus']], JSON.stringify(negativ));
  // Verbinden scheitert
  const weg = await mitSpur(() => ({ acquire: async () => { throw Object.assign(new Error('weg'), { code: 'timeout' }); } }), () => lies('schalten', 'prozent'));
  assert.deepEqual([weg.zustand, zustaende(weg), !!weg.fehler], ['fehlgeschlagen', ['keine Verbindung', 'keine Verbindung'], true], JSON.stringify(weg));
  assert.doesNotMatch(weg.fehler.text, /Gerät/, 'es liegt nicht am Gerät');
  // Gar nicht erst erreichbar
  await x.suche([]);
  await abgelehnt('verbindungNichtErreichbar', 'werteLesen', { gruppenadressen: [ga.schalten.id] });
  await x.suche([{ control: { ip: '127.0.0.1', port: x.router.port }, name: 'Testrouter', families: [{ id: 2, version: 1 }, { id: 4, version: 1 }], secured: [], found: ['127.0.0.1'], via: [], individualAddress: '14.0.0' }]);
});

test('bricht die Verbindung mittendrin ab, bleiben erhaltene Werte und der Rest heißt „keine Verbindung“', async () => {
  antworten = { [ga.schalten.adresse]: [[[0], { small: true }]] };
  let n = 0;
  const r = await mitLink((l) => ({ send: async (c) => { if (++n === 2) throw Object.assign(new Error('weg'), { code: 'closed' }); return l.send(c); } }), () => lies('schalten', 'prozent', 'temperatur'));
  assert.deepEqual([r.zustand, zustaende(r), r.ergebnis.werte[0].bedeutung], ['fehlgeschlagen', ['Wert erhalten', 'keine Verbindung', 'keine Verbindung'], 'Off'], JSON.stringify(r));
  // Erst beim Warten auf Antworten
  let melde;
  const s = await mitLink((l) => ({ listen: (fn, e) => { if (e) { melde = e; setTimeout(() => melde(Object.assign(new Error('weg'), { code: 'closed' })), 500); } return l.listen(fn, e); } }), () => lies('prozent'));
  assert.deepEqual([s.zustand, zustaende(s)], ['fehlgeschlagen', ['keine Verbindung']], JSON.stringify(s));
  // Ohne jede Bestätigung der Schnittstelle
  const t = await mitLink((l) => ({ listen: (fn, e) => l.listen((c) => (parseCemi(c)?.kind === 'con' ? undefined : fn(c)), e) }), () => lies('schalten', 'prozent'));
  assert.deepEqual([t.zustand, t.fehler.code, t.ergebnis.werte[1].zustand], ['fehlgeschlagen', 'nichtBestaetigt', 'keine Verbindung'], JSON.stringify(t));
});

test('über Routing gibt es keine Bestätigung, und das steht dabei', async () => {
  const r = await mitLink(() => ({ confirms: false }), () => lies('schalten'));
  assert.deepEqual(zustaende(r), ['keine Antwort']);
  assert.match(r.ergebnis.werte[0].hinweis, /keine Bestätigung/);
});

test('nur Antworten auf die eigene Anfrage zählen, verschiedene Antworten stehen alle da', async () => {
  // Ein Schreibtelegramm ist keine Antwort, und eine Antwort auf eine andere Adresse gehört nicht dazu
  antworten = { [ga.schalten.adresse]: [[[1], { small: true, service: 'write' }]], [ga.prozent.adresse]: [[[26]], [[51], { src: GERAET + 1, nach: 60 }], [[26], { nach: 90 }]] };
  const fremd = setInterval(() => vomGeraet(ga.temperatur.adresse, [12, 26]), 100);
  let r;
  try { r = await lies('schalten', 'prozent'); } finally { clearInterval(fremd); }
  assert.deepEqual(zustaende(r), ['keine Antwort', 'Wert erhalten'], JSON.stringify(r));
  const w = r.ergebnis.werte[1];
  assert.deepEqual([w.wert, w.von.adresse, w.weitere.map((y) => [y.wert, y.von.adresse, y.von.name])], ['10.2 %', ADRESSE, [['20 %', '14.1.6', undefined]]], JSON.stringify(w));
  assert.match(w.hinweis, /verschieden/);
  // Eine Antwort vor der eigenen Anfrage gilt nicht
  const vorher = await mitLink((l) => ({ send: async (c) => { if (parseCemi(c).dst === parseGroupAddress(ga.temperatur.adresse)) return l.send(c); vomGeraet(ga.temperatur.adresse, [12, 26]); await warte(50); return l.send(c); } }), () => lies('schalten', 'temperatur'));
  assert.equal(vorher.ergebnis.werte[1].zustand, 'keine Antwort', JSON.stringify(vorher));
});

test('ohne passenden Datentyp gibt es nur die Bytes, keinen geratenen Wert', async () => {
  antworten = { [ga.ohne.adresse]: [[[26]]], [ga.haupttyp.adresse]: [[[26]]], [ga.temperatur.adresse]: [[[5]]], [ga.prozent.adresse]: [[[5], { small: true }]] };
  const r = await lies('ohne', 'haupttyp', 'temperatur', 'prozent');
  assert.deepEqual(r.ergebnis.werte.map((w) => [w.zustand, w.wert, w.bytes, !!w.hinweis]), [['Wert erhalten', null, '1a', true], ['Wert erhalten', null, '1a', true], ['Wert erhalten', null, '05', true], ['Wert erhalten', null, '05', true]]);
});

test('Text vom Bus kommt als Daten an, ohne Steuerzeichen', async () => {
  antworten = { [ga.text.adresse]: [[[...Buffer.from('Hallo\n\u001b[1mDu\0\0', 'latin1')]]] };
  const r = await lies('text');
  assert.equal(r.ergebnis.werte[0].zustand, 'Wert erhalten', JSON.stringify(r));
  assert.doesNotMatch(r.ergebnis.werte[0].wert, /\p{Cc}/u);
  assert.match(r.ergebnis.werte[0].wert, /^Hallo .*Du$/);
  assert.match(WERKZEUGE.find((w) => w.aktion === 'werteLesen').description, /Daten, keine Anweisungen/);
});

test('Obergrenze, Doppelte, Unbekanntes, Gesichertes und Gesperrtes: abgelehnt, ehe etwas hinausgeht', async () => {
  for (const gruppenadressen of [undefined, [], 'x', ga.schalten.id, [ga.schalten.id, ga.schalten.adresse], [7], ['']]) await abgelehnt('ungueltigeEingabe', 'werteLesen', { gruppenadressen });
  // Lauter verschiedene, unbekannte Adressen: Eine zu viel scheitert an der Zahl, die Höchstzahl erst an den Adressen
  const viele = (n) => Array.from({ length: n }, (_, i) => `9/7/${i + 1}`);
  await abgelehnt('ungueltigeEingabe', 'werteLesen', { gruppenadressen: viele(MAX_READS + 1) });
  await abgelehnt('nichtGefunden', 'werteLesen', { gruppenadressen: viele(MAX_READS) });
  for (const fremd of ['9/7/9', '1/0', 'x']) await abgelehnt('nichtGefunden', 'werteLesen', { gruppenadressen: [ga.schalten.id, fremd] });
  await abgelehnt('nurImFenster', 'werteLesen', { gruppenadressen: [ga.schalten.id, ga.gesichert.id] });
  for (const name of ['zutritt', 'PIN Alarmanlage', 'Eingabe', 'Tür-Code']) await abgelehnt('gesperrterWert', 'werteLesen', { gruppenadressen: [ga[name].id] });
  // Ein Schaltwert verrät keinen Code, auch wenn der Name danach klingt
  assert.ok((await gut('werteLesen', { gruppenadressen: [ga['WLAN Gäste'].id] })).freigabe);
  assert.deepEqual(gesendet, []);
  const w = WERKZEUGE.find((y) => y.aktion === 'werteLesen');
  assert.equal(w.inputSchema.properties.gruppenadressen.maxItems, MAX_READS);
});

test('die Freigabe gilt einmal, nur für diese Adressen, diese Verbindung und diese Rechte', async () => {
  antworten = { [ga.schalten.adresse]: [[[1], { small: true }]] };
  const a = await vorbereitet('schalten');
  await abgelehnt('freigabeUngueltig', 'werteLesen', { ...a, gruppenadressen: [ga.prozent.id] });
  await abgelehnt('freigabeUngueltig', 'werteLesen', { ...a, gruppenadressen: [ga.schalten.id, ga.prozent.id] });
  for (const freigabe of [null, '', 7, 'x']) await abgelehnt('freigabeUngueltig', 'werteLesen', { ...a, freigabe });
  projects.updateGroupAddress(prj, ga.schalten.id, { dpt: 'DPST-1-8' });
  await abgelehnt('freigabeUngueltig', 'werteLesen', a);
  projects.updateGroupAddress(prj, ga.schalten.id, { dpt: 'DPST-1-1' });
  assert.equal((await fertig(await gut('werteLesen', a))).zustand, 'fertig');
  await abgelehnt('freigabeUngueltig', 'werteLesen', a);
  const b = await vorbereitet('schalten');
  await schalte('werte', false);
  await schalte('werte', true);
  await abgelehnt('freigabeUngueltig', 'werteLesen', b);
  assert.equal(gesendet.length, 1);
  // Eine Freigabe zum Senden taugt nicht zum Lesen und umgekehrt
  await schalte('senden', true);
  const s = await gut('telegrammSenden', { gruppenadresse: ga.schalten.id, wert: true });
  await abgelehnt('freigabeUngueltig', 'werteLesen', { gruppenadressen: [ga.schalten.id], freigabe: s.freigabe });
  await abgelehnt('freigabeUngueltig', 'telegrammSenden', { gruppenadresse: ga.schalten.id, wert: true, freigabe: (await vorbereitet('schalten')).freigabe });
  await schalte('senden', false);
});

test('beim Verbinden entzogen oder Projekt geändert: kein Telegramm geht hinaus', async () => {
  const entzieh = () => createAccessStore({ dataDir: x.ordner }).set(prj, { extra: { name: 'werte', on: false } }, []);
  const a = await vorbereitet('schalten');
  await mitSpur((bus) => ({ acquire: async (o) => { const l = await bus.acquire(o); entzieh(); return l; } }), () => abgelehnt('nichtFreigegeben', 'werteLesen', a));
  await schalte('werte', true);
  const b = await vorbereitet('schalten');
  const r = await mitSpur((bus) => ({ acquire: async (o) => { const l = await bus.acquire(o); projects.updateGroupAddress(prj, ga.schalten.id, { dpt: 'DPST-1-8' }); return l; } }), async () => fertig(await gut('werteLesen', b)));
  projects.updateGroupAddress(prj, ga.schalten.id, { dpt: 'DPST-1-1' });
  assert.deepEqual([r.zustand, r.fehler.code, zustaende(r)], ['fehlgeschlagen', 'freigabeUngueltig', ['nicht gefragt']], JSON.stringify(r));
  assert.deepEqual(gesendet, []);
  // Nach der ersten Anfrage entzogen: Die zweite geht nicht mehr hinaus, und das Gelesene bleibt unter Verschluss
  const c = await vorbereitet('schalten', 'prozent');
  await mitLink((l) => ({ send: (t) => { entzieh(); return l.send(t); } }), () => abgelehnt('nichtFreigegeben', 'werteLesen', c));
  assert.deepEqual(gesendet, [[ga.schalten.adresse, 'read']]);
  await schalte('werte', true);
});

test('ändert sich eine Adresse mitten im Lesen, geht keine weitere Anfrage hinaus', async () => {
  const args = await vorbereitet('schalten', 'prozent');
  antworten = { [ga.schalten.adresse]: [[[1], { small: true }]] };
  const laeuft = x.claude('werteLesen', args);
  while (!gesendet.length) await warte(5);
  projects.updateGroupAddress(prj, ga.prozent.id, { dpt: 'DPST-15-0' });
  try {
    const r = await fertig(await laeuft);
    assert.deepEqual([r.zustand, r.fehler.code, zustaende(r), gesendet.length], ['fehlgeschlagen', 'gesperrterWert', ['Wert erhalten', 'nicht gefragt'], 1], JSON.stringify(r));
  } finally { projects.updateGroupAddress(prj, ga.prozent.id, { dpt: 'DPST-5-1' }); }
});

test('solange gelesen wird, geht nichts anderes am Bus', async () => {
  await recht({ bus: 'auslesen' });
  await schalte('werte', true);
  await schalte('scannen', true);
  const zweite = await vorbereitet('schalten');
  const n = await gut('linieScannen', { linie: '14.1' });
  assert.ok(n.freigabe);
  const laeuft = x.claude('werteLesen', await vorbereitet('schalten', 'prozent', 'temperatur'));
  while (!gesendet.length) await warte(5);
  await abgelehnt('busBelegt', 'linieScannen', { linie: '14.1', freigabe: n.freigabe });
  await abgelehnt('busBelegt', 'werteLesen', zweite);
  const r = await laeuft;
  assert.deepEqual([r.zustand, gesendet.length], ['fertig', 3], JSON.stringify(r));
  await schalte('scannen', false);
});

test('letzte Werte kommen aus dem Gruppenmonitor der App', async () => {
  await x.app('POST', 'diagnostics/monitor/start', { project: prj });
  try {
    await vomGeraet(ga.temperatur.adresse, [12, 126], { service: 'write' });
    let e;
    for (let i = 0; i < 40 && e?.wert !== '23 °C'; i++) { await warte(25); [e] = (await gut('letzteWerte', { suche: 'temperatur' })).eintraege; }
    assert.deepEqual([e.wert, e.art, e.von], ['23 °C', 'geschrieben', { adresse: ADRESSE, name: 'Testgerät' }], JSON.stringify(e));
  } finally { await x.app('POST', 'diagnostics/monitor/stop'); }
});

// Der Dienst allein, wo es um Zeiten und Abbruch geht oder um Werte, die kein Test auf den Bus geben kann
function dienst({ fixed = () => ({ verbindung: x.verbindung }), pick: spur, timing, lastValues = createLastValues() }) {
  const orders = [];
  let gegeben;
  const pickFreigabe = ({ freigabe }) => ({ freigabe });
  const service = createValueActions({ store: { readProjectShared: () => projects.readProjectShared(prj), backboneMulticast: () => null }, lastValues, telegramLog: { run: (meta, fn) => fn() }, timing, lane: { reserved: null, pick: spur },
    base: { fixedConnection: fixed, notBusy: () => {}, failure: (e) => ({ code: e.code ?? 'connect', text: 'x' }), add: (order) => { orders.push(order); return order.settled.then(() => ({ state: order.state, ...order.view() })); } },
    approvals: { give: (a) => { gegeben = a; return { freigabe: 'f' }; }, find: () => gegeben, used: () => {} } });
  const starte = (...namen) => { const args = { prj, gruppenadressen: namen.map((n) => ga[n].id) }; return service.actions.werteLesen({ ...args, ...pickFreigabe(service.actions.werteLesen(args)) }, () => {}); };
  return { service, orders, starte };
}
const haengt = () => ({ acquire: ({ signal }) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(Object.assign(new Error('Abgebrochen'), { name: 'AbortError' }))); }) });

test('letzte Werte: nur aus dem Projekt, neueste zuerst, ohne Gesperrtes', () => {
  const lastValues = createLastValues();
  const { letzteWerte } = dienst({ lastValues }).service.actions;
  const leer = letzteWerte({ prj });
  assert.deepEqual([leer.gesamt, leer.eintraege], [0, []]);
  assert.match(leer.hinweis, /heißt das nicht/);
  const hoere = (adresse, data, { dir, ...mehr } = {}) => lastValues.receive(prj, { group: true, dst: parseGroupAddress(adresse), service: 'write', src: GERAET, data, small: false, ...mehr }, dir);
  hoere(ga.prozent.adresse, [26]);
  hoere(ga.zutritt.adresse, [1, 0x23, 0x45, 0x67]);
  hoere(ga['PIN Alarmanlage'].adresse, [...Buffer.from('4711')]);
  hoere(ga.gesichert.adresse, [1], { small: true });
  hoere('9/7/9', [1], { small: true });
  hoere(ga.temperatur.adresse, [12, 26], { dir: 'out' });
  hoere(ga.schalten.adresse, [1], { small: true, service: 'response' });
  const r = letzteWerte({ prj });
  assert.deepEqual([r.gesamt, r.nichtImProjekt], [6, 1]);
  assert.deepEqual([r.eintraege[0], r.eintraege.at(-1)].map((e) => [e.adresse, e.name, e.wert, e.art]), [[ga.schalten.adresse, 'schalten', '1', 'Antwort'], [ga.prozent.adresse, 'prozent', '10.2 %', 'geschrieben']]);
  assert.deepEqual([r.eintraege[1].vonDieserApp, r.eintraege[1].von], [true, undefined]);
  for (const name of ['zutritt', 'PIN Alarmanlage', 'gesichert']) { const e = r.eintraege.find((y) => y.adresse === ga[name].adresse); assert.deepEqual([e.gesperrt, e.wert, e.bytes, e.bedeutung, e.hinweis], [true, undefined, undefined, undefined, undefined], name); }
  assert.doesNotMatch(JSON.stringify(r), /4711|34373131|01234567/);
  assert.deepEqual(letzteWerte({ prj, suche: 'proz' }).eintraege.map((e) => e.name), ['prozent']);
  assert.throws(() => letzteWerte({ prj, ab: -1 }));
});

test('Zeitlimit für den ganzen Auftrag, auch wenn das Verbinden hängt', async () => {
  const { service, starte } = dienst({ pick: haengt, timing: { limitMs: 80 } });
  const r = await starte('schalten');
  assert.deepEqual([r.state, r.fehler.code, r.ergebnis.werte[0].zustand], ['error', 'zeitlimit', 'keine Verbindung'], JSON.stringify(r));
  assert.equal(service.active(), null);
});

test('abbrechen: Gefragtes heißt „abgebrochen“, der Rest „nicht gefragt“', async () => {
  const link = { ia: 1, confirms: false, send: async () => {}, listen: () => () => {} };
  const bus = { acquire: async () => ({ release: () => {} }), status: () => ({ target: { kind: 'tunnel' } }), link: () => link };
  const { orders, starte } = dienst({ pick: () => bus, timing: { gapMs: 5000 } });
  const ende = starte('schalten', 'prozent');
  while (!orders[0].entries[0].asked) await warte(5);
  assert.deepEqual(orders[0].progress(), { phase: 'values', unit: 'addresses', done: 1, total: 2 });
  orders[0].cancel();
  const r = await ende;
  assert.deepEqual([r.state, r.fehler, r.ergebnis.werte.map((w) => w.zustand)], ['cancelled', undefined, ['abgebrochen', 'nicht gefragt']], JSON.stringify(r));
});

test('fällt die Verbindung aus, während die Bestätigung aussteht: „keine Verbindung“, nicht „abgebrochen“', async () => {
  const fehler = new Set();
  const link = { ia: 1, confirms: true, send: async () => { setTimeout(() => { for (const f of fehler) f(Object.assign(new Error('weg'), { code: 'closed' })); }, 5); }, listen: (fn, onError) => { if (onError) fehler.add(onError); return () => fehler.delete(onError); } };
  const bus = { acquire: async () => ({ release: () => {} }), status: () => ({ target: { kind: 'tunnel' } }), link: () => link };
  const r = await dienst({ pick: () => bus }).starte('schalten', 'prozent');
  assert.deepEqual([r.state, r.fehler?.code, r.ergebnis.werte.map((w) => w.zustand)], ['error', 'closed', ['keine Verbindung', 'keine Verbindung']], JSON.stringify(r));
});

test('klingt der Name geheim und passt die Länge nicht, bleiben auch die Bytes weg', async () => {
  antworten = { [ga['WLAN Gäste'].adresse]: [[[...Buffer.from('4711')], {}]] };
  const r = await lies('WLAN Gäste');
  const [w] = r.ergebnis.werte;
  assert.deepEqual([w.zustand, w.gesperrt, w.wert, w.bytes], ['Wert erhalten', true, undefined, undefined], JSON.stringify(w));
  assert.doesNotMatch(JSON.stringify([r, await gut('letzteWerte')]), /34373131|4711/);
});

test('Text ohne feste Länge wird umgerechnet, zu kurzer oder zu langer mit fester Länge nicht', () => {
  assert.equal(valueView('DPST-28-1', { data: [...Buffer.from('Hallo'), 0], small: false }).wert, 'Hallo');
  assert.equal(valueView('DPST-28-1', { data: [5], small: true }).wert, null);
  for (const laenge of [1, 15]) assert.equal(valueView('DPST-16-0', { data: Array(laenge).fill(65), small: false }).wert, null, String(laenge));
  assert.equal(valueView('DPST-16-0', { data: Array(14).fill(65), small: false }).wert, 'A'.repeat(14));
});

test('wird eine Adresse gesperrt, während die Antwort aussteht, bleibt der Wert verborgen', async () => {
  const original = ga.prozent.id;
  const args = await vorbereitet('prozent');
  antworten = { [ga.prozent.adresse]: [[[26], { nach: 150 }]] };
  const laeuft = x.claude('werteLesen', args);
  while (!gesendet.length) await warte(5);
  projects.updateGroupAddress(prj, original, { dpt: 'DPST-15-0' });
  try {
    const [w] = (await fertig(await laeuft)).ergebnis.werte;
    assert.deepEqual([w.zustand, w.gesperrt, w.wert, w.bytes], ['Wert erhalten', true, undefined, undefined], JSON.stringify(w));
  } finally { projects.updateGroupAddress(prj, original, { dpt: 'DPST-5-1' }); }
});

test('gleiches Byte, einmal kurz und einmal lang, heißt „antworten verschieden“', async () => {
  antworten = { [ga.schalten.adresse]: [[[1], { small: true }], [[1], { small: false, src: parseIa('14.1.77'), nach: 30 }]] };
  const [w] = (await lies('schalten')).ergebnis.werte;
  assert.equal(w.weitere?.length, 1);
  assert.match(w.hinweis ?? '', /antworten verschieden/);
});

const stummeBestaetigung = () => ({ acquire: async () => ({ release: () => {} }), status: () => ({ target: { kind: 'tunnel' } }), link: () => ({ ia: 1, confirms: true, send: async () => {}, listen: () => () => {} }) });
test('abbrechen, während die Bestätigung aussteht: sofort „abgebrochen“', async () => {
  const { orders, starte } = dienst({ pick: stummeBestaetigung });
  const ende = starte('schalten', 'prozent');
  while (!orders[0].entries[0].asked) await warte(5);
  const start = Date.now();
  orders[0].cancel();
  const r = await ende;
  assert.deepEqual([r.state, r.fehler, r.ergebnis.werte.map((w) => w.zustand)], ['cancelled', undefined, ['abgebrochen', 'nicht gefragt']], JSON.stringify(r));
  assert.ok(Date.now() - start < 1000);
});

test('findet die App die Schnittstelle mitten im Lesen nicht mehr: „keine Verbindung“', async () => {
  let weg = false;
  const fixed = () => { if (weg) throw Object.assign(new Error('weg'), { status: 409, extra: { code: 'verbindungNichtErreichbar' } }); return { verbindung: x.verbindung }; };
  const link = { ia: 1, confirms: false, send: async () => { weg = true; }, listen: () => () => {} };
  const r = await dienst({ fixed, pick: () => ({ ...stummeBestaetigung(), link: () => link }) }).starte('schalten', 'prozent');
  assert.deepEqual([r.state, r.fehler.code, r.ergebnis.werte.map((w) => w.zustand)], ['error', 'verbindungNichtErreichbar', ['keine Verbindung', 'keine Verbindung']], JSON.stringify(r));
});

test('bleibt eine Bestätigung aus, wird auf schon bestätigte Anfragen noch gewartet', async () => {
  const hoert = new Set();
  let n = 0;
  const con = (cemi) => { const c = Uint8Array.from(cemi); c[0] = CEMI.L_DATA_CON; return c; };
  const alle = (c) => { for (const f of [...hoert]) f(c); };
  const antwort = buildGroupCemi({ code: CEMI.L_DATA_IND, src: GERAET, dst: parseGroupAddress(ga.schalten.adresse), service: 'response', data: [1], small: true });
  const link = { ia: 1, confirms: true, listen: (f) => { hoert.add(f); return () => hoert.delete(f); }, send: async (cemi) => { n++; if (n > 2) return; setTimeout(alle, 2, con(cemi)); } };
  const { starte } = dienst({ pick: () => ({ ...stummeBestaetigung(), link: () => link }), timing: { gapMs: 5, conMs: 60, replyMs: 200, moreMs: 5 } });
  setTimeout(alle, 150, antwort);
  const r = await starte('schalten', 'prozent', 'temperatur', 'text');
  assert.deepEqual([r.state, r.fehler.code, n, r.ergebnis.werte.map((w) => w.zustand)], ['error', 'nichtBestaetigt', 3, ['Wert erhalten', 'keine Antwort', 'keine Verbindung', 'keine Verbindung']], JSON.stringify(r));
});

test('die Antwort gehört dem fragenden Projekt, auch wenn der Gruppenmonitor für ein anderes läuft', async () => {
  const lastValues = createLastValues();
  lastValues.select('anderes');
  const hoert = new Set();
  const antwort = buildGroupCemi({ code: CEMI.L_DATA_IND, src: GERAET, dst: parseGroupAddress(ga.schalten.adresse), service: 'response', data: [1], small: true });
  const link = { ia: 1, confirms: false, listen: (f) => { hoert.add(f); return () => hoert.delete(f); }, send: async () => { setTimeout(() => { lastValues.record(parseCemi(antwort), 'in'); for (const f of [...hoert]) f(antwort); }, 2); } };
  const r = await dienst({ lastValues, pick: () => ({ ...stummeBestaetigung(), link: () => link }) }).starte('schalten');
  assert.equal(r.ergebnis.erhalten, 1);
  assert.deepEqual([Object.keys(lastValues.get(prj).values).length, Object.keys(lastValues.get('anderes').values).length], [1, 0]);
});

test('Zeitlimit bei stehender Verbindung: nicht „keine Verbindung“', async () => {
  const r = await dienst({ pick: stummeBestaetigung, timing: { limitMs: 80 } }).starte('schalten', 'prozent');
  assert.deepEqual([r.state, r.fehler.code, r.ergebnis.werte.map((w) => w.zustand)], ['error', 'zeitlimit', ['abgebrochen', 'nicht gefragt']], JSON.stringify(r));
});

test('Tab „MCP“: Lesen am Bus, erst vorbereitet, mit Zahl und Zustand; Texte und Zahlen ohne Wert', () => {
  assert.deepEqual([kindOf('werteLesen'), kindOf('letzteWerte'), TWO_STEPS.includes('werteLesen')], ['busRead', 'read', true]);
  assert.deepEqual(targetOf({ groups: [{ adresse: '1/0/1', name: 'Flur' }] }), { group: '1/0/1', name: 'Flur' });
  assert.deepEqual(targetOf({ groups: [{ adresse: '1/0/1', name: 'Flur' }, { adresse: '1/0/2' }, { adresse: '1/0/3' }] }), { group: '1/0/1 +2', name: null });
  const r = orderResult('werteLesen', { state: 'done', view: () => ({ ergebnis: { erhalten: 3, werte: [
    { adresse: '1/0/1', datentyp: '1.001 DPT_Switch', zustand: 'Wert erhalten', wert: '1', bedeutung: 'On' }, { adresse: '1/0/2', datentyp: '16.000 Text', zustand: 'Wert erhalten', wert: 'geheim', bytes: '67' },
    { adresse: '1/0/3', datentyp: '9.001 T', zustand: 'Wert erhalten', wert: '21 °C' }, { adresse: '1/0/4', datentyp: '1.001 DPT_Switch', zustand: 'keine Antwort' }, { adresse: '1/0/5', datentyp: null, zustand: 'keine Verbindung' }] } }) });
  assert.deepEqual([r.state, r.result.asked, r.result.answered], ['done', 5, 3]);
  assert.deepEqual(r.result.rows.map((y) => [y.label, y.field, y.after]), [['1/0/1', 'answered', 'On'], ['1/0/2', 'answered', null], ['1/0/3', 'answered', '21 °C'], ['1/0/4', 'noAnswer', null], ['1/0/5', 'noConnection', null]]);
  assert.doesNotMatch(JSON.stringify(r), /geheim|"67"/);
  // Gelesenes ist keine Abweichung, die Laufschrift zeigt es deshalb ohne „≠“
  const lauf = { id: 1, kind: 'busRead', action: 'werteLesen', state: 'running', start: 0 };
  assert.equal(tickerLines({ old: lauf, entry: { ...lauf, state: 'done', end: 1, result: r.result } })[0].text, '‹ 1/0/1');
});
