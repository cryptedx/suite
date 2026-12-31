// Versteckte Schalter: vom Hersteller ohne Zugriff angelegte Parameter, an denen eine Bedingung hängt. Alles an einer erfundenen Applikation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenSwitches, previewSwitch, switchTargets, switchWorks } from '../../src/shared/device/hidden-switches.js';
import { createParamApply } from '../../src/shared/ui/param-apply.js';
import { openHiddenSwitches, switchStatesOf } from '../../src/shared/ui/hidden-switches-dialog.js';
import { changedValues, newState, useTemplate } from '../../src/shared/device/state.js';

const p = (ref) => ({ t: 'p', ref });
const co = (ref) => ({ t: 'co', ref });
const seite = (id, children, mehr = {}) => ({ t: 'pb', id: `M-1_PB-${id}`, text: `Seite ${id}`, children, ...mehr });
let wid = 0;
const wahl = (ref, ...faelle) => ({ t: 'choose', ref, whens: faelle.map(([test, children]) => ({ wid: ++wid, ...(test === null ? { def: true } : { test, def: false }), children })) });
const zuweisung = (target, value) => ({ t: 'as', target, value });
const TYPEN = {
  ja: { kind: 'enum', enums: [{ v: '0', text: 'Aus' }, { v: '1', text: 'An' }] }, eins: { kind: 'enum', enums: [{ v: '0', text: 'Fest' }] }, nurzwei: { kind: 'enum', enums: [{ v: '0', text: 'Aus' }, { v: '2', text: 'Zwei' }] },
  haken: { kind: 'checkbox' }, minus: { kind: 'checkbox', signed: true }, zahl: { kind: 'number', min: 0, max: 9 }, fest: { kind: 'number', min: 3, max: 3 }, text: { kind: 'text' },
};
const OHNE = { access: 'None' };
const parameter = (list) => Object.fromEntries(list.map(([id, type, value, mehr]) => [id, { id, pid: `${id}#`, type, text: `Name ${id}`, name: id, value, ...mehr }]));
const OBJEKTE = Object.fromEntries([1, 2, 3].map((nr) => [`M-1_O-${nr}_R-1`, { id: `M-1_O-${nr}_R-1`, oid: `M-1_O-${nr}`, number: nr, text: `Objekt ${nr}`, fn: '', size: 1 }]));
const vorlage = (params, dynamic, mehr = {}) => ({ template: true, id: 'M-1', types: TYPEN, params: parameter(params), coms: OBJEKTE, moduleDefs: {}, allocators: {}, dynamic, ...mehr });
function geraet(params, dynamic, { values = {}, ...mehr } = {}) {
  const st = newState('x', 'M-1', null);
  useTemplate(st, vorlage(params, dynamic, mehr), { values });
  return st;
}
const benannt = (label, ...a) => Object.assign(geraet(...a), { label });
const gefunden = (...a) => hiddenSwitches(geraet(...a).model);
const schaltet = (ref) => wahl(ref, ['1', [co('M-1_O-1_R-1')]]);

test('ein Schalter ist ein Parameter ohne Zugriff oder ohne sichtbare Seite, an dem eine Bedingung hängt', () => {
  assert.deepEqual(gefunden([['A', 'ja', '0', OHNE]], [p('A'), schaltet('A')]), ['A']);
  assert.deepEqual(gefunden([['A', 'ja', '0']], [seite(1, [p('A')], OHNE), schaltet('A')]), ['A']);
  // Die unsichtbare Seite gilt auch für das, was darin steckt
  assert.deepEqual(gefunden([['A', 'ja', '0']], [seite(1, [seite(2, [p('A')])], OHNE), schaltet('A')]), ['A']);
  assert.deepEqual(gefunden([['A', 'haken', '0', OHNE], ['B', 'zahl', '0', OHNE]], [p('A'), p('B'), schaltet('A'), wahl('B', ['>4', [co('M-1_O-2_R-1')]])]), ['A', 'B']);
});

test('sichtbar oder nur gerade ausgeblendet ist kein versteckter Schalter', () => {
  assert.deepEqual(gefunden([['A', 'ja', '0']], [seite(1, [p('A')]), schaltet('A')]), []);
  assert.deepEqual(gefunden([['A', 'ja', '0'], ['B', 'ja', '0']], [p('A'), wahl('A', ['1', [seite(1, [p('B')])]]), wahl('B', ['1', [co('M-1_O-1_R-1')]])]), []);
  // Einmal unsichtbar, einmal sichtbar
  assert.deepEqual(gefunden([['A', 'ja', '0']], [seite(1, [p('A')], OHNE), seite(2, [p('A')]), schaltet('A')]), []);
  // Nur lesbar steht er schon im Fenster
  assert.deepEqual(gefunden([['A', 'ja', '0', { access: 'Read' }]], [p('A'), schaltet('A')]), []);
  // Zwei Fassungen desselben Parameters, eine davon ist zu sehen
  assert.deepEqual(gefunden([['A', 'ja', '0', { ...OHNE, pid: 'X' }], ['B', 'ja', '0', { pid: 'X' }]], [p('A'), p('B'), schaltet('A')]), []);
});

test('Speicherwerte, Rechengrößen und Geheimes werden nicht angeboten', () => {
  const kein = (params, dynamic, mehr) => assert.deepEqual(gefunden(params, dynamic, mehr), [], JSON.stringify(params));
  kein([['A', 'zahl', '0', OHNE]], [p('A')]);
  // Die Applikation setzt ihn selbst
  kein([['A', 'ja', '0', OHNE], ['B', 'ja', '0']], [p('A'), p('B'), wahl('B', ['1', [zuweisung('A', '1')]]), schaltet('A')]);
  for (const seite of ['L', 'R']) kein([['A', 'ja', '0', OHNE]], [p('A'), schaltet('A')], { calcs: [{ L: [], R: [], [seite]: [{ ref: 'A' }] }] });
  kein([['A', 'text', '', OHNE]], [p('A'), schaltet('A')]);
  kein([['A', 'zahl', '0', { ...OHNE, text: 'PIN-Code' }]], [p('A'), schaltet('A')]);
  // Eine andere Fassung desselben Parameters ist geheim oder Rechengröße, oder sie steht auch irgendwo: Dann ist offen, welcher Wert ins Gerät kommt
  const fassung = (id, type, mehr) => [id, type, '0', { ...OHNE, pid: 'X', ...mehr }];
  kein([fassung('A', 'zahl'), fassung('B', 'zahl', { text: 'PIN-Code' })], [p('A'), schaltet('A')]);
  kein([fassung('A', 'ja'), fassung('B', 'ja')], [p('A'), zuweisung('B', '1'), schaltet('A')]);
  kein([fassung('A', 'ja'), fassung('B', 'ja')], [p('A'), schaltet('A')], { calcs: [{ L: [{ ref: 'B' }], R: [] }] });
  kein([fassung('A', 'ja'), fassung('B', 'ja')], [p('A'), p('B'), schaltet('A')]);
  // Nur ein möglicher Wert
  kein([['A', 'eins', '0', OHNE]], [p('A'), schaltet('A')]);
  kein([['A', 'fest', '3', OHNE]], [p('A'), schaltet('A')]);
});

test('was nichts bewirken kann, wird nicht angeboten', () => {
  const einer = [['A', 'ja', '0', OHNE]];
  // Kein erlaubter Wert wählt einen anderen Zweig
  assert.deepEqual(gefunden(einer, [p('A'), wahl('A', ['7', [co('M-1_O-1_R-1')]])]), []);
  assert.deepEqual(gefunden(einer, [p('A'), wahl('A', ['0 1', [co('M-1_O-1_R-1')]])]), []);
  assert.deepEqual(gefunden(einer, [p('A'), wahl('A', ['0', []], ['1', []])]), []);
  // Steht der Parameter nirgends, gilt seine Bedingung nie. Bei ganz alten Applikationen gälte sie, aber ins Gerät käme trotzdem der Standard.
  for (const preEts4 of [false, true]) assert.deepEqual(gefunden(einer, [schaltet('A')], { preEts4 }), []);
});

test('ein Schalter in einem abgewählten Zweig wirkt gerade nicht', () => {
  const st = (B) => geraet([['A', 'ja', '0', OHNE], ['B', 'ja', '0']], [p('B'), wahl('B', ['1', [p('A')]]), schaltet('A')], { values: { B } });
  assert.deepEqual(hiddenSwitches(st('0').model), ['A']);
  assert.equal(switchWorks(st('0').model, st('0').values, 'A'), false);
  assert.equal(switchWorks(st('1').model, st('1').values, 'A'), true);
});

const MIT_FOLGEN = [[['A', 'ja', '0', OHNE], ['B', 'zahl', '4'], ['C', 'zahl', '5'], ['D', 'zahl', '0']],
  [p('A'), seite(1, [p('D'), wahl('A', ['0', [co('M-1_O-1_R-1'), p('B')]], ['1', [co('M-1_O-2_R-1'), p('C'), zuweisung('D', '7')]])])]];

test('die Vorschau nennt, was erscheint, verschwindet, sich mitändert und welche Verknüpfungen wegfallen, und ändert nichts', () => {
  const st = geraet(...MIT_FOLGEN);
  const vorher = JSON.stringify([st.values, st.defaults]);
  const r = previewSwitch(st, { 'O-1': ['ga-1'], 'O-2': ['ga-2'] }, 'A', '1');
  assert.deepEqual(r.appears, { params: ['Name C'], coms: [{ number: 2, name: 'Objekt 2', fn: '' }] });
  assert.deepEqual(r.gone, { params: ['Name B'], coms: [{ number: 1, name: 'Objekt 1', fn: '' }] });
  assert.deepEqual(r.changed, [{ name: 'Name D', before: '0', after: '7' }]);
  assert.deepEqual(r.links.map((x) => [x.com, x.gas]), [['O-1', ['ga-1']]]);
  assert.equal(JSON.stringify([st.values, st.defaults]), vorher);
  assert.deepEqual(changedValues(st), {});
});

test('wechselt ein Objekt nur seine Fassung, nennt die Vorschau es, auch wenn sich allein der Datentyp ändert', async () => {
  const mit = (zwei) => {
    const eins = { id: 'M-1_O-1_R-1', oid: 'M-1_O-1', number: 1, text: 'Taste', fn: 'Schalten', size: 1, dpt: 'DPST-1-1' };
    return benannt('Eins', [['A', 'ja', '0', OHNE]], [p('A'), wahl('A', ['0', [co('M-1_O-1_R-1')]], ['1', [co('M-1_O-1_R-2')]])], { coms: { 'M-1_O-1_R-1': eins, 'M-1_O-1_R-2': { ...eins, id: 'M-1_O-1_R-2', ...zwei } } });
  };
  const anders = (zwei) => previewSwitch(mit(zwei), {}, 'A', '1');
  assert.deepEqual(anders({ fn: 'Diagnose' }).changed, [{ name: '1', before: 'Taste · Schalten · 1.001', after: 'Taste · Diagnose · 1.001' }]);
  assert.deepEqual(anders({ dpt: 'DPST-7-1', size: 16 }).changed.map((x) => x.after), ['Taste · Schalten · 7.001']);
  assert.deepEqual(anders({}).changed, []);
  assert.ok(text((await dialog([mit({ fn: 'Diagnose' })], { A: '1' })).vorschau.content).includes('Taste · Diagnose'));
});

// Der Schalter tauscht Einstellungen gegen gleichnamige: B gegen C („Takt“, C mit mehr Auswahl), D gegen E („Art“, gleiche Auswahl)
const TAKT = { takt: { kind: 'enum', enums: [{ v: '1', text: 'nein' }, { v: '4', text: 'pro Stunde' }] }, taktmehr: { kind: 'enum', enums: [{ v: '1', text: 'nein' }, { v: '2', text: 'pro Sekunde' }, { v: '4', text: 'pro Stunde' }] } };
const getauscht = (values = {}) => benannt('Eins', [['A', 'ja', '0', OHNE], ['B', 'takt', '1', { text: 'Takt' }], ['C', 'taktmehr', '1', { text: 'Takt' }], ['D', 'zahl', '1', { text: 'Art' }], ['E', 'zahl', '1', { text: 'Art' }]],
  [p('A'), seite(1, [wahl('A', ['0', [p('B'), p('D')]], ['1', [p('C'), p('E'), co('M-1_O-1_R-1')]])])], { types: { ...TYPEN, ...TAKT }, values });

test('tauscht der Schalter eine Einstellung gegen eine gleichnamige auf derselben Seite, verschwindet sie nicht', async () => {
  const r = previewSwitch(getauscht(), {}, 'A', '1');
  assert.deepEqual([r.gone.params, r.appears.params, r.changed, r.choices], [[], [], [], ['Takt']]);
  // Dieselbe Auswahl unter anderer Kennung ist keine andere
  const gleich = geraet([['A', 'ja', '0', OHNE], ['B', 'takt', '1', { text: 'Takt' }], ['C', 'takt2', '1', { text: 'Takt' }]], [p('A'), seite(1, [wahl('A', ['0', [p('B')]], ['1', [p('C')]])])], { types: { ...TYPEN, ...TAKT, takt2: structuredClone(TAKT.takt) } });
  assert.deepEqual(previewSwitch(gleich, {}, 'A', '1').choices, []);
  // Der eingestellte Wert geht dabei verloren, das muss dastehen
  const verloren = previewSwitch(getauscht({ B: '4', D: '3' }), {}, 'A', '1');
  assert.deepEqual(verloren.changed, [{ name: 'Takt', before: 'pro Stunde', after: 'nein' }, { name: 'Art', before: '3', after: '1' }]);
  const { content } = (await dialog([getauscht({ B: '4' })], { A: '1' })).vorschau;
  assert.ok(!text(content).includes('Das verschwindet:'));
  assert.deepEqual(content.filter((x) => /Auswahl|ändert sich/.test(x.head)).map((x) => [x.head, x.items]), [['Das ändert sich mit:', ['Takt: pro Stunde → nein']], ['Das bleibt, aber mit anderer Auswahl:', ['Takt']]]);
});

test('gleiche Namen auf verschiedenen Seiten oder mehrfach auf einer gelten nicht als dieselbe Einstellung', () => {
  const params = [['A', 'ja', '0', OHNE], ...['B', 'C', 'D', 'E'].map((id) => [id, 'zahl', '1', { text: 'Takt' }])];
  const wechsel = (...inhalt) => { const r = previewSwitch(geraet(params, [p('A'), ...inhalt]), {}, 'A', '1'); return [r.gone.params, r.appears.params]; };
  assert.deepEqual(wechsel(seite(1, [wahl('A', ['0', [p('B')]])]), seite(2, [wahl('A', ['1', [p('C')]])])), [['Takt'], ['Takt']]);
  assert.deepEqual(wechsel(seite(1, [wahl('A', ['0', [p('B'), p('C')]], ['1', [p('D')]])])), [['Takt', 'Takt'], ['Takt']]);
  assert.deepEqual(wechsel(seite(1, [wahl('A', ['0', [p('B')]], ['1', [p('C'), p('D')]])])), [['Takt'], ['Takt', 'Takt']]);
  // Auch gleich oft bleibt offen, welche zu welcher gehört
  assert.deepEqual(wechsel(seite(1, [wahl('A', ['0', [p('B'), p('C')]], ['1', [p('D'), p('E')]])])), [['Takt', 'Takt'], ['Takt', 'Takt']]);
});

test('ändert sich das Gerät, während die Frage offen ist, kommt sie mit dem neuen Stand noch einmal', async () => {
  const st = benannt('Eins', ...MIT_FOLGEN);
  const gefragt = [];
  const gesetzt = [];
  await openHiddenSwitches([st], {
    links: () => ({}), nameOf: () => 'Eins', describe: () => [], blocks: (b) => b, form: async () => ({ A: '1' }), set: async (...a) => { gesetzt.push(a); },
    confirm: async (_, o) => { gefragt.push(text(o.content)); if (gefragt.length === 1) st.values.D = '3'; return true; },
  });
  assert.deepEqual([gefragt.length, gesetzt.length], [2, 1]);
  assert.match(gefragt[1], /3 → 7/);
  // Eine andere Applikation ohne diesen Schalter: nichts setzen
  const x = { gesetzt: 0 };
  await openHiddenSwitches([st], { links: () => ({}), nameOf: () => 'Eins', describe: () => [], blocks: (b) => b, form: async () => ({ A: '1' }), set: async () => { x.gesetzt++; }, say: async () => {},
    confirm: async () => { st.model = geraet([['A', 'ja', '0']], [p('A')]).model; return true; } });
  assert.equal(x.gesetzt, 0);
});

test('passt mit dem Wert nichts mehr zusammen, sagt das die Vorschau', () => {
  const st = geraet(...MIT_FOLGEN);
  assert.equal(previewSwitch(st, {}, 'A', '5'), null);
});

// Zwei Module, die sich mit A=1 den Platz `max` teilen
function mitModulen(max, mehr = {}) {
  const modul = (n) => ({ t: 'module', id: `M-1_MD-1_M-${n}`, def: 'M-1_MD-1', xo: n, args: [{ ref: 'M-1_MD-1_A-1', allocator: 'M-1_L-1' }] });
  const nr = 'M-1_MD-1_O-1';
  const def = { id: 'M-1_MD-1', args: { 'M-1_MD-1_A-1': { name: 'Nr', allocates: 1, align: 1 } }, allocators: {}, subDefs: {}, memParams: {}, params: {}, coms: { [`${nr}_R-1`]: { id: `${nr}_R-1`, oid: nr, number: 10, base: 'M-1_MD-1_A-1', text: 'Im Modul', fn: '', size: 1 } }, dynamic: [co(`${nr}_R-1`)] };
  return geraet([['A', 'ja', '0', OHNE], ['B', 'zahl', '3', OHNE]], [p('A'), wahl('A', ['1', [modul(1), modul(2)]])], { moduleDefs: { 'M-1_MD-1': def }, allocators: { 'M-1_L-1': { start: 1, max } }, ...mehr });
}
test('hat ein Modul mit dem Wert keinen Platz mehr, sagt das die Vorschau', () => {
  assert.equal(previewSwitch(mitModulen(9), {}, 'A', '1').appears.coms.length, 2);
  assert.equal(previewSwitch(mitModulen(1), {}, 'A', '1'), null);
});

// Das Fenster dazu, ohne Browser: Formular und Rückfrage sind ersetzt und merken sich, was sie zeigen sollten
const text = (v) => JSON.stringify(v);
async function dialog(states, eingabe, { antwort = true, links = () => ({}) } = {}) {
  const x = { formular: null, vorschau: null, gesetzt: [] };
  await openHiddenSwitches(states, {
    links, nameOf: (st) => st.label, describe: (_, list) => list.map((k) => ({ ko: k.text, gas: k.gas })), blocks: (b) => b,
    form: async (o) => { x.formular = o; return eingabe && { ...Object.fromEntries(o.fields.map((f) => [f.key, f.value])), ...eingabe }; },
    confirm: async (lead, o) => { x.vorschau = { lead, ...o }; return antwort; },
    set: async (...a) => { x.gesetzt.push(a); },
  });
  return x;
}
const EINS = [[['A', 'ja', '0', OHNE]], [p('A'), seite(1, [schaltet('A')])]];

test('das Fenster warnt, zeigt erst die Vorschau und setzt nur nach einem Ja', async () => {
  const st = benannt('Eins', ...MIT_FOLGEN);
  const x = await dialog([st], { A: '1' }, { links: () => ({ 'O-1': ['1/1/1'] }) });
  assert.match(x.formular.text, /Hersteller/);
  assert.deepEqual(x.formular.fields.map((f) => [f.key, f.value, f.options.map((o) => o.label)]), [['A', '0', ['Aus', 'An']]]);
  for (const teil of ['Name C', 'Objekt 2', 'Name B', 'Objekt 1', 'Name D: 0 → 7', '1/1/1']) assert.ok(text(x.vorschau.content).includes(teil), teil);
  assert.deepEqual(x.gesetzt.map((a) => a.slice(0, 3)), [[[st], 'A', '1']]);
  assert.deepEqual((await dialog([st], { A: '1' }, { antwort: false })).gesetzt, []);
  assert.equal(st.values.A, '0');
});

test('ohne Änderung oder nach Abbrechen passiert nichts, und es geht immer nur ein Schalter', async () => {
  const st = benannt('Eins', [['A', 'ja', '0', OHNE], ['B', 'zahl', '0', OHNE]], [p('A'), p('B'), schaltet('A'), wahl('B', ['>4', [co('M-1_O-2_R-1')]])]);
  for (const eingabe of [null, {}]) { const x = await dialog([st], eingabe); assert.deepEqual([x.vorschau, x.gesetzt], [null, []]); }
  const { formular } = await dialog([st], null);
  assert.equal(formular.validate({ A: '1', B: '0' }), '');
  assert.notEqual(formular.validate({ A: '1', B: '5' }), '');
  assert.notEqual(formular.validate({ A: '0', B: '10' }), '');
  assert.equal(formular.validate({ A: '0', B: '9' }), '');
});

test('mehrere Geräte: „verschieden“, Vorschau je Gerät nur, wo sie sich unterscheidet, Setzen für alle', async () => {
  const [a, b, c] = [benannt('Eins', ...EINS), benannt('Zwei', ...EINS, { values: { A: '1' } }), benannt('Drei', ...EINS)];
  const x = await dialog([a, b, c], { A: '1' });
  assert.deepEqual([x.formular.fields[0].value, x.formular.fields[0].options[0].value], ['', '']);
  assert.deepEqual(x.gesetzt.map((g) => g.slice(0, 3)), [[[a, b, c], 'A', '1']]);
  assert.ok(text(x.vorschau.content).includes('Eins, Drei'), text(x.vorschau.content));
  // Was nicht alle haben, fehlt
  const anders = benannt('Vier', [['A', 'ja', '0']], [p('A'), schaltet('A')]);
  assert.deepEqual((await dialog([a, anders], null)).formular, null);
});

test('was gerade nicht wirkt, lässt sich nur auf Standard zurückstellen', async () => {
  const st = (A) => benannt('Eins', [['A', 'ja', '0', OHNE], ['B', 'ja', '0']], [p('B'), wahl('B', ['1', [p('A')]]), schaltet('A')], { values: { A } });
  const [am] = (await dialog([st('0')], null)).formular.fields;
  assert.equal(am.disabled, true);
  const [weg] = (await dialog([st('1')], null)).formular.fields;
  assert.deepEqual([!!weg.disabled, weg.options.map((o) => o.value)], [false, ['0', '1']]);
  const zahl = benannt('Eins', [['A', 'zahl', '0', OHNE], ['B', 'ja', '0']], [p('B'), wahl('B', ['1', [p('A')]]), wahl('A', ['>4', [co('M-1_O-1_R-1')]])], { values: { A: '7' } });
  const { formular } = await dialog([zahl], null);
  assert.equal(formular.validate({ A: '0' }), '');
  assert.notEqual(formular.validate({ A: '5' }), '');
});

test('ein Haken, den die Applikation als -1 speichert, wird auch so gesetzt', async () => {
  const st = benannt('Eins', [['A', 'minus', '0', OHNE]], [p('A'), wahl('A', ['-1', [co('M-1_O-1_R-1')]])]);
  const [feld] = (await dialog([st], null)).formular.fields;
  assert.deepEqual(feld.options.map((o) => o.value), ['0', '-1']);
  assert.equal((await dialog([st], { A: '-1' })).gesetzt[0][2], '-1');
});

test('gesetzt wird über den Weg der Parameterseite, und nach Verknüpfungen fragt er nur, wenn die Vorschau sie nicht schon nannte', async () => {
  const setze = async (links, gezeigt) => {
    const st = benannt('Eins', ...MIT_FOLGEN);
    let gefragt = 0;
    const ctx = { linkGuard: { has: () => true, hidden: (s, danach) => previewSwitch(s, links, 'A', danach.A).links, confirm: async () => { gefragt++; return false; }, commit: async (s, _h, _i, run) => { await run(); return true; } } };
    const nichts = () => {};
    const { forParam } = createParamApply(ctx, { redrawOf: nichts, showValues: nichts, recalc: async () => {}, orphaned: () => false, rejectValue: nichts, rejectOverflow: nichts, paintValidity: nichts, validityKey: nichts, inputSeq: new WeakMap() });
    await forParam({ st, ref: 'A', refs: ['A'], area: 'main', page: null, valuesNow: () => null, stateList: null, cross: false, validated: false, label: () => 'A', ctrl: () => null, knownLinks: new Map([[st, new Set(gezeigt)]]) }).set('1');
    return [gefragt, st.values.A, st.values.D];
  };
  assert.deepEqual(await setze({ 'O-1': ['x'] }, ['O-1']), [0, '1', '7']);
  assert.deepEqual(await setze({ 'O-1': ['x'] }, []), [1, '0', '0']);
});

test('neben dem Schalter steht, was es ohne ihn nirgends gibt', async () => {
  const st = benannt('Eins', [['A', 'ja', '0', OHNE], ['B', 'zahl', '4'], ['C', 'zahl', '5'], ['D', 'zahl', '1', OHNE], ['E', 'zahl', '1'], ['F', 'zahl', '1', { pid: 'E#' }]],
    [p('A'), wahl('A', ['1', [p('B'), p('C'), p('D'), p('E'), seite(1, [p('B')], OHNE), co('M-1_O-1_R-1'), co('M-1_O-2_R-1')]]), p('C'), p('F'), co('M-1_O-2_R-1')]);
  // C und Objekt 2 stehen auch woanders, D ist selbst versteckt, von E steht eine andere Fassung da
  assert.deepEqual(switchTargets(st.model, 'A').map((x) => x.ref), ['B', 'M-1_O-1_R-1']);
  assert.match((await dialog([st], null)).formular.fields[0].label, /steuert Name B, 1 · Objekt 1/);
});

test('was nichts Eigenes oder nur Platzhalter freigibt, steht am Ende und fehlt nicht', () => {
  const liste = gefunden([['A', 'ja', '0', OHNE], ['B', 'ja', '0', OHNE], ['C', 'ja', '0', OHNE], ['D', 'zahl', '0', { text: 'Dummy 1' }]],
    [p('A'), p('B'), p('C'), wahl('A', ['1', [p('D')]]), wahl('B', ['1', [co('M-1_O-1_R-1')]]), wahl('C', ['1', [co('M-1_O-2_R-1')]]), co('M-1_O-1_R-1')]);
  assert.deepEqual(liste, ['C', 'A', 'B']);
});

test('Zahlen gehen nur so weiter, wie das Gerät sie speichert', async () => {
  const st = benannt('Eins', [['A', 'zahl', '0', OHNE]], [p('A'), wahl('A', ['>4', [co('M-1_O-1_R-1')]])]);
  const { formular } = await dialog([st], null);
  for (const falsch of ['5,0', '5.0', '5e0', '0x5', '', '-']) assert.notEqual(formular.validate({ A: falsch }), '', falsch);
  for (const roh of ['5', '05', '+5', ' 5 ']) { assert.equal(formular.validate({ A: roh }), '', roh); assert.equal((await dialog([st], { A: roh })).gesetzt[0][2], '5', roh); }
  // Nur anders geschrieben ist keine Änderung
  assert.deepEqual((await dialog([st], { A: '00' })).gesetzt, []);
});

test('rechnet der Hersteller mit und geht die Vorschau nicht, wird trotzdem erst gefragt', async () => {
  const bau = (calcs) => Object.assign(mitModulen(1, { calcs }), { label: 'Eins' });
  const mit = await dialog([bau([{ L: [{ ref: 'B' }], R: [] }])], { A: '1' }, { antwort: false });
  assert.match(text(mit.vorschau.content), /nicht vorhersagen/);
  assert.deepEqual(mit.gesetzt, []);
  // Ohne Berechnungen lehnt der gewohnte Weg ohnehin ab
  const ohne = await dialog([bau([])], { A: '1' });
  assert.deepEqual([ohne.vorschau, ohne.gesetzt.length], [null, 1]);
});

test('ein Schalter, der nur Module freigibt, ist auch zu finden, solange er aus ist, und zählt nicht als leer', () => {
  assert.deepEqual(hiddenSwitches(mitModulen(9).model), ['A']);
  const st = mitModulen(9);
  const def = st.template.moduleDefs['M-1_MD-1'];
  const zwei = geraet([['L', 'ja', '0', OHNE], ['A', 'ja', '0', OHNE], ['W', 'ja', '1']], [p('L'), p('A'), p('W'), wahl('L', ['1', [p('W')]]), wahl('A', ['1', [seite(1, [wahl('W', ['1', [{ t: 'module', id: 'M-1_MD-1_M-1', def: def.id, xo: 1, args: [] }]])])]])], { moduleDefs: { [def.id]: def } });
  assert.deepEqual(hiddenSwitches(zwei.model), ['A', 'L']);
});

test('passt der Wert nicht zu jedem Gerät, geht er nicht weiter', async () => {
  const [a, b] = [benannt('Eins', ...EINS), benannt('Zwei', ...EINS)];
  b.model = geraet([['A', 'nurzwei', '0', OHNE]], [p('A'), wahl('A', ['2', [co('M-1_O-1_R-1')]])]).model;
  assert.notEqual((await dialog([a, b], null)).formular.validate({ A: '1' }), '');
});

test('wirkt der Schalter nach der Rückfrage nicht mehr oder passt sein Wert nicht mehr, wird nichts gesetzt und das gesagt', async () => {
  const bau = () => benannt('Eins', [['A', 'ja', '0', OHNE], ['B', 'ja', '1']], [p('B'), wahl('B', ['1', [p('A')]]), schaltet('A')]);
  for (const stoere of [(st) => { st.values.B = '0'; }, (st) => { st.model = geraet([['A', 'nurzwei', '0', OHNE]], [p('A'), wahl('A', ['2', [co('M-1_O-1_R-1')]])]).model; }]) for (const wann of ['form', 'confirm']) {
    const st = bau();
    const gesagt = []; let gesetzt = 0;
    const erst = (name, antwort) => async () => { if (wann === name) stoere(st); return antwort; };
    await openHiddenSwitches([st], { links: () => ({}), nameOf: () => 'Eins', describe: () => [], blocks: (b) => b, form: erst('form', { A: '1' }), confirm: erst('confirm', true), set: async () => { gesetzt++; }, say: async (m) => { gesagt.push(m); } });
    assert.deepEqual([gesetzt, gesagt.length], [0, 1], wann);
  }
});

test('lehnt eine Berechnung des Herstellers ab, sagt es ein Fenster, denn eine Zeile gibt es nicht', async () => {
  // Über eine Zuweisung kommt die Berechnung in Gang. Ohne Browser läuft sie nicht und gilt deshalb als gescheitert.
  const st = benannt('Eins', [['A', 'ja', '0', OHNE], ['B', 'zahl', '0'], ['C', 'zahl', '0']], [p('A'), p('B'), p('C'), wahl('A', ['1', [zuweisung('B', '1')]])],
    { calcs: [{ id: 'R', name: 'Rechnung', L: [{ ref: 'B', alias: 'b' }], R: [{ ref: 'C', alias: 'c' }], lr: { code: 'c = b' } }] });
  const gesagt = [];
  const nichts = () => {};
  const { forParam } = createParamApply({}, { redrawOf: nichts, showValues: nichts, recalc: async () => {}, orphaned: () => false, rejectValue: async (m) => { gesagt.push(m); }, rejectOverflow: nichts, paintValidity: nichts, validityKey: nichts, inputSeq: new WeakMap() });
  const setze = (ohneZeile) => forParam({ st, ref: 'A', refs: ['A'], area: 'main', page: null, valuesNow: () => null, stateList: null, cross: false, validated: false, label: () => 'A', ctrl: () => null, ohneZeile }).set('1');
  assert.equal(await setze(true), false);
  assert.match(gesagt.join(), /Rechnung/);
  assert.equal(st.calcRejected ?? null, null);
  assert.equal(await setze(false), false);
  assert.deepEqual([gesagt.length, st.calcRejected.size], [1, 1]);
});

test('der Knopf gilt oben für alle markierten Geräte, unten nur für das eigene, und nur im Projekt', () => {
  const [a, b] = ['Eins', 'Zwei'].map((name) => Object.assign(benannt(name, ...EINS), { prj: 'p' }));
  const ctx = (mehr) => ({ multiDevices: () => ({ states: [a, b], ...mehr }) });
  assert.deepEqual(switchStatesOf(ctx(), a, 'main'), [a, b]);
  assert.deepEqual(switchStatesOf(ctx(), a, 'split'), [a]);
  assert.deepEqual(switchStatesOf(ctx(), b, 'main'), [b]);
  assert.deepEqual(switchStatesOf(ctx({ mismatch: true }), a, 'main'), []);
  assert.deepEqual(switchStatesOf({}, a, 'main'), [a]);
  assert.deepEqual(switchStatesOf({}, { ...a, prj: null }, 'main'), []);
});
