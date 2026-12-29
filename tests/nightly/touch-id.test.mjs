import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { attachTouchId, createHelper, createTouchId, fromEditor, unlockVia } from '../../src/suite/desktop/touch-id.mjs';
import { exposeTouchId, TOUCH_ID_CHANNEL } from '../../src/shared/desktop-kit/touch-id-bridge.mjs';
import { askOnReturn, noteSelfLocked, touchIdFor, touchIdForChange } from '../../src/shared/ui/touch-id.js';
import { APP_NAME } from '../../src/suite/desktop/launch.mjs';
import { createI18n } from '../../src/shared/core/i18n.js';

const PRJ = 'projekt-1';
const PASSWORT = ' ge heim äöü"\n';
const HAUS = { name: 'Haus', lang: 'de' };
let t;
beforeEach(() => { t = fs.mkdtempSync(path.join(os.tmpdir(), 'touch-id-test-')); });
afterEach(() => { fs.rmSync(t, { recursive: true, force: true }); delete globalThis.openknxTouchId; });

// Ersatz für den Helfer: „verschlüsselt“ mit base64, endet mit der Zahl aus der Datei `code` und schreibt mit, was er bekommt
function ersatz() {
  const f = path.join(t, 'helfer');
  fs.writeFileSync(f, `#!${process.execPath}
const fs = require('node:fs'); const cmd = process.argv[2];
const code = (() => { try { return fs.readFileSync(${JSON.stringify(path.join(t, 'code'))}, 'utf8'); } catch { return ''; } })();
if (cmd === 'available') process.exit(code === '11' ? 11 : 0);
const e = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.appendFileSync(${JSON.stringify(path.join(t, 'eingaben'))}, JSON.stringify({ cmd, args: process.argv.slice(3), ...e }) + '\\n');
if (code === 'haengt') { setInterval(() => {}, 1000); return; }
if (code) process.exit(Number(code));
if (cmd === 'seal') process.stdout.write(JSON.stringify({ key: 'k', enc: 'e', box: Buffer.from(e.password).toString('base64') }));
else process.stdout.write(Buffer.from(e.entry.box, 'base64'));
`, { mode: 0o700 });
  return f;
}
const code = (c) => fs.writeFileSync(path.join(t, 'code'), String(c));
const eingaben = () => fs.readFileSync(path.join(t, 'eingaben'), 'utf8').trim().split('\n').map((z) => JSON.parse(z));
function aufbau({ antwort = { state: 'ok' }, helfer = ersatz() } = {}) {
  const file = path.join(t, 'suite', 'desktop', 'touch-id.json');
  const entsperrt = [];
  const log = [];
  const helper = createHelper(helfer, (z) => log.push(z));
  const touchId = createTouchId({ helper, file, unlockProject: async (prj, passwort) => { entsperrt.push([prj, passwort]); return antwort; } });
  return { file, entsperrt, log, helper, touchId };
}

test('merken, mit dem Finger entsperren, vergessen', async () => {
  const { touchId, file, entsperrt } = aufbau();
  assert.deepEqual(await touchId.state(PRJ), { available: true, stored: false });
  assert.equal(await touchId.remember(PRJ, PASSWORT), true);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!fs.readFileSync(file, 'utf8').includes('heim'));
  assert.deepEqual(await touchId.state(PRJ), { available: true, stored: true });
  assert.deepEqual(await touchId.unlock(PRJ, HAUS), { state: 'ok' });
  assert.deepEqual(entsperrt, [[PRJ, PASSWORT]]);
  const { args, reason, cancel, project } = eingaben().at(-1);
  assert.deepEqual({ args, reason, cancel, project }, { args: [], reason: 'das Projekt „Haus“ zu öffnen', cancel: 'Passwort eingeben', project: PRJ });
  await touchId.unlock(PRJ, { name: 'Haus', lang: 'en' });
  assert.equal(eingaben().at(-1).reason, 'open the project "Haus"');
  assert.equal(await touchId.remember(PRJ, null), true);
  assert.equal((await touchId.state(PRJ)).stored, false);
});

test('nur ein falsches Passwort löscht den Eintrag', async () => {
  const { touchId, log } = aufbau();
  await touchId.remember(PRJ, PASSWORT);
  code(10); assert.deepEqual(await touchId.unlock(PRJ, HAUS), { state: 'cancelled' });
  code(11); assert.deepEqual(await touchId.unlock(PRJ, HAUS), { state: 'unavailable' });
  assert.deepEqual(await touchId.state(PRJ), { available: false, stored: true });
  code(1); assert.deepEqual(await touchId.unlock(PRJ, HAUS), { state: 'unavailable' }); // unbekannter Fehler im Helfer
  assert.equal((await touchId.state(PRJ)).stored, true); assert.deepEqual(log, ['Touch ID: open endet mit 1 ']);
  code(12); assert.deepEqual(await touchId.unlock(PRJ, HAUS), { state: 'invalid' }); // der Chip schließt nicht mehr auf
  code(''); assert.deepEqual(await touchId.unlock(PRJ, HAUS), { state: 'ok' }); // war nur vorübergehend
  const falsch = aufbau({ antwort: { state: 'invalid' } });
  await falsch.touchId.remember(PRJ, 'alt');
  assert.deepEqual(await falsch.touchId.unlock(PRJ, HAUS), { state: 'invalid' });
  assert.equal((await falsch.touchId.state(PRJ)).stored, false);
});

test('scheitert das Merken, bleibt der bisherige Eintrag', async () => {
  const { touchId, log, entsperrt } = aufbau();
  await touchId.remember(PRJ, 'alt');
  code(1);
  assert.equal(await touchId.remember(PRJ, 'neues-passwort'), false);
  assert.ok(log.length === 1 && !log[0].includes('neues-passwort'));
  code(''); await touchId.unlock(PRJ, HAUS);
  assert.deepEqual(entsperrt, [[PRJ, 'alt']]);
});

test('nur ein Fenster zugleich, und beim Beenden der App geht es zu', async () => {
  const { touchId, helper } = aufbau();
  await touchId.remember(PRJ, PASSWORT);
  code('haengt');
  const erstes = touchId.unlock(PRJ, HAUS);
  assert.deepEqual(await touchId.unlock(PRJ, HAUS), { state: 'cancelled' });
  while (!eingaben().some((e) => e.cmd === 'open')) await new Promise((r) => { setTimeout(r, 20); });
  helper.stop();
  assert.deepEqual(await erstes, { state: 'cancelled' });
  code('');
  assert.deepEqual(await touchId.state(PRJ), { available: true, stored: true });
});

test('ohne Helfer (offizieller Bau) bleibt es beim Passwort', async () => {
  const { touchId } = aufbau({ helfer: path.join(t, 'fehlt') });
  assert.deepEqual(await touchId.state(PRJ), { available: false, stored: false });
  assert.equal(await touchId.remember(PRJ, PASSWORT), false);
});

test('Entsperren über den eigenen Server: Anmeldung, Sprache und Fehler wie im Fenster', async () => {
  const anfragen = [];
  let antwort = [200, {}];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (b) => { body += b; }); req.on('end', () => { anfragen.push({ url: req.url, h: req.headers, body: JSON.parse(body) }); res.writeHead(antwort[0], { 'Content-Type': 'application/json' }); res.end(JSON.stringify(antwort[1])); });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const unlock = unlockVia({ origin, password: 'süß' });
    assert.deepEqual(await unlock(PRJ, PASSWORT, 'en'), { state: 'ok' });
    assert.equal(anfragen[0].url, `/editor/api/projects/${PRJ}/unlock`);
    assert.deepEqual(anfragen[0].body, { password: PASSWORT });
    assert.equal(anfragen[0].h.authorization, `Bearer ${encodeURIComponent('süß')}`);
    assert.equal(anfragen[0].h['x-openknx-lang'], 'en');
    antwort = [400, { code: 'wrongPassword', error: 'Falsch' }]; assert.deepEqual(await unlock(PRJ, 'x'), { state: 'invalid' });
    antwort = [429, { code: 'throttle', error: 'Warten' }]; assert.deepEqual(await unlock(PRJ, 'x'), { state: 'cancelled', error: 'Warten' });
    antwort = [409, { code: 'vault', error: 'Unlesbar' }]; assert.deepEqual(await unlock(PRJ, 'x'), { state: 'failed', error: 'Unlesbar' });
    await unlockVia({ origin, password: '' })(PRJ, 'x', 'quatsch\n');
    assert.equal(anfragen.at(-1).h.authorization, undefined);
    assert.equal(anfragen.at(-1).h['x-openknx-lang'], 'de');
  } finally { server.closeAllConnections(); server.close(); }
});

test('nur die Hauptseite des Editors darf fragen', () => {
  const ok = fromEditor('http://127.0.0.1:6570');
  const e = (url, parent = null) => ({ senderFrame: { url, parent } });
  assert.equal(ok(e('http://127.0.0.1:6570/editor/#/prj/x')), true);
  assert.equal(ok(e('http://127.0.0.1:6570/editor/', {})), false); // eingebetteter Rahmen
  assert.equal(ok(e('http://127.0.0.1:6570/devices/')), false);
  assert.equal(ok(e('http://127.0.0.1:6570/')), false);
  assert.equal(ok(e('http://127.0.0.1:6569/editor/')), false);
  assert.equal(ok(e('http://127.0.0.1:6570/editor/api/projects/x/icon')), false); // Inhalte aus Projekten
  assert.equal(ok({ senderFrame: null }), false);
});

test('Anschluss an Electron: fremde Rufe prallen ab, und mit dem Editor geht das Fenster von macOS zu', async () => {
  const inhalt = path.join(t, 'Contents');
  fs.mkdirSync(path.join(inhalt, 'Helpers'), { recursive: true });
  fs.renameSync(ersatz(), path.join(inhalt, 'Helpers', APP_NAME));
  const system = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...system, value: 'darwin' });
  process.resourcesPath = path.join(inhalt, 'Resources');
  try {
    let ruf = null;
    const sender = new EventEmitter();
    const von = (url) => ({ sender, senderFrame: { url, parent: null } });
    attachTouchId({ app: new EventEmitter(), ipcMain: { handle: (kanal, fn) => { assert.equal(kanal, TOUCH_ID_CHANNEL); ruf = fn; } }, dir: t, origin: 'http://127.0.0.1:1', password: 'x', log: () => {} });
    const editor = von('http://127.0.0.1:1/editor/#/prj');
    for (const [e, aktion, id] of [[editor, 'constructor', PRJ], [editor, '__proto__', PRJ], [editor, 'state', '../x'], [editor, 'state', null], [von('http://127.0.0.1:1/devices/'), 'state', PRJ]]) await assert.rejects(ruf(e, aktion, id), /nicht erlaubt/);
    assert.equal(await ruf(editor, 'remember', PRJ, PASSWORT), true);
    code('haengt');
    const fenster = ruf(editor, 'unlock', PRJ, HAUS);
    while (!eingaben().some((x) => x.cmd === 'open')) await new Promise((r) => { setTimeout(r, 20); });
    sender.emit('destroyed');
    assert.deepEqual(await fenster, { state: 'cancelled' });
    assert.equal(sender.listenerCount('destroyed'), 0);
  } finally { Object.defineProperty(process, 'platform', system); delete process.resourcesPath; }
});

test('die Brücke gibt es nur auf dem Mac und sie reicht nur durch', async () => {
  let da = null;
  const electron = { contextBridge: { exposeInMainWorld: (name, api) => { da = { name, api }; } }, ipcRenderer: { invoke: async (...a) => a } };
  exposeTouchId(electron, 'linux'); assert.equal(da, null);
  exposeTouchId(electron, 'darwin'); assert.equal(da.name, 'openknxTouchId');
  assert.deepEqual(await da.api.unlock(PRJ, HAUS), [TOUCH_ID_CHANNEL, 'unlock', PRJ, HAUS]);
});

// Oberfläche: Was fragt der Dialog, und was wird danach gemerkt?
function seite({ available = true, stored = true, antworten = [], merkt = true } = {}) {
  const rufe = [];
  globalThis.openknxTouchId = {
    state: async () => ({ available, stored }),
    unlock: async (_prj, wer) => { assert.deepEqual(wer, HAUS); rufe.push('finger'); const a = antworten.shift() ?? { state: 'ok' }; if (a instanceof Error) throw a; return a; },
    remember: async (_prj, passwort) => { rufe.push(passwort === null ? 'vergessen' : `merken ${passwort}`); if (merkt instanceof Error) throw merkt; return merkt; },
  };
  return rufe;
}
// Statt des Nutzers: Jeder Dialog bekommt die nächste Eingabe, danach wird abgebrochen
function nutzer(...eingabe) {
  const dialoge = [];
  return { dialoge, askForm: async (opts) => { dialoge.push(opts); return eingabe.shift() ?? null; } };
}
const offen = { focused: () => true, page: new EventTarget() };
const prj = { id: PRJ, name: 'Haus' };
const dialog = { fields: [{ key: 'password' }], note: 'wie bisher', error: '' };

test('eingerichtet: Der Finger öffnet ohne Dialog, nach einem Abbruch hilft der Knopf', async () => {
  let rufe = seite();
  let { dialoge, askForm } = nutzer();
  assert.equal(await (await touchIdFor(prj, offen)).ask(askForm, dialog), true);
  assert.deepEqual([rufe, dialoge], [['finger'], []]);

  rufe = seite({ antworten: [{ state: 'cancelled' }] });
  ({ dialoge, askForm } = nutzer({ password: '', touchId: true, extra: true }));
  assert.equal(await (await touchIdFor(prj, offen)).ask(askForm, dialog), true);
  assert.deepEqual([rufe, dialoge.length], [['finger', 'finger'], 1]);
  assert.match(dialoge[0].note({ touchId: true }), /Fingerabdruck/); assert.equal(dialoge[0].note({ touchId: false }), 'wie bisher');
});

test('jeder Fehlschlag endet beim Passwortdialog, nie in einer Sackgasse', async () => {
  for (const [antwort, meldung, haken, knopf] of [
    [{ state: 'cancelled' }, /^$/, true, 'Touch ID verwenden'],
    [{ state: 'cancelled', error: 'Warten' }, /Warten/, true, 'Touch ID verwenden'],
    [{ state: 'failed', error: 'Unlesbar' }, /Unlesbar/, true, 'Touch ID verwenden'],
    [{ state: 'invalid' }, /neu eingerichtet/, true, ''],
    [{ state: 'unavailable' }, /nicht nutzbar/, undefined, undefined],
    [new Error('kaputt'), /nicht nutzbar/, undefined, undefined],
  ]) {
    const rufe = seite({ antworten: [antwort] });
    const getippt = { password: 'a' };
    const { dialoge, askForm } = nutzer(getippt);
    assert.equal(await (await touchIdFor(prj, offen)).ask(askForm, dialog), getippt);
    assert.deepEqual([rufe, dialoge.length], [['finger'], 1]);
    assert.match(dialoge[0].error, meldung);
    assert.deepEqual([dialoge[0].fields[1]?.value, dialoge[0].extraLabel], [haken, knopf]);
  }
});

// Der Dialog, bis er selbst auf den Knopf drückt oder der Test ihn abbricht
function wartend() {
  const dialoge = [];
  let abbrechen;
  return { dialoge, abbrechen: () => abbrechen(null), askForm: (opts) => new Promise((zu) => {
    dialoge.push(opts); abbrechen = zu; opts.extraWhen?.then(() => zu({ password: '', touchId: true, extra: true }));
  }) };
}
const regung = (type, mehr = {}) => Object.assign(new Event(type), mehr);
const kurz = () => new Promise((r) => { setImmediate(r); });

test('niemand da: Bis zur Rückkehr steht dort nur die Sperre ohne Passwortfeld, dann kommt der Finger', async () => {
  for (const [grund, zurueck] of [['hintergrund', regung('focus')], ['gesperrt', regung('focus')], ['gesperrt', regung('pointermove', { movementX: 1 })], ['gesperrt', regung('keydown', { key: 'a' })]]) {
    const rufe = seite();
    const page = new EventTarget();
    let vorn = grund === 'gesperrt';
    const wo = { page, focused: () => vorn };
    if (grund === 'gesperrt') noteSelfLocked(PRJ, 'nach 15 Minuten', wo);
    const { dialoge, askForm } = wartend();
    const ergebnis = (await touchIdFor(prj, wo)).ask(askForm, dialog);
    if (!vorn) page.dispatchEvent(regung('pointermove', { movementX: 1 })); // Maus über dem Fenster im Hintergrund
    const feld = Object.defineProperty(regung('focus'), 'target', { value: {} }); // der Dialog setzt den Cursor ins Passwortfeld
    for (const e of [feld, regung('pointermove', { movementX: 0, movementY: 0 }), regung('keydown', { key: 'Escape' }), regung('keydown', { key: 'Meta', metaKey: true })]) page.dispatchEvent(e);
    await kurz();
    assert.deepEqual([rufe, dialoge.length, dialoge[0].fields, dialoge[0].note], [[], 1, [], grund === 'gesperrt' ? 'nach 15 Minuten' : ''], grund);
    vorn = true;
    page.dispatchEvent(zurueck);
    assert.equal(await ergebnis, true);
    assert.deepEqual([rufe, dialoge.length], [['finger'], 1]);
    assert.equal(await (await touchIdFor(prj, wo)).ask(nutzer().askForm, dialog), true); // danach wieder ohne Dialog
  }
});

test('von selbst nur einmal: Nach einem Abbruch bleibt der Dialog stehen', async () => {
  const rufe = seite({ antworten: [{ state: 'cancelled' }] });
  const page = new EventTarget();
  const wo = { page, focused: () => true };
  noteSelfLocked(PRJ, '', wo);
  const { dialoge, askForm, abbrechen } = wartend();
  const ergebnis = (await touchIdFor(prj, wo)).ask(askForm, dialog);
  page.dispatchEvent(regung('focus'));
  await kurz();
  for (let i = 0; i < 3; i++) page.dispatchEvent(regung('focus'));
  await kurz();
  assert.deepEqual([rufe, dialoge.length, dialoge[1].extraWhen, dialoge[1].fields[0].key], [['finger'], 2, undefined, 'password']);
  abbrechen();
  assert.equal(await ergebnis, null);

  // Zugeklappt gesperrt: Der Sensor fehlt erst und ist nach dem Aufklappen wieder da, oder auch nicht
  for (const wiederDa of [true, false]) {
    const zugeklappt = seite({ available: false });
    noteSelfLocked(PRJ, '', wo);
    const w = wartend();
    const danach = (await touchIdFor(prj, wo)).ask(w.askForm, dialog);
    if (wiederDa) globalThis.openknxTouchId.state = async () => ({ available: true, stored: true });
    page.dispatchEvent(regung('focus'));
    await kurz();
    if (!wiederDa) w.abbrechen();
    assert.deepEqual([await danach, zugeklappt, w.dialoge.length], wiederDa ? [true, ['finger'], 1] : [null, [], 2]);
  }

  const ohne = seite({ stored: false }); // noch nicht eingerichtet: nichts kommt von selbst
  const { dialoge: d, askForm: frage } = nutzer();
  assert.equal(await (await touchIdFor(prj, { page, focused: () => false })).ask(frage, dialog), null);
  assert.deepEqual([ohne, d[0].extraWhen], [[], undefined]);
});

test('Sperre im Dialog: abgebrochen kommt kein Finger mehr nach, und die Eingabetaste zeigt nicht beides zugleich', async () => {
  let rufe = seite();
  const page = new EventTarget();
  const wo = { page, focused: () => true };
  noteSelfLocked(PRJ, '', wo);
  const w = wartend();
  const ergebnis = (await touchIdFor(prj, wo)).ask(w.askForm, dialog);
  w.abbrechen();
  assert.equal(await ergebnis, null);
  page.dispatchEvent(regung('focus'));
  await kurz();
  assert.deepEqual(rufe, []);

  rufe = seite();
  noteSelfLocked(PRJ, '', wo);
  const dialoge = [];
  const taste = async (opts) => { dialoge.push(opts); page.dispatchEvent(regung('keydown', { key: 'Enter' })); return {}; };
  assert.equal(await (await touchIdFor(prj, wo)).ask(taste, dialog), true);
  assert.deepEqual([rufe, dialoge.length], [['finger'], 1]);
});

test('beim Sperren lag etwas anderes vorn: Bei der Rückkehr wird einmal gefragt, nach dem zuletzt gezeigten Projekt', async () => {
  for (const [lage, soll] of [[{}, ['b']], [{ stored: false }, []], [{ available: false }, []]]) {
    seite(lage);
    const page = new EventTarget();
    const wo = { page, focused: () => true };
    const gefragt = [];
    for (const id of ['a', 'b']) askOnReturn(id, { preferred: () => 'b', ask: (x) => gefragt.push(x) }, wo);
    await kurz();
    assert.deepEqual(gefragt, []);
    for (let i = 0; i < 2; i++) page.dispatchEvent(regung('pointermove', { movementX: 1 }));
    await kurz();
    assert.deepEqual(gefragt, soll);
  }
  // Das Fenster war verdeckt und merkt es erst bei der Rückkehr: gleich fragen, aber nicht im Hintergrund
  for (const vorn of [true, false]) {
    seite();
    const gefragt = [];
    const wo = { page: new EventTarget(), focused: () => vorn };
    noteSelfLocked('b', '', wo); // hat es schon verdeckt gemerkt
    const ask = async (id) => { gefragt.push(id, await (await touchIdFor({ ...prj, id }, wo)).ask(nutzer().askForm, dialog)); };
    for (const id of ['a', 'b']) askOnReturn(id, { preferred: () => 'b', ask, here: true }, wo);
    await kurz();
    assert.deepEqual(gefragt, vorn ? ['b', true] : []);
  }
});

test('Häkchen: an merkt, aus vergisst, ohne Häkchen im Dialog bleibt alles', async () => {
  let rufe = seite({ stored: false });
  let touch = await touchIdFor(prj, offen);
  let { dialoge, askForm } = nutzer({ password: 'vertippt', touchId: true }, { password: 'a', touchId: true });
  await touch.ask(askForm, dialog);
  await touch.settle(await touch.ask(askForm, { ...dialog, error: 'Falsch' }));
  assert.deepEqual(dialoge.map((d) => [d.fields[1].value, d.extraLabel, d.error]), [[false, '', ''], [true, '', 'Falsch']]); // übersteht den Tippfehler
  assert.deepEqual(rufe, ['merken a']);

  rufe = seite({ antworten: [{ state: 'cancelled' }] });
  touch = await touchIdFor(prj, offen);
  await touch.settle({ password: 'a', touchId: false });
  assert.equal(await touch.ask(nutzer({ password: '', touchId: false, extra: true }).askForm, dialog), true);
  assert.deepEqual(rufe, ['vergessen', 'finger', 'finger', 'vergessen']);

  for (const [touchId, soll] of [[true, 'merken a'], [false, 'vergessen']]) { // der Chip schließt nicht mehr auf
    rufe = seite({ antworten: [{ state: 'invalid' }] });
    touch = await touchIdFor(prj, offen);
    await touch.settle(await touch.ask(nutzer({ password: 'a', touchId }).askForm, dialog));
    assert.deepEqual(rufe, ['finger', soll]);
  }

  rufe = seite({ available: false });
  touch = await touchIdFor(prj, offen);
  ({ dialoge, askForm } = nutzer({ password: 'a' }));
  assert.equal(await touch.settle(await touch.ask(askForm, dialog)), true);
  assert.deepEqual([rufe, dialoge], [[], [dialog]]);
});

test('Passwort geändert: Der Eintrag zieht mit oder wird vergessen, und der Hinweis verspricht nur, was geht', async () => {
  for (const [lage, modus, hinweis, soll] of [
    [{}, 'change', true, ['merken neu']], [{ available: false }, 'change', false, ['vergessen']],
    [{}, 'remove', false, ['vergessen']], [{}, 'set', false, ['vergessen']], [{ stored: false }, 'change', false, []],
  ]) {
    const rufe = seite(lage);
    const touch = await touchIdForChange(PRJ, modus);
    assert.equal(/Touch ID gilt danach/.test(touch.note ?? ''), hinweis);
    assert.equal(await touch.settle('neu'), true); assert.deepEqual(rufe, soll);
  }
  const rufe = seite({ merkt: false });
  assert.equal(await (await touchIdForChange(PRJ, 'change')).settle('neu'), false);
  assert.deepEqual(rufe, ['merken neu', 'vergessen']); // das alte Passwort bleibt nicht stehen
});

test('ein Fehler beim Merken wirft nie, und ohne Brücke ist alles wie bisher', async () => {
  for (const merkt of [false, new Error('kaputt')]) {
    seite({ merkt });
    assert.equal(await (await touchIdFor(prj, offen)).settle({ password: 'a', touchId: true }), false);
  }
  delete globalThis.openknxTouchId;
  const { dialoge, askForm } = nutzer({ password: 'a' });
  const touch = await touchIdFor(prj, offen);
  assert.equal(await touch.settle(await touch.ask(askForm, dialog)), true); assert.deepEqual(dialoge, [dialog]);
});

// Nach einem Merge von OpenKNX: Fehlt einer dieser Anschlüsse, ginge Touch ID sonst still verloren.
test('die Anschlüsse in den Dateien von OpenKNX sind noch da', () => {
  for (const [datei, ...stellen] of [
    ['suite/desktop/main.js', 'attachTouchId({'], ['shared/desktop-kit/theme-preload.mjs', 'exposeTouchId({'], ['shared/ui/form-dialog.js', "extraBtn?.addEventListener('click', extra);", 'extraWhen?.then(extra);', 'choiceButtons?.[0] ?? ok;'],
    ['shared/ui/project-open.js', 'if (!here && isLoaded(id)) { noteSelfLocked(id, why); askIfLeft(id); }', 'askIfLeft(id, !force)', 'P.unlockedLeft?.has(id)', 'touchIdStored(id)'], ['shared/ui/project-manage.js', 'forgetTouchId(id);'], ['shared/ui/project-shell.js', 'P.unlockedLeft ??= new Set()'],
    ['shared/ui/project-transfer.js', 'touch.ask(askForm', 'touch.settle(v)', 'touchIdForChange(prj.id, mode)', 'touchOk = await touch.settle(v.next)'],
  ]) {
    const quelle = fs.readFileSync(new URL(`../../src/${datei}`, import.meta.url), 'utf8');
    assert.deepEqual(stellen.filter((x) => !quelle.includes(x)), [], datei);
  }
});

test('jeder Text hat eine englische Fassung', () => {
  const { has } = createI18n('en');
  for (const datei of ['shared/ui/touch-id.js', 'shared/ui/project-transfer.js', 'suite/desktop/touch-id.mjs']) {
    const texte = [...fs.readFileSync(new URL(`../../src/${datei}`, import.meta.url), 'utf8').matchAll(/\b(?:t|N_)\('([^']+)'/g)].map((m) => m[1]);
    assert.ok(texte.length); assert.deepEqual(texte.filter((x) => !has(x)), [], datei);
  }
});

// Bei gesperrtem Bildschirm verweigert der Chip jeden Dienst. Nur eine sicher erkannte Sperre der eigenen Anmeldung zählt.
const gesperrt = (sitzungen, uid) => sitzungen.some((s) => s.kCGSSessionUserIDKey === uid && s.CGSSessionScreenIsLocked === true);
function bildschirmGesperrt() {
  const { stdout: baum } = spawnSync('/usr/sbin/ioreg', ['-a', '-n', 'Root', '-d1'], { encoding: 'utf8' });
  const { stdout } = spawnSync('/usr/bin/plutil', ['-extract', 'IOConsoleUsers', 'json', '-o', '-', '-'], { input: baum ?? '', encoding: 'utf8' });
  try { return gesperrt(JSON.parse(stdout), process.getuid()); } catch { return false; }
}

test('nur die eigene, sicher erkannte Bildschirmsperre überspringt den Test am Chip', () => {
  const ich = { kCGSSessionUserIDKey: 501 };
  assert.equal(gesperrt([{ ...ich, CGSSessionScreenIsLocked: true }], 501), true);
  assert.equal(gesperrt([ich], 501), false);
  assert.equal(gesperrt([ich, { kCGSSessionUserIDKey: 502, CGSSessionScreenIsLocked: true }], 501), false);
  assert.equal(gesperrt([], 501), false);
});

// Der echte Helfer mit dem echten Chip, aber ohne Fenster: Ohne Finger darf nichts aufgehen.
const swift = process.platform === 'darwin' && spawnSync('/usr/bin/xcrun', ['--find', 'swiftc']).status === 0;
test('der Chip gibt das Passwort ohne Finger nicht heraus', { skip: !swift && 'braucht macOS mit Swift' }, (ctx) => {
  const helfer = path.join(t, 'touch-id');
  const quelle = fileURLToPath(new URL('../../src/suite/desktop/touch-id.swift', import.meta.url));
  const bau = spawnSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', 'arm64-apple-macosx14.0', '-o', helfer, quelle], { encoding: 'utf8' });
  assert.equal(bau.status, 0, bau.stderr);
  const ruf = (cmd, eingabe) => spawnSync(helfer, [cmd], { input: typeof eingabe === 'string' ? eingabe : JSON.stringify(eingabe), encoding: 'utf8' });
  assert.equal(ruf('quatsch', '').status, 2);
  if (bildschirmGesperrt()) return ctx.skip('Der Bildschirm ist gesperrt');
  const nutzbar = ruf('available', '').status;
  if (nutzbar === 11) return ctx.skip('Touch ID ist hier gerade nicht nutzbar');
  assert.equal(nutzbar, 0);
  const zu = ruf('seal', { project: PRJ, password: PASSWORT });
  assert.equal(zu.status, 0); assert.ok(!zu.stdout.includes('heim') && !zu.stdout.includes(Buffer.from(PASSWORT).toString('base64')));
  const auf = ruf('open', { project: PRJ, reason: 'x', cancel: 'x', entry: JSON.parse(zu.stdout), silent: true });
  assert.deepEqual([auf.status, auf.stdout], [11, '']);
  assert.equal(ruf('open', 'kein JSON').status, 12);
  return undefined;
});
