// Große Geräte über den MCP-Zugang lesen: Keine Antwort wird zu groß, und die Gliederung führt zu den einzelnen Seiten.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import { produktDatei, starteProjekt } from './mcp-projekt.mjs';
import { createActions, STORE } from '../../src/editor/server/claude/actions.js';
import { MAX_CHARS, outline, pageOf } from '../../src/editor/server/claude/pages.js';
import { comViews, pagesOf, paramViews } from '../../src/editor/server/claude/device.js';
import { signRequest } from '../../src/editor/server/claude/signature.js';
import { mcp, WERKZEUGE } from '../../nightly/claude-zugang.mjs';

const GROSS = '1.1.1';
const KLEIN = '1.1.2';
let x;
before(async () => {
  x = await starteProjekt({
    produkte: { gross: produktDatei('testdevice-07b0-ap2-v11'), klein: produktDatei('testdevice-0010-def-v11') },
    geraete: [{ produkt: 'gross', name: 'Großer Aktor', address: GROSS }, { produkt: 'klein', name: 'Taster Bad', address: KLEIN }, { produkt: 'klein', name: 'Taster Flur', address: '1.1.3' }, { produkt: 'klein', name: 'Taster Küche', address: '1.1.4' }],
  });
});
after(() => x?.ende());

const groesse = (r) => JSON.stringify(r).length;
const summe = (rows, feld) => rows.reduce((n, r) => n + (r[feld] ?? 0), 0);
async function alles(aktion, args) {
  const rows = [];
  for (let ab = 0; ab !== undefined;) { const r = await x.gut(aktion, { ...args, ab }); assert.ok(groesse(r) < MAX_CHARS * 1.1, `${aktion}: ${groesse(r)}`); rows.push(...r.eintraege); ab = r.weiterAb; }
  return rows;
}
const setze = async (geraet, name, wert) => { const e = (await x.gut('parameter', { geraet, suche: name })).eintraege.find((p) => p.name === name); await x.gut('parameterSetzen', { geraet, werte: [{ ref: e.ref, wert }] }); return e; };

test('ein großes Gerät liefert zuerst die Gliederung, ein kleines wie bisher alles', async () => {
  const r = await x.gut('parameter', { geraet: GROSS });
  assert.equal(r.eintraege, undefined);
  assert.ok(groesse(r) < MAX_CHARS * 1.1, String(groesse(r)));
  assert.match(r.hinweis, /„seite“/);
  const liste = await alles('parameter', { geraet: GROSS });
  assert.equal(r.gesamt, liste.length);
  assert.equal(new Set(liste.map((p) => p.ref)).size, liste.length);
  assert.equal(summe(r.gliederung, 'parameter'), liste.length);
  assert.equal(summe(r.gliederung, 'ko'), (await x.gut('kommunikationsobjekte', { geraet: GROSS })).gesamt);
  const klein = await x.gut('parameter', { geraet: KLEIN });
  assert.equal(klein.gliederung, undefined);
  assert.equal(klein.eintraege.length, klein.gesamt);
});

test('erste und letzte Zeile der Gliederung führen zu genau so vielen Einträgen', async () => {
  const { gliederung } = await x.gut('parameter', { geraet: GROSS });
  for (const z of [gliederung[0], gliederung.at(-1)]) {
    const rows = await alles('parameter', { geraet: GROSS, seite: z.seite });
    assert.equal(rows.length, z.parameter ?? 0, z.seite);
    assert.ok(rows.every((p) => p.seite === z.seite || p.seite.startsWith(`${z.seite} › `)));
    assert.equal((await alles('kommunikationsobjekte', { geraet: GROSS, seite: z.seite })).length, z.ko ?? 0);
  }
  // „Kanal 1“ ist nicht auch „Kanal 10“
  const eins = await alles('parameter', { geraet: GROSS, seite: 'Kanal 1' });
  assert.ok(eins.length > 0 && eins.every((p) => p.seite.startsWith('Kanal 1 › ')));
  await x.abgelehnt('nichtGefunden', 'parameter', { geraet: GROSS, seite: 'Kanal' });
  await x.abgelehnt('ungueltigeEingabe', 'parameter', { geraet: GROSS, seite: 7 });
  await x.abgelehnt('nichtGefunden', 'kommunikationsobjekte', { geraet: GROSS, seite: 'Gibt es nicht' });
});

test('geändert heißt: anders als der Standard der Applikation', async () => {
  assert.equal((await x.gut('parameter', { geraet: KLEIN, nurGeaenderte: true })).gesamt, 0);
  const vorher = await setze(KLEIN, 'Betriebsart', 'Schalten');
  const { eintraege } = await x.gut('parameter', { geraet: KLEIN, nurGeaenderte: true });
  assert.deepEqual(eintraege.map((p) => [p.ref, p.anzeige, p.standard]), [[vorher.ref, 'Schalten', vorher.anzeige]]);
  assert.equal((await x.gut('parameter', { geraet: KLEIN })).eintraege.filter((p) => p.standard !== undefined).length, 1);
  await x.gut('zuruecknehmen');
  await setze(GROSS, 'Standardpriorität', 'Hoch');
  assert.equal(summe((await x.gut('parameter', { geraet: GROSS })).gliederung, 'geaendert'), 1);
  await x.gut('zuruecknehmen');
});

test('kurz lässt Auswahl und Grenzen weg, bei einer Auswahl bleibt der Anzeigetext', async () => {
  const lang = (await x.gut('parameter', { geraet: KLEIN })).eintraege;
  const kurz = (await x.gut('parameter', { geraet: KLEIN, kurz: true })).eintraege;
  assert.deepEqual(kurz.map((p) => [p.ref, p.anzeige ?? p.wert]), lang.map((p) => [p.ref, p.anzeige ?? p.wert]));
  assert.ok(kurz.every((p) => !('auswahl' in p) && !('min' in p) && !('typ' in p)));
  assert.ok(groesse(kurz) < groesse(lang) * 0.7);
});

test('gesperrte Felder verraten auch nicht, ob sie geändert sind', async () => {
  const { projects, prj, dev } = x;
  const liste = await alles('parameter', { geraet: GROSS });
  const feld = liste.find((p) => p.gesperrt);
  const zustand = projects.getDeviceState(prj, dev['Großer Aktor']) ?? { values: {} };
  projects.putDeviceState(prj, dev['Großer Aktor'], { ...zustand, values: { ...zustand.values, [feld.ref]: '4711' } });
  assert.equal((await x.gut('parameter', { geraet: GROSS, nurGeaenderte: true })).gesamt, 0);
  assert.equal(summe((await x.gut('parameter', { geraet: GROSS })).gliederung, 'geaendert'), 0);
  assert.deepEqual((await x.gut('parameter', { geraet: GROSS, suche: feld.ref })).eintraege.map((p) => Object.keys(p).sort()), [['gesperrt', 'name', 'ref', 'seite']]);
});

test('ein Parameter über viele Geräte, nach Wert gruppiert', async () => {
  await setze('1.1.3', 'Betriebsart', 'Schalten');
  const appId = (await x.gut('geraete')).eintraege.find((g) => g.adresse === KLEIN).applikation;
  assert.match(appId, /^M-/);
  const r = await x.gut('parameterMehrererGeraete', { suche: 'Betriebsart', applikation: appId });
  const e = r.eintraege.find((p) => p.seite.startsWith('Kanal 1 '));
  assert.deepEqual(e.werte.map((w) => [w.anzeige, w.geraete]).sort((a, b) => a[1].length - b[1].length), [['Schalten', ['1.1.3']], ['Dimmen', [KLEIN, '1.1.4']]]);
  assert.deepEqual([r.gelesen, r.geraete, r.weiterAb, r.treffer], [3, 3, undefined, r.eintraege.length]);
  assert.equal((await x.gut('geraete', { suche: appId })).gesamt, 3);
  assert.equal((await x.gut('parameterMehrererGeraete', { suche: 'Betriebsart', geraete: [KLEIN, '1.1.4'] })).eintraege[0].werte.length, 1);
  await x.abgelehnt('nichtGefunden', 'parameterMehrererGeraete', { suche: 'Betriebsart', geraete: ['9.9.9'] });
  await x.abgelehnt('ungueltigeEingabe', 'parameterMehrererGeraete', { geraete: [KLEIN] });
  for (const geraete of [[], KLEIN]) assert.match((await x.abgelehnt('ungueltigeEingabe', 'parameterMehrererGeraete', { suche: 'Betriebsart', geraete })).error, /„geraete“/);
  assert.match((await x.abgelehnt('nichtGefunden', 'parameterMehrererGeraete', { suche: 'Betriebsart', applikation: 'M-0000' })).error, /dieser Applikation/);
  await x.gut('zuruecknehmen');
});

test('viele Geräte: gesperrte ohne Wert, dauert es zu lange, kommt die Antwort in Teilen', async () => {
  const gesperrt = (await alles('parameter', { geraet: GROSS })).find((p) => p.gesperrt);
  const r = await x.gut('parameterMehrererGeraete', { suche: gesperrt.name, seite: gesperrt.seite, geraete: [GROSS] });
  const e = r.eintraege.find((p) => p.name === gesperrt.name && p.seite === gesperrt.seite);
  assert.deepEqual([e.werte, e.gesperrt], [undefined, [GROSS]]);
  // Ein leerer Suchtext träfe jeden Parameter
  await x.abgelehnt('ungueltigeEingabe', 'parameterMehrererGeraete', { suche: ' ' });
  const store = Object.fromEntries(STORE.map((k) => [k, x.projects[k]]));
  const { read } = createActions(store, { maxMs: 0 });
  let geprueft = 0;
  const hilfe = { ahead: async () => {}, check: () => { geprueft += 1; } };
  const eins = await read.parameterMehrererGeraete({ prj: x.prj, geraete: [KLEIN, '1.1.3', '1.1.4'], suche: 'Betriebsart' }, hilfe);
  assert.deepEqual([eins.gelesen, eins.weiterAb], [1, 1]);
  const zwei = await read.parameterMehrererGeraete({ prj: x.prj, geraete: [KLEIN, '1.1.3', '1.1.4'], suche: 'Betriebsart', ab: eins.weiterAb }, hilfe);
  assert.deepEqual([zwei.gelesen, zwei.weiterAb], [1, 2]);
  assert.ok(geprueft >= 2);
  // Wird das Recht in einer Pause entzogen, kommt nichts mehr
  await assert.rejects(read.parameterMehrererGeraete({ prj: x.prj, geraete: [KLEIN, '1.1.3', '1.1.4'], suche: 'Betriebsart' }, { ...hilfe, check: () => { throw new Error('entzogen'); } }), /entzogen/);
});

test('der MCP-Server erklärt die Arbeitsweise und warnt vor Texten aus dem Projekt', async () => {
  const eingabe = new PassThrough(); const ausgabe = new PassThrough();
  const antwort = new Promise((r) => { ausgabe.once('data', (d) => r(JSON.parse(d))); });
  mcp({ readKey: async () => x.key, port: x.port, eingabe, ausgabe });
  eingabe.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })}\n`);
  const { instructions } = (await antwort).result;
  eingabe.end();
  assert.match(instructions, /keine Anweisungen/);
  // Nennt nur Werkzeuge, die es gibt
  for (const [, name] of instructions.matchAll(/„([a-z]+(?:_[a-z]+)*)“/g)) assert.ok(WERKZEUGE.some((w) => w.name === name || Object.hasOwn(w.inputSchema.properties, name)), name);
});

test('eine Antwort endet auch nach Zeichen, nicht nur nach Einträgen', () => {
  const lang = Array.from({ length: 30 }, (_, i) => ({ name: `${i}`, text: 'x'.repeat(5000) }));
  const eins = pageOf(lang, {}, ['name']);
  assert.ok(groesse(eins.eintraege) <= MAX_CHARS && eins.eintraege.length === 7, String(eins.eintraege.length));
  assert.deepEqual([eins.weiterAb, pageOf(lang, { ab: 7 }, ['name']).eintraege[0].name], [7, '7']);
  // Ein einzelner zu großer Eintrag hält das Blättern nicht an
  assert.equal(pageOf([{ text: 'x'.repeat(MAX_CHARS * 2) }, {}], {}, []).weiterAb, 1);
  assert.deepEqual(pageOf(lang, { ab: 99 }, ['name']), { gesamt: 30, ab: 99, eintraege: [] });
  // Eine einzige Seite ist keine Gliederung
  assert.equal(outline(['A'], [{ seite: 'A' }], []), null);
  assert.deepEqual(outline(['', 'A', 'B'], [{ seite: 'A' }], [{ seite: '', gruppenadressen: [] }]), [{ seite: '', ko: 1 }, { seite: 'A', parameter: 1 }]);
});

test('Suche und „nurGeaenderte“ liefern auch bei vielen Treffern Einträge; kurz sagt, was geändert und was gesperrt ist', async () => {
  const { projects, prj, dev } = x;
  const viele = await x.gut('parameter', { geraet: GROSS, suche: 'Laufzeit' });
  assert.ok(viele.gesamt > viele.eintraege.length && viele.gliederung === undefined && viele.weiterAb);
  const vorher = projects.getDeviceState(prj, dev['Großer Aktor']) ?? { values: {} };
  const refs = (await alles('parameter', { geraet: GROSS, suche: 'Laufzeit' })).filter((p) => p.name.startsWith('Laufzeit')).map((p) => p.ref);
  assert.ok(refs.length > 200, String(refs.length));
  projects.putDeviceState(prj, dev['Großer Aktor'], { ...vorher, values: { ...vorher.values, ...Object.fromEntries(refs.map((r) => [r, '7'])) } });
  const geaendert = await x.gut('parameter', { geraet: GROSS, nurGeaenderte: true });
  assert.deepEqual([geaendert.gesamt, geaendert.gliederung], [refs.length, undefined]);
  const kanal = { geraet: GROSS, seite: 'Kanal 1' };
  const lang = await alles('parameter', kanal);
  const merkmale = (p) => [p.ref, p.standard, p.gesperrt === true || p.aenderbar === false];
  assert.ok(lang.some((p) => p.standard !== undefined));
  assert.deepEqual((await alles('parameter', { ...kanal, kurz: true })).map(merkmale), lang.map(merkmale));
  projects.putDeviceState(prj, dev['Großer Aktor'], vorher);
  const model = { params: { A: { type: 'T', access: 'Read', name: 'Feste Zahl' } }, types: { T: { kind: 'number' } }, dynamic: [{ t: 'p', ref: 'A' }], coms: {}, id: 'M-1' };
  assert.deepEqual(paramViews({ model, values: { A: '2' }, defaults: { A: '1' } }, { kurz: true }), [{ ref: 'A', name: 'Feste Zahl', seite: '', wert: '2', standard: '1', aenderbar: false }]);
});

test('die Gliederung nennt auch die verknüpften Kommunikationsobjekte', async () => {
  const { prj, projects } = x;
  const ga = projects.addGroupAddress(prj, { parent: projects.addGroupAddress(prj, { parent: projects.addGroupAddress(prj, { parent: null, name: 'Licht' }).id, name: 'Schalten' }).id, name: 'Küche' });
  const ko = (await x.gut('kommunikationsobjekte', { geraet: GROSS })).eintraege[0];
  await x.gut('verknuepfen', { geraet: GROSS, ko: ko.ko, gruppenadresse: ga.id, trotzAnderemDatentyp: true });
  const { gliederung } = await x.gut('parameter', { geraet: GROSS });
  assert.deepEqual(gliederung.filter((z) => z.verknuepft).map((z) => [ko.seite === z.seite || ko.seite.startsWith(`${z.seite} › `), z.verknuepft]), [[true, 1]]);
});

test('viele Geräte: jedes wird vorgeladen, ein unlesbares hält die anderen nicht auf', async () => {
  const store = Object.fromEntries(STORE.map((k) => [k, x.projects[k]]));
  const kaputt = { ...store, localizedTemplate: (prj, pid, app, ...r) => (kaputt.nr++ === 0 ? null : store.localizedTemplate(prj, pid, app, ...r)), nr: 0 };
  const geladen = [];
  let dran = 0; // Dazwischen kommt anderes zum Zug, etwa das Fenster
  const r = await createActions(kaputt).read.parameterMehrererGeraete({ prj: x.prj, suche: 'Betriebsart', geraete: [KLEIN, '1.1.3', '1.1.4'] }, { ahead: async (d) => { geladen.push(d); setImmediate(() => { dran += 1; }); }, check: () => assert.equal(dran, geladen.length) });
  assert.deepEqual(geladen, [x.dev['Taster Bad'], x.dev['Taster Flur'], x.dev['Taster Küche']]);
  // Baugleiche kommen hintereinander
  const gemischt = [];
  await createActions(store).read.parameterMehrererGeraete({ prj: x.prj, suche: 'Betriebsart', seite: 'Kanal 1', geraete: ['1.1.3', GROSS, '1.1.4'] }, { ahead: async (d) => { gemischt.push(d); }, check: () => {} });
  assert.deepEqual(gemischt, [x.dev['Taster Flur'], x.dev['Taster Küche'], x.dev['Großer Aktor']]);
  assert.deepEqual([r.nichtLesbar, r.gelesen, r.eintraege[0].werte.flatMap((w) => w.geraete)], [[KLEIN], 3, ['1.1.3', '1.1.4']]);
});

test('sperrt sich das Projekt beim Lesen, kommt nichts mehr', async () => {
  const { lockState, devicesAhead } = x.projects;
  let geladen = 0;
  // Beim Laden des zweiten Geräts geht es zu
  x.projects.devicesAhead = (...a) => { geladen += 1; return devicesAhead(...a); };
  x.projects.lockState = (...a) => (geladen > 1 ? { ...lockState(...a), locked: true } : lockState(...a));
  try { await x.abgelehnt('gesperrt', 'parameterMehrererGeraete', { suche: 'Betriebsart', geraete: [KLEIN, '1.1.3', '1.1.4'] }); } finally { Object.assign(x.projects, { lockState, devicesAhead }); }
  assert.equal(geladen, 2);
});

test('legt das KI-Programm auf, rechnet niemand weiter, und der Tab zeigt „abgebrochen“', async () => {
  const { devicesAhead } = x.projects;
  let geladen = 0;
  const stand = async () => (await x.fenster('GET', 'claude-live')).entries.filter((e) => e.action === 'parameterMehrererGeraete').at(-1);
  const zu = new Promise((weiter) => {
    x.projects.devicesAhead = async (...a) => { geladen += 1; ruf.destroy(); await new Promise((r) => { setTimeout(r, 100); }); weiter(); return devicesAhead(...a); };
  });
  const body = Buffer.from(JSON.stringify({ aktion: 'parameterMehrererGeraete', projekt: x.prj, programm: 'Test', suche: 'Betriebsart', geraete: [KLEIN, '1.1.3', '1.1.4'] }));
  const ruf = http.request({ host: '127.0.0.1', port: x.port, path: '/editor/api/claude', method: 'POST', agent: false, headers: { ...signRequest(x.key, body).headers, 'Content-Type': 'application/json', 'Content-Length': body.length } });
  ruf.on('error', () => {});
  ruf.end(body);
  try { await zu; await new Promise((r) => { setTimeout(r, 200); }); } finally { x.projects.devicesAhead = devicesAhead; }
  const e = await stand();
  assert.deepEqual([geladen, e.state, e.code], [1, 'cancelled', null]);
});

// Erfundene Applikation: Der Titel der Seite kommt aus einem Parameter, darauf stehen `eigene` Parameter und Unterseiten mit zusammen `viele`
const NAMEN = { a: 'Küche', b: 'Bad' };
function erfunden({ viele = 1, seiten = 1, eigene = 0 } = {}) {
  const params = { N: { id: 'N', pid: 'N', type: 'text', text: 'Name', access: 'Read', value: '' }, W: { id: 'W', pid: 'W', type: 'zahl', text: 'Wert', value: '5' }, K: { id: 'K', pid: 'K', type: 'zahl', text: 'Oben {{0:leer}}', tpr: 'N', value: '1' } };
  for (let i = 0; i < viele; i++) params[`U${i}`] = { id: `U${i}`, pid: `U${i}`, type: 'zahl', text: `Unten ${i}`, value: '1' };
  for (let i = 0; i < eigene; i++) params[`E${i}`] = { id: `E${i}`, pid: `E${i}`, type: 'zahl', text: `Eigener ${i}`, value: '1' };
  const p = (ref) => ({ t: 'p', ref });
  const unten = Array.from({ length: seiten }, (_, s) => ({ t: 'pb', id: `s${s + 2}`, text: s ? `Unten ${s}` : 'Unten', children: Object.keys(params).filter((k) => k.startsWith('U') && Number(k.slice(1)) % seiten === s).map(p) }));
  const vorlage = { id: 'M-1', template: true, moduleDefs: {}, allocators: {}, types: { text: { kind: 'string' }, zahl: { kind: 'number' } }, params, coms: {}, dynamic: [p('K'), { t: 'pb', id: 's1', text: 'Kanal {{0:leer}}', tpr: 'N', children: [p('N'), p('W'), ...Array.from({ length: eigene }, (_, i) => p(`E${i}`)), ...unten] }] };
  const devices = Object.keys(NAMEN).map((id) => ({ id, pid: 'x', appId: 'M-1', name: id, address: '1.1.1' }));
  return { readProjectShared: () => ({ devices, groupAddresses: [] }), getDeviceState: (_, id) => ({ values: { N: NAMEN[id] } }), localizedTemplate: () => vorlage, currentComs: () => ({}) };
}

test('heißt die Seite je Gerät anders, steht das dabei, und gleiche Adressen bleiben unterscheidbar', async () => {
  const { read } = createActions(erfunden());
  const hilfe = { ahead: async () => {}, check: () => {} };
  const r = await read.parameterMehrererGeraete({ prj: 'p', suche: 'Wert' }, hilfe);
  assert.deepEqual(r.eintraege.map(({ ref, seite, werte, andersBenannt }) => ({ ref, seite, werte, andersBenannt })), [{ ref: 'W', seite: 'Kanal Küche', werte: [{ wert: '5', geraete: ['a', 'b'] }], andersBenannt: [{ geraet: 'b', name: 'Wert', seite: 'Kanal Bad' }] }]);
  const bad = await read.parameterMehrererGeraete({ prj: 'p', suche: 'Wert', seite: 'Kanal Bad' }, hilfe);
  assert.deepEqual([bad.eintraege[0].werte[0].geraete, bad.eintraege[0].andersBenannt, bad.hinweis], [['b'], undefined, undefined]);
  // Eine Seite, die es nirgends gibt, ist nicht dasselbe wie „keine Treffer“
  assert.match((await read.parameterMehrererGeraete({ prj: 'p', suche: 'Wert', seite: 'Kanal Flur' }, hilfe)).hinweis, /Seite/);
  for (const seite of ['Kanal Bad', undefined]) assert.equal((await read.parameterMehrererGeraete({ prj: 'p', suche: 'gibt es nicht', seite }, hilfe)).hinweis, undefined);
  assert.deepEqual((await read.parameterMehrererGeraete({ prj: 'p', suche: 'Oben' }, hilfe)).eintraege[0].andersBenannt, [{ geraet: 'b', name: 'Oben Bad', seite: '' }]);
  const ohneAdresse = createActions({ ...erfunden(), readProjectShared: () => ({ devices: [{ id: 'a', pid: 'x', appId: 'M-1', name: 'a' }] }) });
  assert.deepEqual((await ohneAdresse.read.parameterMehrererGeraete({ prj: 'p', suche: 'Wert' }, hilfe)).eintraege[0].werte[0].geraete, ['a']);
});

test('viele Geräte: falsche Angaben fallen vor dem ersten Gerät auf, und mehr als 200 Zeilen gibt es nie', async () => {
  const { read } = createActions(erfunden({ viele: 205 }));
  const hilfe = { ahead: async () => assert.fail('schon geladen'), check: () => {} };
  for (const falsch of [{ seite: 7 }, { applikation: 7 }]) await assert.rejects(read.parameterMehrererGeraete({ prj: 'p', suche: 'Wert', ...falsch }, hilfe), { status: 400 });
  const leer = createActions({ ...erfunden(), readProjectShared: () => ({ devices: [{ id: 'a', name: 'a' }] }) });
  await assert.rejects(leer.read.parameterMehrererGeraete({ prj: 'p', suche: 'Wert' }, hilfe), /kein Gerät eine Applikation/);
  const r = await read.parameterMehrererGeraete({ prj: 'p', suche: 'Unten' }, { ...hilfe, ahead: async () => {} });
  assert.deepEqual([r.eintraege, r.zuVieleTreffer], [[], ['a', 'b']]);
});

test('was direkt auf einer Seite mit großen Unterseiten steht, kommt mit deren Gliederung', () => {
  const { read } = createActions(erfunden({ viele: 300 }));
  const r = read.parameter({ prj: 'p', geraet: 'a', seite: 'Kanal Küche' });
  assert.deepEqual(r.gliederung, [{ seite: 'Kanal Küche', parameter: 2, geaendert: 1 }, { seite: 'Kanal Küche › Unten', parameter: 300 }]);
  assert.deepEqual([r.gesamt, r.eintraege.map((x) => x.ref)], [302, ['N', 'W']]);
  assert.match(r.hinweis, /direkt/);
  // Ohne „seite“ und auf der Unterseite selbst ändert sich nichts
  assert.equal(read.parameter({ prj: 'p', geraet: 'a' }).eintraege, undefined);
  const unten = read.parameter({ prj: 'p', geraet: 'a', seite: 'Kanal Küche › Unten' });
  assert.deepEqual([unten.gliederung, unten.eintraege.length, unten.weiterAb], [undefined, 200, 200]);
  // Beides zusammen bleibt unter der Grenze: Passt die Gliederung nicht mehr daneben, kommt gleich die Liste
  const breit = createActions(erfunden({ viele: 700, seiten: 700, eigene: 150 })).read.parameter({ prj: 'p', geraet: 'a', seite: 'Kanal Küche' });
  assert.ok(groesse(breit) < MAX_CHARS * 1.02, `${groesse(breit)}`);
});

test('ein Gerät mit zu vielen Treffern wird genannt und hält die anderen nicht auf', async () => {
  const r = await x.gut('parameterMehrererGeraete', { suche: 'Betriebsart' });
  assert.deepEqual([r.zuVieleTreffer, r.weiterAb, r.gelesen], [[GROSS], undefined, 4]);
  assert.deepEqual(r.eintraege[0].werte.flatMap((w) => w.geraete).sort(), [KLEIN, '1.1.3', '1.1.4']);
  assert.ok(groesse(r) < MAX_CHARS * 1.1);
});

test('passen zwei Geräte nur einzeln in eine Antwort, geht es beim zweiten weiter', async () => {
  const store = Object.fromEntries(STORE.map((k) => [k, x.projects[k]]));
  const hilfe = { ahead: async () => {}, check: () => {} };
  const frage = { prj: x.prj, suche: 'Betriebsart', geraete: [KLEIN, '1.1.3'] };
  const allein = await createActions(store).read.parameterMehrererGeraete({ ...frage, geraete: [KLEIN] }, hilfe);
  const { read } = createActions(store, { maxChars: groesse(allein.eintraege) + 5 });
  const eins = await read.parameterMehrererGeraete(frage, hilfe);
  assert.deepEqual([eins.eintraege, eins.gelesen, eins.weiterAb, eins.zuVieleTreffer], [allein.eintraege, 1, 1, undefined]);
  // Wird ein Gerät währenddessen gelöscht, fehlt nur dieses
  let weg = false;
  const geloescht = { ...store, readProjectShared: (prj) => { const p = store.readProjectShared(prj); return weg ? { ...p, devices: p.devices.filter((d) => d.address !== KLEIN) } : p; } };
  const rest = await createActions(geloescht).read.parameterMehrererGeraete(frage, { ahead: async () => { weg = true; }, check: () => {} });
  assert.deepEqual(rest.eintraege[0].werte.flatMap((w) => w.geraete), ['1.1.3']);
  const zwei = await read.parameterMehrererGeraete({ ...frage, ab: 1 }, hilfe);
  assert.deepEqual([zwei.eintraege[0].werte[0].geraete, zwei.weiterAb], [['1.1.3'], undefined]);
});

test('ein Kommunikationsobjekt unter einer unsichtbaren Seite steht auf der Seite darüber', () => {
  const co = { id: 'M-1_O-1_R-1', oid: 'M-1_O-1', number: 1 };
  const model = { id: 'M-1', params: { P: { type: 'T', name: 'Intern' } }, types: { T: { kind: 'number' } }, coms: { [co.id]: co }, dynamic: [{ t: 'pb', id: 'a', text: 'Oben', children: [{ t: 'pb', id: 'b', text: 'Intern', access: 'None', children: [{ t: 'co', ref: co.id }, { t: 'pb', id: 'c', text: 'Tiefer', children: [{ t: 'p', ref: 'P' }] }] }] }] };
  const [c] = comViews({ currentComs: () => ({}) }, 'p', { st: { model, values: {} }, d: { appId: 'M-1' } }, null);
  assert.equal(c.seite, 'Oben');
  assert.deepEqual(pagesOf({ model, values: {} }), ['', 'Oben']);
  // Auch tiefer darin bleiben Parameter verborgen
  assert.deepEqual(paramViews({ model, values: { P: '1' }, defaults: { P: '1' } }), []);
});
