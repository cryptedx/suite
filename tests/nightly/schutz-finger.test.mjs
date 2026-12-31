// Vom Knopf im Fenster zum Bus: Nur das Editorfenster selbst darf schalten, und ausschalten geht nie ohne Finger.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachGuard } from '../../src/suite/desktop/guard.mjs';
import { createTouchId } from '../../src/suite/desktop/touch-id.mjs';
import { exposeGuard, GUARD_CHANNEL } from '../../src/shared/desktop-kit/guard-bridge.mjs';

const PRJ = 'projekt-1';
const ORIGIN = 'http://127.0.0.1:1';
let t;
beforeEach(() => { t = fs.mkdtempSync(path.join(os.tmpdir(), 'schutz-finger-')); });
afterEach(() => fs.rmSync(t, { recursive: true, force: true }));

function aufbau({ finger = 'ok', darf = { ok: true }, ergebnis = { ok: true }, touch = true } = {}) {
  const x = { ablauf: [], sender: new EventEmitter(), log: [] };
  const guard = {
    check: (prj, a) => { x.ablauf.push(['prüfen', prj, a]); return darf; }, set: async (prj, a) => { x.ablauf.push(['schalten', prj, a]); if (ergebnis instanceof Error) throw ergebnis; return ergebnis; },
    cancel: (prj) => x.ablauf.push(['bus abbrechen', prj]), read: () => assert.fail('nicht über diesen Weg'), close: () => assert.fail('nicht über diesen Weg'),
  };
  const touchId = touch ? { confirm: async (prj, o) => { x.ablauf.push(['finger', prj, o]); return finger instanceof Promise ? finger : { state: finger }; }, cancel: (prj) => x.ablauf.push(['finger abbrechen', prj]) } : null;
  attachGuard({ ipcMain: { handle: (kanal, fn) => { assert.equal(kanal, GUARD_CHANNEL); x.ruf = fn; } }, touchId, guard, editor: () => x.sender, origin: ORIGIN, log: (z) => x.log.push(z) });
  x.von = (url = `${ORIGIN}/editor/#/prj`, sender = x.sender, parent = null) => ({ sender, senderFrame: { url, parent } });
  return x;
}

test('ausschalten: erst prüfen, dann der Finger, dann schalten', async () => {
  const x = aufbau();
  assert.deepEqual(await x.ruf(x.von(), 'off', PRJ, 'de'), { ok: true });
  assert.deepEqual(x.ablauf, [['prüfen', PRJ, 'off'], ['finger', PRJ, { lang: 'de' }], ['schalten', PRJ, 'off']]);
  assert.equal(x.sender.listenerCount('destroyed'), 0);
});

test('kein Finger, kein Telegramm', async () => {
  for (const [finger, reason] of [['cancelled', 'cancelled'], ['unavailable', 'noFinger'], ['invalid', 'noFinger'], ['busy', 'fingerBusy']]) {
    const x = aufbau({ finger });
    assert.deepEqual(await x.ruf(x.von(), 'off', PRJ, 'de'), { ok: false, reason });
    assert.equal(x.ablauf.some(([was]) => was === 'schalten'), false, finger);
  }
  const ohne = aufbau({ touch: false });
  assert.deepEqual(await ohne.ruf(ohne.von(), 'off', PRJ, 'de'), { ok: false, reason: 'noFinger' });
  assert.equal(ohne.ablauf.some(([was]) => was === 'schalten'), false);
});

test('was schon vorher nicht geht, fragt nicht nach dem Finger', async () => {
  const x = aufbau({ darf: { ok: false, reason: 'busy' } });
  assert.deepEqual(await x.ruf(x.von(), 'off', PRJ, 'de'), { ok: false, reason: 'busy' });
  assert.deepEqual(x.ablauf, [['prüfen', PRJ, 'off']]);
});

test('einschalten geht ohne Finger, auch ohne Touch ID', async () => {
  for (const touch of [true, false]) {
    const x = aufbau({ touch });
    assert.deepEqual(await x.ruf(x.von(), 'on', PRJ, 'de'), { ok: true });
    assert.deepEqual(x.ablauf, [['schalten', PRJ, 'on']]);
  }
});

test('nur das Editorfenster selbst und nur diese drei Aktionen', async () => {
  const x = aufbau();
  const fremd = [[x.von(undefined, new EventEmitter()), 'on', PRJ], [x.von(`${ORIGIN}/devices/`), 'on', PRJ], [x.von(undefined, undefined, {}), 'on', PRJ], [x.von('http://127.0.0.1:2/editor/'), 'on', PRJ],
    ...['read', 'set', 'close', 'check', 'constructor', '__proto__', undefined].map((a) => [x.von(), a, PRJ]), ...['../x', null, undefined, {}].map((prj) => [x.von(), 'off', prj])];
  for (const [e, aktion, prj] of fremd) await assert.rejects(x.ruf(e, aktion, prj), /nicht erlaubt/, String(aktion));
  assert.deepEqual(x.ablauf, []);
});

test('Abbrechen und ein geschlossenes Fenster beenden Finger und Bus', async () => {
  const x = aufbau();
  await x.ruf(x.von(), 'cancel', PRJ);
  assert.deepEqual(x.ablauf.splice(0), [['finger abbrechen', PRJ], ['bus abbrechen', PRJ]]);
  let los;
  const y = aufbau({ finger: new Promise((r) => { los = r; }) });
  const laeuft = y.ruf(y.von(), 'off', PRJ, 'de');
  y.sender.emit('destroyed');
  los({ state: 'cancelled' });
  assert.deepEqual(await laeuft, { ok: false, reason: 'cancelled' });
  assert.deepEqual(y.ablauf.slice(-2), [['finger abbrechen', PRJ], ['bus abbrechen', PRJ]]);
});

test('ein unerwarteter Fehler verrät nichts', async () => {
  const x = aufbau({ ergebnis: new Error('Text: Erfunden-Text!') });
  assert.deepEqual(await x.ruf(x.von(), 'off', PRJ, 'de'), { ok: false, reason: 'connection' });
  assert.equal(JSON.stringify(x.log).includes('Erfunden'), false);
});

test('Touch ID bestätigt nur, gibt nichts heraus, und es steht immer nur ein Fenster da', async () => {
  const rufe = [];
  let ende;
  const helper = { run: (cmd, eingabe, signal) => { rufe.push([cmd, eingabe]); return new Promise((r) => { ende = r; signal?.addEventListener('abort', () => r({ state: 'cancelled', out: '' })); }); } };
  const touchId = createTouchId({ helper, file: path.join(t, 'touch-id.json'), unlockProject: () => assert.fail('nichts entsperren') });
  const erster = touchId.confirm(PRJ, { lang: 'de' });
  assert.deepEqual(rufe, [['confirm', { reason: 'den Schutz der Anlage ausschalten', cancel: 'Abbrechen' }]]);
  assert.deepEqual(await touchId.confirm(PRJ, { lang: 'de' }), { state: 'busy' });
  ende({ state: 'ok', out: 'x' });
  assert.deepEqual(await erster, { state: 'ok' });
  const zweiter = touchId.confirm(PRJ, { lang: 'en' });
  assert.equal(rufe.at(-1)[1].reason, 'turn off the protection of the installation');
  touchId.cancel(PRJ);
  assert.deepEqual(await zweiter, { state: 'cancelled' });
});

test('die Brücke gibt es nur auf dem Mac und sie reicht nur durch', async () => {
  let da = null;
  const electron = { contextBridge: { exposeInMainWorld: (name, api) => { da = { name, api }; } }, ipcRenderer: { invoke: async (...a) => a } };
  exposeGuard(electron, 'linux');
  assert.equal(da, null);
  exposeGuard(electron, 'darwin');
  assert.deepEqual([da.name, Object.keys(da.api).sort()], ['openknxGuard', ['cancel', 'off', 'on']]);
  assert.deepEqual(await da.api.off(PRJ, 'de'), [GUARD_CHANNEL, 'off', PRJ, 'de']);
});

test('die Anschlüsse in den Dateien von OpenKNX sind noch da', () => {
  const quelle = (f) => fs.readFileSync(new URL(`../../src/${f}`, import.meta.url), 'utf8');
  assert.ok(quelle('suite/desktop/main.js').includes("attachGuard({ ipcMain, touchId, guard: suite.tools.editor.app.locals.guard, editor: () => manager.get('editor')?.webContents, origin, log })"));
  assert.ok(quelle('shared/desktop-kit/theme-preload.mjs').includes('exposeGuard({'));
});

const swift = process.platform === 'darwin' && spawnSync('/usr/bin/xcrun', ['--find', 'swiftc']).status === 0;
test('der echte Helfer bestätigt nie ohne Finger', { skip: !swift && 'braucht macOS mit Swift' }, () => {
  const helfer = path.join(t, 'touch-id');
  const bau = spawnSync('/usr/bin/xcrun', ['swiftc', '-O', '-target', 'arm64-apple-macosx14.0', '-o', helfer, fileURLToPath(new URL('../../src/suite/desktop/touch-id.swift', import.meta.url))], { encoding: 'utf8' });
  assert.equal(bau.status, 0, bau.stderr);
  const ruf = (eingabe) => spawnSync(helfer, ['confirm'], { input: eingabe, encoding: 'utf8' });
  const still = ruf(JSON.stringify({ reason: 'x', cancel: 'x', silent: true }));
  assert.deepEqual([still.status, still.stdout], [11, '']);
  assert.ok([11, 12].includes(ruf('kein JSON').status));
});
