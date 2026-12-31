// Ausgeblendetes über den MCP-Zugang finden, den Weg dorthin planen und Änderungen ausprobieren, ohne etwas zu speichern.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { erfundenesGeraet, produktDatei, starteProjekt } from './mcp-projekt.mjs';
import { createActions } from '../../src/editor/server/claude/actions.js';
import { loadDevice } from '../../src/editor/server/claude/device.js';
import { applyInOrder } from '../../src/editor/server/claude/trial.js';
import { lockedNow, textValues } from '../../src/editor/server/claude/secrets.js';

const p = (ref) => ({ t: 'p', ref });
const co = (ref) => ({ t: 'co', ref });
const seite = (id, text, children, mehr = {}) => ({ t: 'pb', id: `M-1_PB-${id}`, text, children, ...mehr });
const kanal = (id, text, children) => ({ t: 'ch', id: `M-1_CH-${id}`, text, name: text, number: id, children });
let wid = 0;
// `faelle`: [[Bedingung oder null für „sonst“, Inhalt], …]
const wahl = (ref, ...faelle) => ({ t: 'choose', ref, whens: faelle.map(([test, children]) => ({ wid: ++wid, ...(test === null ? { def: true } : { test, def: false }), children })) });
const TYPEN = {
  art: { kind: 'enum', enums: [{ v: '0', text: 'Aus' }, { v: '1', text: 'Schalten' }, { v: '2', text: 'Dimmen' }] }, ja: { kind: 'enum', enums: [{ v: '0', text: 'Nein' }, { v: '1', text: 'Ja' }] },
  zahl: { kind: 'number', min: 0, max: 255 }, zeit: { kind: 'time', min: 10, max: 5000 }, komma: { kind: 'float', min: -5, max: 5 }, text: { kind: 'text' }, haken: { kind: 'checkbox' }, minus: { kind: 'checkbox', signed: true }, roh: { kind: 'raw' }, bild: { kind: 'picture' },
};
const parameter = (list) => Object.fromEntries(list.map(([id, type, text, value, mehr]) => [id, { id, pid: `${id}#`, type, text, name: text, value, ...mehr }]));
const objekte = (list) => Object.fromEntries(list.map(([nr, r, text, fn, mehr]) => [`M-1_O-${nr}_R-${r}`, { id: `M-1_O-${nr}_R-${r}`, oid: `M-1_O-${nr}`, number: nr, text, fn, size: 1, ...mehr }]));
const hilfe = { ahead: async () => {}, check: () => {} };
function aktionen(vorlage, stand = {}, mehr) {
  const { read, write } = createActions(erfundenesGeraet({ id: 'M-1', types: TYPEN, coms: {}, moduleDefs: {}, allocators: {}, ...vorlage }, stand), mehr);
  const mit = (f) => (angaben) => f({ prj: 'p', geraet: 'g', ...angaben }, hilfe);
  return { suchen: mit(read.einstellungSuchen), planen: mit(read.einblendenPlanen), proben: mit(read.parameterProbelauf), kanaele: mit(read.freieKanaele), setzen: mit(write.parameterSetzen), read };
}
const werte = (r) => r.wege.map((w) => Object.fromEntries(w.werte.map((x) => [x.ref, x.wert])));

// Betriebsart › Schalten › Sperre › Sperrwert, dazu Dimmen und ein Objekt in zwei Fassungen
const AKTOR = () => ({
  params: parameter([['B', 'art', 'Betriebsart', '0'], ['S', 'ja', 'Sperre', '0'], ['W', 'zahl', 'Sperrwert', '7'], ['D', 'zeit', 'Dimmzeit', '100'], ['PW', 'text', 'Passwort', ''], ['G', 'zahl', 'Hinter dem Passwort', '1'], ['N', 'zahl', 'Intern', '1', { access: 'None' }], ['R', 'roh', 'Rohdaten Sperre', ''], ['U', 'zahl', 'Unerreichbar', '1']]),
  coms: objekte([[1, 1, 'Ausgang', 'Schalten'], [1, 2, 'Ausgang', 'Wert'], [2, 1, 'Sperre', 'Sperren'], [3, 1, 'Dimmer', 'Dimmen']]),
  dynamic: [
    seite(1, 'Allgemein', [p('B'), p('PW'), p('N'), p('R'), wahl('PW', ['geheim', [p('G')]])]),
    wahl('B', ['1', [seite(2, 'Schalten', [p('S'), co('M-1_O-1_R-1'), wahl('S', ['1', [p('W'), co('M-1_O-2_R-1')]])])]], ['2', [seite(3, 'Dimmen', [p('D'), co('M-1_O-1_R-2'), co('M-1_O-3_R-1')])]]),
    seite(4, 'Werkseite', [p('U')], { access: 'None' }),
  ],
});

test('suchen findet auch Ausgeblendetes, nennt nie Werte und ändert die Vorlage nicht', () => {
  const vorlage = AKTOR();
  const vorher = JSON.stringify(vorlage);
  const { suchen } = aktionen(vorlage, { values: { B: '1', PW: 'geheim' } });
  const r = suchen({ suche: 'sperr' });
  assert.deepEqual(r.eintraege, [
    { art: 'parameter', ref: 'S', name: 'Sperre', seite: 'Schalten', sichtbar: true },
    { art: 'parameter', ref: 'W', name: 'Sperrwert', seite: 'Schalten', sichtbar: false },
    { art: 'ko', ko: 'O-2', koRef: 'O-2_R-1', name: 'Sperre', funktion: 'Sperren', seite: 'Schalten', sichtbar: false },
  ]);
  assert.equal(r.gesamt, 3);
  assert.deepEqual(suchen({ suche: 'passwort' }).eintraege, [{ art: 'parameter', ref: 'PW', name: 'Passwort', seite: 'Allgemein', sichtbar: true, gesperrt: true }, { art: 'parameter', ref: 'G', name: 'Hinter dem Passwort', seite: 'Allgemein', sichtbar: true, gesperrt: true }]);
  for (const nie of ['Intern', 'Rohdaten', 'Unerreichbar']) assert.equal(suchen({ suche: nie }).gesamt, 0, nie);
  assert.equal(suchen({ suche: 'dimm' }).eintraege.length, 3);
  assert.equal(suchen({ suche: 'dimm', ab: 1 }).eintraege.length, 2);
  // Hier klingt erst der eingesetzte Titel nach Geheimnis
  const titel = { params: parameter([['TI', 'text', 'Bezeichnung', 'WLAN-Zugang'], ['F', 'zahl', 'Feld', '1']]), dynamic: [p('TI'), seite(1, '{{0: Netz}}', [p('F')], { tpr: 'TI' })] };
  assert.equal(aktionen(titel).suchen({ suche: 'feld' }).eintraege[0].gesperrt, true);
  // Auswahlen verraten nichts
  titel.params.F.type = 'ja';
  assert.equal(aktionen(titel).suchen({ suche: 'feld' }).eintraege[0].gesperrt, undefined);
  for (const suche of [undefined, ' ', 7]) assert.throws(() => suchen({ suche }), { status: 400 });
  assert.equal(JSON.stringify(vorlage), vorher);
});

test('ein Objekt in zwei Fassungen: sichtbar ist nur die gerade aktive, und nur sie hat eine Nummer', () => {
  const r = aktionen(AKTOR(), { values: { B: '2' } }).suchen({ suche: 'Ausgang' });
  assert.deepEqual(r.eintraege.map((e) => [e.ko, e.koRef, e.funktion, e.nummer, e.sichtbar]), [['O-1', 'O-1_R-1', 'Schalten', undefined, false], ['O-1', 'O-1_R-2', 'Wert', 1, true]]);
});

test('der Plan nennt die Werte in der Reihenfolge, in der sie sich setzen lassen', async () => {
  const { planen, proben, setzen } = aktionen(AKTOR());
  const r = await planen({ ref: 'W' });
  assert.deepEqual(r.ziel, { art: 'parameter', ref: 'W', name: 'Sperrwert', seite: 'Schalten' });
  assert.deepEqual([r.sichtbar, r.gesamt], [false, 1]);
  assert.deepEqual(r.wege[0].werte, [{ ref: 'B', wert: '1' }, { ref: 'S', wert: '1' }]);
  assert.deepEqual(r.wege[0].einstellungen, [{ ref: 'B', name: 'Betriebsart', seite: 'Allgemein', vorher: 'Aus', nachher: 'Schalten' }, { ref: 'S', name: 'Sperre', seite: 'Schalten', nachher: 'Ja' }]);
  assert.deepEqual(r.wege[0].erscheint, { gesamt: 4, eintraege: [{ art: 'parameter', name: 'Sperre', seite: 'Schalten' }, { art: 'parameter', name: 'Sperrwert', seite: 'Schalten' }, { art: 'ko', nummer: 1, name: 'Ausgang', funktion: 'Schalten', seite: 'Schalten' }, { art: 'ko', nummer: 2, name: 'Sperre', funktion: 'Sperren', seite: 'Schalten' }] });
  assert.equal(r.wege[0].verschwindet, undefined);
  // Genau diese Liste nimmt parameter_setzen, umgekehrt ginge es nicht
  assert.equal(setzen({ werte: r.wege[0].werte }).step.params.n, 2);
  assert.throws(() => setzen({ werte: [...r.wege[0].werte].reverse() }), { status: 409 });
  assert.equal(proben({ werte: r.wege[0].werte }).nachher.length, 2);
});

test('was schon sichtbar ist, braucht keinen Weg; was es nicht gibt, wird gemeldet', async () => {
  const { planen } = aktionen(AKTOR(), { values: { B: '1' } });
  const r = await planen({ ref: 'S' });
  assert.deepEqual([r.sichtbar, r.wege, r.gesamt, r.hinweis], [true, [], 0, undefined]);
  assert.equal((await planen({ ko: 'O-1' })).sichtbar, true);
  // Mit „ko“ ist jede Fassung recht, deshalb nennt das Ziel keine
  assert.deepEqual((await planen({ ko: 'O-3' })).ziel, { art: 'ko', ko: 'O-3', name: 'Dimmer', funktion: 'Dimmen', seite: 'Dimmen' });
  // Dasselbe Objekt, aber die andere Fassung
  const fassung = await planen({ koRef: 'O-1_R-2' });
  assert.deepEqual([fassung.sichtbar, werte(fassung)], [false, [{ B: '2' }]]);
  for (const falsch of [{ ref: 'X' }, { ko: 'O-9' }, { koRef: 'O-1' }, { ref: 'U' }, { ref: 'N' }]) await assert.rejects(planen(falsch), { status: 404 }, JSON.stringify(falsch));
  for (const falsch of [{}, { ref: 'S', ko: 'O-1' }, { ref: 7 }]) await assert.rejects(planen(falsch), { status: 400 }, JSON.stringify(falsch));
});

test('mehrere Wege: zuerst der, bei dem keine Verknüpfung wegfällt', async () => {
  // Das Ziel erscheint bei Dimmen oder bei Aus mit Zusatz. Heute gilt Schalten, daran hängt eine Verknüpfung.
  const vorlage = () => ({
    params: parameter([['B', 'art', 'Betriebsart', '0'], ['Z', 'ja', 'Zusatz', '0'], ['Y', 'ja', 'Zusatz zwei', '0'], ['T', 'zahl', 'Ziel', '1']]),
    coms: objekte([[1, 1, 'Ausgang', 'Schalten'], [2, 1, 'Ausgang', 'Dimmen']]),
    dynamic: [seite(1, 'Allgemein', [p('B'), p('Z'), p('Y')]), wahl('B', ['1', [co('M-1_O-1_R-1')]], ['2', [co('M-1_O-2_R-1'), p('T')]]), wahl('Z', ['1', [wahl('Y', ['1', [p('T')]])]])],
  });
  const verknuepft = await aktionen(vorlage(), { values: { B: '1' }, links: { 'O-1': ['x'] } }).planen({ ref: 'T' });
  assert.deepEqual(werte(verknuepft), [{ Z: '1', Y: '1' }, { B: '2' }]);
  assert.deepEqual([verknuepft.wege[0].verknuepfungenFallenWeg, verknuepft.wege[1].verknuepfungenFallenWeg], [undefined, { gesamt: 1, eintraege: [{ ko: 'O-1', nummer: 1, gruppenadressen: [{ id: 'x' }] }] }]);
  assert.deepEqual(verknuepft.wege[1].verschwindet, { gesamt: 1, eintraege: [{ art: 'ko', nummer: 1, name: 'Ausgang', funktion: 'Schalten', seite: '' }] });
  assert.deepEqual(werte(await aktionen(vorlage(), { values: { B: '1' } }).planen({ ref: 'T' })), [{ B: '2' }, { Z: '1', Y: '1' }]);
});

test('höchstens drei Wege, und dieselbe Kombination wird nur einmal probiert', async () => {
  const viele = ['A', 'B', 'C', 'D', 'E'];
  const r = await aktionen({ params: parameter([...viele.map((x) => [x, 'ja', x, '0']), ['T', 'zahl', 'Ziel', '1']]), dynamic: [...viele.map(p), ...viele.map((x) => wahl(x, ['1', [p('T')]]))] }).planen({ ref: 'T' });
  assert.deepEqual([r.gesamt, r.wege.length], [3, 3]);
  // Zu A führen viele Zuweisungen, aber die letzte hebt sie alle auf. Übrig bleibt der längere Weg.
  const quellen = Array.from({ length: 20 }, (_, i) => `Q${i}`);
  const umweg = {
    params: parameter([['A', 'ja', 'A', '0'], ['Y', 'ja', 'Y', '0'], ['Z', 'ja', 'Z', '0'], ['V', 'zahl', 'Fest', '0', { access: 'None' }], ['T', 'zahl', 'Ziel', '1'], ...quellen.map((x) => [x, 'zahl', x, '0'])]),
    dynamic: [p('A'), p('Y'), p('Z'), p('V'), ...quellen.map(p), wahl('A', ['1', [...quellen.map((x) => wahl(x, ['0', [{ t: 'as', target: 'V', value: '1' }]])), { t: 'as', target: 'V', value: '0' }]]), wahl('V', ['1', [p('T')]]), wahl('Y', ['1', [wahl('Z', ['1', [p('T')]])]])],
  };
  assert.deepEqual(werte(await aktionen(umweg).planen({ ref: 'T' })), [{ Y: '1', Z: '1' }]);
  // Scheitern zu viele Versuche, endet die Suche, sagt aber nicht, es gäbe keinen Weg
  quellen.push(...quellen.map((x) => `${x}b`));
  const vergeblich = {
    params: parameter([...quellen.map((x) => [x, 'ja', x, '0']), ['Y', 'ja', 'Y', '0'], ['Z', 'ja', 'Z', '0'], ['V', 'zahl', 'Fest', '0', { access: 'None' }], ['T', 'zahl', 'Ziel', '1']]),
    dynamic: [...quellen.map(p), p('Y'), p('Z'), p('V'), ...quellen.map((x) => wahl(x, ['1', [{ t: 'as', target: 'V', value: '1' }, { t: 'as', target: 'V', value: '0' }]])), wahl('V', ['1', [p('T')]]), wahl('Y', ['1', [wahl('Z', ['1', [p('T')]])]])],
  };
  const v = await aktionen(vergeblich).planen({ ref: 'T' });
  assert.deepEqual([v.wege, v.abgebrochen], [[], true]);
  assert.doesNotMatch(v.hinweis, /kein Weg/i);
  // Ein Weg ist da, aber die Versuche waren aufgebraucht, bevor drei gefunden waren
  const einer = { ...vergeblich, dynamic: [...quellen.map(p), p('Y'), p('Z'), p('V'), wahl('Y', ['1', [p('T')]]), wahl('Z', ['1', vergeblich.dynamic.filter((n) => quellen.includes(n.ref) && n.t === 'choose')]), wahl('V', ['1', [p('T')]])] };
  const e = await aktionen(einer).planen({ ref: 'T' });
  assert.deepEqual([werte(e), e.abgebrochen], [[{ Y: '1' }], true]);
  // „parameter_setzen“ nimmt höchstens 50 Werte
  const lang = Array.from({ length: 55 }, (_, i) => `L${i}`);
  const tief = (i) => (i < lang.length ? [wahl(lang[i], ['1', tief(i + 1)])] : [p('T')]);
  const zuLang = await aktionen({ params: parameter([...lang.map((x) => [x, 'ja', x, '0']), ['T', 'zahl', 'Ziel', '1']]), dynamic: [...lang.map(p), ...tief(0)] }).planen({ ref: 'T' });
  assert.deepEqual(zuLang.wege, []);
});

test('Access="Read" an einer Seite sperrt nichts, nur am Parameter selbst: wie im Fenster', async () => {
  const lesen = { access: 'Read' };
  const vorlage = {
    params: parameter([['C', 'ja', 'Frei', '0'], ['F', 'ja', 'Fest', '0', lesen], ['U', 'zahl', 'Unsichtbar', '1', { access: 'None' }], ['PW', 'text', 'Passwort', 'geheim'], ['K', 'text', 'Feld', 'geheim'], ['V', 'ja', 'Zugewiesen', '0'], ['T', 'zahl', 'Ziel', '1'], ['X', 'zahl', 'Nie', '1']]),
    // Auch auf einer Seite darin
    dynamic: [seite(1, 'Anzeige', [seite(2, 'Innen', [p('C')]), p('F'), p('U'), p('PW'), p('V'), seite(3, 'WLAN-Zugang', [p('K')], lesen)], lesen), { t: 'as', target: 'V', value: '0' }, wahl('C', ['1', [p('T')]]), wahl('F', ['1', [p('X')]])],
  };
  const { read, setzen, proben, planen, suchen } = aktionen(vorlage);
  const { eintraege } = await read.parameter({ prj: 'p', geraet: 'g' }, hilfe);
  assert.deepEqual(eintraege.map((x) => [x.ref, x.gesperrt ? 'gesperrt' : x.grund ?? x.aenderbar]), [['C', true], ['F', 'schreibgeschützt'], ['PW', 'gesperrt'], ['V', 'schreibgeschützt'], ['K', 'gesperrt']]);
  assert.ok(!JSON.stringify(eintraege).includes('geheim"'));
  assert.equal(setzen({ werte: [{ ref: 'C', wert: 1 }] }).step.params.name, 'Frei');
  assert.equal(proben({ werte: [{ ref: 'C', wert: 1 }] }).nachher[0].wert, '1');
  for (const [ref, code] of [['F', 'nichtAenderbar'], ['V', 'nichtAenderbar'], ['U', 'unbekannterParameter'], ['PW', 'gesperrterParameter'], ['K', 'gesperrterParameter']]) {
    for (const f of [setzen, proben]) assert.throws(() => f({ werte: [{ ref, wert: 1 }] }), (e) => e.extra.code === code, ref);
  }
  assert.deepEqual(suchen({ suche: 'Unsichtbar' }).eintraege, []);
  assert.deepEqual(werte(await planen({ ref: 'T' })), [{ C: '1' }]);
  assert.deepEqual(werte(await planen({ ref: 'X' })), []);
  // Auch wenn die Seite selbst erst erscheinen muss
  const spaeter = (mehr) => ({ params: parameter([['A', 'ja', 'A', '0'], ['C', 'ja', 'C', '0', mehr], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('A'), wahl('A', ['1', [seite(1, 'Anzeige', [p('C')], lesen)]]), wahl('C', ['1', [p('T')]])] });
  assert.deepEqual(werte(await aktionen(spaeter()).planen({ ref: 'T' })), [{ A: '1', C: '1' }]);
  assert.deepEqual(werte(await aktionen(spaeter(lesen)).planen({ ref: 'T' })), []);
});

test('schreibgeschützte Parameter verbrauchen bei der Suche nach Wegen keine Versuche', async () => {
  const viele = Array.from({ length: 40 }, (_, i) => `L${i}`);
  const r = await aktionen({ params: parameter([...viele.map((x) => [x, 'ja', x, '0', { access: 'Read' }]), ['T', 'zahl', 'Ziel', '1']]), dynamic: [...viele.map(p), ...viele.map((x) => wahl(x, ['1', [p('T')]]))] }).planen({ ref: 'T' });
  assert.deepEqual([r.wege, r.abgebrochen], [[], undefined]);
});

test('steht ein Parameter gerade nur auf einer unsichtbaren Seite, braucht er erst eine sichtbare Stelle', async () => {
  for (const zuerst of ['1', '0']) {
    const vorlage = {
      params: parameter([['A', 'ja', 'A', zuerst], ['S', 'ja', 'Bearbeiten', '0'], ['C', 'ja', 'C', '0'], ['T', 'zahl', 'Ziel', '1']]),
      dynamic: [p('A'), p('S'), wahl('A', ['1', [wahl('S', ['1', [seite(1, 'Ändern', [p('C')])]]), seite(2, 'Verborgen', [p('C')], { access: 'None' })]]), wahl('C', ['1', [p('T')]])],
    };
    assert.deepEqual(werte(await aktionen(vorlage).planen({ ref: 'T' })), [{ ...(zuerst === '0' && { A: '1' }), S: '1', C: '1' }]);
  }
});

test('die Reihenfolge stimmt auch, wenn der eine Wert den anderen Parameter ausblendet', async () => {
  const vorlage = (ziel, art) => ({ params: parameter([['A', 'ja', 'A', '0'], ['B', 'ja', 'B', '1'], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('B'), wahl('B', ['1', [p('A')]], ['0', art]), ziel] });
  for (const art of [[], [seite(1, 'Verborgen', [p('A')], { access: 'None' })]]) {
    for (const ziel of [wahl('A', ['1', [wahl('B', ['0', [p('T')]])]]), wahl('B', ['0', [wahl('A', ['1', [p('T')]])]])]) {
      const r = await aktionen(vorlage(ziel, art)).planen({ ref: 'T' });
      // Ist A danach nirgends mehr, gilt auch die Bedingung an A nicht mehr
      assert.deepEqual(r.wege.map((w) => w.werte), art.length ? [[{ ref: 'A', wert: '1' }, { ref: 'B', wert: '0' }]] : []);
    }
  }
});

test('hält eine Zuweisung den nötigen Parameter fest, muss erst sie weg', async () => {
  const fest = (n) => ({ t: 'as', target: 'C', value: '0', n });
  const eine = { params: parameter([['A', 'ja', 'Automatik', '1'], ['C', 'art', 'C', '0'], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('A'), p('C'), wahl('A', ['1', [fest()]]), wahl('C', ['2', [p('T')]])] };
  assert.deepEqual((await aktionen(eine, { values: { A: '1' } }).planen({ ref: 'T' })).wege.map((w) => w.werte), [[{ ref: 'A', wert: '0' }, { ref: 'C', wert: '2' }]]);
  // Zwei Zuweisungen zugleich: Beide müssen weg, auch wenn danach der Standard genügt
  const zwei = (standard) => ({ params: parameter([['A', 'ja', 'A', '1'], ['B', 'ja', 'B', '1'], ['C', 'art', 'C', standard], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('A'), p('B'), p('C'), wahl('A', ['1', [fest()]]), wahl('B', ['1', [fest()]]), wahl('C', ['2', [p('T')]])] });
  assert.deepEqual(werte(await aktionen(zwei('0')).planen({ ref: 'T' })), [{ A: '0', B: '0', C: '2' }]);
  assert.deepEqual(werte(await aktionen(zwei('2')).planen({ ref: 'T' })), [{ A: '0', B: '0' }]);
  // Gilt sie immer, gibt es keinen Weg
  assert.deepEqual((await aktionen({ ...eine, dynamic: [p('A'), p('C'), fest(), wahl('C', ['2', [p('T')]])] }).planen({ ref: 'T' })).wege, []);
});

test('ein passender Wert zählt nicht, wenn er mit seiner Zuweisung wegfällt oder eine spätere ihn überschreibt', async () => {
  const as = (value) => ({ t: 'as', target: 'V', value });
  const params = parameter([['E', 'ja', 'Automatik', '1'], ['V', 'art', 'Betriebsart', '0'], ['T', 'zahl', 'Ziel', '1']]);
  // E setzt V auf 2, das Ziel braucht aber E aus und V=2
  const weg = { params, dynamic: [p('E'), p('V'), wahl('E', ['1', [as('2')]]), wahl('E', ['0', [wahl('V', ['2', [p('T')]])]])] };
  assert.deepEqual((await aktionen(weg, { values: { V: '2' } }).planen({ ref: 'T' })).wege.map((w) => w.werte), [[{ ref: 'E', wert: '0' }, { ref: 'V', wert: '2' }]]);
  const spaeter = { params, dynamic: [p('E'), p('V'), as('2'), wahl('E', ['1', [as('1')]]), wahl('V', ['2', [p('T')]])] };
  assert.deepEqual(werte(await aktionen(spaeter, { values: { V: '1' } }).planen({ ref: 'T' })), [{ E: '0' }]);
});

test('die Reihenfolge stimmt auch bei drei Werten, von denen jeder den nächsten einblendet', async () => {
  // Nur A, B, C geht, gleich in welcher Reihenfolge die Suche sie findet
  for (const folge of ['ABC', 'ACB', 'BAC', 'BCA', 'CAB', 'CBA']) {
    const ziel = [...folge].reduceRight((kinder, x) => [wahl(x, ['1', kinder])], [p('T')])[0];
    const vorlage = { params: parameter([['A', 'ja', 'A', '0'], ['B', 'ja', 'B', '0'], ['C', 'ja', 'C', '0'], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('A'), wahl('A', ['1', [p('B')]]), wahl('B', ['1', [p('C')]]), ziel] };
    assert.deepEqual((await aktionen(vorlage).planen({ ref: 'T' })).wege.map((w) => w.werte.map((x) => x.ref).join('')), ['ABC'], folge);
  }
});

test('geht es in keiner Reihenfolge, ist nach wenigen Versuchen Schluss, und spätestens, wenn die Zeit um ist', () => {
  const namen = Array.from({ length: 12 }, (_, i) => `R${i}`);
  const geraet = () => { const store = erfundenesGeraet({ id: 'M-1', types: TYPEN, coms: {}, moduleDefs: {}, allocators: {}, params: parameter([...namen, 'X'].map((x) => [x, 'ja', x, '0'])), dynamic: namen.map(p) }); return loadDevice(store, 'p', store.readProjectShared('p').devices[0]); };
  const alle = [...namen, 'X'].map((ref) => ({ ref, wert: '1' }));
  const start = Date.now();
  // Alle Reihenfolgen durchzugehen, dauerte Jahre
  assert.equal(applyInOrder(geraet(), alle, null, start + 20_000), null);
  assert.ok(Date.now() - start < 10_000);
  const dev = geraet();
  assert.equal(applyInOrder(dev, alle.slice(0, 2), null, start - 1), null);
  assert.equal(dev.st.values.R0, '0');
  assert.equal(applyInOrder(dev, alle.slice(0, 2), null, start + 60_000).length, 2);
  assert.equal(dev.st.values.R0, '1');
});

test('passt der erste Wert nicht oder kostet er Verknüpfungen, kommen andere dran', async () => {
  const params = parameter([['B', 'art', 'Betriebsart', '0'], ['Q', 'zahl', 'Anzahl', '0'], ['V', 'zahl', 'Fest', '1', { access: 'None' }], ['T', 'zahl', 'Ziel', '1']]);
  const haelt = (ref, wert) => ({ params, dynamic: [p('B'), p('Q'), p('V'), wahl(ref, ['!=0', [wahl(ref, [wert, [{ t: 'as', target: 'V', value: '0' }]])]]), wahl(ref, ['!=0', [wahl('V', ['1', [p('T')]])]])] });
  assert.deepEqual(werte(await aktionen(haelt('B', '1')).planen({ ref: 'T' })), [{ B: '2' }]);
  const { Q } = werte(await aktionen(haelt('Q', '<100')).planen({ ref: 'T' }))[0];
  assert.ok(Number(Q) >= 100, Q);
  // Zwei Parameter, bei beiden passt erst ein weiterer Wert, bei der Anzahl nur einer aus der Mitte
  const beide = { params: { ...params, ...parameter([['W', 'zahl', 'Auch fest', '1', { access: 'None' }]]) }, dynamic: [p('B'), p('Q'), p('V'), p('W'), wahl('B', ['1', [{ t: 'as', target: 'V', value: '0' }]]), wahl('Q', ['!=0', [wahl('Q', ['<100', [{ t: 'as', target: 'W', value: '0' }]], ['>200', [{ t: 'as', target: 'W', value: '0' }]])]]), wahl('B', ['!=0', [wahl('Q', ['!=0', [wahl('V', ['1', [wahl('W', ['1', [p('T')]])]])]])]])] };
  const [zwei] = werte(await aktionen(beide).planen({ ref: 'T' }));
  assert.equal(zwei.B, '2');
  assert.ok(Number(zwei.Q) >= 100 && Number(zwei.Q) <= 200, zwei.Q);
  // Der passende Text steht in einer anderen Bedingung
  const text = { params: { ...params, ...parameter([['X', 'text', 'Name', '']]) }, dynamic: [p('X'), p('V'), wahl('X', ['', []], [null, [wahl('V', ['1', [p('T')]])]]), wahl('X', ['', []], [null, [wahl('X', ['Bad', []], [null, [{ t: 'as', target: 'V', value: '0' }]])]])] };
  assert.deepEqual(werte(await aktionen(text).planen({ ref: 'T' })), [{ X: 'Bad' }]);
  // Bei vielen gleichwertigen Werten genügt einer. Sonst wären die Versuche vorher aufgebraucht.
  const viele = { kind: 'enum', enums: Array.from({ length: 80 }, (_, i) => ({ v: String(i), text: `Szene ${i}` })) };
  const lang = haelt('Q', '<79');
  assert.deepEqual(werte(await aktionen({ ...lang, types: { ...TYPEN, viele }, params: { ...params, Q: { ...params.Q, type: 'viele' } } }).planen({ ref: 'T' })), [{ Q: '79' }]);
  // Bei Aus fiele das Objekt weg, bei Dimmen bleibt es
  const bleibt = { params, coms: objekte([[1, 1, 'Ausgang', 'Schalten']]), dynamic: [p('B'), wahl('B', ['1 2', [co('M-1_O-1_R-1')]]), wahl('B', ['1', []], [null, [p('T')]])] };
  const r = await aktionen(bleibt, { values: { B: '1' }, links: { 'O-1': ['x'] } }).planen({ ref: 'T' });
  assert.deepEqual([werte(r)[0], r.wege[0].verknuepfungenFallenWeg], [{ B: '2' }, undefined]);
});

test('ein leerer oder unpassender Standard ist kein Vorschlag', async () => {
  for (const [type, wert] of [['zahl', undefined], ['zeit', undefined], ['komma', undefined], ['haken', '0'], ['ja', '0']]) {
    const r = await aktionen({ params: parameter([['Q', type, 'Steuert', ''], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('Q'), wahl('Q', ['!=1', [p('T')]])] }, { values: { Q: '1' } }).planen({ ref: 'T' });
    assert.equal(r.wege.length, 1, type);
    if (wert) assert.deepEqual(werte(r), [{ Q: wert }], type);
  }
  // Grenzen und ganze Zahlen gelten auch für Werte neben einer Bedingung
  assert.equal((await aktionen({ params: parameter([['Q', 'zahl', 'Steuert', '0'], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('Q'), wahl('Q', ['>4.5', [p('T')]])] }).planen({ ref: 'T' })).wege.length, 1);
  // Der Standard der Applikation ist kein Beispiel
  const standard = await aktionen({ params: parameter([['X', 'text', 'Name', 'Halle'], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('X'), wahl('X', ['Bad', []], [null, [p('T')]])] }, { values: { X: 'Bad' } }).planen({ ref: 'T' });
  assert.deepEqual([standard.wege[0].werte, standard.wege[0].einstellungen[0].beispiel], [[{ ref: 'X', wert: 'Halle' }], undefined]);
  // Auch „1“ ist hier vergeben
  const text = await aktionen({ params: parameter([['X', 'text', 'Name', ''], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('X'), wahl('X', ['', []], ['1', []], [null, [p('T')]])] }).planen({ ref: 'T' });
  assert.equal(text.wege.length, 1);
  assert.equal(text.wege[0].einstellungen[0].beispiel, true);
});

test('mehrere Bedingungen am selben Parameter und „sonst“ werden zusammen gelöst', async () => {
  const vorlage = {
    params: parameter([['B', 'art', 'Betriebsart', '0'], ['Q', 'zahl', 'Anzahl', '0'], ['A', 'zahl', 'Nur Dimmen', '1'], ['E', 'zahl', 'Eng', '1'], ['X', 'zahl', 'Nie', '1']]),
    dynamic: [p('B'), p('Q'),
      wahl('B', ['!=0', [wahl('B', ['1', []], [null, [p('A')]])]]),
      wahl('Q', ['>=17', [wahl('Q', ['<=18', [wahl('Q', ['17', []], [null, [p('E')]])]])]]),
      wahl('B', ['1', [wahl('B', ['2', [p('X')]])]])],
  };
  const { planen } = aktionen(vorlage);
  assert.deepEqual(werte(await planen({ ref: 'A' })), [{ B: '2' }]);
  assert.deepEqual(werte(await planen({ ref: 'E' })), [{ Q: '18' }]);
  const nie = await planen({ ref: 'X' });
  assert.deepEqual([nie.wege, nie.abgebrochen], [[], undefined]);
  assert.match(nie.hinweis, /kein Weg/i);
});

test('eine Bedingung zählt nur, wenn ihr Parameter selbst aktiv ist, auch bei passendem Wert und ohne Seiten', async () => {
  const vorlage = (dynamic) => ({ params: parameter([['A', 'ja', 'Erst', '0'], ['B', 'ja', 'Dann', '1'], ['T', 'zahl', 'Ziel', '1']]), dynamic });
  assert.deepEqual(werte(await aktionen(vorlage([p('A'), wahl('A', ['1', [p('B')]]), wahl('B', ['1', [p('T')]])])).planen({ ref: 'T' })), [{ A: '1' }]);
  // A lässt sich nur setzen, solange B noch 1 ist. Danach steht A nur noch auf einer unsichtbaren Seite.
  const r = await aktionen(vorlage([p('B'), wahl('B', ['1', [p('A')]], ['0', [seite(1, 'Verborgen', [p('A')], { access: 'None' }), wahl('A', ['1', [p('T')]])]])])).planen({ ref: 'T' });
  assert.deepEqual(r.wege.map((w) => w.werte), [[{ ref: 'A', wert: '1' }, { ref: 'B', wert: '0' }]]);
});

test('steht an der Bedingung ein fester Parameter, hilft die Zuweisung, die ihn setzt', async () => {
  const vorlage = {
    params: parameter([['E', 'ja', 'Erweitert', '0'], ['V', 'zahl', 'Fest', '0', { access: 'None' }], ['T', 'zahl', 'Ziel', '1'], ['Q', 'art', 'Quelle', '0'], ['K', 'zahl', 'Kopie', '0', { access: 'None' }], ['Z', 'zahl', 'Zweites Ziel', '1']]),
    dynamic: [p('E'), p('Q'), p('V'), p('K'), wahl('E', ['1', [{ t: 'as', target: 'V', value: '1' }]]), wahl('V', ['1', [p('T')]]), { t: 'as', target: 'K', source: 'Q' }, wahl('K', ['2', [p('Z')]])],
  };
  const { planen } = aktionen(vorlage);
  assert.deepEqual(werte(await planen({ ref: 'T' })), [{ E: '1' }]);
  assert.deepEqual(werte(await planen({ ref: 'Z' })), [{ Q: '2' }]);
});

test('fällt eine Zuweisung weg, gilt wieder der Standard: Auch das ist ein Weg', async () => {
  const vorlage = {
    params: parameter([['E', 'ja', 'Einfach', '1'], ['V', 'zahl', 'Fest', '1', { access: 'None' }], ['T', 'zahl', 'Ziel', '1']]),
    dynamic: [p('E'), p('V'), wahl('E', ['1', [{ t: 'as', target: 'V', value: '0' }]]), wahl('V', ['1', [p('T')]])],
  };
  assert.deepEqual(werte(await aktionen(vorlage).planen({ ref: 'T' })), [{ E: '0' }]);
});

test('ein gesperrtes Feld verrät auch über den Plan nichts', async () => {
  const vorlage = (feld, seiten) => ({
    params: parameter([feld, ['TI', 'text', 'Bezeichnung', 'WLAN-Zugang'], ['S', 'ja', 'Schalter', '0'], ['T', 'zahl', 'Ziel', '1']]),
    dynamic: [p('TI'), p('S'), ...seiten, wahl('PW', ['geheim', [wahl('S', ['1', [p('T')]])]])],
  });
  const faelle = [
    vorlage(['PW', 'text', 'Passwort', ''], [p('PW')]),
    vorlage(['PW', 'text', 'Passwort', '', { access: 'None' }], [p('PW')]),
    // Hier klingt erst der eingesetzte Titel der Seite nach Geheimnis
    vorlage(['PW', 'text', 'Feld', ''], [seite(1, '{{0: Netz}}', [p('PW')], { tpr: 'TI' })]),
  ];
  for (const [i, fall] of faelle.entries()) {
    const antworten = [];
    for (const PW of ['geheim', 'anders']) antworten.push(await aktionen(fall, { values: { PW } }).planen({ ref: 'T' }));
    assert.deepEqual(antworten[0].wege, [], `Fall ${i}`);
    assert.deepEqual(antworten[0], antworten[1], `Fall ${i}`);
  }
});

test('auch was ein gesperrtes Feld über eine Zuweisung bewirkt, verrät der Plan nicht', async () => {
  // Das Passwort setzt V, V setzt W, und W zeigt mit dem Schalter zusammen das Ziel
  const vorlage = () => ({
    params: parameter([['PW', 'text', 'Passwort', ''], ['S', 'ja', 'Schalter', '0'], ['V', 'zahl', 'Fest', '0', { access: 'None' }], ['W', 'zahl', 'Auch fest', '0', { access: 'None' }], ['T', 'zahl', 'Ziel', '1']]),
    dynamic: [p('PW'), p('S'), p('V'), p('W'), wahl('PW', ['geheim', [{ t: 'as', target: 'V', value: '1' }]]), wahl('V', ['1', [{ t: 'as', target: 'W', value: '1' }]]), wahl('W', ['1', [wahl('S', ['1', [p('T')]])]])],
  });
  const antworten = [];
  for (const PW of ['geheim', 'anders']) antworten.push(await aktionen(vorlage(), { values: { PW, ...(PW === 'geheim' && { V: '1', W: '1' }) } }).planen({ ref: 'T' }));
  assert.deepEqual(antworten[0].wege, []);
  assert.deepEqual(antworten[0], antworten[1]);
});

test('eine Änderung, die ein gesperrtes Feld freigäbe, geht nicht: weder ausprobiert noch gesetzt', async () => {
  // Gesperrt ist das Feld nur, weil die Seite „WLAN-Zugang“ heißt. Den Titel setzt ein Parameter, die Seite wählt ein anderer.
  const vorlage = () => ({
    params: parameter([['TI', 'text', 'Bezeichnung', 'WLAN-Zugang'], ['O', 'art', 'Ort', '0'], ['Z', 'ja', 'Anderes', '0'], ['F', 'text', 'Feld', ''], ['G', 'text', 'Kopie', '']]),
    dynamic: [p('TI'), p('O'), p('Z'), wahl('O', ['0', [seite(1, '{{0: Netz}}', [p('F')], { tpr: 'TI' })]], ['1', [seite(2, 'Allgemein', [p('F')])]])],
  });
  assert.throws(() => aktionen(vorlage(), { values: { F: 'streng-geheim', O: '2' } }).setzen({ werte: [{ ref: 'TI', wert: 'Halle' }, { ref: 'O', wert: 1 }] }), (e) => e.extra.code === 'gesperrterParameter');
  // An anderer Stelle bleibt es gesperrt, und ebenso eine Kopie davon
  const kopie = vorlage();
  kopie.dynamic.push(p('G'), { t: 'as', target: 'G', source: 'F' });
  const { read } = aktionen(kopie, { values: { F: 'streng-geheim', G: 'streng-geheim', O: '1' } });
  const felder = read.parameter({ prj: 'p', geraet: 'g', ab: 0 }).eintraege.filter((e) => ['F', 'G'].includes(e.ref));
  assert.deepEqual(felder.map((e) => [e.gesperrt, e.wert]), [[true, undefined], [true, undefined]]);
  const { proben, setzen, planen } = aktionen(vorlage(), { values: { F: 'streng-geheim' } });
  // Auch über Umwege: solange es ausgeblendet ist, oder mit dem Umbenennen als Zwischenschritt
  for (const werte of [[{ ref: 'TI', wert: 'Halle' }], [{ ref: 'Z', wert: 1 }, { ref: 'TI', wert: 'Halle' }], [{ ref: 'O', wert: 2 }, { ref: 'TI', wert: 'Halle' }], [{ ref: 'TI', wert: 'Halle' }, { ref: 'F', wert: 'neu' }, { ref: 'O', wert: 2 }]]) {
    for (const tun of [proben, setzen]) assert.throws(() => tun({ werte }), (e) => e.status === 409 && e.extra.code === 'gesperrterParameter' && !JSON.stringify([e.message, e.extra]).includes('streng'), JSON.stringify(werte));
  }
  assert.equal(proben({ werte: [{ ref: 'Z', wert: 1 }] }).nachher[0].wert, '1');
  assert.equal(proben({ werte: [{ ref: 'TI', wert: 'Zugang Halle' }] }).nachher[0].wert, 'Zugang Halle');
  assert.equal((await planen({ ref: 'F' })).sichtbar, true);
  // Ganz ausblenden darf man es
  const weg = vorlage();
  weg.dynamic[3].whens[1].children = [];
  assert.deepEqual(aktionen(weg, { values: { F: 'streng-geheim' } }).proben({ werte: [{ ref: 'O', wert: 1 }] }).verschwindet.eintraege.map((x) => x.name), ['Feld']);
});

test('ob ein Passwort gesetzt ist, verrät auch eine Zuweisung darauf nicht', async () => {
  // Bei Dimmen leert die Applikation das Passwort, beim Verlassen von Schalten fällt eine Zuweisung darauf weg
  const vorlage = () => ({ params: parameter([['B', 'art', 'Betriebsart', '0'], ['PW', 'text', 'Passwort', ''], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('B'), p('PW'), wahl('B', ['2', [{ t: 'as', target: 'PW', value: '' }, p('T')]], ['1', [{ t: 'as', target: 'PW', value: '' }]])] });
  const antwort = async (values, was, angaben) => { try { return await aktionen(vorlage(), { values })[was](angaben); } catch (e) { return [e.status, e.message, e.extra]; } };
  for (const [was, angaben] of [['planen', { ref: 'T' }], ['proben', { werte: [{ ref: 'B', wert: '2' }] }], ['setzen', { werte: [{ ref: 'B', wert: '2' }] }]]) {
    const leer = await antwort({}, was, angaben);
    assert.deepEqual(await antwort({ PW: 'x' }, was, angaben), leer, was);
    if (was === 'planen') assert.deepEqual(leer.wege, []); else assert.equal(leer[2].code, 'gesperrterParameter', was);
  }
  assert.equal((await antwort({ B: '1' }, 'proben', { werte: [{ ref: 'B', wert: '0' }] }))[2].code, 'gesperrterParameter');
  // Auch von einer Zuweisung zur anderen
  const wechsel = vorlage();
  wechsel.dynamic[2].whens[1].children[0].value = 'anders';
  assert.throws(() => aktionen(wechsel, { values: { B: '1', PW: 'anders' } }).proben({ werte: [{ ref: 'B', wert: '2' }] }), (e) => e.extra.code === 'gesperrterParameter');
  // Erst kommt der Wert aus einem anderen gesperrten Feld, dann ist er fest. Ob beide gleich sind, bleibt ungesagt.
  const quelle = { params: parameter([['B', 'art', 'Betriebsart', '1'], ['PW', 'text', 'Passwort', ''], ['ALT', 'text', 'Passwort alt', '']]), dynamic: [p('B'), p('PW'), p('ALT'), wahl('B', ['1', [{ t: 'as', target: 'PW', source: 'ALT' }]], ['2', [{ t: 'as', target: 'PW', value: 'abc' }]])] };
  for (const x of ['abc', 'xyz']) assert.throws(() => aktionen(quelle, { values: { PW: x, ALT: x } }).proben({ werte: [{ ref: 'B', wert: '2' }] }), (e) => e.extra.code === 'gesperrterParameter', x);
  // Die Quelle bleibt dieselbe und ändert sich: Auch das ändert das Passwort
  const folgt = { params: parameter([['B', 'art', 'Betriebsart', '0'], ['PW', 'text', 'Passwort', '']]), dynamic: [p('B'), p('PW'), { t: 'as', target: 'PW', source: 'B' }] };
  assert.throws(() => aktionen(folgt).proben({ werte: [{ ref: 'B', wert: '1' }] }), (e) => e.extra.code === 'gesperrterParameter');
  // Gesperrt nur durch den Titel der Seite
  const titel = { params: parameter([['TI', 'text', 'Bezeichnung', 'WLAN-Zugang'], ['B', 'art', 'Betriebsart', '0'], ['F', 'text', 'Feld', '']]), dynamic: [p('TI'), p('B'), seite(1, '{{0: Netz}}', [p('F')], { tpr: 'TI' }), wahl('B', ['2', [{ t: 'as', target: 'F', value: '' }]])] };
  for (const F of ['', 'x']) assert.throws(() => aktionen(titel, { values: { F } }).proben({ werte: [{ ref: 'B', wert: '2' }] }), (e) => e.extra.code === 'gesperrterParameter', F);
});

test('welche Felder gesperrt sind, folgt aus allen Titeln darüber, wie sie gerade heißen', () => {
  const TITEL = ['A', 'B', 'C'];
  const params = parameter([...TITEL.map((x) => [x, 'text', `Bezeichnung ${x}`, '']), ['PW', 'text', 'Passwort', ''], ['F', 'text', '{{0: Feld}}', '', { tpr: 'C' }], ['G', 'text', 'Innen', ''], ['H', 'text', 'Daneben', ''], ['W', 'ja', 'Auswahl', '0'], ['K', 'text', 'Kopie', '']]);
  const model = { id: 'M', types: TYPEN, params, dynamic: [
    ...TITEL.map(p), p('F'), p('K'), { t: 'as', target: 'K', source: 'G' },
    seite(1, 'Seite {{0: x}}', [p('H'), p('W'), seite(2, 'Teil {{0: y}}', [p('G')], { tpr: 'B' })], { tpr: 'A' }),
    { t: 'rn', id: 'r1', ref: 'M-1_PB-2', text: 'Erst {{0: y}}' }, { t: 'rn', id: 'r2', ref: 'M-1_PB-2', text: 'Dann' },
    seite(3, 'Nach {{0: z}}', [p('H')], { tpr: 'PW' }),
  ] };
  const werte = (x) => ({ ...Object.fromEntries(Object.keys(params).map((r) => [r, ''])), ...x });
  const mehr = (x) => [...lockedNow(model, werte(x))].filter((r) => r !== 'PW').sort().join('');
  // Mehrmals hintereinander am selben Modell: Der eine Stand färbt nicht auf den anderen ab
  for (const [x, soll] of [[{}, ''], [{ A: 'WLAN' }, 'GHK'], [{ B: 'WLAN' }, 'GK'], [{ C: 'WLAN' }, 'F'], [{ A: 'WLAN', C: 'WLAN' }, 'FGHK'], [{ A: 'Halle' }, ''], [{ B: 'WLAN' }, 'GK']]) assert.equal(mehr(x), soll, JSON.stringify(x));
  // Der Inhalt eines gesperrten Feldes sperrt nichts, sonst verriete er sich
  assert.equal(mehr({ PW: 'WLAN' }), '');
  // In Texte eingesetzt wird davon nichts, außer dem Namen, wegen dem gesperrt ist: Der steht ohnehin da
  const text = textValues(model, werte({ A: 'WLAN', G: 'geheim', H: 'geheim', PW: 'geheim', B: 'Bad' }));
  assert.deepEqual(['A', 'B', 'G', 'H', 'PW'].map((r) => text[r]), ['WLAN', 'Bad', '', '', '']);
  // Sperrt ihn auch eine andere Seite, bleibt er überall verborgen
  const zwei = { id: 'M', types: TYPEN, params: parameter([['A', 'text', 'Bezeichnung', ''], ['B', 'text', 'Feld', ''], ['F', 'text', 'Anderes', '']]), dynamic: [p('A'), seite(1, '{{0: Netz}}', [p('B')], { tpr: 'A' }), seite(2, 'Gruppe {{0: x}}', [p('F')], { tpr: 'B' })] };
  assert.deepEqual(['A', 'B'].map((r) => textValues(zwei, { A: 'WLAN', B: 'wifi-streng-geheim' })[r]), ['WLAN', '']);
  // Steht der Name selbst auf der Seite, wird er mit gesperrt und bleibt trotzdem lesbar. Ein Passwort als Titel nie.
  const selbst = { id: 'M', types: TYPEN, params: parameter([['A', 'text', 'Bezeichnung', ''], ['PW', 'text', 'Passwort', '']]), dynamic: [seite(1, 'Seite {{0: x}}', [p('A'), p('PW')], { tpr: 'A' })] };
  assert.deepEqual([lockedNow(selbst, { A: 'WLAN', PW: 'x' }).has('A'), textValues(selbst, { A: 'WLAN', PW: 'x' }).A, textValues(selbst, { A: 'WLAN', PW: 'x' }).PW], [true, 'WLAN', '']);
  const fest = { id: 'M', types: TYPEN, params: parameter([['PW', 'text', 'Passwort', ''], ['F', 'text', 'Feld', ''], ['H', 'text', 'Daneben', '']]), dynamic: [
    p('PW'), seite(1, 'WLAN {{0: x}}', [p('H')], { tpr: 'PW' }), seite(2, 'Netz', [p('F')]),
    // Heißt die Seite je nach Lage verschieden, genügt ein Name davon
    ...['WLAN-Zugang', 'Heizung'].map((text, i) => ({ t: 'rn', id: `r${i}`, ref: 'M-1_PB-2', text })),
  ] };
  assert.equal(textValues(fest, { PW: 'streng-geheim' }).PW, '');
  assert.deepEqual([...lockedNow(fest, {})].sort(), ['F', 'H', 'PW']);
  // Sperrt erst die eine Änderung das Feld, gilt das schon für die nächste
  const reihe = { params: parameter([['A', 'text', 'Bezeichnung', 'Halle'], ['F', 'zahl', 'Feld', '1']]), dynamic: [p('A'), seite(1, '{{0: x}}', [p('F')], { tpr: 'A' })] };
  assert.equal(aktionen(reihe).proben({ werte: [{ ref: 'A', wert: 'Bad' }, { ref: 'F', wert: 2 }] }).nachher.length, 2);
  assert.throws(() => aktionen(reihe).proben({ werte: [{ ref: 'A', wert: 'WLAN' }, { ref: 'F', wert: 2 }] }), (e) => e.extra.code === 'gesperrterParameter' && e.extra.ref === 'F');
});

test('verschwindet ein gesperrtes Feld mit seinem Modul, ist das kein Freigeben; kommt es zurück, bleibt es gesperrt', () => {
  const modul = { t: 'module', id: 'M-1_MD-1_M-1', def: 'M-1_MD-1', xo: 1, args: [] };
  const vorlage = {
    params: parameter([['B', 'art', 'Betriebsart', '1'], ['TI', 'text', 'Bezeichnung', 'WLAN'], ['C', 'ja', 'Wieder', '0'], ['V', 'zahl', 'Fest', '0', { access: 'None' }]]),
    moduleDefs: { 'M-1_MD-1': { id: 'M-1_MD-1', args: {}, allocators: {}, subDefs: {}, memParams: {}, coms: {}, params: parameter([['M-1_MD-1_P-1_R-1', 'text', 'Feld', '']]), dynamic: [p('M-1_MD-1_P-1_R-1')] } },
    dynamic: [p('B'), p('TI'), p('C'), p('V'), ...['B', 'C'].map((x) => wahl(x, ['1', [{ t: 'as', target: 'V', value: '1' }]])), wahl('V', ['1', [seite(1, '{{0: Netz}}', [modul], { tpr: 'TI' })]])],
  };
  const feld = 'M-1_MD-1_M-1_P-1_R-1';
  const a = () => aktionen(vorlage, { values: { [feld]: 'streng-geheim' } });
  const da = a().suchen({ suche: 'feld' }).eintraege.find((e) => e.sichtbar);
  assert.deepEqual([da.ref, da.gesperrt], [feld, true]);
  assert.deepEqual(a().proben({ werte: [{ ref: 'B', wert: 0 }] }).verschwindet.eintraege.map((x) => x.name), ['Feld']);
  const reihe = [{ ref: 'B', wert: 0 }, { ref: 'TI', wert: 'Halle' }, { ref: 'C', wert: 1 }];
  assert.equal(a().proben({ werte: reihe.slice(0, 2) }).nachher.length, 2);
  assert.throws(() => a().proben({ werte: reihe }), (e) => e.extra.code === 'gesperrterParameter' && e.extra.ref === 'C');
});

test('was auch an einem gesperrten Feld hängt, nennt der Probelauf nicht und sagt das dazu', async () => {
  const vorlage = () => ({
    params: parameter([['PW', 'text', 'Passwort', ''], ['S', 'ja', 'Schalter', '0'], ['E', 'ja', 'Anderes', '0'], ['V', 'zahl', 'Folgt', '0'], ['T', 'zahl', 'Ziel', '1'], ['U', 'zahl', 'Offen', '1']]),
    coms: objekte([[1, 1, 'Objekt', 'Schalten']]),
    dynamic: [p('PW'), p('S'), p('E'), p('V'), wahl('S', ['1', [p('U')]]), wahl('PW', ['geheim', [wahl('S', ['1', [p('T'), co('M-1_O-1_R-1'), { t: 'as', target: 'V', value: '3' }]])]])],
  });
  const beide = async (was, angaben) => {
    const out = [];
    for (const PW of ['geheim', 'anders']) { const a = aktionen(vorlage(), { values: { PW } }); try { out.push(await a[was](angaben)); } catch (e) { out.push([e.status, e.message, e.extra]); } }
    assert.deepEqual(out[0], out[1], JSON.stringify(angaben));
    return out[0];
  };
  const r = await beide('proben', { werte: [{ ref: 'S', wert: 1 }] });
  assert.deepEqual([r.erscheint.eintraege.map((x) => x.name), r.mitgeaendert], [['Offen'], undefined]);
  assert.match(r.hinweis, /gesperrt/);
  assert.equal((await beide('proben', { werte: [{ ref: 'E', wert: 1 }] })).hinweis, undefined);
  assert.equal((await beide('proben', { werte: [{ ref: 'S', wert: 1 }, { ref: 'T', wert: 5 }] }))[2].code, 'gesperrterParameter');
  // Einzeln geht es: Dass es gerade zu sehen ist, steht ohnehin da
  assert.equal(aktionen(vorlage(), { values: { PW: 'geheim', S: '1' } }).proben({ werte: [{ ref: 'T', wert: 5 }] }).nachher[0].wert, '5');
  // Der Hinweis steht auch da, wenn nur ein Parameter oder nur ein Objekt daran hängt
  for (const nur of [p('T'), co('M-1_O-1_R-1')]) {
    const v = vorlage();
    v.dynamic.at(-1).whens[0].children[0].whens[0].children = [nur];
    assert.match(aktionen(v).proben({ werte: [{ ref: 'S', wert: 1 }] }).hinweis, /gesperrt/);
  }
  const plan = await beide('planen', { ref: 'U' });
  assert.deepEqual([werte(plan), plan.wege[0].erscheint.gesamt], [[{ S: '1' }], 1]);
  assert.deepEqual((await beide('planen', { ref: 'T' })).wege, []);
  // Was gerade zu sehen ist, darf man nennen. Mehreres zugleich nicht, denn ob V noch zu ändern ist, hängt am Passwort.
  for (const reihe of [['S', 'V'], ['V', 'S']]) assert.equal((await beide('proben', { werte: reihe.map((ref) => ({ ref, wert: ref === 'S' ? 1 : 5 })) }))[2].code, 'gesperrterParameter');
  // Wird ein Feld erst durch die Änderung gesperrt, hat sich sein Wert nicht geändert
  const titel = { params: parameter([['TI', 'text', 'Bezeichnung', 'Halle'], ['F', 'text', 'Feld', 'x']]), dynamic: [p('TI'), seite(1, '{{0: Netz}}', [p('F')], { tpr: 'TI' })] };
  assert.equal(aktionen(titel).proben({ werte: [{ ref: 'TI', wert: 'WLAN-Zugang' }] }).mitgeaendert, undefined);
});

test('auch auf Umwegen über andere Parameter verrät keine Antwort etwas über ein gesperrtes Feld', async () => {
  const as = (target, was) => ({ t: 'as', target, ...was });
  const params = parameter([['PW', 'text', 'Passwort', ''], ['PIN', 'text', 'PIN', ''], ['S', 'ja', 'Schalter', '0'], ['E', 'ja', 'Anderes', '0'], ['V', 'zahl', 'Fest', '0', { access: 'None' }], ['W', 'zahl', 'Kopie', '0', { access: 'None' }], ['C', 'zahl', 'Versteckt', '1', { access: 'None' }], ['D', 'ja', 'Doppelt', '1'], ['T', 'zahl', 'Ziel', '1'], ['Z', 'ja', 'Zusatz', '0']]);
  const immer = [p('PW'), p('PIN'), p('S'), p('E'), p('Z')];
  const faelle = {
    // Dieselbe Bedingung leert ein zweites gesperrtes Feld
    zweites: [[...immer, wahl('PW', ['geheim', [wahl('S', ['1', [as('PIN', { value: '' })]])]])], { PIN: '1234' }],
    ueberUmweg: [[...immer, p('V'), wahl('S', ['1', [as('V', { value: '1' })]]), wahl('PW', ['geheim', [wahl('V', ['1', [as('PIN', { value: '' })]])]])], { PIN: '1234' }],
    // V folgt dem Passwort, W folgt V
    kopie: [[...immer, p('V'), p('W'), wahl('PW', ['geheim', [as('V', { value: '1' })]]), as('W', { source: 'V' }), wahl('W', ['1', [wahl('S', ['1', [p('T')]])]])], (geheim) => (geheim ? { V: '1', W: '1' } : {})],
    // C steht nur hinter dem Passwort und zeigt mit S zusammen das Ziel
    aktiv: [[...immer, wahl('PW', ['geheim', [p('C')]]), wahl('C', ['1', [wahl('S', ['1', [p('T')]])]])], {}],
    // D steht hinter dem Passwort und hinter E
    doppelt: [[...immer, wahl('PW', ['geheim', [p('D')]]), wahl('E', ['0', [p('D')]]), wahl('D', ['1', [p('T')]])], {}],
    // Wo S danach steht und ob überhaupt noch
    seite: [[wahl('S', ['1', [wahl('PW', ['geheim', [seite(1, 'Extra', [p('S')])]])]]), ...immer, wahl('S', ['1', [p('T')]])], {}],
    // Der Weg zu T führt über S, und mit S leert die Applikation nur beim richtigen Passwort auch die PIN
    weg: [[...immer, wahl('PW', ['geheim', [wahl('S', ['1', [as('PIN', { value: '' })]])]]), wahl('S', ['1', [p('T')]])], { PIN: '1234' }],
    bleibt: [[p('PW'), p('E'), as('V', { source: 'S' }), wahl('V', ['0', [p('S')]]), wahl('PW', ['geheim', [p('S')]])], {}],
    // Dasselbe für etwas, das nur mitgeht
    mitgeaendert: [[wahl('S', ['1', [wahl('PW', ['geheim', [seite(1, 'Extra', [p('D')])]])]]), ...immer, p('D'), wahl('S', ['1', [as('D', { value: '0' })]])], {}],
    // Die PIN folgt V, und das folgt S nur mit dem richtigen Passwort
    ueberQuelle: [[...immer, p('V'), wahl('PW', ['geheim', [wahl('S', ['1', [as('V', { value: '1' })]])]]), as('PIN', { source: 'V' })], { V: '0', PIN: '0' }, { V: 'ja' }],
    // Mit dem richtigen Passwort springt S gleich wieder zurück
    zurueck: [[...immer, wahl('S', ['1', [wahl('PW', ['geheim', [as('S', { value: '0' })]])]])], {}],
    // Erst der neue Seitentitel sperrt D, und nur mit dem richtigen Passwort setzt die Applikation es dann
    neuGesperrt: [[p('PW'), p('E'), seite(1, '{{0: Netz}}', [p('S'), p('D')], { tpr: 'S' }), wahl('S', ['1', [wahl('PW', ['geheim', [as('D', { value: '0' })]])]])], {}, { S: 'login', D: 'zahl' }],
    // Ob mit S etwas anderes in der PIN steht, hängt an der zweiten Zuweisung, also am Passwort
    zweiZuweisungen: [[...immer, wahl('S', ['0', [as('PIN', { value: 'fest' })]]), wahl('PW', ['geheim', [as('PIN', { source: 'PW' })]])], {}],
    // Gibt frei und überschreibt: Welches von beidem es ist, bleibt ungesagt
    beides: [[p('PW'), p('E'), seite(1, '{{0: Netz}}', [p('S'), p('D')], { tpr: 'S' }), wahl('S', ['1', [wahl('PW', ['geheim', [as('D', { value: '0' })]])]])], { S: '1', D: '3' }, { S: 'login', D: 'zahl' }],
    // S setzt V. Solange V noch 0 ist, setzt die Applikation kurz auch das Passwort.
    zwischendurch: [[...immer, p('V'), wahl('S', ['1', [wahl('V', ['0', [as('PW', { value: 'anders' })]]), as('V', { value: '1' })]])], {}],
  };
  for (const [name, [dynamic, values, typ = {}]] of Object.entries(faelle)) {
    const eigene = Object.fromEntries(Object.entries(params).map(([ref, x]) => [ref, { ...x, type: typ[ref] ?? x.type }]));
    for (const [was, angaben] of [['proben', { werte: [{ ref: 'S', wert: 1 }] }], ['proben', { werte: [{ ref: 'S', wert: 0 }] }], ['proben', { werte: [{ ref: 'E', wert: 1 }] }], ['planen', { ref: 'T' }]]) {
      const out = [];
      for (const PW of ['geheim', 'anders']) {
        const a = aktionen({ types: { ...TYPEN, login: { kind: 'enum', enums: [{ v: '0', text: 'Netz' }, { v: '1', text: 'Login' }] } }, params: eigene, dynamic: JSON.stringify(dynamic).includes('"T"') ? dynamic : [...dynamic, wahl('PIN', ['nie', [p('T')]])] }, { values: { PW, ...(typeof values === 'function' ? values(PW === 'geheim') : values) } });
        try { out.push(await a[was](angaben)); } catch (e) { out.push([e.status, e.message, e.extra]); }
      }
      assert.deepEqual(out[0], out[1], `${name} ${was} ${JSON.stringify(angaben)}`);
    }
  }
  // Steht das Ziel auch ganz offen da, ist nichts zu verraten
  const offen = { params, dynamic: [...immer, p('T'), wahl('PW', ['geheim', [p('T')]])] };
  assert.equal(aktionen(offen).proben({ werte: [{ ref: 'Z', wert: 1 }, { ref: 'T', wert: 5 }] }).nachher.length, 2);
  // Ändern lässt sich T hier nur mit dem richtigen Passwort, V setzt dann die Applikation. Mit anderem zusammen heißt es deshalb immer nein.
  const fest = { params: { ...params, V: { ...params.V, access: undefined } }, dynamic: [...immer, p('V'), wahl('PW', ['geheim', [p('T'), as('V', { value: '1' })]]), seite(1, 'Verborgen', [p('T')], { access: 'None' })] };
  for (const PW of ['geheim', 'anders']) for (const ref of ['T', 'V']) assert.throws(() => aktionen(fest, { values: { PW } }).proben({ werte: [{ ref: 'Z', wert: 1 }, { ref, wert: 5 }] }), (e) => e.extra.code === 'gesperrterParameter' && e.extra.ref === ref, `${PW} ${ref}`);
  // Was damit nichts zu tun hat, bleibt möglich
  assert.equal(aktionen({ params, dynamic: faelle.zweites[0] }).proben({ werte: [{ ref: 'Z', wert: 1 }] }).nachher[0].wert, '1');
  // Der Hinweis kommt auch, wenn erst eine Zuweisung zum gesperrten Feld führt
  const spaeter = { params, dynamic: [...immer, p('V'), wahl('S', ['1', [as('V', { value: '1' })]]), wahl('V', ['1', [wahl('PW', ['geheim', [p('T')]])]])] };
  assert.match(aktionen(spaeter).proben({ werte: [{ ref: 'S', wert: 1 }] }).hinweis, /gesperrten Feld/);
  // Ohne gesperrtes Feld steht da, wo der Parameter danach wirklich ist
  const umzug = { params, dynamic: [p('Z'), wahl('S', ['0', [seite(1, 'Vorn', [p('S')])]]), seite(2, 'Hinten', [p('S')])] };
  const r = aktionen(umzug).proben({ werte: [{ ref: 'S', wert: 1 }] });
  assert.deepEqual([r.vorher[0].seite, r.nachher[0].seite], ['Vorn', 'Hinten']);
});

test('steht etwas an mehreren Stellen und eine davon hinter einem gesperrten Feld, antwortet alles gleich', async () => {
  const P = (...list) => parameter([['PW', 'text', 'Passwort', ''], ...list]);
  const S = ['S', 'ja', 'Schalter', '0'];
  const T = ['T', 'zahl', 'Ziel', '1'];
  const geheim = (...x) => wahl('PW', ['geheim', x]);
  const anzeige = (...x) => seite(1, 'Anzeige', x, { access: 'Read' });
  const ko = co('M-1_O-1_R-1');
  const zwei = objekte([[1, 1, 'Ausgang', 'Schalten'], [1, 2, 'Ausgang', 'Dimmen']]);
  const links = { 'O-1': ['x'] };
  const an = { werte: [{ ref: 'S', wert: 1 }] };
  const antworten = async (vorlage, stand, was, angaben) => {
    const out = [];
    for (const PW of ['geheim', 'anders']) {
      const a = aktionen({ coms: zwei, ...vorlage }, { ...stand, values: { PW } });
      try { out.push(await a[was](angaben)); } catch (e) { out.push([e.status, e.message, e.extra]); }
    }
    return out;
  };
  for (const [name, vorlage, stand, was, angaben] of [
    ['Verknüpfung fällt weg', { params: P(S), dynamic: [p('PW'), p('S'), wahl('S', ['0', [ko]], ['1', [geheim(ko)]])] }, { links }, 'proben', an],
    ['andere Fassung', { params: P(S), dynamic: [p('PW'), p('S'), geheim(co('M-1_O-1_R-2')), wahl('S', ['0', [ko]])] }, { links }, 'proben', an],
    ['Verknüpfung im Plan', { params: P(S, T), dynamic: [p('PW'), p('S'), wahl('S', ['0', [ko]], ['1', [p('T'), geheim(ko)]])] }, { links }, 'planen', { ref: 'T' }],
    ['mitgeändert', { params: P(S, ['D', 'zahl', 'Folgt', '1']), dynamic: [p('PW'), p('S'), { t: 'as', target: 'D', source: 'S' }, wahl('S', ['0', [p('D')]], ['1', [geheim(p('D'))]])] }, {}, 'proben', an],
    ['nur scheinbar ein Weg', { params: P(S, ['D', 'ja', 'Fest', '0', { access: 'None' }], T), dynamic: [p('PW'), p('S'), p('D'), wahl('S', ['1', [{ t: 'as', target: 'D', value: '1' }, wahl('D', ['0', [p('T')]]), geheim(p('T'))]])] }, {}, 'planen', { ref: 'T' }],
    ['erste Stelle', { params: P(S, ['B', 'zahl', 'Wert', '1']), dynamic: [p('PW'), p('S'), wahl('S', ['1', [geheim(anzeige(p('B')))]]), p('B')] }, {}, 'proben', { werte: [...an.werte, { ref: 'B', wert: 5 }] }],
    ['nur scheinbar ein Weg zum Objekt', { params: P(S, ['D', 'ja', 'Fest', '0', { access: 'None' }]), dynamic: [p('PW'), p('S'), p('D'), wahl('S', ['1', [{ t: 'as', target: 'D', value: '1' }, wahl('D', ['0', [ko]]), geheim(co('M-1_O-1_R-2'))]])] }, {}, 'planen', { ko: 'O-1' }],
    ['Reihenfolge im Plan', { params: P(S, ['B', 'ja', 'Wert', '0'], T), dynamic: [p('PW'), p('S'), seite(8, 'Verborgen', [p('B')], { access: 'None' }), geheim(p('B')), wahl('S', ['0', [p('B')]]), wahl('S', ['1', [wahl('B', ['1', [p('T')]])]])] }, {}, 'planen', { ref: 'T' }],
    ['über eine Quelle', { params: P(S, ['V', 'zahl', 'Fest', '0', { access: 'None' }]), dynamic: [p('PW'), p('S'), p('V'), geheim({ t: 'as', target: 'V', value: '1' }), wahl('S', ['1', [{ t: 'as', target: 'S', source: 'V' }]])] }, {}, 'proben', an],
    ['Text oder Zahl', { params: P(['B', 'art', 'Betriebsart', '1'], T), dynamic: [p('PW'), seite(9, 'Verborgen', [p('B')], { access: 'None' }), wahl('B', ['1', [p('B')]], ['0', [p('T'), geheim(p('B'))]])] }, {}, 'planen', { ref: 'T' }],
  ]) { const [x, y] = await antworten(vorlage, stand, was, angaben); assert.deepEqual(x, y, name); }
  // Verschwiegen wird nichts: Kann eine Verknüpfung so wegfallen, geht es nur im Fenster
  const weg = { params: P(S), dynamic: [p('PW'), p('S'), wahl('S', ['0', [ko]], ['1', [geheim(ko)]])] };
  assert.equal((await antworten(weg, { links }, 'proben', an))[0][2].code, 'gesperrterParameter');
  assert.match((await antworten(weg, {}, 'proben', an))[0].hinweis, /gesperrten Feld/);
  // Hängt die Verknüpfung nicht an dieser Änderung oder ist das Objekt immer da, geht es
  for (const dynamic of [[p('PW'), p('S'), geheim(ko)], [p('PW'), p('S'), wahl('S', ['1', [geheim(ko)]]), ko]]) assert.equal((await antworten({ params: P(S), dynamic }, { links }, 'proben', an))[0].nachher[0].wert, '1');
  // Ein einzelner Wert ist ein Weg, auch wenn sein Parameter noch hinter einem gesperrten Feld steht
  const einer = { params: P(['B', 'ja', 'Wert', '0'], T), dynamic: [p('PW'), geheim(p('B')), p('B'), wahl('B', ['1', [p('T')]])] };
  assert.deepEqual(werte(await aktionen(einer).planen({ ref: 'T' })), [{ B: '1' }]);
  // Zu einer eigenen Fassung ohne gesperrtes Feld gibt es einen Weg
  const offen = { params: P(S, T), coms: zwei, dynamic: [p('PW'), p('S'), geheim(p('T'), co('M-1_O-1_R-2')), wahl('S', ['1', [p('T'), ko]])] };
  assert.deepEqual(werte(await aktionen(offen).planen({ ref: 'T' })), []);
  assert.deepEqual(werte(await aktionen(offen).planen({ ko: 'O-1' })), [{ S: '1' }]);
});

test('ganz ohne gesperrtes Feld ist auch nichts gesperrt, selbst wenn die Applikation den geänderten Wert sonst setzt', async () => {
  const vorlage = { params: parameter([['A', 'ja', 'Automatik', '1'], ['V', 'zahl', 'Fest', '0', { access: 'None' }], ['B', 'zahl', 'Stufe', '0'], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('A'), p('B'), p('V'), wahl('A', ['1', [{ t: 'as', target: 'V', value: '1' }]]), wahl('V', ['1', [{ t: 'as', target: 'B', value: '7' }]]), wahl('B', ['5', [p('T')]])] };
  const { proben, planen } = aktionen(vorlage);
  assert.deepEqual(proben({ werte: [{ ref: 'A', wert: 0 }, { ref: 'B', wert: 5 }] }).nachher.map((x) => x.wert), ['0', '5']);
  assert.deepEqual(werte(await planen({ ref: 'T' })), [{ A: '0', B: '5' }]);
});

test('auch in ausgeblendeten Modulen, die nicht alle zugleich Platz haben', async () => {
  const modul = (n) => ({ t: 'module', id: `M-1_MD-1_M-${n}`, def: 'M-1_MD-1', xo: n, args: [{ ref: 'M-1_MD-1_A-1', allocator: 'M-1_L-1' }] });
  const vorlage = {
    params: parameter([['B', 'art', 'Betriebsart', '0']]), allocators: { 'M-1_L-1': { start: 1, max: 2 } },
    moduleDefs: { 'M-1_MD-1': { id: 'M-1_MD-1', args: { 'M-1_MD-1_A-1': { name: 'Nr', allocates: 1, align: 1 } }, allocators: {}, subDefs: {}, memParams: {}, coms: { 'M-1_MD-1_O-1_R-1': { id: 'M-1_MD-1_O-1_R-1', oid: 'M-1_MD-1_O-1', number: 10, base: 'M-1_MD-1_A-1', text: 'Objekt im Modul', fn: 'Schalten', size: 1 } }, params: parameter([['M-1_MD-1_P-1_R-1', 'zahl', 'Im Modul', '5']]), dynamic: [p('M-1_MD-1_P-1_R-1'), co('M-1_MD-1_O-1_R-1')] } },
    dynamic: [p('B'), wahl('B', ['1', [seite(1, 'Eins', [modul(1)])]], ['2', [seite(2, 'Zwei', [modul(2)])]])],
  };
  const vorher = JSON.stringify(vorlage);
  const { suchen, planen } = aktionen(vorlage);
  const r = suchen({ suche: 'im modul' });
  assert.deepEqual(r.eintraege.map((e) => [e.art, e.seite, e.nummer, e.sichtbar]), [['parameter', 'Eins', undefined, false], ['parameter', 'Zwei', undefined, false], ['ko', 'Eins', undefined, false], ['ko', 'Zwei', undefined, false]]);
  assert.deepEqual(werte(await planen({ ref: r.eintraege[1].ref })), [{ B: '2' }]);
  assert.deepEqual(werte(await planen({ koRef: r.eintraege[3].koRef })), [{ B: '2' }]);
  assert.equal(JSON.stringify(vorlage), vorher);
});

test('Zeit, Komma, Text und Haken bekommen einen Wert, der zur Bedingung und zu den Grenzen passt', async () => {
  const faelle = [['Z', 'zeit', '10', '>4999', '5000'], ['Z', 'zeit', '10', '!=10', '5000'], ['K', 'komma', '0', '<-4.5', '-5'], ['X', 'text', '', 'Bad', 'Bad'], ['H', 'haken', '0', '1', '1'], ['A', 'zahl', '0', '>200', '201']];
  for (const [ref, type, value, bedingung, wert] of faelle) {
    const { planen } = aktionen({ params: parameter([[ref, type, 'Steuert', value], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p(ref), wahl(ref, [bedingung, [p('T')]])] });
    const [w] = werte(await planen({ ref: 'T' }));
    if (bedingung === '!=10') assert.notEqual(w[ref], '10'); else assert.deepEqual(w, { [ref]: wert }, bedingung);
  }
  // Mancher Haken wird als -1 gespeichert, „parameter_setzen“ nimmt trotzdem 0 und 1
  const haken = { params: parameter([['H', 'minus', 'Haken', '0'], ['X', 'text', 'Name', ''], ['T', 'zahl', 'Ziel', '1'], ['T2', 'zahl', 'Ziel 2', '1']]), dynamic: [p('H'), p('X'), wahl('H', ['!=0', [p('T')]]), wahl('X', ['Bad', [p('T2')]])] };
  assert.deepEqual(werte(await aktionen(haken).planen({ ref: 'T' })), [{ H: '1' }]);
  assert.equal((await aktionen(haken).planen({ ref: 'T2' })).wege[0].einstellungen[0].beispiel, undefined);
  // „Nicht leer“ geht mit jedem Text. Welcher gemeint ist, weiß nur der Nutzer.
  const { planen } = aktionen({ params: parameter([['X', 'text', 'Name', ''], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('X'), wahl('X', ['', []], [null, [p('T')]])] });
  const { wege: [w] } = await planen({ ref: 'T' });
  assert.ok(w.werte[0].wert);
  assert.equal(w.einstellungen[0].beispiel, true);
  assert.match((await planen({ ref: 'T' })).hinweis, /beispiel/);
  // Hier geht nur genau dieser Text
  const genau = await aktionen({ params: parameter([['X', 'text', 'Name', ''], ['T', 'zahl', 'Ziel', '1']]), dynamic: [p('X'), wahl('X', ['1', [p('T')]])] }).planen({ ref: 'T' });
  assert.deepEqual([genau.wege[0].werte, genau.wege[0].einstellungen[0].beispiel], [[{ ref: 'X', wert: '1' }], undefined]);
  assert.doesNotMatch(genau.hinweis, /beispiel/);
});

test('dauert die Suche zu lange, steht das da; entzogene Rechte brechen sie ab', async () => {
  const kurz = await aktionen(AKTOR(), {}, { planMs: -1 }).planen({ ref: 'W' });
  assert.deepEqual([kurz.wege, kurz.abgebrochen], [[], true]);
  assert.doesNotMatch(kurz.hinweis ?? '', /kein Weg/i);
  const { read } = aktionen(AKTOR());
  await assert.rejects(read.einblendenPlanen({ prj: 'p', geraet: 'g', ref: 'W' }, { ...hilfe, check: () => { throw new Error('entzogen'); } }), /entzogen/);
  // Auch solange die Suche noch gar nichts auszuprobieren hat. Am Ende der Kette steht etwas, das sich nie ändern lässt.
  const kette = Array.from({ length: 300 }, (_, i) => `K${i}`);
  const lang = aktionen({ params: parameter([['X', 'zahl', 'Fest', '0', { access: 'None' }], ...kette.map((x) => [x, 'ja', x, '0'])]), dynamic: [p('X'), wahl('X', ['1', [p('K0')]]), ...kette.slice(1).map((x, i) => wahl(kette[i], ['1', [p(x)]]))] });
  let gefragt = 0;
  assert.deepEqual((await lang.read.einblendenPlanen({ prj: 'p', geraet: 'g', ref: 'K299' }, { ...hilfe, check: () => { gefragt += 1; } })).wege, []);
  assert.ok(gefragt);
});

test('der Probelauf zeigt Vorher und Nachher, was mitgeht und was wegfällt, und speichert nichts', () => {
  const vorlage = AKTOR();
  vorlage.params.F = { id: 'F', pid: 'F#', type: 'zahl', text: 'Folgt', name: 'Folgt', value: '0' };
  vorlage.dynamic.push(p('F'), wahl('B', ['2', [{ t: 'as', target: 'F', value: '9' }]]));
  // Der Speicher der App fehlt hier: Schriebe der Probelauf etwas, scheiterte er
  const { proben } = aktionen(vorlage, { values: { B: '1' }, links: { 'O-1': ['x'], 'O-2': ['x'] } });
  const r = proben({ werte: [{ ref: 'B', wert: 'Dimmen' }] });
  assert.deepEqual([r.vorher.map((x) => x.anzeige), r.nachher.map((x) => x.anzeige)], [['Schalten'], ['Dimmen']]);
  assert.deepEqual(r.mitgeaendert, { gesamt: 1, eintraege: [{ ref: 'F', name: 'Folgt', seite: '', vorher: '0', nachher: '9' }] });
  // O-1 gibt es danach in anderer Fassung weiter, O-2 war schon vorher ausgeblendet
  assert.equal(r.verknuepfungenFallenWeg, undefined);
  assert.deepEqual(r.verschwindet.eintraege.map((x) => x.name), ['Sperre']);
  assert.deepEqual(r.erscheint.eintraege.map((x) => x.name), ['Dimmzeit', 'Dimmer']);
  assert.deepEqual(proben({ werte: [{ ref: 'B', wert: 0 }] }).verknuepfungenFallenWeg.eintraege.map((x) => x.ko), ['O-1']);
  const doppelt = proben({ werte: [{ ref: 'B', wert: '1' }] });
  assert.deepEqual([doppelt.erscheint, doppelt.verschwindet, doppelt.mitgeaendert], [undefined, undefined, undefined]);
  assert.throws(() => proben({ werte: [{ ref: 'PW', wert: 'x' }] }), { status: 409 });
  assert.throws(() => proben({ werte: [] }), { status: 400 });
  assert.throws(() => proben({ werte: [{ ref: 'B', wert: 0 }, { ref: 'B', wert: 1 }] }), { status: 400 });
  // Ein gesetzter Parameter verschwindet durch den nächsten
  assert.deepEqual(proben({ werte: [{ ref: 'S', wert: 1 }, { ref: 'B', wert: 2 }] }).nachher.map((x) => [x.ref, x.ausgeblendet]), [['B', undefined], ['S', true]]);
});

test('der Probelauf zeigt, was nach dem Speichern dasteht, auch wenn sich Zuweisungen im Kreis widersprechen', () => {
  // Gleich nach dem Setzen wäre A zu sehen, neu geladen nicht mehr
  const as = (target, was) => ({ t: 'as', target, ...was });
  const vorlage = {
    params: parameter([['X', 'zahl', 'Unbeteiligt', '1'], ['A', 'zahl', 'A', '1'], ['C', 'zahl', 'C', '1']]),
    dynamic: [p('X'), as('C', { value: '0' }), as('A', { source: 'C' }), wahl('A', ['0', [as('C', { value: '1' })]]), wahl('A', ['!=0', [p('A')]])],
  };
  const { proben, suchen } = aktionen(vorlage);
  assert.equal(suchen({ suche: 'a' }).eintraege.find((e) => e.ref === 'A').sichtbar, false);
  assert.equal(proben({ werte: [{ ref: 'X', wert: 2 }] }).erscheint, undefined);
});

test('lange Listen im Probelauf sind gekürzt, die Gesamtzahl bleibt', () => {
  const viele = Array.from({ length: 80 }, (_, i) => [`U${i}`, 'zahl', `Unten ${i}`, '1']);
  // Rohdaten zeigt auch das Fenster nicht
  const { proben } = aktionen({ params: parameter([['B', 'art', 'Betriebsart', '0'], ['R', 'roh', 'Roh', ''], ...viele]), dynamic: [p('B'), wahl('B', ['1', [p('R'), ...viele.map(([r]) => p(r))]])] });
  const { erscheint } = proben({ werte: [{ ref: 'B', wert: '1' }] });
  assert.equal(erscheint.gesamt, 80);
  assert.ok(erscheint.eintraege.length < 80 && erscheint.eintraege.length >= 20);
  const kos = Array.from({ length: 80 }, (_, i) => i + 1);
  const { verknuepfungenFallenWeg: weg } = aktionen({ params: parameter([['B', 'art', 'Betriebsart', '1']]), coms: objekte(kos.map((n) => [n, 1, `KO ${n}`, 'Schalten'])), dynamic: [p('B'), wahl('B', ['1', kos.map((n) => co(`M-1_O-${n}_R-1`))])] }, { links: Object.fromEntries(kos.map((n) => [`O-${n}`, ['x']])) }).proben({ werte: [{ ref: 'B', wert: '0' }] });
  assert.equal(weg.gesamt, 80);
  assert.ok(weg.eintraege.length < 80 && weg.eintraege.length >= 20);
});

test('freie Kanäle: auch ausgeblendete, ohne die mit einer Verknüpfung in irgendeiner Fassung', () => {
  const vorlage = {
    params: parameter([['B', 'art', 'Betriebsart', '1'], ['A', 'ja', 'Kanal D aktiv', '0']]),
    coms: objekte([[1, 1, 'A', 'Schalten'], [2, 1, 'B', 'Schalten'], [3, 1, 'C', 'Schalten'], [3, 2, 'C', 'Dimmen'], [4, 1, 'D', 'Schalten'], [9, 1, 'Zentral', 'Schalten']]),
    dynamic: [p('B'), p('A'),
      kanal('A', 'Kanal A', [co('M-1_O-1_R-1'), co('M-1_O-9_R-1')]), kanal('B', 'Kanal B', [co('M-1_O-2_R-1'), co('M-1_O-9_R-1')]),
      // Zwei Fassungen desselben Kanals
      wahl('B', ['1', [kanal('C1', 'Kanal C', [co('M-1_O-3_R-1')])]], ['2', [kanal('C2', 'Kanal C', [co('M-1_O-3_R-2')])]]),
      wahl('A', ['1', [kanal('D', 'Kanal D', [co('M-1_O-4_R-1')])]]), kanal('E', 'Nur Text', [p('B')])],
  };
  const frei = (links) => aktionen(vorlage, { links }).kanaele({});
  const r = frei({ 'O-2': ['x'], 'O-9': ['x'] });
  assert.deepEqual([r.kanaele, r.gesamt], [4, 3]);
  assert.deepEqual(r.eintraege, [
    { kanal: 'Kanal C', seite: 'Kanal C', sichtbar: true, ko: 1, beispiel: { koRef: 'O-3_R-1', name: 'C', funktion: 'Schalten' } },
    { kanal: 'Kanal D', seite: 'Kanal D', sichtbar: false, ko: 1, beispiel: { koRef: 'O-4_R-1', name: 'D', funktion: 'Schalten' } },
    // An „Zentral“ hängen auch andere Kanäle. Das kann heißen, dass dieser schon benutzt wird, deshalb steht er hinten.
    { kanal: 'Kanal A', seite: 'Kanal A', sichtbar: true, ko: 1, beispiel: { koRef: 'O-1_R-1', name: 'A', funktion: 'Schalten' }, geteilt: [{ ko: 'O-9', name: 'Zentral', funktion: 'Schalten' }] },
  ]);
  assert.match(r.hinweis, /geteilt/);
  assert.equal(frei({}).hinweis, undefined);
  assert.deepEqual(frei({ 'O-3': ['x'] }).eintraege.map((e) => e.kanal), ['Kanal A', 'Kanal B', 'Kanal D']);
  // Eine gelöste Verknüpfung hinterlässt eine leere Liste
  assert.equal(frei({ 'O-1': [] }).gesamt, 4);
  assert.deepEqual(aktionen(vorlage, {}).kanaele({ suche: 'kanal d' }).eintraege.map((e) => e.kanal), ['Kanal D']);
});

test('Kanäle in Kanälen zählen einzeln, der namenlose Sammelkanal alter Applikationen gar nicht', () => {
  const vorlage = {
    preEts4: true, params: parameter([['A', 'ja', 'Erweitert', '0']]),
    coms: objekte([[1, 1, 'A', 'Sperren'], [1, 2, 'A', 'Schalten'], [2, 1, 'A', 'Status'], [3, 1, 'B', 'Schalten'], [4, 1, 'C', 'Schalten'], [5, 1, 'Rest', 'Schalten']]),
    dynamic: [p('A'),
      kanal('A', 'Kanal A', [wahl('A', ['1', [co('M-1_O-1_R-1')]]), co('M-1_O-2_R-1'), kanal('B', 'Kanal B', [co('M-1_O-3_R-1')])]), kanal('C', 'Kanal C', [co('M-1_O-4_R-1')]),
      { ...kanal('X', '', [co('M-1_O-5_R-1')]), name: 'Generic', number: 0 }],
  };
  const frei = (links) => aktionen(vorlage, { links }).kanaele({});
  assert.deepEqual(frei({}).eintraege.map((e) => [e.kanal, e.ko]), [['Kanal A', 2], ['Kanal B', 1], ['Kanal C', 1]]);
  // Als Beispiel lieber ein Objekt, das schon zu sehen ist
  assert.equal(frei({}).eintraege[0].beispiel.koRef, 'O-2_R-1');
  // Eine einzige Verknüpfung genügt, und sie belegt nur den eigenen Kanal
  assert.deepEqual(frei({ 'O-2': ['x'] }).eintraege.map((e) => e.kanal), ['Kanal B', 'Kanal C']);
  assert.deepEqual(frei({ 'O-3': ['x'] }).eintraege.map((e) => e.kanal), ['Kanal A', 'Kanal C']);
});

test('zwei Fassungen eines Kanals dürfen auch unter getrennten Bedingungen stehen', () => {
  const fassung = (n) => [kanal(`C${n}`, 'Kanal C', [co(`M-1_O-3_R-${n}`), co(`M-1_O-${3 + n}_R-1`)])];
  const vorlage = (...bedingungen) => ({
    params: parameter([['B', 'art', 'Betriebsart', '1']]), coms: objekte([[1, 1, 'A', 'Schalten'], [3, 1, 'C', 'Schalten'], [3, 2, 'C', 'Dimmen'], [4, 1, 'C', 'Eins'], [5, 1, 'C', 'Zwei']]),
    dynamic: [p('B'), kanal('A', 'Kanal A', [co('M-1_O-1_R-1')]), ...bedingungen.map((b, i) => wahl('B', [b, fassung(i + 1)]))],
  });
  const frei = (v, links) => { const r = aktionen(v, { links }).kanaele({}); return [r.kanaele, r.eintraege.map((e) => e.kanal)]; };
  assert.deepEqual(frei(vorlage('1', '2'), { 'O-3': ['x'] }), [2, ['Kanal A']]);
  assert.deepEqual(frei(vorlage('1', '!=1'), {}), [2, ['Kanal A', 'Kanal C']]);
  // Titel und Seite gehören zu der Fassung, die gerade da ist
  const zwei = { ...vorlage('2', '1') };
  zwei.dynamic[3].whens[0].children[0].text = 'Kanal C (Dimmen)';
  assert.deepEqual(aktionen(zwei).kanaele({ suche: 'kanal c' }).eintraege.map((e) => [e.kanal, e.sichtbar]), [['Kanal C (Dimmen)', true]]);
  // Beide zugleich möglich: Dann sind es zwei Kanäle, die sich ein Objekt teilen
  assert.deepEqual(frei(vorlage('1', '>0'), { 'O-3': ['x'] }), [3, ['Kanal A', 'Kanal C', 'Kanal C']]);
});

test('ein Kanalpaar ist kein dritter Kanal und hält die beiden einzelnen nicht zusammen', () => {
  // Als Jalousie sind A und B ein Paar, sonst zwei einzelne Kanäle
  const vorlage = (paarZuerst, extra = []) => {
    const paar = wahl('B', ['1', [kanal('AB', 'Kanal A+B', [co('M-1_O-1_R-2'), co('M-1_O-2_R-2'), ...extra])]]);
    const einzeln = wahl('B', ['0', [kanal('A', 'Kanal A', [co('M-1_O-1_R-1')]), kanal('B', 'Kanal B', [co('M-1_O-2_R-1')])]]);
    return { params: parameter([['B', 'ja', 'Paar', '0']]), coms: objekte([[1, 1, 'A', 'Schalten'], [1, 2, 'A+B', 'Auf/Ab'], [2, 1, 'B', 'Schalten'], [2, 2, 'A+B', 'Stopp'], [3, 1, 'A+B', 'Höhe']]), dynamic: [p('B'), ...(paarZuerst ? [paar, einzeln] : [einzeln, paar])] };
  };
  for (const zuerst of [true, false]) {
    const frei = (links, extra) => { const r = aktionen(vorlage(zuerst, extra), { links }).kanaele({}); return [r.kanaele, r.eintraege.map((e) => [e.kanal, e.geteilt?.map((x) => x.ko)])]; };
    assert.deepEqual(frei({}), [2, [['Kanal A', undefined], ['Kanal B', undefined]]]);
    assert.deepEqual(frei({ 'O-1': ['x'] }), [2, [['Kanal B', undefined]]]);
    // Was nur das Paar hat, gehört zu beiden
    assert.deepEqual(frei({ 'O-3': ['x'] }, [co('M-1_O-3_R-1')]), [2, [['Kanal A', ['O-3']], ['Kanal B', ['O-3']]]]);
    // Und zu keinem anderen
    const v = vorlage(zuerst, [co('M-1_O-3_R-1')]);
    v.coms = { ...v.coms, ...objekte([[4, 1, 'C', 'Schalten']]) };
    v.dynamic.push(kanal('C', 'Kanal C', [co('M-1_O-4_R-1')]));
    assert.deepEqual(aktionen(v, { links: { 'O-3': ['x'] } }).kanaele({}).eintraege.map((e) => [e.kanal, !!e.geteilt]), [['Kanal C', false], ['Kanal A', true], ['Kanal B', true]]);
  }
  // Gibt es die beiden nie nebeneinander, sind es drei Fassungen eines Kanals
  const nie = vorlage(true);
  nie.params.B.type = 'art';
  nie.dynamic = [p('B'), wahl('B', ['0', [kanal('A', 'Kanal A', [co('M-1_O-1_R-1')])]], ['1', [kanal('B', 'Kanal B', [co('M-1_O-2_R-1')])]], ['2', [kanal('AB', 'Kanal A+B', [co('M-1_O-1_R-2'), co('M-1_O-2_R-2')])]])];
  assert.equal(aktionen(nie).kanaele({}).kanaele, 1);
});

test('Kanäle mit einem gemeinsamen „Zentral“ in mehreren Betriebsarten bleiben erkennbar', () => {
  const coms = objekte([[1, 1, 'A', 'Schalten'], [1, 2, 'A', 'Dimmen'], [2, 1, 'B', 'Schalten'], [2, 2, 'B', 'Dimmen'], [9, 1, 'Zentral', 'Schalten'], [9, 2, 'Zentral', 'Dimmen'], [10, 1, 'A', 'Helligkeit']]);
  const k = (id, ...kos) => kanal(id, `Kanal ${id[0]}`, kos.map((x) => co(`M-1_O-${x}`)));
  const frei = (faelle, links, B = '0') => { const r = aktionen({ params: parameter([['B', 'art', 'Betriebsart', B]]), coms, dynamic: [p('B'), wahl('B', ...faelle)] }, { links }).kanaele({}); return [r.kanaele, r.eintraege.map((e) => [e.kanal, e.sichtbar, e.geteilt?.map((x) => x.ko)])]; };
  const zwei = [['0', [k('A1', '1_R-1', '9_R-1'), k('B1', '2_R-1', '9_R-1')]], ['1', [k('A2', '1_R-2', '9_R-2', '10_R-1'), k('B2', '2_R-2', '9_R-2')]]];
  assert.deepEqual(frei(zwei, {}), [2, [['Kanal A', true, undefined], ['Kanal B', true, undefined]]]);
  assert.deepEqual(frei(zwei, { 'O-10': ['x'] }), [2, [['Kanal B', true, undefined]]]);
  assert.deepEqual(frei(zwei, { 'O-9': ['x'] }), [2, [['Kanal A', true, ['O-9']], ['Kanal B', true, ['O-9']]]]);
  // Dieselbe Fassung des Objekts in beiden Betriebsarten
  const gleich = [['0', [k('A1', '1_R-1')]], ['1', [k('A2', '1_R-1', '10_R-1')]]];
  assert.deepEqual(frei(gleich, {}), [1, [['Kanal A', true, undefined]]]);
  assert.deepEqual(frei(gleich, { 'O-1': ['x'] }), [1, []]);
  // Ebenso bei Seiten statt Kanälen
  const s = (id, ko) => seite(id, `Ausgang ${ko}`, [co(`M-1_O-${ko}_R-1`)]);
  assert.deepEqual(frei([['0', [s(1, 1), s(2, 2)]], ['1', [s(3, 1), s(4, 2)]]], { 'O-1': ['x'] }), [2, [['Ausgang 2', true, undefined]]]);
  // Gerade gilt das Paar: Dann sind auch seine zwei Kanäle zu sehen
  const paar = [['0', [k('A1', '1_R-1'), k('B1', '2_R-1')]], ['1', [k('P', '1_R-2', '2_R-2')]]];
  assert.deepEqual(frei(paar, {}, '1'), [2, [['Kanal A', true, undefined], ['Kanal B', true, undefined]]]);
  // Überlappende Paare: Kein Objekt geht verloren
  const kette = objekte([[1, 1, 'x', 'S'], [2, 1, 'x', 'S'], [3, 1, 'x', 'S'], [4, 1, 'x', 'S']]);
  const v = { params: parameter([['B', 'art', 'Betriebsart', '0']]), coms: kette, dynamic: [p('B'), wahl('B', ['0', [k('A', '1_R-1'), k('M', '2_R-1', '3_R-1'), k('D', '4_R-1')]], ['1', [k('L', '1_R-1', '2_R-1'), k('R', '3_R-1', '4_R-1')]])] };
  for (const [ko, rest] of [['O-1', 4], ['O-2', 4], ['O-3', 4], ['O-4', 4]]) {
    const alle = aktionen(v).kanaele({}).kanaele;
    const r = aktionen(v, { links: { [ko]: ['x'] } }).kanaele({});
    assert.ok(alle >= 2 && alle < rest && r.gesamt === alle - 1, `${ko}: ${r.gesamt} von ${alle}`);
  }
});

test('was sich nicht ausschließen lässt, gilt als zugleich möglich', () => {
  const vorlage = { types: { ...TYPEN, datum: { kind: 'date' } }, params: parameter([['Q', 'datum', 'Datum', '2026-01-01']]), coms: objekte([[1, 1, 'A', 'Schalten'], [2, 1, 'B', 'Schalten'], [9, 1, 'Zentral', 'Schalten'], [9, 2, 'Zentral', 'Schalten']]), dynamic: [p('Q'), wahl('Q', ['2026-05-05', [kanal('A', 'Kanal A', [co('M-1_O-1_R-1'), co('M-1_O-9_R-1')]), kanal('B', 'Kanal B', [co('M-1_O-2_R-1'), co('M-1_O-9_R-2')])]])] };
  assert.equal(aktionen(vorlage).kanaele({}).kanaele, 2);
});

test('auch bei vielen Kanälen in vielen Fassungen bleibt die App bedienbar', () => {
  const [kanaele, fassungen, kos] = [20, 10, 8].map((n) => Array.from({ length: n }, (_, i) => i));
  const nr = (k, o) => k * kos.length + o + 1;
  const vorlage = {
    types: { ...TYPEN, fn: { kind: 'enum', enums: fassungen.map((r) => ({ v: String(r), text: `F${r}` })) } }, params: parameter(kanaele.map((k) => [`B${k}`, 'fn', `Funktion ${k}`, '0'])),
    coms: objekte(kanaele.flatMap((k) => kos.flatMap((o) => fassungen.map((r) => [nr(k, o), r + 1, `K${k}`, `Fn ${o} ${r}`])))),
    dynamic: kanaele.flatMap((k) => [p(`B${k}`), wahl(`B${k}`, ...fassungen.map((r) => [String(r), [kanal(`${k}x${r}`, `Kanal ${k}`, kos.map((o) => co(`M-1_O-${nr(k, o)}_R-${r + 1}`)))]]))]),
  };
  const start = performance.now();
  assert.equal(aktionen(vorlage).kanaele({}).kanaele, 20);
  assert.ok(performance.now() - start < 1500, `${Math.round(performance.now() - start)} ms`);
});

test('auch ein nur geteiltes Objekt sagt, dass ein Kanal schon benutzt sein kann', () => {
  const vorlage = { params: {}, coms: objekte([[1, 1, 'A', 'Schalten'], [2, 1, 'A', 'Status'], [3, 1, 'B', 'Schalten'], [4, 1, 'B', 'Status']]), dynamic: [kanal('A', 'Kanal A', [co('M-1_O-1_R-1'), co('M-1_O-2_R-1')]), kanal('B', 'Kanal B', [co('M-1_O-3_R-1'), co('M-1_O-4_R-1')]), kanal('U', 'Übersicht', [co('M-1_O-1_R-1'), co('M-1_O-3_R-1')])] };
  assert.deepEqual(aktionen(vorlage, { links: { 'O-1': ['x'] } }).kanaele({}).eintraege.map((e) => [e.kanal, e.geteilt]), [['Kanal B', undefined], ['Kanal A', [{ ko: 'O-1', name: 'A', funktion: 'Schalten' }]]]);
});

test('freie Kanäle nennen nichts aus einem gesperrten Feld', () => {
  const vorlage = { params: parameter([['PW', 'text', 'Passwort', '']]), coms: objekte([[1, 1, '{{0: Ausgang}}', 'Schalten', { tpr: 'PW' }]]), dynamic: [p('PW'), { ...kanal('A', 'Kanal {{0: A}}', [co('M-1_O-1_R-1')]), tpr: 'PW' }] };
  const r = aktionen(vorlage, { values: { PW: 'streng' } }).kanaele({});
  assert.deepEqual([r.eintraege[0].kanal, r.eintraege[0].beispiel.name], ['Kanal A', 'Ausgang']);
  assert.doesNotMatch(JSON.stringify(r), /streng/);
});

test('was zu sehen ist, heißt überall gleich, auch wenn davor ausgeblendete Module Nummern verbrauchen', () => {
  const modul = (n) => ({ t: 'module', id: `M-1_MD-1_M-${n}`, def: 'M-1_MD-1', xo: n, args: [{ ref: 'M-1_MD-1_A-1', allocator: 'M-1_L-1' }] });
  const vorlage = {
    lang: 'de-DE', params: parameter([['B', 'art', 'Betriebsart', '2']]), allocators: { 'M-1_L-1': { start: 1, max: 9 } },
    moduleDefs: { 'M-1_MD-1': { id: 'M-1_MD-1', args: { 'M-1_MD-1_A-1': { name: 'Nr', allocates: 1, align: 1 } }, allocators: {}, subDefs: {}, memParams: {}, coms: { 'M-1_MD-1_O-1_R-1': { id: 'M-1_MD-1_O-1_R-1', oid: 'M-1_MD-1_O-1', number: 10, base: 'M-1_MD-1_A-1', text: 'Ausgang {{Nr}}', fn: 'Schalten {{Nr}}', size: 1 } }, params: {}, dynamic: [{ t: 'ch', id: 'M-1_MD-1_CH-1', text: 'Kanal {{Nr}}', name: 'Kanal', number: '1', children: [co('M-1_MD-1_O-1_R-1')] }] } },
    dynamic: [p('B'), wahl('B', ['1', [modul(1)]]), modul(2)],
  };
  const { read, suchen, kanaele } = aktionen(vorlage);
  const [echt] = read.kommunikationsobjekte({ prj: 'p', geraet: 'g' }).eintraege;
  const gefunden = suchen({ suche: 'ausgang' }).eintraege.find((e) => e.sichtbar);
  assert.deepEqual([gefunden.name, gefunden.funktion, gefunden.nummer, gefunden.seite], [echt.name, echt.funktion, echt.nummer, echt.seite]);
  const frei = kanaele({}).eintraege.find((e) => e.sichtbar);
  assert.deepEqual([frei.kanal, frei.seite, frei.beispiel.name], [echt.seite, echt.seite, echt.name]);
  assert.equal(echt.seite, 'Kanal 1');
});

test('ein Kanal ohne eigenen Titel heißt wie in der Applikation, und geteilte Objekte sind nicht „keine Kanäle“', () => {
  const eins = { params: {}, coms: objekte([[1, 1, 'A', 'Schalten']]), dynamic: [{ ...kanal('A', 'Kanal A', [co('M-1_O-1_R-1')]), access: 'None' }, { ...kanal('B', '', []), name: 'CH-B' }] };
  assert.equal(aktionen(eins).kanaele({}).eintraege[0].kanal, 'Kanal A');
  const geteilt = aktionen({ params: {}, coms: objekte([[1, 1, 'A', 'Schalten']]), dynamic: [kanal('A', 'Kanal A', [co('M-1_O-1_R-1')]), kanal('B', 'Kanal B', [co('M-1_O-1_R-1')])] }).kanaele({});
  assert.deepEqual([geteilt.kanaele, geteilt.gesamt], [0, 0]);
  assert.match(geteilt.hinweis, /teilen sich/);
});

test('ohne Kanäle in der Applikation zählen gleich aufgebaute Seiten, sonst gibt es eine ehrliche Antwort', () => {
  const coms = objekte([[1, 1, 'x', 'Eingang 1'], [2, 1, 'y', 'Eingang 2'], [3, 1, 'z', 'Uhrzeit', { size: 24 }], [5, 1, 'x', 'Eingang 1'], [6, 1, 'y', 'Eingang 2']]);
  // In „Eingang 1“ gleichen sich noch zwei Unterseiten. Es zählt die oberste Ebene.
  const paar = (n) => [seite(`${n}1`, 'Mehr', [co(`M-1_O-${n}_R-1`)]), seite(`${n}2`, 'Mehr', [co(`M-1_O-${n + 4}_R-1`)])];
  const seiten = { params: {}, coms, dynamic: [seite(0, 'Alles', [seite(1, 'Eingang 1', paar(1)), seite(2, 'Eingang 2', paar(2)), seite(3, 'Zeit', [co('M-1_O-3_R-1')])])] };
  const r = aktionen(seiten, { links: { 'O-1': ['x'] } }).kanaele({});
  assert.deepEqual([r.kanaele, r.eintraege.map((e) => [e.kanal, e.seite])], [2, [['Eingang 2', 'Alles › Eingang 2']]]);
  // Eingebettete Blöcke und unsichtbare Seiten sind keine Seiten
  for (const mehr of [{ inline: true }, { access: 'None' }]) assert.equal(aktionen({ params: {}, coms, dynamic: [seite(0, 'Alles', [seite(1, 'Block 1', [co('M-1_O-1_R-1')], mehr), seite(2, 'Block 2', [co('M-1_O-2_R-1')], mehr)])] }).kanaele({}).kanaele, 0);
  const keine = aktionen({ params: {}, coms, dynamic: [seite(3, 'Zeit', [co('M-1_O-3_R-1')])] }).kanaele({});
  assert.deepEqual([keine.kanaele, keine.gesamt, keine.eintraege], [0, 0, []]);
  assert.match(keine.hinweis, /keine Kanäle/);
});

let x;
before(async () => {
  x = await starteProjekt({ produkte: { taster: produktDatei('testdevice-0010-def-v11'), module: produktDatei('testdevice-07b0-mmrg-v11') }, geraete: [{ produkt: 'taster', name: 'Taster', address: '1.1.1' }, { produkt: 'module', name: 'Module', address: '1.1.2' }] });
});
after(() => x?.ende());

test('am Testgerät: Für jede ausgeblendete Einstellung stimmt der erste Weg, wenn man ihn wirklich setzt', async () => {
  for (const geraet of ['1.1.1', '1.1.2']) {
    const versteckt = [];
    for (let ab = 0; ab !== undefined;) { const r = await x.gut('einstellungSuchen', { geraet, suche: '-', ab }); versteckt.push(...r.eintraege.filter((e) => !e.sichtbar)); ab = r.weiterAb; }
    assert.ok(versteckt.length > 3, `${geraet}: ${versteckt.length}`);
    let ohne = 0;
    for (const e of versteckt) {
      const plan = await x.gut('einblendenPlanen', { geraet, ...(e.ref ? { ref: e.ref } : { koRef: e.koRef }) });
      if (!plan.wege.length) { ohne += 1; continue; }
      const probe = await x.gut('parameterProbelauf', { geraet, werte: plan.wege[0].werte });
      assert.deepEqual(probe.erscheint, plan.wege[0].erscheint);
    }
    assert.equal(ohne, 0, geraet);
    const { wege: [weg] } = await x.gut('einblendenPlanen', { geraet, ref: versteckt.find((e) => e.ref).ref });
    await x.gut('parameterSetzen', { geraet, werte: weg.werte });
    const jetzt = await x.gut('einstellungSuchen', { geraet, suche: versteckt.find((e) => e.ref).ref });
    assert.equal(jetzt.eintraege[0].sichtbar, true);
    await x.gut('zuruecknehmen');
  }
  assert.ok((await x.gut('freieKanaele', { geraet: '1.1.1' })).gesamt > 1);
});
