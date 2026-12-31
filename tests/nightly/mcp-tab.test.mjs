// Was der MCP-Tab aus den Meldungen macht: Zustand, Stufen, Anordnung, Worte. Ohne Fenster und ohne Bus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createI18n } from '../../src/shared/core/i18n.js';
import { parseViewHash, viewHash } from '../../src/shared/ui/routes.js';
import { kindOf, TWO_STEPS } from '../../src/editor/server/claude/live.js';
import { comparisonOf, createLiveState, fractionOf, GLOW_MS, keepSelection, lockedTab, shownProjects, stagesOf, tableOf, tableType, toneOf, verdictOf } from '../../src/editor/ui/mcp/state.js';
import { layoutStage } from '../../src/editor/ui/mcp/layout.js';
import { CODES, doneText, LINK_STATES, reasonOf, resultText, stepText, titleOf, whereOf } from '../../src/editor/ui/mcp/texts.js';
import { tickerLines } from '../../src/editor/ui/mcp/ticker.js';

const DEVICE = { id: 'd', address: '1.1.1', name: 'Aktor' };
const eintrag = (id, more = {}) => ({ id, rev: 1, kind: kindOf(more.action ?? 'geraete'), action: 'geraete', project: 'p', device: null, program: '', start: id, end: id, state: 'done', code: null, progress: null, result: null, hidden: false, ...more });
const amGeraet = (id, action, more) => eintrag(id, { action, device: DEVICE, ...more });
const PROJEKT = { id: 'p', name: 'Haus', locked: false, open: true, right: 'aendern', bus: 'programmieren', devices: [DEVICE] };
const mit = (entries, projects = [PROJEKT]) => { const s = createLiveState(); s.load({ on: true, seq: 1, entries, projects }); return s; };
const stufen = (entries) => Object.fromEntries(stagesOf(mit(entries), 'p', 'd').map((x) => [x.name, x.state]));

test('Läuft etwas, zählt das Wichtigste; Fertiges leuchtet kurz nach, Altes aus dem Stand nicht', () => {
  let zeit = 1000;
  const s = createLiveState({ now: () => zeit });
  s.load({ on: true, seq: 1, entries: [eintrag(1)], projects: [PROJEKT] });
  assert.equal(s.current(), null);
  s.merge({ seq: 2, entries: [eintrag(2, { action: 'programmierenStarten', state: 'running' }), eintrag(3, { state: 'running' }), eintrag(4, { project: 'q' })] });
  assert.deepEqual([s.current().entry.id, s.current().running, s.current('q').entry.id, s.current('q').running], [2, true, 4, false]);
  s.merge({ seq: 3, entries: [eintrag(2, { rev: 2, action: 'programmierenStarten' }), eintrag(3, { rev: 2 })] });
  assert.equal(s.current().entry.id, 4);
  assert.equal(s.nextFade(), GLOW_MS);
  zeit += GLOW_MS;
  assert.deepEqual([s.current(), s.nextFade()], [null, null]);
});

test('Fehlt eine Meldung oder ist der Stand überholt, wird neu geholt; ältere Fassungen gelten nicht', () => {
  const s = mit([eintrag(1, { rev: 3, state: 'running' })]);
  assert.equal(s.merge({ seq: 2, entries: [eintrag(1, { rev: 2 })] }).changes.length, 0);
  assert.deepEqual([s.merge({ seq: 3, entries: [] }).gap, s.merge({ seq: 5, entries: [] }).gap, s.merge({ seq: 6, entries: [], stale: true }).gap], [false, true, true]);
  s.merge({ seq: 7, entries: Array.from({ length: 700 }, (_, i) => eintrag(10 + i)) });
  assert.equal(s.list().length, 500, 'das Fenster behält nicht mehr als der Server');
  s.load({ on: null, seq: 9, entries: [], projects: [] });
  assert.equal(s.on, true, 'ein nicht lesbarer Schlüsselbund heißt nicht „aus“');
});

test('Prozente nur bei gemessenem Umfang', () => {
  const lauf = (progress) => eintrag(1, { state: 'running', progress });
  assert.equal(fractionOf(lauf(null)), null);
  assert.equal(fractionOf(lauf({ phase: 'write', step: 3, steps: 9 })), null);
  assert.equal(fractionOf(lauf({ phase: 'read', done: 1, total: 4 })), 0.25);
  assert.equal(fractionOf(eintrag(1, { progress: { done: 1, total: 4 } })), null);
  assert.equal(stepText(lauf({ phase: 'write', step: 3, steps: 9 })), 'Schritt 3 von 9');
  assert.equal(stepText(lauf({ phase: 'check' })), '');
});

const VERGLEICH = { equal: false, compared: 3, differ: 1, unread: 0, rows: [{ label: 'Zeit', field: 'value', before: '1', after: '2' }], more: 0, cells: 'sds' };
const vergleich = (id, more) => amGeraet(id, 'parameterVergleichen', { result: VERGLEICH, ...more });
const schreiben = (id, more) => amGeraet(id, 'programmierenStarten', { basis: 2, result: { written: true, mode: 'partial' }, ...more });

test('Stufen: nur was wirklich geschah, eine neue Änderung beginnt von vorn', () => {
  assert.deepEqual(stufen([]), { project: null, read: null, compare: null, write: null, verify: null });
  assert.deepEqual(stufen([amGeraet(1, 'parameterSetzen'), vergleich(2), schreiben(3), vergleich(4, { result: { ...VERGLEICH, equal: true } })]), { project: 'done', read: 'done', compare: 'done', write: 'done', verify: 'done' });
  assert.deepEqual([false, null].map((equal) => stufen([schreiben(3), vergleich(4, { result: { ...VERGLEICH, equal } })]).verify), ['bad', null], 'nachgelesen, aber nicht angekommen');
  const nie = stufen([vergleich(2, { state: 'refused', code: 'nurLesen', result: null })]);
  assert.deepEqual([nie.read, nie.compare], [null, 'bad'], 'abgelehnt heißt nicht gelesen');
  assert.equal(stufen([vergleich(2, { state: 'failed', code: 'noReply', result: null })]).read, 'bad');
  assert.deepEqual(stufen([amGeraet(1, 'parameterSetzen'), vergleich(2), schreiben(3), amGeraet(4, 'parameterSetzen')]), { project: 'done', read: null, compare: null, write: null, verify: null });
  assert.deepEqual(stufen([amGeraet(1, 'parameterSetzen'), vergleich(2), schreiben(3), eintrag(4, { action: 'aenderungenZusammen' })]), { project: 'done', read: null, compare: null, write: null, verify: null });
  assert.equal(stufen([schreiben(3, { state: 'failed', result: null })]).write, 'bad');
  assert.equal(stufen([schreiben(3, { result: { written: false, upToDate: true } })]).write, null, 'nichts geschrieben ist kein geschafftes Schreiben');
  assert.equal(stufen([vergleich(2, { state: 'running', result: null, progress: { phase: 'read' } })]).read, 'running');
});

test('„Neu geschrieben“ nur, wenn genau dieser Vergleich geschrieben wurde', () => {
  const stand = (entries) => { const c = comparisonOf(mit(entries), 'p', 'd'); return [!!c.written, c.outdated]; };
  assert.deepEqual(stand([vergleich(2)]), [false, false]);
  assert.deepEqual(stand([vergleich(2), schreiben(3)]), [true, false]);
  assert.deepEqual(stand([vergleich(2, { outdated: true }), schreiben(3)]), [true, false], 'das Schreiben selbst zählt nicht als Änderung');
  assert.deepEqual(stand([vergleich(2), schreiben(3, { outdated: true })]), [true, true]);
  assert.deepEqual(stand([vergleich(2), schreiben(3, { basis: null })]), [false, true]);
  assert.deepEqual(stand([vergleich(2), schreiben(3, { state: 'failed' })]), [false, true]);
  assert.deepEqual(stand([vergleich(2), amGeraet(3, 'parameterSetzen')]), [false, true]);
  // Kein Gerät genannt, aber dieses kann dabei sein
  for (const action of ['zuruecknehmen', 'verlaufSpringen', 'aenderungenZusammen', 'gruppenadresseVerschieben']) assert.deepEqual(stand([vergleich(2), eintrag(3, { action })]), [false, true], action);
  assert.deepEqual(stand([vergleich(2), eintrag(3, { action: 'aenderungenZusammen', state: 'refused' })]), [false, false]);
  assert.equal(verdictOf(mit([vergleich(2)]), 'p', 'd'), 'differs');
  assert.equal(verdictOf(mit([vergleich(2, { result: { ...VERGLEICH, equal: null } })]), 'p', 'd'), null);
  assert.equal(verdictOf(mit([vergleich(2), amGeraet(3, 'parameterSetzen')]), 'p', 'd'), null);
  const spaeter = mit([vergleich(2, { outdated: true })]);
  assert.deepEqual([verdictOf(spaeter, 'p', 'd'), comparisonOf(spaeter, 'p', 'd').outdated], [null, true], 'im Fenster geändert');
  assert.equal(tableOf(mit([vergleich(2), schreiben(3)]), 'p', 'd').type, 'written');
  assert.equal(tableOf(mit([vergleich(2), schreiben(3, { state: 'running', result: null })]), 'p', 'd').type, 'writing');
});

const geraete = (n, linien) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, name: `Gerät ${i}`, address: `1.${1 + (i % linien)}.${i + 1}` }));
test('Entladen beendet einen Vergleich, Neustart und Telegramm nicht', () => {
  const danach = (action, more) => mit([vergleich(2), amGeraet(3, action, more)]);
  const stand = (s) => [comparisonOf(s, 'p', 'd').outdated, Object.fromEntries(stagesOf(s, 'p', 'd').map((x) => [x.name, x.state])).compare, !!tableOf(s, 'p', 'd')];
  assert.deepEqual(stand(danach('geraetNeustarten', { result: { restarted: true } })), [false, 'done', true]);
  assert.deepEqual(stand(danach('geraetEntladen', { result: { unloaded: true } })), [true, null, false]);
  assert.deepEqual(stand(danach('geraetEntladen', { state: 'failed', result: { unloaded: null } })), [true, null, false]);
  assert.deepEqual(stand(danach('geraetEntladen', { state: 'failed', result: { unloaded: false } })), [false, 'done', true]);
  assert.deepEqual(stand(danach('geraetEntladen', { state: 'refused', result: null })), [false, 'done', true]);
});

test('Ziel und Ausgang ohne Gerät: Linie, Gruppenadresse, unbekannt heißt unbekannt', () => {
  const scan = eintrag(1, { action: 'linieScannen', target: { line: '1.1' }, state: 'running', progress: { phase: 'scan', unit: 'addresses', done: 64, total: 256 } });
  assert.deepEqual([whereOf(scan, PROJEKT).startsWith('Linie 1.1, '), stepText(scan), fractionOf(scan)], [true, '64 von 256 Adressen', 0.25]);
  const senden = eintrag(2, { action: 'telegrammSenden', target: { group: '1/0/1', name: 'Flur' }, result: { sent: true, confirmed: true, value: 'On' } });
  assert.ok(whereOf(senden, PROJEKT).startsWith('1/0/1 Flur, '));
  assert.deepEqual([doneText(senden), titleOf(senden)], ['Telegramm gesendet', 'Telegramm gesendet']);
  assert.equal(titleOf(eintrag(3, { action: 'geraetNeustarten', result: { restarted: null, alive: null } })), 'Neustart');
  assert.match(resultText({ ...senden, state: 'failed', result: { sent: null, confirmed: false, value: 'On' } }), /unbekannt/);
});

test('Mehrere Geräte in einem Auftrag: erst das laufende Gerät, am Ende der ganze Auftrag', () => {
  const MANY = 'geraeteProgrammierenStarten';
  const s = mit([]);
  const auftrag = eintrag(1, { action: MANY, state: 'running', target: { group: '1.1.1 +1' }, progress: { phase: 'write', unit: 'devices', done: 1, total: 2 } });
  const geraet = amGeraet(2, 'programmierenStarten', { state: 'running', parent: 1, place: { n: 2, total: 2 } });
  s.merge({ seq: 2, entries: [auftrag, geraet] });
  assert.equal(s.current().entry.id, 2);
  assert.deepEqual([titleOf(geraet), titleOf(auftrag), stepText(auftrag)], ['Schreibt ins Gerät (2 von 2)', 'Programmiert mehrere Geräte', '1 von 2 Geräten']);
  const rows = [{ label: '1.1.1', field: 'finished', before: null, after: 'Aktor' }, { label: '1.1.2', field: 'unloaded', before: null, after: 'Dimmer' }, { label: '1.1.3', field: 'notStarted', before: null, after: 'Taster' }];
  const ende = { ...auftrag, rev: 2, state: 'failed', code: 'nichtVermerkt', progress: null, result: { devices: 3, finished: 1, notStarted: 1, written: true, rows } };
  s.merge({ seq: 3, entries: [{ ...geraet, rev: 2, state: 'done', result: { written: true, mode: 'full' } }, ende] });
  assert.equal(s.current().entry.id, 1, 'nicht das letzte Gerät');
  s.merge({ seq: 4, entries: [amGeraet(3, 'geraetAuslesen')] });
  assert.equal(s.current().entry.id, 3, 'was danach fertig wird, geht vor');
  assert.deepEqual([tableType(ende), rows.map((r) => LINK_STATES[r.field])], ['devices', ['fertig', 'entladen', 'nicht begonnen']]);
  assert.match(resultText(ende), /1 von 3 Geräten sind fertig\. 1 Gerät wurde nicht begonnen\. Achtung/);
  assert.match(titleOf(ende), /fehlgeschlagen/);
  const aktuell = { ...ende, state: 'done', code: null, result: { devices: 1, finished: 1, notStarted: 0, written: false, rows: rows.slice(0, 1) } };
  assert.notEqual(doneText(aktuell), doneText({ ...aktuell, result: { ...aktuell.result, written: true } }), 'nichts geschrieben heißt nicht „programmiert“');
  assert.match(resultText(aktuell), /Nichts geschrieben, es war schon aktuell/);
  assert.match(resultText({ ...ende, result: { ...ende.result, rows: [{ ...rows[1], field: 'uncertain' }] } }), /Ob das Gerät noch arbeitet, ist unbekannt/);
  const vor = (upToDate) => resultText(eintrag(9, { action: 'geraeteProgrammierenVorbereiten', kind: 'read', state: 'done', result: { upToDate } }));
  assert.deepEqual([vor(true), vor(false)], ['Laut Projekt ist nichts zu schreiben.', 'Noch ist nichts geschrieben.']);
  assert.equal(fractionOf(auftrag), null, 'Prozent nur bei gemessenen Bytes und Adressen');
  assert.deepEqual(tickerLines({ old: auftrag, entry: ende }).slice(0, 3).map((l) => l.text), ['→ 1.1.1', '· 1.1.2', '· 1.1.3']);
});

test('Anordnung: jedes Gerät hat seinen Platz, nichts überlappt, auch mit 80 Geräten und im kleinen Fenster', () => {
  for (const [width, height] of [[1100, 690], [1380, 830], [740, 480], [1900, 1000]]) for (const [n, linien] of [[1, 1], [12, 2], [80, 5], [80, 12], [250, 9]]) {
    const wo = `${n} Geräte, ${linien} Linien, ${width}×${height}`;
    const l = layoutStage({ width, height, projects: [{ id: 'p', devices: geraete(n, linien) }, { id: 'q', devices: [] }] });
    assert.deepEqual([l.tiles.length, l.hubs.length, l.pills.length], [n, linien, 2], wo);
    const kasten = [...l.tiles, ...l.pills, { x: l.center.x - l.center.r, y: l.center.y - l.center.r, w: 2 * l.center.r, h: 2 * l.center.r }];
    for (const [i, a] of kasten.entries()) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= l.width && a.y + a.h <= l.height, `${wo}: ${i} liegt außerhalb`);
      for (const b of kasten.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${wo}: ${i} überlappt`);
    }
  }
  const passt = layoutStage({ width: 1100, height: 690, projects: [{ id: 'p', devices: geraete(80, 5) }] });
  assert.equal(passt.height, 690, '80 Geräte passen ohne Rollen');
  assert.equal(layoutStage({ width: 1380, height: 900, projects: [{ id: 'p', devices: geraete(80, 5) }] }).mode, 'tile', 'auf großer Fläche mit Namen');
  assert.equal(layoutStage({ width: 900, height: 600, projects: [] }).hubs.length, 0);
});

test('Jede Aktion und jeder Ablehnungsgrund des Servers hat eigene Worte', () => {
  const quelle = (f) => fs.readFileSync(`src/editor/server/${f}`, 'utf8');
  const aktionen = [...quelle('claude/live.js').match(/const KINDS = \{[\s\S]*?\n\};/)[0].matchAll(/'([a-zA-Z]+)'/g)].map((m) => m[1]);
  assert.ok(aktionen.length > 20);
  aktionen.push(...TWO_STEPS.map((a) => `${a}Vorbereiten`));
  for (const action of aktionen) for (const state of ['running', 'done']) assert.notEqual(titleOf(eintrag(1, { action, state })), 'Unbekannte Anfrage', action);
  const dateien = ['routes/claude.js', ...fs.readdirSync('src/editor/server/claude').map((f) => `claude/${f}`)].filter((f) => !f.endsWith('memory-diff.js'));
  const codes = new Set(dateien.flatMap((f) => {
    const s = quelle(f);
    return [...[...s.matchAll(/(?:refuse|\bno)\(.*?'([a-z][a-zA-Z]+)'\)/g)].map((m) => m[1]), ...[...s.matchAll(/code: '([a-zA-Z]+)'/g)].map((m) => m[1]), ...[...(s.match(/const FAILED = \{[\s\S]*?\n\};/)?.[0] ?? '').matchAll(/(?:^|\s)([a-zA-Z]+): '/g)].map((m) => m[1])];
  }));
  assert.ok(codes.size > 35, `${codes.size}`);
  assert.deepEqual([...codes].filter((c) => !Object.hasOwn(CODES, c)), []);
  assert.ok(Object.hasOwn(CODES, 'deviceBusy')); // kommt aus projects-guard.js
  assert.equal(reasonOf(eintrag(1, { state: 'failed', code: 'neuerCode' })), 'Grund: neuerCode');
});

test('Alle Texte des Tabs gibt es auf Englisch', () => {
  const en = createI18n('en');
  const texte = new Set();
  for (const f of fs.readdirSync('src/editor/ui/mcp')) {
    const s = fs.readFileSync(`src/editor/ui/mcp/${f}`, 'utf8');
    for (const m of s.matchAll(/\b(?:N_|t)\('([^']*)'/g)) texte.add(m[1]);
    for (const m of s.matchAll(/\btn\([^']*'([^']*)', '([^']*)'/g)) { texte.add(m[1]); texte.add(m[2]); }
  }
  assert.ok(texte.size > 200);
  assert.deepEqual([...texte].filter((x) => !en.has(x)), []);
});

test('Gesperrtes Projekt: kein Name, keine Laufschrift, keine Einzelheiten', () => {
  const zu = { ...PROJEKT, name: null, locked: true, devices: [] };
  const e = eintrag(1, { action: 'parameterSetzen', hidden: true });
  assert.equal(whereOf(e, PROJEKT), 'Gesperrtes Projekt', 'auch bevor der neue Stand da ist');
  assert.equal(whereOf(eintrag(2), zu), 'Gesperrtes Projekt');
  assert.deepEqual(tickerLines({ old: null, entry: e }), []);
  assert.equal(resultText(e), 'Zu einem gesperrten Projekt zeigt der Tab keine Einzelheiten.');
});

test('Wird ein Projekt gesperrt, sind Name und Geräte sofort weg, nicht erst mit dem neuen Stand', () => {
  const s = mit([eintrag(1)]);
  s.merge({ seq: 2, entries: [eintrag(1, { rev: 2, hidden: true })], stale: true });
  assert.deepEqual([s.project('p').name, s.project('p').locked, s.project('p').devices], [null, true, []]);
});

test('Laufschrift, Farbe und Ergebnis folgen dem Eintrag', () => {
  const l = amGeraet(1, 'programmierenStarten', { state: 'running', progress: { phase: 'check' } });
  const zeilen = (old, entry) => tickerLines({ old, entry }).map((z) => z.text);
  assert.deepEqual(zeilen(null, l), ['Schreibt ins Gerät']);
  const w = { ...l, progress: { phase: 'write', step: 1, steps: 9 } };
  assert.deepEqual(zeilen(l, w), ['schreibt ins Gerät']);
  assert.deepEqual(zeilen(w, { ...w, progress: { phase: 'write', step: 2, steps: 9 } }), ['› Schritt 2 von 9']);
  assert.deepEqual(zeilen(w, w), []);
  assert.deepEqual(zeilen(null, vergleich(2)).slice(0, 1), ['≠ Zeit']);
  assert.equal(toneOf(l), 'write');
  assert.equal(toneOf({ ...l, state: 'refused' }), 'bad');
  assert.equal(doneText(schreiben(3)), 'Gerät beschrieben');
  assert.equal(doneText(schreiben(3, { result: { written: false, upToDate: true } })), 'Gerät war schon aktuell');
  assert.equal(doneText(schreiben(3, { state: 'refused' })), 'wollte ins Gerät schreiben');
});

test('Projekte im Tab: offene und solche, in denen etwas geschah, gelöschte nicht', () => {
  const s = mit([eintrag(1, { project: 'weg' }), eintrag(2, { project: 'zu' })], [PROJEKT, { ...PROJEKT, id: 'zu', open: false }, { ...PROJEKT, id: 'still', open: false }]);
  assert.deepEqual(shownProjects(s).map((p) => [p.id, p.name]), [['p', 'Haus'], ['zu', 'Haus']]);
  assert.equal(s.list().length, 2, 'das Protokoll behält die Einträge des gelöschten Projekts');
  assert.match(whereOf(s.entry(1), s.project('weg')), /Nicht mehr vorhandenes Projekt/);
  assert.equal(whereOf(eintrag(1, { project: 'weg', hidden: true }), null), 'Nicht mehr vorhandenes Projekt', 'beim Löschen werden seine Einträge verdeckt, gesperrt ist es nicht');
});

test('Ein gelöschtes Projekt bleibt nicht gewählt, auch nicht über eines seiner Geräte', () => {
  const auf = (project, device = 'd') => ({ project, device });
  const s = mit([eintrag(1, { project: 'weg' })], [PROJEKT, { ...PROJEKT, id: 'zu', name: null, locked: true, open: false, devices: [] }]);
  assert.deepEqual(keepSelection(s, { project: 'weg', focus: null }), { project: null, focus: null });
  assert.deepEqual(keepSelection(s, { project: 'weg', focus: auf('weg') }), { project: null, focus: null });
  assert.deepEqual(keepSelection(s, { project: null, focus: auf('weg') }), { project: null, focus: null });
  assert.deepEqual(keepSelection(s, { project: 'p', focus: auf('weg') }), { project: 'p', focus: null });
  for (const wahl of [{ project: null, focus: null }, { project: 'p', focus: auf('p') }, { project: null, focus: auf('p') }, { project: 'zu', focus: auf('zu') }]) assert.equal(keepSelection(s, wahl), null, JSON.stringify(wahl));
  s.load({ on: false, entries: [], projects: [] });
  assert.equal(keepSelection(s, { project: 'p', focus: null }), null, 'ausgeschaltet kennt der Tab keine Projekte, das heißt nicht gelöscht');
});

test('Offener Reiter, aber gesperrt: Der Tab nennt das Projekt, statt zum Öffnen aufzufordern', () => {
  const s = mit([], [PROJEKT, { ...PROJEKT, id: 'zu', name: null, locked: true, open: false, devices: [] }]);
  const reiter = [{ id: 'p', name: 'Haus' }, { id: 'zu', name: 'Garage' }];
  assert.deepEqual([lockedTab(s, reiter)?.name, lockedTab(s, reiter, 'p'), lockedTab(s, [reiter[0]])], ['Garage', null, null]);
});

test('Adressen des Tabs, und seine Farben stoßen nicht mit den Kacheln der App zusammen', () => {
  assert.deepEqual(parseViewHash('#/mcp'), { view: 'mcp', key: null });
  assert.deepEqual(parseViewHash(viewHash('mcp', '-', 'p~d')), { view: 'mcp', key: '-', param: 'p~d' });
  assert.equal(parseViewHash('#/settings/claude/x'), null);
  // `data-tone` gehört den Auswahlfeldern; im dunklen Design nähme deren Regel der Statuszeile die Farbe
  for (const f of ['src/shared/design/components/mcp.css', ...fs.readdirSync('src/editor/ui/mcp').map((x) => `src/editor/ui/mcp/${x}`)]) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /data-tone|dataset\.tone/, f);
});
