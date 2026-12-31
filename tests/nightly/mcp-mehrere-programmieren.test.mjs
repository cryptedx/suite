// Mehrere Geräte in einem Auftrag programmieren. Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as warte } from 'node:timers/promises';
import { persist } from '../../src/virtual/index.mjs';
import { createAccessStore } from '../../src/editor/server/claude/access.js';
import { createManyActions, limitMs, MAX_DEVICES } from '../../src/editor/server/claude/program-many.js';
import { StoreError } from '../../src/editor/server/store/projects.js';
import { WERKZEUGE } from '../../nightly/claude-zugang.mjs';
import { ADRESSE, PASSWORT, starteAnlage } from './claude-anlage.mjs';

const ADRESSEN = [ADRESSE, '14.1.6', '14.1.7'];
const FREIGABE = 'mehrere';
// Ein stummes Gerät soll den Test nicht eine halbe Minute aufhalten
const KURZ = { ackMs: 400, replyMs: 400 };
let x; let L; let projects; let prj; let geraete; let devs; let gut; let abgelehnt; let recht; let gas; let kos;
const d = (i) => projects.readProjectShared(prj).devices.find((y) => y.id === devs[i]);
const stand = (i) => JSON.stringify(persist(geraete[i]));
const liste = (...arten) => arten.map((art, i) => ({ adresse: ADRESSEN[i], art }));
const GANZ = () => liste('ganz', 'ganz', 'ganz');
const vorbereiten = (geraete) => gut('geraeteProgrammierenVorbereiten', { geraete });
const starten = (geraete, v) => gut('geraeteProgrammierenStarten', { geraete, freigabe: v.freigabe });
const fertig = async (r) => { while (r.zustand === 'läuft') r = await gut('auftrag', { auftrag: r.auftrag }); return r; };
const programmieren = async (geraete) => fertig(await starten(geraete, await vorbereiten(geraete)));
const zustaende = (r) => r.geraete.map((g) => g.zustand);
const live = async () => (await (await fetch(`http://127.0.0.1:${x.port}/editor/api/claude-live`, { headers: { Authorization: `Bearer ${PASSWORT}` } })).json()).entries;
let ga = 0;
const aendern = (i) => { const g = gas[ga++ % gas.length]; const links = Object.values(d(i).links ?? {}).flat(); if (links.includes(g)) return aendern(i); return projects.linkDevice(prj, devs[i], { com: kos[0], ga: g }); };
// Was das Gerät an dieser Adresse beim Prüfen sagt, dazu eine Nebenwirkung
async function beimPruefen(adresse, wie, tu) {
  const start = L.device.startInfo;
  L.device.startInfo = (ia, ...a) => { const job = start(ia, ...a); if (ia === adresse) job.settled = job.settled.then(async () => { const neu = typeof wie === 'function' ? await wie() : wie; if (neu) job.result = { ...job.result, ...neu }; }); return job; };
  try { return await tu(); } finally { L.device.startInfo = start; }
}
async function bis(wahr, was) { for (let i = 0; i < 8000; i++) { if (await wahr()) return; await warte(1); } throw new Error(`nie: ${was}`); }
const schreibt = (i) => bis(() => L.program.latest()?.state === 'running' && L.program.view(L.program.latest()).items[0].address === ADRESSEN[i] && geraete[i].snapshot().loaded === false, `Gerät ${i} wird beschrieben`);
const laufend = async () => { for (;;) { const e = (await live()).findLast((y) => y.action === 'geraeteProgrammierenStarten'); if (e?.state === 'running') return e; await warte(1); } };

before(async () => {
  x = await starteAnlage({ produkt: 'afc9v11', datei: 'testdevice-07b0-prd-v11', fremde: ADRESSEN.slice(1), timing: { device: KURZ, program: { session: KURZ } } });
  ({ L, projects, prj, geraete, gut, abgelehnt, recht } = x);
  // Das Testprodukt lädt auch Objekt 5, schreibt dessen Kennung aber nicht. „teilweise“ prüft sie.
  for (const g of geraete) g.objects[5].props.get(13).get = () => Uint8Array.of(0x00, 0xfa, 0xaf, 0xc9, 0x11);
  const { pid, appId } = projects.readProjectShared(prj).devices[0];
  devs = [x.dev, ...ADRESSEN.slice(1).map((address, i) => projects.addDevice(prj, { pid, appId, name: `Gerät ${i + 2}`, address }).id)];
  await recht({ right: 'aendern', bus: 'programmieren' });
  await gut('verbindungWaehlen', { verbindung: x.verbindung });
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  const middle = projects.addGroupAddress(prj, { parent: main.id, name: 'Schalten' });
  gas = Array.from({ length: 60 }, (_, n) => projects.addGroupAddress(prj, { parent: middle.id, name: `Raum ${n}` }).id);
  kos = (await gut('kommunikationsobjekte', { geraet: x.dev })).eintraege.map((k) => k.ko);
});
beforeEach(async () => { await recht({ bus: 'programmieren' }); await recht({ extra: { name: FREIGABE, on: true } }); });
after(() => x?.ende());

test('eigene Freigabe, anfangs aus, nur zusammen mit „Auslesen und programmieren“', async () => {
  await recht({ extra: { name: FREIGABE, on: false } });
  const args = { geraete: GANZ() };
  await abgelehnt('nichtFreigegeben', 'geraeteProgrammierenVorbereiten', args);
  await abgelehnt('nichtFreigegeben', 'geraeteProgrammierenStarten', { ...args, freigabe: 'x' });
  await recht({ extra: { name: FREIGABE, on: true } });
  await recht({ bus: 'auslesen' });
  await abgelehnt('nurAuslesen', 'geraeteProgrammierenVorbereiten', args);
  await assert.rejects(recht({ extra: { name: FREIGABE, on: true } }), /409/);
  await recht({ bus: 'programmieren' });
  assert.deepEqual(createAccessStore({ dataDir: x.ordner }).extra(prj), [], 'lebt nicht still wieder auf');
  await recht({ extra: { name: 'entladen', on: true } });
  await recht({ bus: 'auslesen' });
  assert.deepEqual(createAccessStore({ dataDir: x.ordner }).extra(prj), ['entladen'], 'die übrigen bleiben');
  await recht({ extra: { name: 'entladen', on: false } });
});

test('vorbereiten berührt den Bus nicht und nennt, was geht und was nicht', async () => {
  for (const geraete of [undefined, [], 'x', [null], [{ adresse: ADRESSE }], [{ adresse: ADRESSE, art: 'alles' }], [{ adresse: ADRESSE, art: '__proto__' }], [{ adresse: '1.1', art: 'ganz' }], [...liste('ganz'), ...liste('teilweise')], Array.from({ length: MAX_DEVICES + 1 }, (_, i) => ({ adresse: `14.1.${i + 1}`, art: 'ganz' }))]) await abgelehnt('ungueltigeEingabe', 'geraeteProgrammierenVorbereiten', { geraete });
  await abgelehnt('ungueltigeEingabe', 'geraeteProgrammierenVorbereiten', { geraete: GANZ(), alleOffenen: true });
  const nie = await vorbereiten(GANZ());
  assert.deepEqual([nie.geraete, nie.freigabe, nie.gehtNicht.map((g) => g.code)], [[], undefined, ['nurImFenster', 'nurImFenster', 'nurImFenster']], 'Adresse laut Projekt nie vergeben');
  for (const id of devs) projects.setLoaded(prj, id, { set: ['address'] });
  const v = await vorbereiten([...liste('ganz', 'teilweise'), { adresse: '14.1.99', art: 'ganz' }, { adresse: ADRESSEN[2], art: 'ganz' }]);
  assert.deepEqual(v.geraete.map((g) => [g.adresse, g.name, g.art, g.schreibt, g.offenLautProjekt]), [[ADRESSEN[0], 'Testgerät'], [ADRESSEN[2], 'Gerät 3']].map((g) => [...g, 'ganz', ['Applikation', 'Parameter', 'Gruppenadressen'], ['Applikation', 'Parameter', 'Gruppenadressen']]));
  assert.deepEqual(v.gehtNicht.map((g) => [g.adresse, g.code]), [[ADRESSEN[1], 'nurGanz'], ['14.1.99', 'nichtGefunden']]);
  assert.ok(v.gehtNicht.every((g) => g.grund));
  assert.equal(v.verbindung.verbindung, x.verbindung);
  assert.ok(v.freigabe && Date.parse(v.gueltigBis) - Date.now() <= 10 * 60_000);
  assert.deepEqual([L.program.latest(), L.device.latestInfo()], [null, null]);
});

test('Koppler, IP-Geräte und die eigene Schnittstelle bleiben dem Fenster vorbehalten, ein Export sperrt alles', async () => {
  await x.suche([{ ...x.gefunden[0], tunnelling: { slots: [{ individualAddress: ADRESSEN[1] }] } }]);
  const v = await vorbereiten(GANZ());
  await x.suche([{ ...x.gefunden[0], tunnelling: undefined }]);
  assert.deepEqual([v.geraete.map((g) => g.adresse), v.gehtNicht.map((g) => [g.adresse, g.code])], [[ADRESSEN[0], ADRESSEN[2]], [[ADRESSEN[1], 'nurImFenster']]]);
  const frei = L.exportLock.hold(prj);
  try { await abgelehnt('projectExporting', 'geraeteProgrammierenVorbereiten', { geraete: GANZ() }); } finally { frei(); }
  await x.suche([]);
  await abgelehnt('verbindungNichtErreichbar', 'geraeteProgrammierenVorbereiten', { geraete: GANZ() });
  await x.suche([{ control: { ip: '127.0.0.1', port: x.router.port }, name: 'Testrouter', families: [{ id: 2, version: 1 }, { id: 4, version: 1 }], secured: [], found: ['127.0.0.1'], via: [], individualAddress: '14.0.0' }]);
});

test('alle nacheinander, nie zwei zugleich, mit einem Eintrag je Gerät im Tab', async () => {
  const v = await vorbereiten(GANZ());
  const start = L.program.start; const info = L.device.startInfo;
  const ablauf = [];
  const dabei = (name, fn) => (...a) => { const job = fn(...a); ablauf.push(`${name}+`); job.settled = job.settled.finally(() => { ablauf.push(`${name}-`); }); return job; };
  L.program.start = dabei('schreiben', start); L.device.startInfo = dabei('lesen', info);
  const vorher = (await live()).length;
  let r; const gesehen = [];
  try {
    const laeuft = starten(GANZ(), v);
    const eintrag = await laufend();
    while ((await live()).find((e) => e.id === eintrag.id).state === 'running') { const e = (await live()).find((y) => y.id === eintrag.id); if (e.progress) gesehen.push(e.progress); await warte(2); }
    r = await fertig(await laeuft);
  } finally { L.program.start = start; L.device.startInfo = info; }
  assert.deepEqual([r.zustand, zustaende(r), r.geraete.map((g) => [g.adresse, g.geschrieben, g.entladen])], ['fertig', ['fertig', 'fertig', 'fertig'], ADRESSEN.map((a) => [a, true, false])], JSON.stringify(r));
  assert.deepEqual(r.ergebnis, { fertig: 3, gescheitert: 0, abgebrochen: 0, nichtBegonnen: 0 });
  assert.deepEqual(ablauf, Array(3).fill(['lesen+', 'lesen-', 'schreiben+', 'schreiben-']).flat());
  assert.ok(geraete.every((g) => g.snapshot().loaded));
  assert.ok(devs.every((_, i) => d(i).loaded.application && d(i).loaded.parameters && d(i).loaded.groups));
  const neu = (await live()).slice(vorher);
  const [ganzer, ...einzelne] = neu;
  assert.deepEqual([ganzer.action, ganzer.kind, ganzer.state, ganzer.device, ganzer.target.group], ['geraeteProgrammierenStarten', 'write', 'done', null, `${ADRESSE} +2`]);
  assert.equal(ganzer.result.written, true);
  assert.deepEqual([ganzer.result.devices, ganzer.result.finished, ganzer.result.rows.map((y) => [y.label, y.field])], [3, 3, ADRESSEN.map((a) => [a, 'finished'])]);
  assert.ok(einzelne.every((e) => e.parent === ganzer.id));
  assert.deepEqual(einzelne.map((e) => [e.action, e.device.address, e.state, e.result.mode, e.result.written]), ADRESSEN.map((a) => ['programmierenStarten', a, 'done', 'full', true]));
  assert.ok(gesehen.some((p) => p.unit === 'devices' && p.done === 1 && p.total === 3), JSON.stringify(gesehen));
});

test('alle mit offenen Änderungen: nur diese, und nur „teilweise“', async () => {
  const keines = await gut('geraeteProgrammierenVorbereiten', { alleOffenen: true });
  assert.deepEqual([keines.geraete, keines.schonAktuell, keines.freigabe], [[], undefined, undefined]);
  aendern(0); aendern(2);
  projects.setLoaded(prj, devs[1], { clear: ['application', 'parameters', 'groups'], image: null });
  const v = await gut('geraeteProgrammierenVorbereiten', { alleOffenen: true });
  assert.deepEqual([v.geraete.map((g) => [g.adresse, g.art, g.schreibt]), v.gehtNicht.map((g) => [g.adresse, g.code]), v.schonAktuell], [[[ADRESSEN[0], 'teilweise', ['Gruppenadressen']], [ADRESSEN[2], 'teilweise', ['Gruppenadressen']]], [[ADRESSEN[1], 'nurGanz']], undefined]);
  // Mit einer gemischten Liste genügt wieder eine Freigabe
  const vorher = L.program.latest();
  const r = await programmieren(liste('teilweise', 'ganz', 'teilweise'));
  assert.deepEqual([r.zustand, zustaende(r), r.geraete.map((g) => g.art)], ['fertig', ['fertig', 'fertig', 'fertig'], ['teilweise', 'ganz', 'teilweise']], JSON.stringify(r));
  assert.notEqual(L.program.latest(), vorher);
  assert.equal(L.program.view(L.program.latest()).items[0].fallback, null);
  const nichts = await vorbereiten(liste('teilweise', 'teilweise'));
  assert.deepEqual([nichts.geraete, nichts.schonAktuell.map((g) => g.adresse), nichts.freigabe], [[], ADRESSEN.slice(0, 2), undefined]);
});

test('eine offene Adresse allein: „alleOffenen“ nennt das Gerät mit Grund, und beim Starten heißt es, welches es ist', async () => {
  const v = await vorbereiten(GANZ());
  projects.setLoaded(prj, devs[1], { clear: ['address'] });
  try {
    const offen = await gut('geraeteProgrammierenVorbereiten', { alleOffenen: true });
    assert.deepEqual(offen.gehtNicht?.map((g) => [g.adresse, g.code]), [[ADRESSEN[1], 'nurImFenster']]);
    const r = await fertig(await starten(GANZ(), v));
    assert.deepEqual([r.zustand, zustaende(r), r.fehler.code, r.fehler.adresse], ['fehlgeschlagen', Array(3).fill('nicht begonnen'), 'nurImFenster', ADRESSEN[1]]);
  } finally { projects.setLoaded(prj, devs[1], { set: ['address'] }); }
});

test('eine Freigabe gilt einmal, für genau diese Liste, und nicht für das einzelne Programmieren', async () => {
  const v = await vorbereiten(GANZ());
  const start = (geraete, freigabe) => abgelehnt('freigabeUngueltig', 'geraeteProgrammierenStarten', { geraete, freigabe });
  for (const freigabe of [undefined, 7, 'x', '__proto__']) await start(GANZ(), freigabe);
  await start(liste('ganz', 'ganz'), v.freigabe);
  await start(liste('ganz', 'ganz', 'teilweise'), v.freigabe);
  await abgelehnt('freigabeUngueltig', 'programmierenStarten', { adresse: ADRESSE, freigabe: v.freigabe });
  const einzeln = await gut('programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' });
  await start(liste('ganz'), einzeln.freigabe);
  const vorher = L.program.latest();
  // Ein Parameter gehört nur zu diesem Gerät: Beim ersten fiele die Änderung nicht auf
  const stufe = (await gut('parameter', { geraet: devs[2], suche: 'Stufe (0–15)' })).eintraege[0];
  await gut('parameterSetzen', { geraet: devs[2], werte: [{ ref: stufe.ref, wert: 7 }] });
  const r = await fertig(await starten(GANZ(), v));
  assert.deepEqual([r.zustand, r.fehler.code, zustaende(r)], ['fehlgeschlagen', 'freigabeUngueltig', ['nicht begonnen', 'nicht begonnen', 'nicht begonnen']], 'eine Änderung am letzten Gerät hält schon das erste auf');
  assert.equal(L.program.latest(), vorher);
  await start(GANZ(), v.freigabe);
});

test('scheitert ein Gerät beim Prüfen, hält der Auftrag an', async () => {
  const vorher = [stand(1), stand(2)];
  const r = await beimPruefen(ADRESSEN[1], { application: { manufacturer: 1, number: 2, version: 3 } }, () => programmieren(GANZ()));
  assert.deepEqual([r.zustand, zustaende(r), r.fehler.code, r.geraete[1].fehler.code, r.geraete[1].geschrieben, r.geraete[1].entladen], ['fehlgeschlagen', ['fertig', 'gescheitert', 'nicht begonnen'], 'differentProgramLoaded', 'differentProgramLoaded', false, false], JSON.stringify(r));
  assert.deepEqual([stand(1), stand(2)], vorher);
  assert.match(r.hinweis, /neu vorbereiten/);
  assert.equal(r.geraete[2].geschrieben, false);
});

test('„teilweise“ wird auch in der Liste nie zu „ganz“', async () => {
  aendern(0); aendern(2);
  const pruefsumme = geraete[2].objects[3].props.get(27);
  const echt = pruefsumme.get;
  pruefsumme.get = () => { const b = echt(); b[b.length - 1] ^= 0xff; return b; };
  const vorher = stand(2);
  try {
    const r = await programmieren([ADRESSEN[0], ADRESSEN[2]].map((adresse) => ({ adresse, art: 'teilweise' })));
    assert.deepEqual([zustaende(r), r.geraete[1].fehler?.code, r.geraete[1].geschrieben], [['fertig', 'gescheitert'], 'partialNotPossible', false], JSON.stringify(r));
    assert.equal(stand(2), vorher);
  } finally { pruefsumme.get = echt; }
});

test('bricht das Schreiben in der Mitte ab, heißt das Gerät entladen und das nächste bleibt unberührt', async () => {
  const v = await vorbereiten(GANZ());
  const vorher = stand(2);
  const laeuft = starten(GANZ(), v);
  await schreibt(1);
  L.program.cancel(L.program.latest().id); // im Fenster
  const r = await fertig(await laeuft);
  assert.deepEqual([r.zustand, zustaende(r), r.geraete[1].entladen], ['abgebrochen', ['fertig', 'abgebrochen', 'nicht begonnen'], true], JSON.stringify(r));
  assert.match(r.geraete[1].achtung, /entladen/);
  assert.equal(stand(2), vorher);
  const e = (await live()).findLast((y) => y.action === 'geraeteProgrammierenStarten');
  assert.deepEqual([e.state, e.result.rows.map((y) => y.field)], ['cancelled', ['finished', 'unloaded', 'notStarted']]);
  assert.equal((await programmieren(GANZ())).zustand, 'fertig');
});

test('antwortet ein Gerät mitten im Schreiben nicht mehr, ist es gescheitert, und nichts wird wiederholt', async () => {
  const v = await vorbereiten(GANZ());
  const echt = geraete[1].receive;
  geraete[1].receive = (...a) => (geraete[1].snapshot().loaded === false ? undefined : echt.apply(geraete[1], a));
  const vorher = stand(2);
  const start = L.program.start; let starts = 0;
  L.program.start = (o) => { starts++; return start(o); };
  let r;
  try { r = await fertig(await starten(GANZ(), v)); } finally { geraete[1].receive = echt; L.program.start = start; }
  assert.deepEqual([r.zustand, zustaende(r), r.geraete[1].geschrieben, r.geraete[1].entladen, starts], ['fehlgeschlagen', ['fertig', 'gescheitert', 'nicht begonnen'], true, true, 2], JSON.stringify(r));
  assert.equal(stand(2), vorher);
  // Das Gerät hält die abgerissene Verbindung noch ein paar Sekunden offen
  for (let n = 0; n < 10 && r.zustand !== 'fertig'; n++) { await warte(1000); r = await programmieren(GANZ()); }
  assert.equal(r.zustand, 'fertig');
});

test('abbrechen: Das begonnene Gerät läuft zu Ende, danach beginnt keines mehr', async () => {
  const vorher = stand(2);
  const { auftrag, zustand } = await starten(GANZ(), await vorbereiten(GANZ()));
  assert.equal(zustand, 'läuft', 'die Kennung zum Abbrechen gibt es sofort');
  await schreibt(1);
  const r = await fertig(await gut('auftragAbbrechen', { auftrag }));
  assert.deepEqual([r.zustand, zustaende(r), r.geraete[1].geschrieben, r.geraete[1].entladen], ['abgebrochen', ['fertig', 'fertig', 'nicht begonnen'], true, false], JSON.stringify(r));
  assert.ok(geraete[1].snapshot().loaded);
  assert.equal(stand(2), vorher);
});

test('abbrechen beim Prüfen oder Verbinden: An diesem Gerät wird nichts geschrieben', async () => {
  const vorher = [stand(1), stand(2)];
  let auftrag;
  const v = await vorbereiten(GANZ());
  let ab; const abbruch = L.device.cancel; let da = false;
  L.device.cancel = (...a) => { da = true; return abbruch(...a); };
  const r = await beimPruefen(ADRESSEN[1], async () => { ab = gut('auftragAbbrechen', { auftrag }); await bis(() => da, 'Abbruch verlangt'); }, async () => { ({ auftrag } = await starten(GANZ(), v)); return fertig(await gut('auftrag', { auftrag })); });
  L.device.cancel = abbruch;
  await ab;
  assert.deepEqual([r.zustand, zustaende(r), r.fehler], ['abgebrochen', ['fertig', 'nicht begonnen', 'nicht begonnen'], undefined], JSON.stringify(r));
  // Nach dem Verbinden, direkt vor dem Schreiben: Hier hilft nur noch die Marke am Auftrag
  const w = await vorbereiten(GANZ());
  const { cancel, start } = L.program;
  const { run } = L.telegramLog;
  let verlangt = false; let antwort;
  L.program.cancel = () => { verlangt = true; return false; };
  L.program.start = (o) => { if (o.items[0].address === ADRESSEN[1]) antwort = gut('auftragAbbrechen', { auftrag }); return start(o); };
  // Der Schreibauftrag verbindet erst, wenn der Abbruch da ist
  L.telegramLog.run = async (meta, fn, ...a) => { if (meta.kind === 'full' && meta.device === ADRESSEN[1]) await bis(() => verlangt, 'Abbruch verlangt'); return run.call(L.telegramLog, meta, fn, ...a); };
  let q;
  try { ({ auftrag } = await starten(GANZ(), w)); q = await fertig(await gut('auftrag', { auftrag })); await antwort; } finally { Object.assign(L.program, { cancel, start }); L.telegramLog.run = run; }
  assert.deepEqual([q.zustand, zustaende(q), q.geraete[1].geschrieben], ['abgebrochen', ['fertig', 'nicht begonnen', 'nicht begonnen'], false], JSON.stringify(q));
  assert.deepEqual([stand(1), stand(2)], vorher);
});

test('Rechteentzug: Das begonnene Gerät läuft zu Ende, auch ein Wiedereinschalten setzt den Auftrag nicht fort', async () => {
  const entzuege = [() => recht({ bus: 'auslesen' }), async () => { await recht({ extra: { name: FREIGABE, on: false } }); await recht({ extra: { name: FREIGABE, on: true } }); }];
  for (const [i, entzug] of entzuege.entries()) {
    const vorher = stand(2);
    const { auftrag } = await starten(GANZ(), await vorbereiten(GANZ()));
    await schreibt(1);
    await entzug();
    const r = await fertig(await gut('auftrag', { auftrag }));
    assert.deepEqual([r.zustand, zustaende(r), r.fehler.code, r.geraete[1].entladen], ['fehlgeschlagen', ['fertig', 'fertig', 'nicht begonnen'], ['nurAuslesen', 'freigabeUngueltig'][i], false], JSON.stringify(r));
    assert.equal(stand(2), vorher);
    await recht({ bus: 'programmieren' });
    await recht({ extra: { name: FREIGABE, on: true } });
  }
});

test('Rechteentzug beim Prüfen oder beim Verbinden: An diesem Gerät wird nichts geschrieben', async () => {
  const entziehe = () => createAccessStore({ dataDir: x.ordner }).set(prj, { extra: { name: FREIGABE, on: false } }, []);
  const vorher = [stand(1), stand(2)];
  const v = await vorbereiten(GANZ());
  const r = await beimPruefen(ADRESSEN[1], () => entziehe(), () => starten(GANZ(), v).then(fertig));
  assert.deepEqual([r.zustand, zustaende(r), r.fehler.code], ['fehlgeschlagen', ['fertig', 'nicht begonnen', 'nicht begonnen'], 'nichtFreigegeben'], JSON.stringify(r));
  await recht({ extra: { name: FREIGABE, on: true } });
  const w = await vorbereiten(GANZ());
  const start = L.program.start;
  L.program.start = (o) => start({ ...o, beforeRun: () => { if (o.items[0].address === ADRESSEN[1]) entziehe(); o.beforeRun(); } });
  let q;
  try { q = await fertig(await starten(GANZ(), w)); } finally { L.program.start = start; }
  assert.deepEqual([q.zustand, zustaende(q), q.fehler.code], ['fehlgeschlagen', ['fertig', 'nicht begonnen', 'nicht begonnen'], 'nichtFreigegeben'], JSON.stringify(q));
  assert.deepEqual([stand(1), stand(2)], vorher);
});

test('ändert sich das Projekt unterwegs, beginnt das nächste Gerät nicht', async () => {
  const vorher = stand(2);
  const { auftrag } = await starten(GANZ(), await vorbereiten(GANZ()));
  await schreibt(1);
  aendern(2);
  const r = await fertig(await gut('auftrag', { auftrag }));
  assert.deepEqual([r.zustand, zustaende(r), r.fehler.code], ['fehlgeschlagen', ['fertig', 'fertig', 'nicht begonnen'], 'freigabeUngueltig'], JSON.stringify(r));
  assert.equal(stand(2), vorher);
  assert.equal((await programmieren(GANZ())).zustand, 'fertig');
});

test('nach der Höchstdauer beginnt kein Gerät mehr', async () => {
  assert.deepEqual([limitMs(liste('teilweise')), limitMs(liste('ganz', 'teilweise')), limitMs(Array(MAX_DEVICES).fill({ art: 'ganz' }))].map((ms) => ms / 60_000), [3, 13, 120]);
  const vorher = stand(2);
  const { auftrag } = await starten(GANZ(), await vorbereiten(GANZ()));
  await schreibt(1);
  const echt = Date.now;
  Date.now = () => echt() + 31 * 60_000;
  let r;
  try { await bis(() => geraete[1].snapshot().loaded === true && L.program.latest().state !== 'running', 'Gerät 1 ist fertig'); await warte(200); } finally { Date.now = echt; }
  r = await fertig(await gut('auftrag', { auftrag }));
  assert.deepEqual([r.zustand, zustaende(r), r.fehler.code], ['fehlgeschlagen', ['fertig', 'fertig', 'nicht begonnen'], 'auftragszeit'], JSON.stringify(r));
  assert.equal(stand(2), vorher);
});

test('währenddessen startet kein anderer Auftrag; belegt das Fenster den Bus, hält er an', async () => {
  const [a, b] = [await vorbereiten(GANZ()), await vorbereiten(GANZ())];
  const einzeln = await gut('programmierenVorbereiten', { adresse: ADRESSEN[2], art: 'ganz' });
  const { auftrag } = await starten(GANZ(), a);
  await abgelehnt('busBelegt', 'geraeteProgrammierenStarten', { geraete: GANZ(), freigabe: b.freigabe });
  await abgelehnt('busBelegt', 'programmierenStarten', { adresse: ADRESSEN[2], freigabe: einzeln.freigabe });
  await schreibt(1);
  const { busy } = L.online;
  L.online.busy = () => true;
  let r;
  try { r = await fertig(await gut('auftrag', { auftrag })); } finally { L.online.busy = busy; }
  assert.deepEqual([r.zustand, zustaende(r), r.fehler.code], ['fehlgeschlagen', ['fertig', 'fertig', 'nicht begonnen'], 'busBelegt'], JSON.stringify(r));
});

test('belegt das Fenster den Bus, während das nächste Gerät geprüft wird, schreibt der Auftrag dort nicht', async () => {
  const { busy } = L.online;
  const vorher = stand(1);
  let r;
  try { r = await beimPruefen(ADRESSEN[1], () => { L.online.busy = () => true; }, () => programmieren(GANZ())); } finally { L.online.busy = busy; }
  assert.deepEqual([r.zustand, zustaende(r), r.fehler.code], ['fehlgeschlagen', ['fertig', 'nicht begonnen', 'nicht begonnen'], 'busBelegt'], JSON.stringify(r));
  assert.equal(stand(1), vorher);
});

test('höchstens 20 je Auftrag und 40 Sekunden Planen, der Rest steht unter „spaeter“; Unmögliches zählt nicht mit', async () => {
  const devices = Array.from({ length: 30 }, (_, i) => ({ id: `g${i}`, name: `G${i}`, appId: 'M-00FA_A-0001-01-0000', address: `1.1.${30 - i}`, loaded: { address: i !== 29 } }));
  devices.push({ id: 'ohne', name: 'Ohne', appId: 'M-00FA_A-0001-01-0000', loaded: {} });
  let geplant = []; let dauer = 0;
  const echt = Date.now; let zeit = 0;
  const one = { openFlags: () => [], partsOf: () => [], planned: async (_, adresse) => { geplant.push(adresse); zeit += dauer; if (adresse === '1.1.2') throw Object.assign(new StoreError(409, 'Koppler', { code: 'nurImFenster' })); return { d: devices.find((y) => y.address === adresse), item: { plan: {} }, connection: { verbindung: 'v' }, stand: 's' }; } };
  const { actions } = createManyActions({ store: { readProjectShared: () => ({ devices }) }, one, touch: () => {}, approvals: { give: () => ({ freigabe: 'f' }) }, base: { guardNote: () => ({}), fixedConnection: () => ({ verbindung: 'v' }), deviceAt: (_, a) => devices.find((y) => y.address === a) } });
  const v = await actions.geraeteProgrammierenVorbereiten({ prj: 'p', alleOffenen: true }, () => {});
  assert.deepEqual([v.geraete.length, v.geraete[0].adresse, v.geraete.at(-1).adresse, v.spaeter.anzahl, v.spaeter.geraete[0]], [20, '1.1.3', '1.1.22', 8, { adresse: '1.1.23', art: 'teilweise' }]);
  assert.deepEqual(v.gehtNicht.map((g) => [g.adresse, g.code]), [['1.1.1', 'nurImFenster'], [null, 'nurImFenster'], ['1.1.2', 'nurImFenster']]);
  assert.ok(!geplant.includes('1.1.1'), 'ohne vergebene Adresse wird nicht erst geplant');
  Date.now = () => echt() + zeit;
  dauer = 15_000; geplant = [];
  const gemischt = devices.slice(0, 5).map((y, i) => ({ adresse: y.address, art: i % 2 ? 'ganz' : 'teilweise' }));
  try { assert.deepEqual((await actions.geraeteProgrammierenVorbereiten({ prj: 'p', geraete: gemischt }, () => {})).spaeter.geraete, gemischt.slice(3), 'mit dem gewählten Umfang'); } finally { Date.now = echt; }
  assert.equal(geplant.length, 3);
});

test('Vorbereiten: Ein Wechsel der Verbindung lehnt alles ab, auch wenn das Gerät selbst nicht geht; ohne Zeit für den Rest keine Entwarnung', async () => {
  const devices = ['1.1.1', '1.1.2'].map((address) => ({ id: address, name: address, address }));
  let verbindung = 'a'; let zeit = 0; let wechsel = 'b';
  const one = { planned: async () => { verbindung = wechsel; zeit = 50_000; throw new StoreError(409, 'Koppler', { code: 'nurImFenster' }); } };
  const { actions } = createManyActions({ store: {}, one, touch: () => {}, approvals: {}, base: { fixedConnection: () => ({ verbindung }), deviceAt: (_, a) => devices.find((y) => y.address === a) } });
  const plane = () => actions.geraeteProgrammierenVorbereiten({ prj: 'p', geraete: devices.map((y) => ({ adresse: y.address, art: 'ganz' })) }, () => {});
  await assert.rejects(plane(), (e) => e.extra.code === 'freigabeUngueltig');
  verbindung = 'a'; wechsel = 'a'; zeit = 0;
  const echt = Date.now;
  Date.now = () => echt() + zeit;
  let v;
  try { v = await plane(); } finally { Date.now = echt; }
  assert.deepEqual([v.gehtNicht.length, v.spaeter.anzahl], [1, 1]);
  assert.match(v.hinweis, /spaeter/);
});

test('lässt sich der neue Stand nicht im Projekt vermerken, hält der Auftrag an', async () => {
  const v = await vorbereiten(GANZ());
  const { onDevice } = L.programHooks;
  L.programHooks.onDevice = (o) => { const fn = onDevice(o); return (e) => { if (e.item.address === ADRESSEN[1]) throw new Error('voll'); return fn(e); }; };
  let r;
  try { r = await fertig(await starten(GANZ(), v)); } finally { L.programHooks.onDevice = onDevice; }
  assert.deepEqual([r.zustand, zustaende(r), r.fehler.code], ['fehlgeschlagen', ['fertig', 'fertig', 'nicht begonnen'], 'nichtVermerkt'], JSON.stringify(r));
  assert.match(r.geraete[1].hinweis, /nicht im Projekt vermerken/);
});

test('ein langer Auftrag hält die Selbstsperre des Projekts auf', async () => {
  const v = await vorbereiten(GANZ());
  const { touchActivity } = projects;
  let n = 0;
  projects.touchActivity = (...a) => { n++; return touchActivity(...a); };
  try { await fertig(await starten(GANZ(), v)); } finally { projects.touchActivity = touchActivity; }
  assert.ok(n >= 1 + 3, `${n}`);
});

test('laufend nennt „auftrag“ jedes Gerät mit seinem Zustand und antwortet, sobald das nächste beginnt', async () => {
  let r = await starten(GANZ(), await vorbereiten(GANZ()));
  const gesehen = [];
  for (; r.zustand === 'läuft'; r = await gut('auftrag', { auftrag: r.auftrag })) gesehen.push([zustaende(r).join(), r.schritt]);
  assert.equal(r.zustand, 'fertig');
  for (const [i, bild] of ['läuft,wartet,wartet', 'fertig,läuft,wartet', 'fertig,fertig,läuft'].entries()) assert.ok(gesehen.some(([z, s]) => z === bild && s.startsWith(`Gerät ${i + 1} von 3`)), JSON.stringify(gesehen));
});

test('ein vorgemerkter Abbruch steht in der Antwort', async () => {
  const { auftrag } = await starten(GANZ(), await vorbereiten(GANZ()));
  await schreibt(1);
  const r = await gut('auftragAbbrechen', { auftrag });
  assert.deepEqual([r.zustand, zustaende(r)], ['läuft', ['fertig', 'läuft', 'wartet']], 'wartet nicht auf das Ende');
  assert.match(r.hinweis, /Abbruch ist vorgemerkt/);
  assert.equal((await fertig(r)).zustand, 'abgebrochen');
});

test('vorgemerkter Abbruch: Beim letzten Gerät blieb nichts aus, ein Fehlschlag bleibt ein Fehlschlag', async () => {
  const zwei = liste('ganz', 'ganz');
  let { auftrag } = await starten(zwei, await vorbereiten(zwei));
  await schreibt(1);
  await gut('auftragAbbrechen', { auftrag });
  const r = await fertig(await gut('auftrag', { auftrag }));
  assert.deepEqual([r.zustand, zustaende(r)], ['fertig', ['fertig', 'fertig']], JSON.stringify(r));
  ({ auftrag } = await starten(GANZ(), await vorbereiten(GANZ())));
  await schreibt(1);
  const { receive } = geraete[1];
  geraete[1].receive = () => undefined;
  let q;
  try { await gut('auftragAbbrechen', { auftrag }); q = await fertig(await gut('auftrag', { auftrag })); } finally { geraete[1].receive = receive; }
  assert.deepEqual([q.zustand, zustaende(q), q.geraete[1].entladen], ['fehlgeschlagen', ['fertig', 'gescheitert', 'nicht begonnen'], true], JSON.stringify(q));
  let p = q;
  for (let n = 0; n < 10 && p.zustand !== 'fertig'; n++) { await warte(1000); p = await programmieren(GANZ()); }
  assert.equal(p.zustand, 'fertig');
});

test('das MCP-Skript kennt beide Werkzeuge und sagt, wann ein Ja nötig ist', () => {
  const [v, s] = ['geraete_programmieren_vorbereiten', 'geraete_programmieren_starten'].map((n) => WERKZEUGE.find((w) => w.name === n));
  assert.deepEqual([v.aktion, v.annotations.readOnlyHint, v.inputSchema.required, v.inputSchema.properties.geraete.maxItems], ['geraeteProgrammierenVorbereiten', true, ['projekt'], MAX_DEVICES]);
  assert.deepEqual([s.aktion, s.annotations.destructiveHint, s.annotations.openWorldHint, s.inputSchema.required], ['geraeteProgrammierenStarten', true, true, ['projekt', 'geraete', 'freigabe']]);
  assert.match(s.description, /Ja abwarten/);
});
