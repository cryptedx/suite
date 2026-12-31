// Mehrere Änderungen in einem Aufruf: im Verlauf ein Schritt, und scheitert eine, steht das Projekt wieder da wie vorher.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { produktDatei, starteProjekt } from './mcp-projekt.mjs';
import { WERKZEUGE } from '../../nightly/claude-zugang.mjs';
import { changeResult } from '../../src/editor/server/claude/live-result.js';
import { isChange } from '../../src/editor/server/claude/structure.js';
import { STEPS } from '../../src/editor/server/claude/together.js';
import { createActions } from '../../src/editor/server/claude/actions.js';
import { flushDeferred } from '../../src/editor/server/store/projects/deferred.js';

let x; let gruppe; let ga; let raum; let ordner;
const T = '1.1.1';
const M = '1.1.2';
const zusammen = (...schritte) => x.gut('aenderungenZusammen', { schritte: schritte.map(([werkzeug, angaben]) => ({ werkzeug, angaben })) });
const scheitert = async (code, ...schritte) => x.abgelehnt(code, 'aenderungenZusammen', { schritte: schritte.map(([werkzeug, angaben]) => ({ werkzeug, angaben })) });
const verlauf = async () => (await x.gut('verlauf')).eintraege.filter((e) => !e.zurueckgenommen);
const geraet = (adresse) => x.gut('geraete').then((r) => r.eintraege.find((e) => e.adresse === adresse));
const adressen = async () => (await x.gut('gruppenadressen')).eintraege;
let zahl; let auswahl; let ko;

// Jede Datei des Projekts außer dem Zwischenspeicher, der sich aus den anderen ergibt
function dateien() {
  flushDeferred();
  const out = {};
  (function lies(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'cache') lies(f); } else out[path.relative(ordner, f)] = fs.readFileSync(f).toString('base64');
    }
  })(ordner);
  return out;
}
const stand = async () => ({ dateien: dateien(), verlauf: await x.gut('verlauf') });

before(async () => {
  x = await starteProjekt({ produkte: { taster: produktDatei('testdevice-0010-def-v11'), module: produktDatei('testdevice-07b0-mmrg-v11') }, geraete: [{ produkt: 'taster', name: 'Taster', address: T }, { produkt: 'module', name: 'Module', address: M }] });
  const { projects, prj } = x;
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  gruppe = projects.addGroupAddress(prj, { parent: main.id, name: 'Schalten' }).id;
  ga = projects.addGroupAddress(prj, { parent: gruppe, name: 'Küche' }).id;
  raum = projects.addSpace(prj, { parent: null, type: 'building', name: 'Haus' }).id;
  ordner = (function finde(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) { const f = path.join(dir, e.name); if (e.name === prj) return f; const r = finde(f); if (r) return r; } return null; })(x.ordner);
  const parameter = async (g) => (await x.gut('parameter', { geraet: g, ab: 0 })).eintraege.filter((e) => e.wert !== undefined);
  zahl = (await parameter(T)).find((e) => /^\d+$/.test(e.wert) && !e.auswahl);
  auswahl = (await parameter(M))[0];
  ko = (await x.gut('kommunikationsobjekte', { geraet: T })).eintraege[0];
  assert.ok(zahl && auswahl && ko && raum && ordner);
});
after(() => x?.ende());

test('viele Änderungen, ein Schritt im Verlauf, und zurück geht es auch in einem', async () => {
  const vorher = await stand();
  const n = String(Number(zahl.wert) + 1);
  const r = await zusammen(
    ['gruppenadresse_anlegen', { gruppe, name: 'Flur' }],
    ['verknuepfen', { geraet: T, ko: ko.ko, gruppenadresse: '#1', trotzAnderemDatentyp: true }],
    ['parameter_setzen', { geraet: T, werte: [{ ref: zahl.ref, wert: n }] }],
    ['geraet_beschriften', { geraet: M, name: 'Modul Flur' }],
    ['gruppenadressen_aendern', { aenderungen: [{ gruppenadresse: ga, name: 'Küche hell' }, { gruppenadresse: '#1', name: 'Flur hell' }] }],
    ['ort_umbenennen', { ort: raum, name: 'Neubau' }],
  );
  assert.deepEqual(r.schritte.map((s) => [s.schritt, s.werkzeug, s.geraet?.adresse]), [[1, 'gruppenadresse_anlegen', undefined], [2, 'verknuepfen', T], [3, 'parameter_setzen', T], [4, 'geraet_beschriften', M], [5, 'gruppenadressen_aendern', undefined], [6, 'ort_umbenennen', undefined]]);
  const neu = r.schritte[0].nachher;
  assert.deepEqual([r.schritte[0].vorher, neu.name], [null, 'Flur']);
  assert.ok(r.schritte[1].nachher.gruppenadressen.some((g) => g.id === neu.id));
  assert.deepEqual([r.schritte[2].vorher[0].wert, r.schritte[2].nachher[0].wert], [zahl.wert, n]);
  assert.deepEqual(r.schritte[4].vorher.map((g) => g.name), ['Küche', 'Flur']);
  assert.equal(r.schritte.some((s) => s.hinweis), false);
  assert.equal((await geraet(M)).name, 'Modul Flur');

  const jetzt = await verlauf();
  assert.equal(jetzt.length, vorher.verlauf.eintraege.length + 1);
  assert.equal(jetzt.at(-1).text, 'MCP: 6 Änderungen zusammen');

  const z = await x.gut('zuruecknehmen');
  assert.equal(z.zurueckgenommen, 'MCP: 6 Änderungen zusammen');
  assert.deepEqual(z.schritte.map((s) => s.schritt), [6, 5, 4, 3, 2, 1]);
  assert.deepEqual([z.schritte[5].vorher, z.schritte[5].nachher], [r.schritte[0].nachher, null]);
  // Beim Verknüpfen kann sich auch die Gruppenadresse ändern
  assert.deepEqual(z.schritte[4].gruppenadresse, { vorher: r.schritte[1].gruppenadresse.nachher, nachher: r.schritte[1].gruppenadresse.vorher });
  assert.deepEqual([(await geraet(M)).name, (await adressen()).map((g) => g.name)], ['Module', ['Küche']]);
  assert.equal((await verlauf()).length, vorher.verlauf.eintraege.length);
});

test('scheitert ein Schritt, ist alles wie vorher: jede Datei, der Verlauf und was ein Fenster schon kennt', async () => {
  // Der Taster hat schon einen gespeicherten Stand, das Modulgerät noch keinen
  await x.gut('parameterSetzen', { geraet: T, werte: [{ ref: zahl.ref, wert: String(Number(zahl.wert) + 2) }] });
  const bekannt = x.projects.getDeviceState(x.prj, x.dev.Taster);
  const vorher = await stand();
  assert.ok(Object.keys(vorher.dateien).length > 3);
  const e = await scheitert('nichtGefunden',
    ['geraet_beschriften', { geraet: M, name: 'Geheimer Zwischenstand' }],
    ['parameter_setzen', { geraet: T, werte: [{ ref: zahl.ref, wert: zahl.wert }] }],
    ['parameter_setzen', { geraet: M, werte: [{ ref: auswahl.ref, wert: auswahl.auswahl?.find((a) => a.wert !== auswahl.wert)?.wert ?? String(Number(auswahl.wert) + 1) }] }],
    ['gruppenadresse_anlegen', { gruppe, name: 'Neu' }],
    ['verknuepfen', { geraet: T, ko: ko.ko, gruppenadresse: '9/9/9' }]);
  assert.equal(e.schritt, 5);
  assert.match(e.error, /^Schritt 5 \(verknuepfen\): Die Gruppenadresse gibt es im Projekt nicht\. Es wurde nichts geändert\.$/);
  assert.ok(!JSON.stringify(e).includes('Geheimer'));
  assert.deepEqual(await stand(), vorher);
  assert.deepEqual([(await geraet(M)).name, (await adressen()).length], ['Module', 1]);
  // Ein offenes Gerätefenster kennt noch den alten Stand und darf damit speichern
  const gespeichert = x.projects.putDeviceState(x.prj, x.dev.Taster, { ...bekannt, values: { ...bekannt.values, [zahl.ref]: zahl.wert } }, { base: bekannt.changedAt });
  assert.equal(gespeichert.values[zahl.ref], zahl.wert);
});

test('nach dem Scheitern sind auch Sicherungen und die berechneten Angaben der Objekte vom richtigen Stand', async () => {
  const { projects, prj, dev } = x;
  const sicherungen = () => projects.listSnapshots(prj).checkpoints.length;
  const name = (await geraet(M)).name;
  const weg = [['geraet_beschriften', { geraet: M, name: 'Zwischenstand' }], ['gruppenadresse_anlegen', { gruppe, name: 'Eins' }], ['gruppenadresse_anlegen', { gruppe, name: 'Zwei' }], ['gruppenadresse_loeschen', { gruppenadresse: '#2' }], ['gruppenadresse_loeschen', { gruppenadresse: '#3' }]];
  const vorher = sicherungen();
  assert.equal((await scheitert('nichtGefunden', ...weg, ['ort_umbenennen', { ort: 'gibtesnicht', name: 'x' }])).schritt, 6);
  assert.equal((await geraet(M)).name, name);
  // Eine weitere Sicherung brächte nichts Neues: Die letzte zeigt genau diesen Stand
  assert.equal(projects.checkpoint(prj, 'removeGroupAddress'), null);
  assert.ok(sicherungen() <= vorher + 1);
  // Gelingt es, gibt es eine Sicherung vom Stand davor, keine von zwischendrin
  await x.gut('ortUmbenennen', { ort: raum, name: 'Neubau' });
  const n = sicherungen();
  await zusammen(...weg);
  assert.equal(sicherungen(), n + 1);
  await x.gut('zuruecknehmen');
  // Ohne Löschen gibt es keine
  await zusammen(['ort_umbenennen', { ort: raum, name: 'Haus' }]);
  assert.equal(sicherungen(), n + 1);

  // Beim Verknüpfen rechnet die App die Angaben der Objekte sofort neu, mit dem Zwischenstand
  await projects.settleFacts();
  assert.equal(projects.factsPendingOf(prj, dev.Taster), false);
  await scheitert('nichtGefunden', ['parameter_setzen', { geraet: T, werte: [{ ref: zahl.ref, wert: '5' }] }], ['verknuepfen', { geraet: T, ko: ko.ko, gruppenadresse: ga }], ['ort_umbenennen', { ort: 'gibtesnicht', name: 'x' }]);
  assert.equal(projects.factsPendingOf(prj, dev.Taster), true);
  await projects.settleFacts();
  assert.equal(projects.factsPendingOf(prj, dev.Taster), false);
});

test('auch nach einem Programmfehler ist alles wie vorher, und was sich nicht zurückstellen lässt, wird gemeldet', async () => {
  const { projects, prj, dev } = x;
  const vorher = await stand();
  const setze = (wert) => { const s = projects.getDeviceState(prj, dev.Taster); projects.putDeviceState(prj, dev.Taster, { ...s, values: { ...s.values, [zahl.ref]: wert } }); };
  assert.throws(() => projects.allOrNothing(prj, [dev.Taster, dev.Module], () => { setze('9'); projects.updateSpace(prj, raum, { name: 'x' }); throw new TypeError('kaputt'); }), TypeError);
  assert.deepEqual(await stand(), vorher);
  assert.equal(projects.allOrNothing(prj, [dev.Taster], () => { setze('9'); return 'fertig'; }), 'fertig');
  assert.equal(projects.getDeviceState(prj, dev.Taster).values[zahl.ref], '9');

  // Ein Programmfehler in einem Schritt bleibt einer. Seine Meldung geht nicht als Antwort an das KI-Programm.
  const { write } = createActions({ ...projects, updateSpace: () => { throw new TypeError('kaputt'); } });
  assert.throws(() => write.aenderungenZusammen({ prj, schritte: [{ werkzeug: 'ort_umbenennen', angaben: { ort: raum, name: 'x' } }] }).run(), (e) => e instanceof TypeError && e.message === 'kaputt');

  // Die Ansichten lassen sich nach dem ersten Schreiben nicht mehr schreiben, ein Teil lässt sich deshalb nicht zurückstellen
  await x.gut('ortUmbenennen', { ort: raum, name: 'Altbau' });
  assert.ok((await verlauf()).length);
  const { renameSync } = fs;
  const { events } = x.locals;
  const gemeldet = [];
  let geschrieben = 0;
  try {
    x.locals.events = { ...events, projectChanged: (p) => { gemeldet.push(p); } };
    fs.renameSync = (a, b) => { if (path.dirname(b) === path.join(ordner, 'view') && geschrieben++) throw Object.assign(new Error('voll'), { code: 'ENOSPC' }); renameSync(a, b); };
    const e = await scheitert('halbGeaendert', ['parameter_setzen', { geraet: T, werte: [{ ref: zahl.ref, wert: '8' }] }], ['verknuepfen', { geraet: T, ko: ko.ko, gruppenadresse: '9/9/9' }]);
    assert.match(e.error, /Verlauf ist deshalb geleert/);
  } finally { fs.renameSync = renameSync; x.locals.events = events; }
  // Das offene Fenster lädt nach und zeigt, was jetzt wirklich drinsteht
  assert.deepEqual(gemeldet, [prj]);
  assert.equal((await verlauf()).length, 0);
});

test('Falsches fällt auf, bevor der erste Schritt läuft', async () => {
  const vorher = await stand();
  const gut = ['geraet_beschriften', { geraet: M, name: 'Anders' }];
  const anlegen = ['gruppenadresse_anlegen', { gruppe, name: 'Neu' }];
  const faelle = [
    [2, gut, ['zuruecknehmen', {}]], [2, gut, ['aenderungen_zusammen', { schritte: [] }]], [2, gut, ['telegramm_senden', { gruppenadresse: ga, wert: true }]], [2, gut, ['parameterSetzen', {}]], [2, gut, ['toString', {}]], [1, [undefined, {}]], [2, gut, [['ort_umbenennen'], { ort: raum, name: 'x' }]],
    [2, gut, ['ort_umbenennen', undefined]], [2, gut, ['ort_umbenennen', []]],
    // Ein Tippfehler in einer freiwilligen Angabe fiele sonst nicht auf
    [2, gut, ['verknuepfen', { geraet: T, ko: ko.ko, gruppenadresse: ga, sendent: true }]], [2, gut, ['ort_umbenennen', { projekt: 'anderes', ort: raum, name: 'x' }]],
    // Verweise nach vorn, auf sich selbst, auf ein anderes Werkzeug, ins Leere
    [1, ['gruppenadresse_loeschen', { gruppenadresse: '#2' }], anlegen], [1, ['gruppenadresse_loeschen', { gruppenadresse: '#1' }]], [2, gut, ['gruppenadresse_loeschen', { gruppenadresse: '#1' }]],
    ...['#0', '#9', '#x', '#', '#1.0', '# 1'].map((v) => [2, anlegen, ['gruppenadresse_loeschen', { gruppenadresse: v }]]), [2, anlegen, ['gruppenadressen_aendern', { aenderungen: [{ gruppenadresse: ga, name: 'x' }, { gruppenadresse: '#2', name: 'x' }] }]],
  ];
  for (const [n, ...schritte] of faelle) {
    const e = await scheitert('ungueltigeEingabe', ...schritte);
    assert.equal(e.schritt, n, JSON.stringify(schritte));
  }
  // Auch der Grund ist der richtige, sonst sucht das KI-Programm an der falschen Stelle
  assert.match((await scheitert('ungueltigeEingabe', gut, ['ort_umbenennen', []])).error, /„angaben“ fehlt/);
  assert.match((await scheitert('ungueltigeEingabe', gut, ['gruppenadresse_loeschen', { gruppenadresse: '#1' }])).error, /„#1“ muss auf einen früheren Schritt mit „gruppenadresse_anlegen“ oder „gruppe_anlegen“ zeigen/);
  assert.equal((await scheitert('nichtGefunden', gut, ['parameter_setzen', { geraet: '9.9.9', werte: [{ ref: 'x', wert: 1 }] }])).schritt, 2);
  const viele = (n) => ['gruppenadressen_aendern', { aenderungen: Array.from({ length: n }, () => ({ gruppenadresse: ga, name: 'x' })) }];
  const werte = (n) => ['parameter_setzen', { geraet: T, werte: Array.from({ length: n }, () => ({ ref: zahl.ref, wert: '1' })) }];
  for (const schritte of [undefined, [], 'x', Array.from({ length: 51 }, () => ({ werkzeug: gut[0], angaben: gut[1] }))]) await x.abgelehnt('ungueltigeEingabe', 'aenderungenZusammen', { schritte });
  assert.match((await scheitert('ungueltigeEingabe', gut, viele(150), werte(50), werte(1))).error, /200/);
  assert.deepEqual(await stand(), vorher);
});

test('war es schon so, steht kein Schritt im Verlauf; nur teils so, steht es am einzelnen Schritt', async () => {
  await x.gut('geraetBeschriften', { geraet: M, name: 'Module' });
  const n = (await verlauf()).length;
  const nichts = await zusammen(['geraet_beschriften', { geraet: M, name: 'Module' }], ['gruppenadressen_aendern', { aenderungen: [{ gruppenadresse: ga, name: 'Küche' }] }]);
  assert.match(nichts.hinweis, /schon so/);
  assert.equal((await verlauf()).length, n);
  const teils = await zusammen(['geraet_beschriften', { geraet: M, name: 'Module' }], ['geraet_beschriften', { geraet: T, name: 'Taster zwei' }]);
  assert.deepEqual([teils.hinweis, /schon so/.test(teils.schritte[0].hinweis), teils.schritte[1].hinweis], [undefined, true, undefined]);
  assert.equal((await verlauf()).length, n + 1);
  await x.gut('zuruecknehmen');
  // Beim Verknüpfen zählt auch, was sich an der Gruppenadresse ändert
  assert.deepEqual([{ dpt: '1.001' }, { dpt: '' }].map((nachher) => isChange({ vorher: 1, nachher: 1, gruppenadresse: { vorher: { dpt: '' }, nachher } })), [true, false]);
  // Eine gelöschte und eine gesetzte Beschreibung sehen in Vorher und Nachher gleich aus wie nichts
  const text = await zusammen(['geraet_beschriften', { geraet: M, beschreibung: 'Neu' }]);
  assert.equal(text.hinweis, undefined);
});

test('eine ersetzte Beschreibung holt auch hier nur das Fenster zurück', async () => {
  const ersetzen = ['geraet_beschriften', { geraet: M, beschreibung: 'Anders', beschreibungErsetzen: true }];
  assert.equal((await scheitert('beschreibungVorhanden', ['geraet_beschriften', { geraet: M, beschreibung: 'Anders' }])).schritt, 1);
  // Danach darf nichts mehr scheitern können: Am Zurückstellen ließe sich messen, ob der geratene Text schon dastand
  for (const schritt of [ersetzen, ['gruppenadressen_aendern', { aenderungen: [{ gruppenadresse: ga, name: 'x' }], beschreibungErsetzen: true }]]) {
    const e = await scheitert('ungueltigeEingabe', schritt, ['ort_umbenennen', { ort: raum, name: 'Haus' }]);
    assert.equal(e.schritt, 1);
    assert.match(e.error, /nur im letzten Schritt/);
  }
  await zusammen(['ort_umbenennen', { ort: raum, name: 'Haus' }], ['geraet_beschriften', { geraet: T, name: 'Taster', beschreibungErsetzen: false }], ersetzen);
  await x.abgelehnt('nurImFenster', 'zuruecknehmen');
  // Derselbe Text noch einmal: Ginge das Zurücknehmen hier, hätte es verraten, dass er stimmt
  await zusammen(['ort_umbenennen', { ort: raum, name: 'Altbau' }], ersetzen);
  await x.abgelehnt('nurImFenster', 'zuruecknehmen');
  await x.gut('geraetBeschriften', { ...ersetzen[1], name: 'Modul' });
  await x.abgelehnt('nurImFenster', 'zuruecknehmen');
  const text = (name) => ({ aenderungen: [{ gruppenadresse: ga, name, beschreibung: 'Text' }], beschreibungErsetzen: true });
  await x.gut('gruppenadressenAendern', text('Eins'));
  await x.gut('gruppenadressenAendern', text('Zwei'));
  await x.abgelehnt('nurImFenster', 'zuruecknehmen');
});

test('dauert es zu lange am Stück, bleibt nichts, und die Antwort sagt, wie viel ginge', async () => {
  // Solange die Änderungen laufen, steht die App: Sie darf den Bus und das Fenster nicht sekundenlang aufhalten
  const { write } = createActions(x.projects, { togetherMs: -1 });
  const schritt = (name) => ({ werkzeug: 'ort_umbenennen', angaben: { ort: raum, name } });
  const mach = (...schritte) => write.aenderungenZusammen({ prj: x.prj, schritte }).run();
  // Nach einem ⌘Z nennt die Übersicht der App noch dessen Uhrzeit. Erst eine Änderung gleicht sie wieder ab.
  await x.gut('ortUmbenennen', { ort: raum, name: 'Vorher' });
  const vorher = await stand();
  assert.throws(() => mach(schritt('Eins'), schritt('Zwei'), schritt('Drei')), (e) => e.status === 409 && e.extra.code === 'zuLange' && /Nach 1 von 3 /.test(e.message));
  assert.deepEqual(await stand(), vorher);
  // Ein einzelner Schritt geht immer
  assert.equal(mach(schritt('Vorher')).schritte.length, 1);
});

test('wird eines der Geräte gerade programmiert oder das Recht entzogen, ändert sich nichts', async () => {
  const schritte = [['ort_umbenennen', { ort: raum, name: 'Anders' }], ['geraet_beschriften', { geraet: M, name: 'Anders' }], ['geraet_beschriften', { geraet: T, name: 'Anders' }]];
  const vorher = await stand();
  const { programQueue } = x.locals;
  const { deviceBusy } = programQueue;
  try {
    programQueue.deviceBusy = (prj, [id]) => id === x.dev.Taster;
    await scheitert('deviceBusy', ...schritte);
  } finally { programQueue.deviceBusy = deviceBusy; }
  const { devicesAhead } = x.projects;
  const geladen = [];
  try {
    x.projects.devicesAhead = async (prj, ids, opts) => { geladen.push([ids, opts.facts]); const r = await devicesAhead(prj, ids, opts); await x.fenster('PUT', `claude-access/${prj}`, { right: 'lesen' }); return r; };
    await scheitert('nurLesen', ...schritte);
  } finally { x.projects.devicesAhead = devicesAhead; await x.fenster('PUT', `claude-access/${x.prj}`, { right: 'aendern' }); }
  assert.deepEqual(geladen, [[[x.dev.Module, x.dev.Taster], false]]);
  assert.deepEqual(await stand(), vorher);
});

test('der Tab zeigt die Zeilen aller Schritte und zu jeder das Gerät, gesperrte Werte nie', () => {
  const p = (wert) => [{ ref: 'r', name: 'Zeit', seite: 'Allgemein', wert }];
  const schritte = [
    { schritt: 1, werkzeug: 'parameter_setzen', geraet: { adresse: '1.1.1', name: 'A' }, vorher: p('1'), nachher: p('2') },
    { schritt: 2, werkzeug: 'parameter_setzen', geraet: { adresse: '1.1.2', name: 'B' }, vorher: p('4711'), nachher: p(undefined) },
    { schritt: 3, werkzeug: 'gruppenadressen_aendern', vorher: [{ id: 'g', adresse: '1/2/3', name: 'Alt' }], nachher: [{ id: 'g', adresse: '1/2/3', name: 'Neu' }] },
  ];
  const r = changeResult({ schritte });
  assert.deepEqual(r, { count: 3, rows: [
    { label: 'Zeit', page: '1.1.1 › Allgemein', field: 'value', before: '1', after: '2' },
    { label: 'Zeit', page: '1.1.2 › Allgemein', field: 'value', locked: true },
    { label: '1/2/3', field: 'name', before: 'Alt', after: 'Neu' },
  ] });
  assert.equal(changeResult({ schritte, hinweis: 'Es war schon so.' }).unchanged, true);
  // Noch ohne Adresse zählt der Name
  assert.equal(changeResult({ schritte: [{ ...schritte[0], geraet: { adresse: '', name: 'Neu' } }] }).rows[0].page, 'Neu › Allgemein');
  const viele = changeResult({ schritte: Array.from({ length: 80 }, (_, i) => ({ schritt: i + 1, vorher: { id: `g${i}`, name: 'a' }, nachher: { id: `g${i}`, name: 'b' } })) });
  assert.deepEqual([viele.count, viele.rows.length, viele.more], [80, 50, 30]);
});

test('erlaubt sind genau die Werkzeuge, die nur das Projekt ändern, mit genau ihren Angaben', () => {
  const nurProjekt = WERKZEUGE.filter((w) => !w.annotations.readOnlyHint && !w.annotations.openWorldHint && !['zuruecknehmen', 'im_verlauf_springen', 'verbindung_waehlen', 'auftrag_abbrechen', 'aenderungen_zusammen', 'applikation_aktualisieren'].includes(w.name));
  assert.deepEqual(Object.fromEntries(nurProjekt.map((w) => [w.name, { aktion: w.aktion, angaben: Object.keys(w.inputSchema.properties).filter((k) => k !== 'projekt').sort() }])), Object.fromEntries(Object.entries(STEPS).map(([k, s]) => [k, { aktion: s.aktion, angaben: [...s.angaben].sort() }])));
  const w = WERKZEUGE.find((y) => y.name === 'aenderungen_zusammen');
  assert.deepEqual(w.inputSchema.properties.schritte.items.properties.werkzeug.enum, Object.keys(STEPS));
});

test('ein gesperrtes Feld hält alles auf, und auch ein verschlüsseltes Projekt steht danach wieder da wie vorher', async () => {
  const { projects, prj, dev } = x;
  const jetzt = () => JSON.stringify([projects.readProjectShared(prj), projects.getDeviceState(prj, dev.Taster), projects.getDeviceState(prj, dev.Module)]);
  const schritte = (letzter) => [['geraet_beschriften', { geraet: M, name: 'Zwischenstand' }], ['parameter_setzen', { geraet: T, werte: [{ ref: zahl.ref, wert: '6' }] }], letzter];
  const fremd = { ...projects, localizedTemplate: (...a) => { const t = projects.localizedTemplate(...a); return { ...t, params: { ...t.params, ...(t.params[auswahl.ref] ? {} : { [zahl.ref]: { ...t.params[zahl.ref], text: 'Passwort' } }) } }; } };
  const vorher = jetzt();
  const { write } = createActions(fremd);
  assert.throws(() => write.aenderungenZusammen({ prj, schritte: schritte(['ort_umbenennen', { ort: raum, name: 'x' }]).map(([werkzeug, angaben]) => ({ werkzeug, angaben })) }).run(), (e) => e.extra.code === 'gesperrterParameter' && e.extra.schritt === 2 && !e.message.includes('6'));
  assert.equal(jetzt(), vorher);
  await projects.setPassword(prj, { newPassword: 'projekt-passwort' });
  await scheitert('nichtGefunden', ...schritte(['ort_umbenennen', { ort: 'gibtesnicht', name: 'x' }]));
  assert.equal(jetzt(), vorher);
  // Überall steht der Name, den das Gerät danach hat
  assert.equal((await zusammen(...schritte(['ort_umbenennen', { ort: raum, name: 'Neu' }]))).schritte[0].geraet.name, 'Zwischenstand');
  assert.equal((await geraet(M)).name, 'Zwischenstand');
});
