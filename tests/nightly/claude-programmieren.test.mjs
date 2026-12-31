// Claude programmiert ein Gerät. Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as warte } from 'node:timers/promises';
import { persist } from '../../src/virtual/index.mjs';
import { createApprovals } from '../../src/editor/server/claude/approvals.js';
import { createAccessStore } from '../../src/editor/server/claude/access.js';
import { ADRESSE, starteAnlage } from './claude-anlage.mjs';

const ALLES = ['address', 'application', 'parameters', 'groups'];
let x; let L; let projects; let prj; let dev; let geraet; let gut; let abgelehnt; let recht; let kos; let gas;
const d = () => projects.readProjectShared(prj).devices.find((y) => y.id === dev);
const stand = () => JSON.stringify(persist(geraet));
const vorbereiten = (art) => gut('programmierenVorbereiten', { adresse: ADRESSE, art });
const starten = (v) => gut('programmierenStarten', { adresse: ADRESSE, freigabe: v.freigabe });
const programmieren = async (art) => starten(await vorbereiten(art));
const verknuepfungen = async () => (await gut('geraetAuslesen', { adresse: ADRESSE })).ergebnis.verknuepfungen;
const unberuehrt = async (tu) => { const vorher = stand(); const r = await tu(); assert.equal(stand(), vorher, 'am Gerät hat sich etwas geändert'); return r; };
async function bisSchreiben(tu) {
  const laeuft = tu();
  for (let i = 0; i < 4000; i++) { const j = L.program.latest(); if (j?.state === 'running' && geraet.snapshot().loaded === false) return { laeuft, job: j }; await warte(1); }
  throw new Error('es wird nicht geschrieben');
}

before(async () => {
  x = await starteAnlage({ produkt: 'afc9v11', datei: 'testdevice-07b0-prd-v11' });
  ({ L, projects, prj, dev, geraet, gut, abgelehnt, recht } = x);
  await recht({ right: 'aendern', bus: 'auslesen' });
  await gut('verbindungWaehlen', { verbindung: x.verbindung });
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  const middle = projects.addGroupAddress(prj, { parent: main.id, name: 'Schalten' });
  gas = [1, 2, 3, 4, 5, 6, 7].map((n) => projects.addGroupAddress(prj, { parent: middle.id, name: `Raum ${n}` }).id);
  kos = (await gut('kommunikationsobjekte', { geraet: dev })).eintraege.map((k) => k.ko);
});
after(() => x?.ende());

test('„Geräte auslesen“ erlaubt kein Programmieren', async () => {
  await abgelehnt('nurAuslesen', 'programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' });
  await abgelehnt('nurAuslesen', 'programmierenStarten', { freigabe: 'x' });
  await recht({ bus: 'aus' });
  await abgelehnt('keinBusrecht', 'programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' });
  await recht({ bus: 'programmieren' });
  assert.equal(L.program.latest(), null);
});

test('Vorbereiten berührt den Bus nicht und lehnt ab, was über das eine Gerät hinausginge', async () => {
  for (const art of [undefined, 'alles', 'full', '__proto__']) await abgelehnt('ungueltigeEingabe', 'programmierenVorbereiten', { adresse: ADRESSE, art });
  await abgelehnt('nurImFenster', 'programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' }); // Adresse laut Projekt nie vergeben
  projects.setLoaded(prj, dev, { set: ['address'] });
  // Nach dem Umadressieren hört das echte Gerät noch auf die alte Adresse
  const { nachher } = await gut('geraetUmadressieren', { geraet: ADRESSE, adresse: ADRESSE.replace(/\d+$/, '77') });
  assert.match((await abgelehnt('nurImFenster', 'programmierenVorbereiten', { adresse: nachher.adresse, art: 'ganz' })).error, /Adresse noch nicht bekommen/);
  await gut('zuruecknehmen');
  await abgelehnt('nurGanz', 'programmierenVorbereiten', { adresse: ADRESSE, art: 'teilweise' });
  const v = await vorbereiten('ganz');
  assert.deepEqual([v.geraet.adresse, v.verbindung.verbindung, v.schreibt, v.offenLautProjekt], [ADRESSE, x.verbindung, ['Applikation', 'Parameter', 'Gruppenadressen'], ['Applikation', 'Parameter', 'Gruppenadressen']]);
  const plan = L.programHooks.plan;
  const { createProgramActions } = await import('../../src/editor/server/claude/program.js');
  const mit = (item, base = {}) => createProgramActions({ store: projects, approvals: createApprovals(), plan: async (o) => ({ ...await plan(o), ...item }), base: { guardNote: () => ({}), deviceAt: () => d(), fixedConnection: () => v.verbindung, onlyThisDevice: () => {}, isInterface: () => false, ...base } }).actions.programmierenVorbereiten({ prj, adresse: ADRESSE, art: 'ganz' }, () => {});
  assert.ok((await mit({})).freigabe);
  for (const [item, base] of [[{ secureOff: {} }], [{ mask: 0x091a }], [{ mask: 0x57b0 }], [{ ipEnabled: true }], [{ segmentCoupler: true }], [{}, { isInterface: () => true }]]) await assert.rejects(mit(item, base), (e) => e.extra?.code === 'nurImFenster', JSON.stringify(item));
  // Die Adressen der Schnittstelle und ihrer Tunnel gehören der Verbindung selbst
  await x.suche([{ ...x.gefunden[0], tunnelling: { slots: [{ individualAddress: ADRESSE }] } }]);
  await abgelehnt('nurImFenster', 'programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' });
  await x.suche([{ ...x.gefunden[0], tunnelling: undefined }]);
  assert.deepEqual([L.program.latest(), L.device.latestInfo()], [null, null]);
});

test('Während des Planens ist das Gerät belegt, danach wieder frei', async (t) => {
  const { planning } = L.programHooks;
  t.after(() => { L.programHooks.planning = planning; });
  const ablauf = [];
  L.programHooks.planning = (project, devices) => { ablauf.push([project, devices]); const frei = planning(project, devices); return () => { ablauf.push('frei'); frei(); }; };
  const plan = L.programHooks.plan({ project: prj, kind: 'full', device: dev });
  assert.deepEqual(ablauf, [[prj, [dev]]]);
  await plan;
  assert.equal(ablauf.at(-1), 'frei');
  ablauf.length = 0;
  await assert.rejects(L.programHooks.plan({ project: prj, kind: 'full', device: 'gibt-es-nicht' }));
  assert.equal(ablauf.at(-1), 'frei');
});

test('Freigabe hängt auch an den Schlüsseln und Tabellen für KNX Secure', async () => {
  const { createProgramActions } = await import('../../src/editor/server/claude/program.js');
  const plan = L.programHooks.plan;
  let schluessel = 1; let gelesen = 0;
  const secure = { keys: () => ({ toolKey: Uint8Array.of(schluessel) }), tables: () => ({ groupKeys: new Map([[1, 'a']]) }) };
  const base = { guardNote: () => ({}), deviceAt: () => d(), fixedConnection: () => ({ verbindung: 'v' }), onlyThisDevice: () => {}, isInterface: () => false, notBusy: () => {}, add: async (o) => { await o.settled; return o; } };
  const { actions } = createProgramActions({ store: projects, approvals: createApprovals(), plan: async (o) => ({ ...await plan(o), secure }), device: { startInfo: () => { gelesen++; throw new Error('darf nicht lesen'); } }, base });
  const v = await actions.programmierenVorbereiten({ prj, adresse: ADRESSE, art: 'ganz' }, () => {});
  assert.doesNotMatch(JSON.stringify(v), /toolKey|groupKeys/);
  schluessel = 2;
  const o = await actions.programmierenStarten({ prj, adresse: ADRESSE, freigabe: v.freigabe }, () => {});
  assert.deepEqual([o.state, o.error.code, gelesen], ['error', 'freigabeUngueltig', 0]);
});

test('Führt der Weg inzwischen über einen Koppler, den die App umstellen müsste, liest Claude nicht einmal', async () => {
  const v = await vorbereiten('ganz');
  const proxies = projects.blockingProxies;
  const vorher = L.device.latestInfo();
  projects.blockingProxies = () => [{ id: 'proxy' }];
  try { assert.equal((await starten(v)).fehler.code, 'nurImFenster'); } finally { projects.blockingProxies = proxies; }
  assert.equal(L.device.latestInfo(), vorher);
});

test('Während das Projekt exportiert wird, programmiert Claude nicht', async () => {
  const frei = L.exportLock.hold(prj);
  try { await abgelehnt('projectExporting', 'programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' }); } finally { frei(); }
});

test('ganz programmieren, danach ist laut Projekt und Gerät alles gleich', async () => {
  // Ein Objekt mit zwei Adressen: ein verknüpftes Objekt, zwei Verknüpfungen
  for (const ga of [gas[0], gas[5]]) projects.linkDevice(prj, dev, { com: kos[0], ga });
  const r = await programmieren('ganz');
  assert.deepEqual([r.zustand, r.geraet.adresse, r.verbindung.verbindung, r.ergebnis.geschrieben, r.ergebnis.entladen], ['fertig', ADRESSE, x.verbindung, true, false], JSON.stringify(r));
  assert.deepEqual(ALLES.filter((k) => d().loaded[k]), ALLES);
  const v = await verknuepfungen();
  assert.deepEqual([v.imGeraet, v.objekteImGeraet, v.gleich, v.fehlenImGeraet, v.nurImGeraet], [2, 1, 2, [], []]);
  assert.equal((await vorbereiten('teilweise')).schonAktuell, true);
});

test('teilweise programmieren schreibt nur das Geänderte', async () => {
  // Das Testprodukt lädt auch Objekt 5, schreibt dessen Kennung aber nicht. „teilweise“ prüft sie.
  geraet.objects[5].props.get(13).get = () => Uint8Array.of(0x00, 0xfa, 0xaf, 0xc9, 0x11);
  projects.linkDevice(prj, dev, { com: kos[1], ga: gas[1] });
  const v = await vorbereiten('teilweise');
  assert.deepEqual([v.schreibt, v.offenLautProjekt], [['Gruppenadressen'], ['Gruppenadressen']]);
  const r = await starten(v);
  assert.deepEqual([r.zustand, r.ergebnis.geschrieben, r.ergebnis.entladen], ['fertig', true, false], JSON.stringify(r));
  assert.equal(L.program.view(L.program.latest()).items[0].fallback, null);
  assert.equal((await verknuepfungen()).gleich, 3);
});

test('eine Freigabe gilt einmal, für dieses Projekt und nur, solange sich nichts ändert', async () => {
  projects.linkDevice(prj, dev, { com: kos[2], ga: gas[2] });
  const v = await vorbereiten('teilweise');
  for (const freigabe of [undefined, 7, 'x', '__proto__']) await abgelehnt('freigabeUngueltig', 'programmierenStarten', { adresse: ADRESSE, freigabe });
  for (const adresse of [undefined, '14.1.6']) await abgelehnt('freigabeUngueltig', 'programmierenStarten', { adresse, freigabe: v.freigabe });
  projects.linkDevice(prj, dev, { com: kos[3], ga: gas[3] });
  const r = await unberuehrt(() => starten(v));
  assert.deepEqual([r.zustand, r.fehler.code, r.ergebnis], ['fehlgeschlagen', 'freigabeUngueltig', { geschrieben: false, entladen: false }]);
  await abgelehnt('freigabeUngueltig', 'programmierenStarten', { adresse: ADRESSE, freigabe: v.freigabe });
  assert.equal((await programmieren('teilweise')).zustand, 'fertig');
});

test('„teilweise“ wird nie zu „ganz“: Die Prüfsumme im Gerät passt nicht zum gespeicherten Stand', async () => {
  projects.linkDevice(prj, dev, { com: kos[4], ga: gas[4] });
  const pruefsumme = geraet.objects[3].props.get(27);
  const echt = pruefsumme.get;
  pruefsumme.get = () => { const b = echt(); b[b.length - 1] ^= 0xff; return b; };
  const r = await unberuehrt(() => programmieren('teilweise'));
  assert.deepEqual([r.zustand, r.fehler.code, r.ergebnis.geschrieben, r.ergebnis.entladen], ['fehlgeschlagen', 'partialNotPossible', false, false], JSON.stringify(r));
  pruefsumme.get = echt;
  assert.equal((await programmieren('teilweise')).zustand, 'fertig');
});

test('ein anderes Gerät oder eine andere Applikation an der Adresse: nichts geschrieben', async () => {
  const start = L.device.startInfo;
  const mit = async (wie, tu, ia = null) => {
    L.device.startInfo = (...a) => { const job = start(...a); job.settled = job.settled.then(() => { job.result = { ...job.result, ...wie }; if (ia) job.meta.source = { ...job.meta.source, ia }; }); return job; };
    try { return await tu(); } finally { L.device.startInfo = start; }
  };
  const antwortet = async (wie, art = 'ganz', ia = null) => (await mit(wie, () => unberuehrt(() => programmieren(art)), ia)).fehler.code;
  assert.equal(await antwortet({ serial: '00FA07B00099' }), 'andereSeriennummer');
  assert.equal(await antwortet({ application: { manufacturer: 1, number: 2, version: 3 } }), 'differentProgramLoaded');
  assert.equal(await antwortet({ application: { manufacturer: 1, number: 2, version: 3 }, loadState: 0 }), 'differentProgramLoaded', 'auch entladen');
  assert.equal(await antwortet({ application: null, loadState: null }), 'applikationUnbekannt');
  assert.equal(await antwortet({ conflict: true }), 'addressConflict');
  projects.updateDevice(prj, dev, { serialNumber: '00FA07B00001' });
  assert.equal(await antwortet({ serial: null }), 'seriennummerUnbekannt');
  assert.equal(await antwortet({ reachable: false }, 'ganz', ADRESSE), 'nurImFenster', 'eigene USB-Schnittstelle, sie antwortet sich selbst nicht');
  projects.linkDevice(prj, dev, { com: kos[4], ga: gas[6] });
  assert.equal(await antwortet({ loadState: null }, 'teilweise'), 'nichtGeladen');
  const alt = await mit({ loadState: null, memoryApp: true }, () => programmieren('teilweise')); // so antwortet ein altes Gerät (BCU1)
  assert.equal(alt.zustand, 'fertig', JSON.stringify(alt));
  assert.equal(await antwortet({ reachable: false }), 'noReply');
});

test('Recht oder Schlüssel vor dem Schreiben entzogen: nichts geschrieben', async () => {
  const start = L.device.startInfo;
  const v = await vorbereiten('ganz');
  L.device.startInfo = (...a) => { const job = start(...a); job.settled = job.settled.then(() => recht({ bus: 'auslesen' })); return job; };
  const vorher = L.program.latest();
  await unberuehrt(() => abgelehnt('nurAuslesen', 'programmierenStarten', { adresse: ADRESSE, freigabe: v.freigabe }));
  L.device.startInfo = start;
  await recht({ bus: 'programmieren' });
  assert.equal(L.program.latest(), vorher);
});

test('Rechteentzug: beim Verbinden wird nichts geschrieben, mitten im Schreiben läuft es zu Ende', async () => {
  const start = L.program.start;
  const v = await vorbereiten('ganz');
  // Erst nach dem Start entzogen, während die App noch verbindet
  L.program.start = (o) => start({ ...o, beforeRun: () => { createAccessStore({ dataDir: x.ordner }).set(prj, { bus: 'auslesen' }, []); o.beforeRun(); } });
  const vorher = L.program.latest();
  try { await unberuehrt(() => abgelehnt('nurAuslesen', 'programmierenStarten', { adresse: ADRESSE, freigabe: v.freigabe })); } finally { L.program.start = start; }
  assert.notEqual(L.program.latest(), vorher);
  await recht({ bus: 'programmieren' });
  const w = await vorbereiten('ganz');
  const { laeuft } = await bisSchreiben(() => abgelehnt('nurAuslesen', 'programmierenStarten', { adresse: ADRESSE, freigabe: w.freigabe }));
  await recht({ bus: 'auslesen' });
  assert.match((await laeuft).error, /hatte schon begonnen/);
  assert.equal(geraet.snapshot().loaded, true);
  await recht({ bus: 'programmieren' });
});

test('Abbruch mitten im Schreiben: Das Ergebnis nennt das entladene Gerät, „ganz“ holt es zurück', async () => {
  const { laeuft, job } = await bisSchreiben(() => programmieren('ganz'));
  L.program.cancel(job.id);
  const r = await laeuft;
  assert.deepEqual([r.zustand, r.ergebnis.entladen], ['abgebrochen', true], JSON.stringify(r));
  assert.match(r.ergebnis.achtung, /entladen/);
  assert.equal(d().loaded.application, undefined);
  await abgelehnt('nurGanz', 'programmierenVorbereiten', { adresse: ADRESSE, art: 'teilweise' });
  const r2 = await programmieren('ganz');
  assert.deepEqual([r2.zustand, r2.ergebnis.entladen], ['fertig', false], JSON.stringify(r2));
  assert.equal(geraet.snapshot().loaded, true);
  const frei = L.exportLock.hold(prj);
  try { await gut('auftragAbbrechen', { auftrag: r2.auftrag }); } finally { frei(); } // abbrechen geht auch, während exportiert wird
  await recht({ bus: 'auslesen' });
  await abgelehnt('nurAuslesen', 'auftragAbbrechen', { auftrag: r2.auftrag });
  await recht({ bus: 'programmieren' });
});

test('Abbruch im zweiten Anlauf mit kürzeren Telegrammen: Das Ergebnis verschweigt nicht, was der erste geschrieben hat', async () => {
  const w = await vorbereiten('ganz');
  const echt = geraet.receive;
  // Lange Telegramme gehen verloren, sobald das Gerät entladen ist: Die App beginnt mit kürzeren noch einmal
  geraet.receive = (cemi, ...r) => (cemi.length > 30 && geraet.snapshot().loaded === false ? undefined : echt(cemi, ...r));
  let r;
  try {
    const { laeuft, job } = await bisSchreiben(() => starten(w));
    for (let i = 0; i < 60_000 && job.state === 'running' && !L.program.view(job).items[0].apdu?.adapted; i++) await warte(1);
    assert.equal(L.program.view(job).items[0].apdu?.adapted, true);
    L.program.cancel(job.id);
    r = await laeuft;
  } finally { geraet.receive = echt; }
  assert.deepEqual([r.zustand, r.ergebnis?.geschrieben, r.ergebnis?.entladen], ['abgebrochen', true, true], JSON.stringify(r));
  assert.equal((await programmieren('ganz')).zustand, 'fertig');
});

test('während Claude programmiert, startet kein zweiter Auftrag', async () => {
  const a = await vorbereiten('ganz'); const b = await vorbereiten('ganz');
  const erster = starten(a);
  for (let i = 0; i < 500 && !L.device.latestInfo()?.signal; i++) await warte(1);
  await warte(20);
  await abgelehnt('busBelegt', 'programmierenStarten', { adresse: ADRESSE, freigabe: b.freigabe });
  await abgelehnt('busBelegt', 'geraetAuslesen', { adresse: ADRESSE });
  assert.equal((await erster).zustand, 'fertig');
});
