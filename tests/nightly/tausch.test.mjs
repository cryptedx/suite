import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP, AppLaeuft, appInfo, einspielen, laeuft, sicherungen, zurueck } from '../../nightly/tausch.mjs';

const opt = { skip: process.platform !== 'darwin' && 'nutzt cp -c (APFS)' };
let t; let o;
const schreib = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };
const app = (commit, format = 1) => { const a = path.join(t, `bau-${commit}`, APP); schreib(path.join(a, 'Contents/Resources/nightly.json'), JSON.stringify({ commit, version: commit, format })); return a; };
const daten = (s) => schreib(path.join(o.daten, 'editor/projekt.txt'), s);
const liesDaten = (d = o.daten) => fs.readFileSync(path.join(d, 'editor/projekt.txt'), 'utf8');
const da = () => appInfo(o.app)?.commit;
const reste = () => [path.dirname(o.app), path.dirname(o.daten)].filter((d) => fs.existsSync(d)).flatMap((d) => fs.readdirSync(d)).filter((n) => n.startsWith('.'));

beforeEach(() => {
  t = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-test-'));
  o = { app: path.join(t, 'Programme', APP), daten: path.join(t, 'Daten', 'Suite Nightly'), sicherungen: path.join(t, 'Sicherungen'), prozesse: () => '' };
});
afterEach(() => fs.rmSync(t, { recursive: true, force: true }));

test('erste Installation legt keine Sicherung an', opt, () => {
  assert.equal(einspielen(o, app('a')).sicherung, null);
  assert.equal(da(), 'a');
});

test('Aktualisierung sichert App und Daten und lässt die Daten stehen', opt, () => {
  einspielen(o, app('a')); daten('eins');
  const { sicherung } = einspielen(o, app('b'));
  assert.equal(da(), 'b'); assert.equal(liesDaten(), 'eins');
  assert.equal(appInfo(path.join(sicherung.dir, APP)).commit, 'a');
  assert.equal(liesDaten(path.join(sicherung.dir, 'daten')), 'eins');
  assert.equal(fs.statSync(sicherung.dir).mode & 0o777, 0o700);
  assert.deepEqual(reste(), []);
});

test('zurück behält neuere Daten, nur --mit-daten holt die alten', opt, () => {
  einspielen(o, app('a')); daten('eins'); einspielen(o, app('b')); daten('zwei');
  zurueck(o); assert.equal(da(), 'a'); assert.equal(liesDaten(), 'zwei');
  zurueck(o); assert.equal(da(), 'b');
  zurueck(o, { name: sicherungen(o).at(-1).name, mitDaten: true });
  assert.equal(da(), 'a'); assert.equal(liesDaten(), 'eins');
  assert.equal(liesDaten(path.join(sicherungen(o)[0].dir, 'daten')), 'zwei');
});

test('zurück verlangt --mit-daten, wenn die alte App das Datenformat nicht lesen kann', opt, () => {
  const format = (n) => schreib(path.join(o.daten, 'version.json'), JSON.stringify({ format: n }));
  einspielen(o, app('a')); einspielen(o, app('b', 2)); format(2);
  assert.throws(() => zurueck(o), /liegen nicht/); // Sicherung ganz ohne Daten
  format(1); einspielen(o, app('c', 2)); zurueck(o, { name: sicherungen(o).at(-1).name }); einspielen(o, app('d', 2)); format(2);
  assert.throws(() => zurueck(o), /--mit-daten/);
  assert.equal(da(), 'd');
  zurueck(o, { mitDaten: true }); assert.equal(da(), 'a');
});

test('nur die letzten fünf Sicherungen bleiben, Fremdes und Unfertiges nie anfassen', opt, () => {
  const fremd = ['irgendwas', '2020-01-01-000000'];
  for (const n of fremd) schreib(path.join(o.sicherungen, n, 'x'), 'x');
  for (const c of 'abcdefgh') einspielen(o, app(c));
  assert.deepEqual(sicherungen(o).map((s) => s.commit), ['g', 'f', 'e', 'd', 'c']);
  for (const n of fremd) assert.ok(fs.existsSync(path.join(o.sicherungen, n, 'x')));
});

test('zurück auf die älteste von fünf Sicherungen klappt', opt, () => {
  for (const c of 'abcdef') einspielen(o, app(c));
  zurueck(o, { name: sicherungen(o).at(-1).name });
  assert.equal(da(), 'a'); assert.equal(sicherungen(o).length, 5);
});

test('läuft die App, bleibt alles, wie es ist', opt, () => {
  einspielen(o, app('a'));
  o.prozesse = () => `  123 ${o.app}/Contents/MacOS/OpenKNX Suite Nightly\n`;
  assert.throws(() => einspielen(o, app('b')), AppLaeuft);
  assert.throws(() => zurueck(o), AppLaeuft);
  assert.equal(da(), 'a'); assert.equal(sicherungen(o).length, 0);
});

test('startet die App während des Kopierens, wird nicht getauscht', opt, () => {
  einspielen(o, app('a'));
  let n = 0;
  o.prozesse = () => (n++ ? `1 ${o.app}/Contents/MacOS/x\n` : '');
  assert.throws(() => einspielen(o, app('b')), AppLaeuft);
  assert.equal(da(), 'a'); assert.deepEqual(reste(), []);
});

test('schlägt die Prüfung der neuen App fehl, bleibt die alte', opt, () => {
  einspielen(o, app('a')); daten('eins');
  assert.throws(() => einspielen(o, app('b'), { pruefen: () => { throw new Error('Signatur'); } }), /Signatur/);
  assert.equal(da(), 'a'); assert.equal(liesDaten(), 'eins'); assert.deepEqual(reste(), []);
});

test('nach einem Abbruch mitten im Tausch kommen App und Daten zurück', opt, () => {
  einspielen(o, app('a')); daten('eins');
  fs.renameSync(o.app, path.join(path.dirname(o.app), `.${APP}.alt`));
  fs.renameSync(o.daten, path.join(path.dirname(o.daten), '.Suite Nightly.alt'));
  const { sicherung } = einspielen(o, app('b'));
  assert.equal(sicherung.commit, 'a'); assert.equal(da(), 'b'); assert.equal(liesDaten(), 'eins');
});

test('die offizielle App zählt nicht als laufende Nightly', () => {
  const ps = () => '1 /Applications/OpenKNX Suite.app/Contents/MacOS/OpenKNX Suite\n';
  assert.equal(laeuft(`/Applications/${APP}`, ps), false);
});

test('neben neu entstandenen Daten wird der liegengebliebene Stand aufgehoben, nicht gelöscht', opt, () => {
  einspielen(o, app('a')); daten('Schlüssel');
  fs.renameSync(o.daten, path.join(path.dirname(o.daten), '.Suite Nightly.alt'));
  daten('leer'); // App nach dem Abbruch gestartet
  assert.throws(() => einspielen(o, app('b')), /liegengeblieben-/);
  const ablage = fs.readdirSync(o.sicherungen).find((n) => n.startsWith('liegengeblieben-'));
  assert.equal(liesDaten(path.join(o.sicherungen, ablage, 'Suite Nightly')), 'Schlüssel');
  assert.equal(da(), 'a'); assert.equal(liesDaten(), 'leer');
  einspielen(o, app('b')); assert.equal(da(), 'b');
});

test('gescheiterte Versuche verdrängen keine Sicherung', opt, () => {
  einspielen(o, app('a')); einspielen(o, app('b'));
  for (let i = 0; i < 6; i++) assert.throws(() => einspielen(o, app('c'), { pruefen: () => { throw new Error('Signatur'); } }), /Signatur/);
  assert.deepEqual(sicherungen(o).map((s) => s.commit), ['a']); assert.equal(da(), 'b');
});

test('scheitert der Datentausch, stehen App und Daten wieder wie vorher', opt, () => {
  einspielen(o, app('a')); daten('eins'); einspielen(o, app('b')); daten('zwei');
  assert.throws(() => zurueck(o, { mitDaten: true, pruefen: () => fs.renameSync(path.join(path.dirname(o.daten), '.Suite Nightly.neu'), path.join(t, 'weg')) }), /ENOENT/);
  assert.equal(da(), 'b'); assert.equal(liesDaten(), 'zwei'); assert.deepEqual(reste(), []);
});

test('ändern sich die Daten nach der Sicherung, wird nicht getauscht', opt, () => {
  einspielen(o, app('a')); daten('eins'); einspielen(o, app('b'));
  assert.throws(() => zurueck(o, { mitDaten: true, pruefen: () => daten('neuer Schlüssel') }), AppLaeuft);
  assert.equal(da(), 'b'); assert.equal(liesDaten(), 'neuer Schlüssel'); assert.equal(sicherungen(o).length, 1); assert.deepEqual(reste(), []);
});

test('die frische Sicherung bleibt auch bei zurückgestellter Uhr', opt, () => {
  for (const c of 'abcdef') einspielen(o, app(c));
  for (const s of sicherungen(o)) { const f = path.join(s.dir, 'sicherung.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), zeit: '2099-01-01' })); }
  const { sicherung } = einspielen(o, app('g'));
  assert.ok(fs.existsSync(sicherung.dir)); assert.equal(sicherungen(o).length, 5);
});

test('startet die App während der Sicherung, bleibt keine halbe Kopie zurück', opt, () => {
  einspielen(o, app('a')); daten('eins');
  fs.writeFileSync(path.join(o.daten, 'x'), 'x', { mode: 0 }); // lässt die Kopie scheitern wie eine mitschreibende App
  let n = 0;
  o.prozesse = () => (n++ ? `1 ${o.app}/Contents/MacOS/x\n` : '');
  assert.throws(() => einspielen(o, app('b')), AppLaeuft);
  assert.deepEqual(fs.readdirSync(o.sicherungen), []); assert.equal(liesDaten(), 'eins');
});

test('ein Verweis statt des Datenordners wird abgelehnt', opt, () => {
  einspielen(o, app('a')); fs.mkdirSync(path.join(t, 'woanders')); fs.mkdirSync(path.dirname(o.daten), { recursive: true });
  fs.symlinkSync(path.join(t, 'woanders'), o.daten);
  assert.throws(() => einspielen(o, app('b')), /Verweis/);
});

test('ein Verweis ins Leere im Datenordner (Chromium nach Absturz) stört die Sicherung nicht', opt, () => {
  einspielen(o, app('a')); daten('eins'); fs.symlinkSync('mac-123', path.join(o.daten, 'SingletonLock'));
  assert.equal(einspielen(o, app('b')).sicherung.daten, true);
});
