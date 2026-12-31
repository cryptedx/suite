// Was der MCP-Tab erfährt: jede Aktion, nur gemessener Fortschritt, nichts Geheimes. Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as warte } from 'node:timers/promises';
import { createLive, kindOf, TWO_STEPS } from '../../src/editor/server/claude/live.js';
import { changeResult, orderResult, readResult } from '../../src/editor/server/claude/live-result.js';
import { newKey } from '../../src/editor/server/claude/signature.js';
import { anfrage } from '../../nightly/claude-zugang.mjs';
import { ADRESSE, PASSWORT, starteAnlage } from './claude-anlage.mjs';

let x; let projects; let prj; let dev; let gut; let abgelehnt; let recht;
const ereignisse = [];
const hole = async () => (await fetch(`http://127.0.0.1:${x.port}/editor/api/claude-live`, { headers: { Authorization: `Bearer ${PASSWORT}` } })).json();
const letzter = async () => (await hole()).entries.at(-1);
const param = async (suche) => (await gut('parameter', { geraet: dev, suche })).eintraege[0];
const programmiere = async (art) => gut('programmierenStarten', { adresse: ADRESSE, freigabe: (await gut('programmierenVorbereiten', { adresse: ADRESSE, art })).freigabe });

before(async () => {
  x = await starteAnlage({ produkt: 'afc9v11', datei: 'testdevice-07b0-prd-v11' });
  ({ projects, prj, dev, gut, abgelehnt, recht } = x);
  const senden = x.L.events.send;
  x.L.events.send = function (art, daten) { if (art === 'mcp') ereignisse.push(structuredClone(daten)); return senden.call(this, art, daten); };
  await recht({ right: 'aendern', bus: 'programmieren' });
  await gut('verbindungWaehlen', { verbindung: x.verbindung, programm: 'Testprogramm' });
  projects.setLoaded(prj, dev, { set: ['address'] });
});
after(() => x?.ende());

test('nur mit der Anmeldung der App, nicht mit dem Schlüssel des MCP-Servers', async () => {
  assert.equal((await fetch(`http://127.0.0.1:${x.port}/editor/api/claude-live`)).status, 401);
});

test('Verbindung, Lesen und Ändern stehen mit Projekt, Gerät und vorher/nachher darin', async () => {
  const v = await letzter();
  assert.deepEqual([v.kind, v.action, v.project, v.program, v.state, v.result.rows[0]], ['change', 'verbindungWaehlen', prj, 'Testprogramm', 'done', { label: null, field: 'connection', before: null, after: 'Testrouter' }]);
  const stufe = await param('Stufe (0–15)');
  const g = await letzter();
  assert.deepEqual([g.kind, g.action, g.device, g.result.count > 0], ['read', 'parameter', { id: dev, address: ADRESSE, name: 'Testgerät' }, true]);
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 7 }] });
  const a = await letzter();
  assert.deepEqual([a.kind, a.state, a.result.count, a.result.rows], ['change', 'done', 1, [{ label: stufe.name, page: stufe.seite, field: 'value', before: stufe.wert, after: '7' }]]);
  assert.ok(a.end >= a.start);
  assert.deepEqual((await hole()).projects, [{ id: prj, name: 'Testprojekt', locked: false, open: true, right: 'aendern', bus: 'programmieren', extra: [], hidden: false, devices: [{ id: dev, address: ADRESSE, name: 'Testgerät' }] }]);
});

test('Schreiben und Vergleichen: ein Eintrag je Auftrag, mit Schritten und gemessenem Fortschritt', async () => {
  ereignisse.length = 0;
  const stufen = [];
  let fertig = false;
  const laeuft = programmiere('ganz').finally(() => { fertig = true; });
  while (!fertig) { stufen.push((await letzter()).progress); await warte(1); }
  assert.equal((await laeuft).zustand, 'fertig');
  const s = await letzter();
  assert.deepEqual([s.kind, s.state, s.result.mode, s.result.written, s.basis], ['write', 'done', 'full', true, null]);
  assert.deepEqual(s.device, { id: dev, address: ADRESSE, name: 'Testgerät' });
  await warte(100);
  const lauf = ereignisse.flatMap((e) => e.entries).filter((e) => e.id === s.id);
  assert.deepEqual([lauf[0].state, lauf.at(-1).state], ['running', 'done']);
  assert.ok(stufen.some((p) => p?.phase === 'write' && p.total > 0 && p.done <= p.total && p.steps > 0), JSON.stringify(stufen));
  for (const [i, e] of ereignisse.entries()) if (i) assert.equal(e.seq, ereignisse[i - 1].seq + 1);

  await gut('parameterVergleichen', { adresse: ADRESSE });
  const gleich = await letzter();
  assert.deepEqual([gleich.kind, gleich.result.equal, gleich.result.differ], ['busRead', true, 0]);
  assert.equal([...gleich.result.cells].filter((c) => c === 's').length, gleich.result.compared);
  const stufe = await param('Stufe (0–15)');
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 3 }] });
  await gut('parameterVergleichen', { adresse: ADRESSE });
  const anders = await letzter();
  assert.deepEqual(anders.result.rows, [{ label: stufe.name, page: stufe.seite, field: 'value', before: '7', after: '3' }]);
  assert.equal([...anders.result.cells].filter((c) => c === 'd').length, 1);
  const alle = (await hole()).entries;
  assert.equal(alle.find((e) => e.id === gleich.id).result.cells, undefined, 'nur das jüngste Raster bleibt');

  await programmiere('teilweise');
  assert.equal((await letzter()).basis, anders.id, 'geschrieben wird genau das zuletzt Verglichene');
  await programmiere('ganz');
  assert.equal((await letzter()).basis, null, 'nach dem Schreiben gilt der alte Vergleich nicht mehr');
});

test('ein Vergleich vor einer weiteren Änderung ist keine Grundlage für „neu geschrieben“', async () => {
  const stufe = await param('Stufe (0–15)');
  await gut('parameterVergleichen', { adresse: ADRESSE });
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 5 }] });
  await programmiere('teilweise');
  assert.equal((await letzter()).basis, null);
});

test('Nachfragen zu einem Auftrag stehen nicht einzeln da, ein nicht erreichbares Gerät gilt als gescheitert', async () => {
  const vorher = (await letzter()).id;
  const a = await gut('geraetAuslesen', { adresse: ADRESSE });
  await gut('auftrag', { auftrag: a.auftrag });
  const e = await letzter();
  assert.deepEqual([e.action, e.state, e.result.reachable, e.result.links.missing], ['geraetAuslesen', 'done', true, 0]);
  assert.ok(e.id > vorher);
  await abgelehnt('nichtGefunden', 'auftrag', { auftrag: 'gibt-es-nicht' });
  assert.deepEqual([(await letzter()).action, (await letzter()).code], ['auftrag', 'nichtGefunden']);
  const stumm = orderResult('geraetAuslesen', { state: 'done', view: () => ({ ergebnis: { erreichbar: false, fehler: { code: 'noReply', text: 'x' } } }) });
  assert.deepEqual([stumm.state, stumm.code], ['failed', 'noReply']);
});

test('Abgelehntes mit Kürzel, ohne die Angaben des KI-Programms', async () => {
  const geheim = 'Kennwort-hunter2';
  const fremd = () => anfrage(newKey(), x.port, { aktion: geheim }).catch(() => ({ ok: false }));
  await recht({ right: 'lesen' });
  await abgelehnt('nurLesen', 'parameterSetzen', { geraet: dev, werte: [{ ref: 'x', wert: geheim }] });
  const e = await letzter();
  assert.deepEqual([e.state, e.code, e.kind, e.device.id, e.result], ['refused', 'nurLesen', 'change', dev, null]);
  await recht({ right: 'aendern', bus: 'programmieren' });
  await abgelehnt('unbekannteAktion', geheim, { geraet: geheim });
  assert.deepEqual([(await letzter()).action, (await letzter()).device], [null, null]);
  await abgelehnt('nichtGefunden', 'geraete', { projekt: geheim });
  assert.equal((await letzter()).project, null);
  await gut('parameter', { geraet: dev, suche: geheim });
  await gut('geraetBeschriften', { geraet: dev, name: 'Testgerät', beschreibung: geheim, ersetzen: true });
  const b = await letzter();
  assert.deepEqual(b.result.rows, [{ label: ADRESSE, field: 'description' }]);
  for (let i = 0; i < 3; i++) assert.equal((await fremd()).ok, false);
  assert.deepEqual([(await letzter()).code, (await letzter()).times], ['keinZugang', 3]);
  await warte(100);
  assert.ok(!JSON.stringify([ereignisse, await hole()]).includes(geheim));
  await gut('zuruecknehmen');
  assert.ok(!JSON.stringify(await hole()).includes(geheim));
});

test('gesperrte Felder ohne Wert, auch wenn nur eine Seite gesperrt ist', async () => {
  const ziel = await param('Zieladresse');
  assert.equal(ziel.gesperrt, true);
  const alt = projects.getDeviceState(prj, dev);
  projects.putDeviceState(prj, dev, { ...alt, values: { ...alt.values, [ziel.ref]: '192.0.2.77' } });
  await gut('parameterVergleichen', { adresse: ADRESSE });
  assert.deepEqual((await letzter()).result.rows.filter((r) => r.locked), [{ label: ziel.name, page: ziel.seite, field: 'value', locked: true }]);
  projects.putDeviceState(prj, dev, alt);
  const p = { ref: 'a', name: 'Code', seite: 'S' };
  for (const [vorher, nachher] of [[{ ...p, wert: '4711' }, p], [p, { ...p, wert: '4711' }]]) assert.deepEqual(changeResult({ vorher: [vorher], nachher: [nachher] }).rows, [{ label: 'Code', page: 'S', field: 'value', locked: true }]);
  assert.deepEqual(changeResult({ vorher: [{ ...p, wert: '1' }], nachher: [{ ...p, ausgeblendet: true }] }).rows[0].after, null);
  assert.deepEqual(readResult('geraete', { gesamt: 4, eintraege: ['x'] }), { count: 4 });
  const viele = (body) => readResult('geraeteProgrammierenVorbereiten', body);
  assert.deepEqual([viele({ geraete: [{}] }), viele({ geraete: [], gehtNicht: [{}] }), viele({ geraete: [], spaeter: {} }), viele({ geraete: [], schonAktuell: [{}] })].map((y) => y.upToDate), [false, false, false, true]);
  assert.deepEqual(readResult('parameterMehrererGeraete', { treffer: 6, geraete: 3, eintraege: ['x'] }), { count: 6 });
  await warte(100);
  assert.ok(!JSON.stringify([ereignisse, await hole()]).includes('192.0.2'));
});

test('ändert jemand das Gerät danach im Fenster, gilt der Vergleich als überholt', async () => {
  await gut('parameterVergleichen', { adresse: ADRESSE });
  const vergleich = async () => (await hole()).entries.findLast((e) => e.action === 'parameterVergleichen');
  assert.deepEqual([(await vergleich()).state, (await vergleich()).outdated], ['done', undefined]);
  const st = projects.getDeviceState(prj, dev);
  const { ref } = await param('Stufe (0–15)');
  projects.putDeviceState(prj, dev, { ...st, values: { ...st.values, [ref]: '11' } });
  assert.equal((await vergleich()).outdated, true);
  // Entladen im Fenster merkt sich das Projekt nur am Ladezustand
  projects.setLoaded(prj, dev, { set: ['application', 'parameters'] });
  await gut('parameterVergleichen', { adresse: ADRESSE });
  assert.equal((await vergleich()).outdated, undefined);
  projects.setLoaded(prj, dev, { clear: ['application', 'parameters'] });
  assert.equal((await vergleich()).outdated, true);
});

test('auch „neu geschrieben“ gilt nur, bis jemand im Fenster etwas ändert', async () => {
  const stufe = await param('Stufe (0–15)');
  await programmiere('ganz');
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 9 }] });
  await gut('parameterVergleichen', { adresse: ADRESSE });
  await programmiere('ganz');
  const schreiben = async () => (await hole()).entries.findLast((e) => e.action === 'programmierenStarten');
  const s = await schreiben();
  assert.deepEqual([s.result.written, Number.isInteger(s.basis), s.outdated], [true, true, undefined]);
  const st = projects.getDeviceState(prj, dev);
  projects.putDeviceState(prj, dev, { ...st, values: { ...st.values, [stufe.ref]: '12' } });
  assert.equal((await schreiben()).outdated, true);
});

test('ein Projekt ohne Recht heißt weiter wie es heißt, wenn dort etwas abgelehnt wurde', async () => {
  await recht({ right: 'aus', bus: 'aus' });
  await abgelehnt('keinRecht', 'geraete');
  assert.deepEqual((await hole()).projects.map((p) => [p.name, p.right]), [['Testprojekt', 'aus']]);
  await recht({ right: 'aendern', bus: 'programmieren' });
});

test('Entladen, Neustart, Scannen und Senden: erst vorbereitet, dann als eigener Eintrag mit Ziel und Ergebnis', async () => {
  await recht({ right: 'aendern', bus: 'programmieren' });
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  const middle = projects.addGroupAddress(prj, { parent: main.id, name: 'Schalten' });
  const ga = projects.addGroupAddress(prj, { parent: middle.id, name: 'Flur' }).id;
  projects.updateGroupAddress(prj, ga, { dpt: 'DPST-1-1' });
  await abgelehnt('nichtFreigegeben', 'geraetNeustarten', { adresse: ADRESSE });
  assert.deepEqual([(await letzter()).kind, (await letzter()).action, (await letzter()).code], ['read', 'geraetNeustartenVorbereiten', 'nichtFreigegeben']);
  for (const name of ['entladen', 'neustart', 'scannen', 'senden']) await recht({ extra: { name, on: true } });
  assert.deepEqual((await hole()).projects.find((p) => p.id === prj).extra, ['entladen', 'neustart', 'scannen', 'senden']);
  const beides = async (aktion, args) => {
    const { freigabe } = await gut(aktion, args);
    const vorher = await letzter();
    ereignisse.length = 0;
    let r = await gut(aktion, { ...args, freigabe });
    while (r.zustand === 'läuft') r = await gut('auftrag', { auftrag: r.auftrag });
    const e = await letzter();
    assert.deepEqual([vorher.kind, vorher.action, vorher.result], ['read', `${aktion}Vorbereiten`, { prepared: true }]);
    assert.deepEqual([e.action, e.state, e.target], [aktion, 'done', vorher.target], JSON.stringify([e, r]));
    assert.ok(!JSON.stringify([vorher, e]).includes(freigabe));
    return { e, r, phasen: new Set(ereignisse.flatMap((x1) => x1.entries).filter((x1) => x1.id === e.id && x1.progress).map((x1) => x1.progress.phase)) };
  };
  const s = await beides('telegrammSenden', { gruppenadresse: ga, wert: true });
  assert.deepEqual([s.e.kind, s.e.device, s.e.target.name, s.e.result], ['write', null, 'Flur', { sent: true, confirmed: true, value: 'On' }]);
  const n = await beides('geraetNeustarten', { adresse: ADRESSE });
  assert.deepEqual([n.e.kind, n.e.device.id, n.e.result], ['write', dev, { restarted: true, alive: true }]);
  await gut('parameterVergleichen', { adresse: ADRESSE });
  const l = await beides('geraetEntladen', { adresse: ADRESSE });
  assert.deepEqual([l.e.kind, l.e.device.id, l.e.result.unloaded, l.e.basis], ['write', dev, true, undefined]);
  const c = await beides('linieScannen', { linie: '14.1' });
  assert.deepEqual([c.e.kind, c.e.device, c.e.target, c.e.result.found], ['busRead', null, { line: '14.1' }, c.r.ergebnis.gefunden.length]);
  assert.ok(c.phasen.has('scan'), [...c.phasen].join());
});

test('der Wert eines Telegramms steht nur da, wenn darin kein Code stecken kann', () => {
  const wert = (datentyp, more = {}) => orderResult('telegrammSenden', { state: 'done', sent: true, target: { datentyp, wert: '4711', ...more }, view: () => ({ ergebnis: { gesendet: true } }) }).result.value;
  for (const d of ['16.001 Text', '4.001 Zeichen', '15.000 Zugangsdaten', '28.001 Text', '12.001 Zähler', '7.001 Impulse', 'x']) assert.equal(wert(d), null, d);
  assert.equal(wert('9.001 Temperatur'), '4711');
  assert.equal(wert('1.008 Up/Down', { bedeutung: 'Down' }), 'Down');
  const weg = orderResult('telegrammSenden', { state: 'error', sent: null, target: { datentyp: '1.001', wert: 'On' }, view: () => ({ fehler: { code: 'nichtBestaetigt', text: 'geheim' }, ergebnis: { gesendet: null } }) });
  assert.deepEqual([weg.state, weg.code, weg.result.sent, JSON.stringify(weg).includes('geheim')], ['failed', 'nichtBestaetigt', null, false]);
});

test('ein Scan nennt, wer fehlt und wer nicht im Projekt steht, ohne Fehlertexte und Seriennummern', () => {
  const r = orderResult('linieScannen', { state: 'done', view: () => ({ ergebnis: { gefunden: [{ adresse: '1.1.1', imProjekt: ['Aktor'], applikation: 'A' }, { adresse: '1.1.9', imProjekt: [], applikation: 'B', seriennummer: 'S1', hinweis: 'H' }], antwortenNicht: [{ adresse: '1.1.2', name: 'Taster' }], nichtPruefbar: [{ adresse: '1.1.3', name: 'Schnittstelle' }] } }) }).result;
  assert.deepEqual(r, { found: 2, unknown: 1, silent: 1, unchecked: 1, rows: [{ label: '1.1.2', field: 'silent', before: null, after: 'Taster' }, { label: '1.1.9', field: 'unknown', before: null, after: 'B' }] });
  assert.equal(orderResult('linieScannen', { state: 'cancelled', view: () => ({}) }).result, null);
});

test('nach dem Sperren sind Namen und Werte weg, auch nach dem Entsperren', async () => {
  await projects.setPassword(prj, { newPassword: 'geheim-geheim' });
  assert.ok(JSON.stringify(await hole()).includes('Testgerät'));
  ereignisse.length = 0;
  await x.app('POST', `projects/${prj}/lock`);
  await warte(100);
  const gesperrt = await hole();
  assert.deepEqual(gesperrt.projects.map(({ name, locked, devices }) => [name, locked, devices]), [[null, true, []]]);
  for (const text of ['Testgerät', 'Testprojekt', ADRESSE, 'Stufe']) assert.ok(!JSON.stringify([gesperrt, ereignisse]).includes(text), text);
  assert.ok(ereignisse.some((e) => e.stale), 'das Fenster holt neu');
  assert.ok(ereignisse.flatMap((e) => e.entries).every((e) => e.hidden));
  await abgelehnt('gesperrt', 'geraete');
  assert.deepEqual([(await letzter()).code, (await letzter()).hidden], ['gesperrt', true]);
  await x.app('POST', `projects/${prj}/unlock`, { password: 'geheim-geheim' });
  assert.ok(!JSON.stringify((await hole()).entries).includes('Testgerät'));
});

test('eine Störung der Anzeige stört keinen Auftrag', async () => {
  await x.app('POST', `projects/${prj}/edit-session`);
  await gut('verbindungWaehlen', { verbindung: x.verbindung });
  const senden = x.L.events.send;
  x.L.events.send = () => { throw new Error('Anzeige kaputt'); };
  try { await gut('geraete'); await gut('geraetAuslesen', { adresse: ADRESSE }); } finally { x.L.events.send = senden; }
});

test('ausgeschaltet gibt es nichts zu sehen, das Fenster erfährt vom Schalter', async () => {
  ereignisse.length = 0;
  await x.app('PUT', 'claude-access', { on: false });
  await warte(100);
  assert.ok(ereignisse.some((e) => e.stale));
  assert.deepEqual(await hole(), { on: false, entries: [], projects: [] });
});

test('Obergrenze: die ältesten gehen zuerst, ein laufender Auftrag bleibt', async () => {
  const live = createLive({ send: () => {}, isLocked: () => false, max: 5, sendMs: 0, log: (e) => { throw e; } });
  let fertig;
  const order = { state: 'running', device: { id: 'g', adresse: '1.1.1', name: 'G' }, settled: new Promise((r) => { fertig = r; }), view: () => ({ ergebnis: { erreichbar: true } }), progress: () => ({ phase: 'read' }) };
  const lang = live.begin({ action: 'geraetAuslesen', project: 'p' });
  live.order(lang, order);
  for (let i = 0; i < 20; i++) live.answer(live.begin({ action: 'geraete', project: 'p' }), 200, { gesamt: i });
  const { entries } = live.snapshot();
  assert.deepEqual([entries.length, entries[0].id, entries[0].state, entries.at(-1).result.count], [5, lang.id, 'running', 19]);
  live.answer(lang, 200, { zustand: 'läuft' });
  assert.equal(live.snapshot().entries[0].state, 'running');
  order.state = 'done';
  fertig();
  await warte(5);
  assert.equal(live.snapshot().entries[0].state, 'done');
});

test('jede Aktion des Zugangs hat eine Farbe', async () => {
  const { createActions } = await import('../../src/editor/server/claude/actions.js');
  const { read, write } = createActions(projects);
  for (const a of [...Object.keys(read), ...Object.keys(write), 'verbindungen', 'verbindungWaehlen', 'geraetAuslesen', 'parameterVergleichen', 'auftrag', 'auftragAbbrechen', 'programmierenVorbereiten', 'programmierenStarten', 'geraeteProgrammierenVorbereiten', 'geraeteProgrammierenStarten', 'zuruecknehmen', 'verlaufSpringen', 'projekte', ...TWO_STEPS]) assert.ok(kindOf(a), a);
});

test('bricht die Verbindung vor der Antwort ab, läuft nichts ewig weiter; ein Auftrag läuft dagegen zu Ende', async () => {
  const live = createLive({ send: () => {}, isLocked: () => false, sendMs: 0 });
  const kurz = live.begin({ action: 'geraete', project: 'p' });
  live.gone(kurz);
  const lang = live.begin({ action: 'geraetAuslesen', project: 'p' });
  live.order(lang, { state: 'running', device: { id: 'g', adresse: '1.1.1', name: 'G' }, settled: new Promise(() => {}), view: () => ({}) });
  live.gone(lang);
  assert.deepEqual(live.snapshot().entries.map((e) => e.state), ['cancelled', 'running']);
});

test('wird ein Projekt während eines Auftrags gesperrt, schreibt der nichts zurück', async () => {
  let gesperrt = false;
  let fertig;
  const live = createLive({ send: () => {}, isLocked: () => gesperrt, sendMs: 0 });
  const e = live.begin({ action: 'geraetAuslesen', project: 'p' });
  const order = { state: 'running', device: { id: 'g', adresse: '1.1.1', name: 'Geheimgerät' }, settled: new Promise((r) => { fertig = r; }), progress: () => ({ phase: 'read', done: 1, total: 2 }), view: () => ({ ergebnis: { erreichbar: true, verknuepfungen: { gleich: 0, nurImGeraet: [], fehlenImGeraet: [{ gruppenadresse: '1/1/1', objekt: 'Geheimgerät' }] } } }) };
  live.order(e, order);
  assert.equal(live.snapshot().entries[0].device.name, 'Geheimgerät');
  gesperrt = true;
  live.locked('p');
  await warte(5);
  gesperrt = false;
  order.state = 'done';
  fertig();
  await warte(5);
  const [x1] = live.snapshot().entries;
  assert.deepEqual([x1.state, x1.device, x1.result], ['done', null, null]);
});

test('wurde das Projekt gesperrt, bleiben auch die nächsten Geräte desselben Auftrags verborgen', async () => {
  let gesperrt = false;
  const live = createLive({ send: () => {}, isLocked: () => gesperrt, sendMs: 0 });
  const e = live.begin({ action: 'geraeteProgrammierenStarten', project: 'p', program: 'KI' });
  const offen = new Promise(() => {});
  const order = { state: 'running', devices: [{ adresse: '1.1.1', name: 'Geheimgerät' }, { adresse: '1.1.2', name: 'Zweites' }], settled: offen, progress: () => ({ phase: 'plan' }), view: () => ({}) };
  const kind = (n) => ({ state: 'running', place: { n, total: 2 }, device: { id: `g${n}`, adresse: `1.1.${n}`, name: 'Geheimgerät' }, settled: offen, progress: () => ({ phase: 'write' }), view: () => ({}) });
  live.order(e, order);
  order.onChild(kind(1));
  assert.deepEqual(live.snapshot().entries.map((y) => [y.target?.group, y.device?.address, y.place?.n, y.program]), [['1.1.1 +1', undefined, undefined, 'KI'], [undefined, '1.1.1', 1, 'KI']]);
  gesperrt = true;
  live.locked('p');
  await warte(5);
  gesperrt = false;
  order.onChild(kind(2));
  assert.deepEqual(live.snapshot().entries.map((y) => [y.hidden, y.device, y.target, y.place ?? null]), Array(3).fill([true, null, null, null]));
});

test('ein abgebrochenes Auslesen endet als abgebrochen, eine Störung beim Auswerten als Fehler', async () => {
  const live = createLive({ send: () => {}, isLocked: () => false, sendMs: 0, log: () => {} });
  const ende = async (state, view) => {
    let fertig;
    const e = live.begin({ action: 'geraetAuslesen', project: 'p' });
    const order = { state: 'running', device: { id: 'g', adresse: '1.1.1', name: 'G' }, settled: new Promise((r) => { fertig = r; }), view };
    live.order(e, order);
    order.state = state;
    fertig();
    await warte(5);
    const x1 = live.snapshot().entries.at(-1);
    return [x1.state, x1.code];
  };
  assert.deepEqual(await ende('cancelled', () => undefined), ['cancelled', null]);
  assert.deepEqual(await ende('done', () => { throw new Error('kaputt'); }), ['failed', 'intern']);
});

test('kurz gesperrt und gleich wieder offen: Die alten Einträge bleiben leer', async () => {
  let zu = false;
  const live = createLive({ send: () => {}, isLocked: () => zu, sendMs: 5 });
  live.answer(live.begin({ action: 'geraete', project: 'p' }), 200, { gesamt: 3 });
  live.snapshot();
  zu = true;
  live.locked('p');
  zu = false;
  const [e] = live.snapshot().entries;
  assert.deepEqual([e.hidden, e.result], [true, null]);
});

test('ist nur der Anrufer weg, zeigt der Eintrag weiter, was die App wirklich tut', async () => {
  const live = createLive({ send: () => {}, isLocked: () => false, sendMs: 0 });
  const e = live.begin({ action: 'geraetAuslesen', project: 'p' });
  live.gone(e);
  assert.equal(live.snapshot().entries[0].state, 'cancelled');
  live.order(e, { state: 'running', device: { id: 'g', adresse: '1.1.1', name: 'G' }, settled: new Promise(() => {}), view: () => ({}) });
  assert.deepEqual([live.snapshot().entries[0].state, live.snapshot().entries[0].end], ['running', null]);
  const a = live.begin({ action: 'parameterSetzen', project: 'p' });
  live.gone(a);
  live.answer(a, 200, { aenderungen: [] });
  live.gone(a);
  assert.equal(live.snapshot().entries[1].state, 'done');
});
