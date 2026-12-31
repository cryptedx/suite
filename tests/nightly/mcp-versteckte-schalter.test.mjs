// Versteckte Schalter über den MCP-Server: nur mit eigener Freigabe je Projekt, Geheimes nie, und der Wert kommt bis ins Gerät.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setTimeout as warte } from 'node:timers/promises';
import { ADRESSE, starteAnlage } from './claude-anlage.mjs';
import { erfundenesGeraet, starteProjekt } from './mcp-projekt.mjs';
import { GEHEIM, mitSchalter, OBJEKT, SCHALTER, STELLE, ZEIT } from './schalter-produkt.mjs';
import { createAccessStore } from '../../src/editor/server/claude/access.js';
import { createActions } from '../../src/editor/server/claude/actions.js';
import { loadDevice } from '../../src/editor/server/claude/device.js';
import { SWITCHED } from '../../src/editor/server/claude/switches.js';
import { kindOf } from '../../src/editor/server/claude/live.js';
import { exportKnxproj } from '../../src/editor/server/knxproj/export.js';
import { importKnxproj } from '../../src/editor/server/knxproj/import.js';
import { computeMemory } from '../../src/shared/core/memory.js';
import { dataLayout } from '../../src/shared/repo/data-layout.mjs';
import { WERKZEUGE } from '../../nightly/claude-zugang.mjs';

const EINS = '1.1.1';
const ZWEI = '1.1.2';
let x;
const freigabe = (hidden) => x.fenster('PUT', `claude-access/${x.prj}`, { hidden });
const recht = (right) => x.fenster('PUT', `claude-access/${x.prj}`, { right });
const setzen = (wert, mehr = {}) => ({ geraet: EINS, werte: [{ ref: SCHALTER, wert }], ...mehr });
const geraetVon = (prj, id, projects = x.projects) => projects.readProjectShared(prj).devices.find((d) => d.id === id);
const gespeichert = (name = 'Eins') => x.projects.getDeviceState(x.prj, x.dev[name])?.values?.[SCHALTER];
const speicher = (prj, id, projects = x.projects) => { const { st } = loadDevice(projects, prj, geraetVon(prj, id, projects)); return [...computeMemory(st.model, st.values).segments[0].bytes]; };
const imSpeicher = (name = 'Eins') => speicher(x.prj, x.dev[name])[STELLE];
const objekt = async (geraet = EINS) => (await x.gut('kommunikationsobjekte', { geraet, suche: 'Diagnose' })).eintraege.find((k) => k.ko === OBJEKT);
const zusammen = (...schritte) => ({ schritte: schritte.map((angaben) => ({ werkzeug: 'parameter_setzen', angaben })) });

before(async () => { x = await starteProjekt({ produkte: { a: mitSchalter() }, geraete: [{ produkt: 'a', name: 'Eins', address: EINS }, { produkt: 'a', name: 'Zwei', address: ZWEI }] }); });
after(() => x?.ende());
// Jeder Test beginnt mit Freigabe und zurückgestellten Schaltern
beforeEach(async () => {
  await recht('aendern');
  await freigabe(true);
  for (const geraet of [EINS, ZWEI]) await x.gut('parameterSetzen', { ...setzen('0'), geraet, verknuepfungenLoesen: true });
});

test('ohne Freigabe geht nichts, und die Antworten verraten nicht, was es gibt', async () => {
  const neu = x.projects.createProject({ name: 'Neu' }).id;
  assert.equal((await x.gut('projekte')).projekte.find((p) => p.id === neu).versteckteEinstellungen, false);
  await freigabe(false);
  assert.equal((await x.gut('projekte')).projekte.find((p) => p.id === x.prj).versteckteEinstellungen, false);
  await x.abgelehnt('nichtFreigegeben', 'versteckteEinstellungen', { geraet: EINS });
  for (const ref of [SCHALTER, GEHEIM]) for (const a of ['parameterProbelauf', 'parameterSetzen']) await x.abgelehnt('nichtFreigegeben', a, { geraet: EINS, werte: [{ ref, wert: '1' }] });
  await x.abgelehnt('nichtFreigegeben', 'aenderungenZusammen', zusammen(setzen('1')));
  assert.equal(gespeichert(), undefined);
  // Der Weg zum Objekt nennt das Werkzeug, auch mit Freigabe nur das
  for (const an of [false, true]) {
    await freigabe(an);
    const plan = await x.gut('einblendenPlanen', { geraet: EINS, ko: OBJEKT });
    assert.deepEqual(plan.wege, []);
    assert.match(plan.hinweis, /versteckte_einstellungen/);
    assert.ok(!JSON.stringify(plan).includes('Werksdiagnose'));
  }
  for (const a of ['parameter', 'einstellungSuchen']) assert.ok(!(await x.gut(a, { geraet: EINS, suche: 'Werksdiagnose' })).eintraege.length);
});

test('die Freigabe setzt nur das Fenster, nur allein und nur mit Zugriff auf das Projekt', async () => {
  const put = (body) => x.fenster('PUT', `claude-access/${x.prj}`, body);
  for (const body of [{ hidden: 1 }, { hidden: 'true' }, { hidden: null }, { hidden: true, right: 'lesen' }, { hidden: true, bus: 'aus' }, { hidden: true, extra: { name: 'werte', on: false } }]) await assert.rejects(put(body), /: 400/, JSON.stringify(body));
  await put({ bus: 'auslesen' });
  await put({ bus: 'aus' });
  const mein = (r) => r.projects.find((p) => p.id === x.prj);
  assert.equal(mein(await x.fenster('GET', 'claude-access')).hidden, true);
  assert.equal(mein(await recht('aus')).hidden, false);
  await assert.rejects(freigabe(true), /: 409/);
  assert.equal(mein(await recht('lesen')).hidden, false);
});

test('Rechtedatei: nur ein echtes Ja zählt, und eine Kopie bekommt keine Freigabe', () => {
  const ordner = fs.mkdtempSync(`${x.ordner}/rechte-`);
  const store = createAccessStore({ dataDir: ordner });
  const datei = dataLayout(ordner).editor.claudeAccess;
  assert.equal(store.hidden('p1'), false);
  store.set('p1', { hidden: true }, ['p1', 'p2']);
  assert.deepEqual([store.hidden('p1'), store.hidden('p2'), store.right('p1')], [true, false, 'lesen']);
  store.copied('p1', 'p2', ['p1', 'p2']);
  assert.equal(store.hidden('p2'), false);
  for (const versteckt of [{ p1: 1 }, { p1: 'true' }, [true], 'p1', true, null]) { fs.writeFileSync(datei, JSON.stringify({ p1: 'aendern', versteckt })); assert.equal(store.hidden('p1'), false, JSON.stringify(versteckt)); }
  fs.writeFileSync(datei, JSON.stringify({ p1: 'aus', versteckt: { p1: true } }));
  assert.equal(store.hidden('p1'), false);
  fs.writeFileSync(datei, '{kaputt');
  assert.equal(store.hidden('p1'), false);
});

test('„Nur lesen“: ansehen und ausprobieren ja, setzen nein', async () => {
  await recht('lesen');
  await x.gut('versteckteEinstellungen', { geraet: EINS });
  await x.gut('parameterProbelauf', setzen('1'));
  await x.abgelehnt('nurLesen', 'parameterSetzen', setzen('1'));
});

test('die Liste nennt Wert, Auswahl und was daran hängt, von Geheimem nur den Namen', async () => {
  const { gesamt, eintraege, geraet } = await x.gut('versteckteEinstellungen', { geraet: EINS });
  assert.deepEqual([gesamt, geraet.adresse], [2, EINS]);
  assert.deepEqual(eintraege, [
    { ref: SCHALTER, name: 'Werksdiagnose', wert: '0', anzeige: 'Aus', auswahl: [{ wert: '0', text: 'Aus' }, { wert: '1', text: 'An' }], typ: 'enum', aenderbar: true, wirkt: true, steuert: { gesamt: 1, namen: ['946 · Diagnose · Status'] } },
    { ref: GEHEIM, name: 'Zugangscode aktiv', gesperrt: true },
  ]);
  assert.equal((await x.gut('versteckteEinstellungen', { geraet: EINS, suche: 'werks' })).gesamt, 1);
});

test('Geheimes bleibt auch mit Freigabe gesperrt, einzeln und zusammen mit anderem', async () => {
  const geheim = { ref: GEHEIM, wert: '1' };
  for (const werte of [[geheim], [{ ref: SCHALTER, wert: '1' }, geheim], [{ ref: GEHEIM, wert: 'falsch' }]]) for (const a of ['parameterProbelauf', 'parameterSetzen']) await x.abgelehnt('gesperrterParameter', a, { geraet: EINS, werte });
  assert.equal(gespeichert(), undefined);
});

test('erst durchrechnen, dann setzen, auch zusammen mit dem, was dadurch erscheint', async () => {
  const probe = await x.gut('parameterProbelauf', setzen('1'));
  assert.deepEqual([probe.vorher[0].anzeige, probe.nachher[0].anzeige, probe.nachher[0].name], ['Aus', 'An', 'Werksdiagnose']);
  // Die Diagnosezeit hängt auch am geheimen Schalter, deshalb steht nur der Hinweis da
  assert.deepEqual([probe.erscheint.eintraege.map((e) => e.name), /gesperrten Feld/.test(probe.hinweis)], [['Diagnose'], true]);
  assert.equal(gespeichert(), undefined);
  await x.abgelehnt('ungueltigerWert', 'parameterSetzen', setzen('2'));
  await x.abgelehnt('unbekannterParameter', 'parameterSetzen', { geraet: EINS, werte: [{ ref: 'gibt-es-nicht', wert: '1' }] });
  const r = await x.gut('parameterSetzen', { geraet: EINS, werte: [{ ref: SCHALTER, wert: 'An' }, { ref: ZEIT, wert: 42 }] });
  assert.deepEqual(r.nachher.map((n) => n.wert).sort(), ['1', '42']);
  assert.deepEqual([gespeichert(), imSpeicher(), (await objekt())?.nummer], ['1', 1, 946]);
  assert.equal((await x.gut('versteckteEinstellungen', { geraet: EINS })).eintraege[0].anzeige, 'An');
  assert.match((await x.gut('parameterSetzen', setzen('1'))).hinweis, /schon so/);
});

test('normales Bearbeiten behält den Wert, Zurücknehmen und Standard entfernen ihn sauber', async () => {
  await x.gut('parameterSetzen', setzen('1'));
  assert.match((await x.gut('verlauf')).eintraege.at(-1).text, /Werksdiagnose/);
  await x.gut('parameterSetzen', { geraet: EINS, werte: [{ ref: ZEIT, wert: 33 }] });
  assert.deepEqual([gespeichert(), imSpeicher()], ['1', 1]);
  await x.gut('zuruecknehmen');
  assert.equal(gespeichert(), '1');
  const zurueck = await x.gut('zuruecknehmen');
  assert.deepEqual([zurueck.vorher[0].anzeige, zurueck.nachher[0].anzeige], ['An', 'Aus']);
  assert.deepEqual([gespeichert(), imSpeicher(), await objekt()], [undefined, 0, undefined]);
  await x.gut('parameterSetzen', setzen('1'));
  await x.gut('parameterSetzen', setzen('0'));
  assert.deepEqual([gespeichert(), imSpeicher()], [undefined, 0]);
});

test('mehrere Geräte in einem Schritt', async () => {
  await x.gut('aenderungenZusammen', zusammen(setzen('1'), { ...setzen('1'), geraet: ZWEI }));
  assert.deepEqual([gespeichert('Eins'), gespeichert('Zwei')], ['1', '1']);
  await x.gut('zuruecknehmen');
  assert.deepEqual([gespeichert('Eins'), gespeichert('Zwei')], [undefined, undefined]);
});

test('eine Verknüpfung fällt nur mit ausdrücklichem Ja weg', async () => {
  await x.gut('parameterSetzen', setzen('1'));
  const haupt = x.projects.addGroupAddress(x.prj, { parent: null, name: 'Test' });
  const mitte = x.projects.addGroupAddress(x.prj, { parent: haupt.id, name: 'Test' });
  const ga = x.projects.addGroupAddress(x.prj, { parent: mitte.id, name: 'Diagnose' }).id;
  await x.gut('verknuepfen', { geraet: EINS, ko: OBJEKT, gruppenadresse: ga });
  assert.equal((await x.gut('parameterProbelauf', setzen('0'))).verknuepfungenFallenWeg.gesamt, 1);
  await x.abgelehnt('verknuepfungenFallenWeg', 'parameterSetzen', setzen('0'));
  assert.equal(gespeichert(), '1');
  await x.gut('parameterSetzen', setzen('0', { verknuepfungenLoesen: true }));
  assert.equal(geraetVon(x.prj, x.dev.Eins).links?.[OBJEKT], undefined);
  await x.gut('zuruecknehmen');
  assert.deepEqual([gespeichert(), (await objekt()).gruppenadressen.length], ['1', 1]);
});

test('Freigabe entzogen: Der Wert bleibt, aber kein Schritt über ihn hinweg, weder vor noch zurück', async () => {
  const anfang = (await x.gut('verlauf')).eintraege.filter((e) => !e.zurueckgenommen).at(-1).schritt;
  await x.gut('aenderungenZusammen', zusammen(setzen('1')));
  const letzter = (await x.gut('verlauf')).eintraege.at(-1).schritt;
  await freigabe(false);
  await x.abgelehnt('nichtFreigegeben', 'zuruecknehmen');
  await x.abgelehnt('nichtFreigegeben', 'verlaufSpringen', { bis: anfang });
  await x.gut('parameterSetzen', { geraet: EINS, werte: [{ ref: ZEIT, wert: 21 }] });
  assert.deepEqual([gespeichert(), imSpeicher()], ['1', 1]);
  await x.gut('zuruecknehmen');
  await freigabe(true);
  await x.gut('zuruecknehmen');
  await freigabe(false);
  await x.abgelehnt('nichtFreigegeben', 'verlaufSpringen', { bis: letzter });
  assert.equal(gespeichert(), undefined);
  await freigabe(true);
  await x.gut('verlaufSpringen', { bis: letzter });
  assert.equal(gespeichert(), '1');
});

test('der Wert übersteht Export und Import, das Speicherabbild bleibt gleich', async () => {
  await x.gut('parameterSetzen', { geraet: EINS, werte: [{ ref: SCHALTER, wert: '1' }, { ref: ZEIT, wert: 42 }] });
  const { buffer } = await exportKnxproj({ projects: x.projects, catalog: null, prj: x.prj, masterSource: x.projects.masterSource });
  const { project } = await importKnxproj({ projects: x.projects, buffer, fileName: 'kopie.knxproj', allowSameId: true, adoptMaster: false });
  assert.notEqual(project.id, x.prj);
  const neu = x.projects.readProjectShared(project.id).devices.find((d) => d.name === 'Eins');
  assert.equal(x.projects.getDeviceState(project.id, neu.id).values[SCHALTER], '1');
  assert.deepEqual(speicher(project.id, neu.id), speicher(x.prj, x.dev.Eins));
});

// Erfundene Applikation für Fälle, die das Testprodukt nicht hat
const auswahl = { kind: 'enum', enums: [{ v: '0', text: 'Aus' }, { v: '1', text: 'An' }] };
let wid = 0;
const wahl = (ref, inhalt) => ({ t: 'choose', ref, whens: [{ wid: ++wid, test: '1', def: false, children: inhalt }] });
const p = (ref) => ({ t: 'p', ref });
function erfunden(params, dynamic, { coms, moduleDefs = {}, ...opts } = {}, frei = true) {
  const store = erfundenesGeraet({ id: 'M-1', types: { ja: auswahl, text: { kind: 'text' } }, params: Object.fromEntries(params.map(([id, mehr]) => [id, { id, pid: `${id}#`, type: 'ja', text: `Name ${id}`, name: id, value: '0', access: 'ReadWrite', ...mehr }])), coms: coms ?? { 'M-1_O-1_R-1': { id: 'M-1_O-1_R-1', oid: 'M-1_O-1', number: 1, text: 'Objekt', fn: '', size: 1 } }, moduleDefs, allocators: {}, dynamic }, opts);
  store.putDeviceState = () => {};
  const { read, write } = createActions(store, { hiddenAllowed: () => frei });
  return { liste: () => read.versteckteEinstellungen({ prj: 'p', geraet: 'g' }).eintraege, probe: (...werte) => read.parameterProbelauf({ prj: 'p', geraet: 'g', werte: werte.map(([ref, wert]) => ({ ref, wert })) }), setze: (...werte) => write.parameterSetzen({ prj: 'p', geraet: 'g', werte: werte.map(([ref, wert]) => ({ ref, wert })) }) };
}
const code = (c) => (e) => e.extra?.code === c || assert.fail(`${e.extra?.code}: ${e.message}`);
const OHNE = { access: 'None' };

test('gesperrt ist auch, was unter einem geheimen Titel steht oder an einem gesperrten Feld hängt', () => {
  const block = (text, children, mehr = {}) => ({ t: 'pb', id: `PB-${text}`, text, children, ...mehr });
  const faelle = {
    seite: [[['A', OHNE], ['Z']], [block('WLAN-Zugang', [p('A')]), wahl('A', [p('Z')])]],
    umbenannt: [[['A', OHNE], ['Z']], [block('Seite', [p('A')], { id: 'PB-1' }), { t: 'rn', ref: 'PB-1', text: 'Schlüssel' }, wahl('A', [p('Z')])]],
    bedingung: [[['A', OHNE], ['Z'], ['G', { type: 'text', text: 'Passwort', value: '1' }]], [p('G'), wahl('G', [p('A')]), wahl('A', [p('Z')])]],
  };
  for (const [name, [params, dynamic]] of Object.entries(faelle)) for (const G of ['0', '1']) {
    const g = erfunden(params, dynamic, { values: { G } });
    assert.deepEqual(g.liste(), [{ ref: 'A', name: 'Name A', gesperrt: true }], name);
    for (const wert of ['1', 'falsch']) { assert.throws(() => g.probe(['A', wert]), code('gesperrterParameter'), name); assert.throws(() => g.setze(['A', wert]), code('gesperrterParameter'), name); }
  }
});

test('ein gesperrter Schalter verrät sich auch nicht über andere Schalter und deren Probelauf', () => {
  const GEHEIMER = ['G', { ...OHNE, text: 'Zugangscode aktiv' }];
  // A liegt im Zweig von G: immer gesperrt, gleich was G ist
  const abhaengig = (G) => erfunden([GEHEIMER, ['A', OHNE], ['Z']], [p('G'), wahl('G', [p('A')]), wahl('A', [p('Z')])], { values: { G } });
  for (const G of ['0', '1']) {
    assert.deepEqual(abhaengig(G).liste().find((e) => e.ref === 'A'), { ref: 'A', name: 'Name A', gesperrt: true });
    assert.throws(() => abhaengig(G).probe(['A', '1']), code('gesperrterParameter'));
  }
  // Z hängt an A und G: Der Probelauf von A sagt für jedes G dasselbe
  const folge = (G) => erfunden([GEHEIMER, ['A', OHNE], ['Y'], ['Z']], [p('G'), p('A'), wahl('A', [p('Y'), wahl('G', [p('Z')])])], { values: { G } });
  assert.deepEqual(folge('0').probe(['A', '1']), folge('1').probe(['A', '1']));
  assert.deepEqual(folge('0').liste().find((e) => e.ref === 'A').steuert.namen, ['Name Y']);
});

test('auch der Probelauf einer normalen Einstellung verrät keinen gesperrten Schalter, mit und ohne Freigabe', () => {
  const GEHEIMER = ['G', { ...OHNE, text: 'Zugangscode aktiv' }];
  for (const frei of [true, false]) {
    const normal = (G) => erfunden([GEHEIMER, ['B'], ['Z']], [p('G'), p('B'), wahl('B', [wahl('G', [p('Z')])])], { values: { G } }, frei).probe(['B', '1']);
    assert.deepEqual(normal('0'), normal('1'));
    assert.match(normal('1').hinweis, /gesperrten Feld/);
  }
  // Der Schalter S ist erst nach B da
  const S = 'M-1_MD-1_P-1_R-1';
  const def = { id: 'M-1_MD-1', args: {}, allocators: {}, subDefs: {}, memParams: {}, coms: {}, params: { [S]: { id: S, pid: 'M-1_MD-1_P-1', type: 'ja', text: 'Im Modul', name: 'x', value: '0', ...OHNE } }, dynamic: [p(S), wahl(S, [wahl('G', [p('Z')])])] };
  const bau = (G, B) => erfunden([GEHEIMER, ['B'], ['Z']], [p('G'), p('B'), wahl('B', [{ t: 'module', id: 'M-1_MD-1_M-1', def: 'M-1_MD-1', xo: 1, args: [] }])], { values: { G, B }, moduleDefs: { 'M-1_MD-1': def } });
  const ref = bau('0', '1').liste().find((e) => e.name === 'Im Modul').ref;
  assert.deepEqual(bau('0', '0').probe(['B', '1'], [ref, '1']), bau('1', '0').probe(['B', '1'], [ref, '1']));
});

test('hängt ein Schalter an einer sichtbaren Auswahl, verrät er nichts Neues und bleibt offen', () => {
  const g = erfunden([['T', { type: 'text', value: 'WLAN-Zugang' }], ['G'], ['A', OHNE], ['Z']], [p('T'), { t: 'pb', id: 'PB-1', text: '{{0}}', tpr: 'T', children: [p('G')] }, wahl('G', [p('A')]), wahl('A', [p('Z')])], { values: { T: 'WLAN-Zugang' } });
  assert.equal(g.liste()[0].gesperrt, undefined);
  assert.equal(g.probe(['T', 'Allgemein']).nachher[0].wert, 'Allgemein');
});

test('ohne Freigabe kommt die Ablehnung immer vor jeder anderen Prüfung', () => {
  const g = erfunden([['A', OHNE], ['G', { type: 'text', text: 'Passwort' }]], [p('A'), p('G'), wahl('A', [wahl('G', [{ t: 'co', ref: 'M-1_O-1_R-1' }])])], { values: { A: '1', G: '1' }, links: { 'O-1': ['ga'] } }, false);
  for (const tu of ['probe', 'setze']) assert.throws(() => g[tu](['A', '0']), code('nichtFreigegeben'));
});

test('der Probelauf nennt Objekte, die nur ihre Fassung wechseln, außer es hängt an Geheimem', () => {
  const eins = { id: 'M-1_O-1_R-1', oid: 'M-1_O-1', number: 1, text: 'Taste', fn: 'Schalten', size: 1, dpt: 'DPST-1-1' };
  const coms = { 'M-1_O-1_R-1': eins, 'M-1_O-1_R-2': { ...eins, id: 'M-1_O-1_R-2', fn: 'Diagnose', size: 16, dpt: 'DPST-7-1' } };
  const co = (nr) => ({ t: 'co', ref: `M-1_O-1_R-${nr}` });
  const zweige = (ref, null_, eins_) => ({ t: 'choose', ref, whens: [['0', null_], ['1', eins_]].map(([test, children]) => ({ wid: ++wid, test, def: false, children })) });
  const offen = erfunden([['A', OHNE]], [p('A'), zweige('A', [co(1)], [co(2)])], { coms }).probe(['A', '1']);
  assert.deepEqual(offen.wechseltFassung.eintraege, [{ art: 'ko', ko: 'O-1', nummer: 1, vorher: { name: 'Taste', funktion: 'Schalten', dpt: '1.001' }, nachher: { name: 'Taste', funktion: 'Diagnose', dpt: '7.001' } }]);
  const geheim = (G) => erfunden([['A', OHNE], ['G', { type: 'text', text: 'Passwort' }]], [p('A'), p('G'), zweige('A', [co(1)], [zweige('G', [co(1)], [co(2)])])], { coms, values: { G } }).probe(['A', '1']);
  assert.deepEqual(geheim('0'), geheim('1'));
  // Das Objekt selbst steht immer da, nur seine Fassung hängt an G
  const frei = (G) => erfunden([['A', OHNE], ['G', { type: 'text', text: 'Passwort' }]], [p('A'), p('G'), wahl('A', [wahl('G', [co(2)])]), co(1)], { coms, values: { G } }).probe(['A', '1']);
  assert.deepEqual(frei('0'), frei('1'));
  assert.match(frei('0').hinweis, /gesperrten Feld/);
  // Der Wechsel hängt nur an A, eine andere Fassung an G: weggelassen, aber mit Hinweis
  const drei = { ...coms, 'M-1_O-1_R-3': { ...eins, id: 'M-1_O-1_R-3' } };
  const neben = erfunden([['A', OHNE], ['G', { type: 'text', text: 'Passwort' }]], [p('A'), p('G'), wahl('A', [co(2)]), wahl('G', [co(1)]), co(3)], { coms: drei }).probe(['A', '1']);
  assert.deepEqual([neben.wechseltFassung, /gesperrten Feld/.test(neben.hinweis)], [undefined, true]);
});

test('was an Geheimem hängt, steht nicht unter „steuert“', () => {
  const g = erfunden([['A', OHNE], ['Y'], ['G', { type: 'text', text: 'Passwort' }], ['Z']], [p('A'), p('G'), wahl('A', [p('Y'), wahl('G', [p('Z')])])]);
  assert.deepEqual(g.liste()[0].steuert, { gesamt: 1, namen: ['Name Y'] });
});

test('fiele je nach gesperrtem Feld eine Verknüpfung weg, geht der Schalter gar nicht', () => {
  const bau = (G, links) => erfunden([['A', OHNE], ['G', { type: 'text', text: 'Passwort' }]], [p('A'), p('G'), wahl('A', [wahl('G', [{ t: 'co', ref: 'M-1_O-1_R-1' }])])], { values: { A: '1', G }, links });
  for (const G of ['0', '1']) for (const tu of ['probe', 'setze']) assert.throws(() => bau(G, { 'O-1': ['ga'] })[tu](['A', '0']), code('gesperrterParameter'));
  assert.equal(bau('1', {}).probe(['A', '0']).nachher[0].wert, '0');
});

test('in einem abgewählten Zweig nur der Standard, geprüft auf dem Stand nach den Werten davor', () => {
  const bau = (values) => erfunden([['A', OHNE], ['B'], ['Z']], [p('B'), wahl('B', [p('A')]), wahl('A', [p('Z')])], { values });
  const g = bau({});
  assert.equal(g.liste()[0].wirkt, false);
  assert.throws(() => g.probe(['A', '1']), code('nichtAenderbar'));
  assert.equal(g.probe(['B', '1'], ['A', '1']).nachher.find((n) => n.ref === 'A').wert, '1');
  assert.throws(() => g.probe(['A', '1'], ['B', '1']), code('nichtAenderbar'));
  assert.equal(bau({ A: '1' }).probe(['A', '0']).nachher[0].wert, '0');
});

test('ein neuer Seitentitel gibt keinen gesperrten Schalter frei', () => {
  const g = erfunden([['T', { type: 'text', value: 'WLAN-Zugang' }], ['A', OHNE], ['Z']], [p('T'), { t: 'pb', id: 'PB-1', text: '{{0}}', tpr: 'T', children: [p('A')] }, wahl('A', [p('Z')])], { values: { T: 'WLAN-Zugang' } });
  assert.deepEqual(g.liste(), [{ ref: 'A', name: 'Name A', gesperrt: true }]);
  for (const tu of ['probe', 'setze']) assert.throws(() => g[tu](['T', 'Allgemein']), code('gesperrterParameter'));
  assert.equal(g.probe(['T', 'WLAN-Zugang 2']).nachher[0].wert, 'WLAN-Zugang 2');
});

test('auch ein Schalter, der im selben Schritt mit seinem Modul verschwindet, ist im Verlauf vermerkt', () => {
  const A = 'M-1_MD-1_P-1_R-1';
  const def = { id: 'M-1_MD-1', args: {}, allocators: {}, subDefs: {}, memParams: {}, coms: {}, params: { [A]: { id: A, pid: 'M-1_MD-1_P-1', type: 'ja', text: 'Im Modul', name: 'x', value: '0', ...OHNE }, 'M-1_MD-1_P-2_R-1': { id: 'M-1_MD-1_P-2_R-1', pid: 'M-1_MD-1_P-2', type: 'ja', text: 'Folge', name: 'y', value: '0', access: 'ReadWrite' } }, dynamic: [p(A), wahl(A, [p('M-1_MD-1_P-2_R-1')])] };
  const g = erfunden([['B', { value: '1' }]], [p('B'), wahl('B', [{ t: 'module', id: 'M-1_MD-1_M-1', def: 'M-1_MD-1', xo: 1, args: [] }])], { moduleDefs: { 'M-1_MD-1': def } });
  const [{ ref }] = g.liste();
  assert.equal(g.setze([ref, '1'], ['B', '0']).run()[SWITCHED], true);
  assert.equal(g.setze(['B', '0']).run()[SWITCHED], false);
});

test('Werkzeug, MCP-Tab und Texte kennen die neue Aktion', async () => {
  const w = WERKZEUGE.find((y) => y.name === 'versteckte_einstellungen');
  assert.match(w.description, /Hersteller/);
  assert.equal(kindOf('versteckteEinstellungen'), 'read');
  const texte = await import('../../src/editor/ui/mcp/texts.js');
  assert.match(texte.rightsText({ right: 'lesen', bus: 'aus', hidden: true }), /Versteckte Einstellungen/i);
  assert.doesNotMatch(texte.rightsText({ right: 'lesen', bus: 'aus', hidden: false }), /Versteckte/i);
});

test('Programmieren bringt den Wert ins virtuelle Gerät, der Vergleich danach ist gleich', async () => {
  const a = await starteAnlage({ produkt: 'afc9v11', produktDatei: mitSchalter() });
  try {
    const fertig = async (r) => { let j = r; while (j.auftrag && !j.ergebnis && !j.fehler) { await warte(20); j = await a.gut('auftrag', { auftrag: j.auftrag }); } assert.ok(j.ergebnis, JSON.stringify(j)); return j.ergebnis; };
    await a.recht({ right: 'aendern', bus: 'programmieren' });
    await a.recht({ hidden: true });
    await a.gut('verbindungWaehlen', { verbindung: a.verbindung });
    a.projects.setLoaded(a.prj, a.dev, { set: ['address'] });
    await a.gut('parameterSetzen', { geraet: ADRESSE, werte: [{ ref: SCHALTER, wert: '1' }] });
    const { freigabe: ja } = await a.gut('programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' });
    await fertig(await a.gut('programmierenStarten', { adresse: ADRESSE, freigabe: ja }));
    const vergleich = await fertig(await a.gut('parameterVergleichen', { adresse: ADRESSE }));
    assert.equal(vergleich.gleich, true, JSON.stringify(vergleich));
    // Gegenprobe: Mit dem Standard im Projekt weicht das Gerät ab
    await a.gut('parameterSetzen', { geraet: ADRESSE, werte: [{ ref: SCHALTER, wert: '0' }] });
    assert.equal((await fertig(await a.gut('parameterVergleichen', { adresse: ADRESSE }))).gleich, false);
  } finally { await a.ende(); }
});
