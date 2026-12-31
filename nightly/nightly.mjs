#!/usr/bin/env node
// Eigene Fassung bauen, prüfen und in /Applications einspielen. Anleitung: docs/nightly.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as warte } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { APP, AppLaeuft, appInfo, einspielen, laeuft, orte, sicherungen, zurueck } from './tausch.mjs';
import { probestart } from './probe.mjs';
import { eigeneKennung } from './programmkennung.mjs';
import { APP_ID } from '../src/suite/desktop/launch.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WERK = path.join(os.homedir(), 'Werkzeuge', 'openknx-nightly');
const QUELLE = path.join(WERK, 'quelle');
const OPENKNX = 'https://github.com/OpenKNX/suite.git';
const o = orte(os.homedir());

const sag = (t) => console.log(t);
const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

function schritt(name, cmd, args, env = {}) {
  sag(`→ ${name}`);
  const r = spawnSync(cmd, args, { cwd: QUELLE, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`${name} fehlgeschlagen:\n${`${r.stdout ?? ''}${r.stderr ?? ''}${r.error ?? ''}`.slice(-3000)}`);
}

const pruefeSignatur = (app) => execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: ['ignore', 'pipe', 'pipe'] });

function signieren(app) {
  // Ein festes Zertifikat statt der Ad-hoc-Signatur: So bleibt es für macOS bei jeder Fassung dieselbe App.
  const id = /^\s*\d+\) ([0-9A-F]{40}) "Apple Development/m.exec(execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }))?.[1];
  if (!id) throw new Error('Kein gültiges Zertifikat „Apple Development“ im Schlüsselbund (abgelaufen?).');
  const native = path.join(app, 'Contents', 'Resources', 'native');
  const module = fs.readdirSync(native, { recursive: true }).filter((f) => f.endsWith('.node')).map((f) => path.join(native, f)); // --deep lässt Resources aus
  schritt('Signieren', '/usr/bin/codesign', ['--force', '--timestamp=none', '--sign', id, ...module]);
  schritt('Signieren der App', '/usr/bin/codesign', ['--force', '--deep', '--timestamp=none', '--sign', id, app]);
  pruefeSignatur(app);
}

// Contents/Helpers signiert und prüft --deep mit. macOS nennt im Fenster den Dateinamen, daher heißt der Helfer wie die App.
function touchIdHelfer(app) {
  const helfer = path.join(app, 'Contents', 'Helpers', path.basename(APP, '.app'));
  fs.mkdirSync(path.dirname(helfer), { recursive: true });
  schritt('Touch-ID-Helfer', '/usr/bin/xcrun', ['swiftc', '-O', '-target', 'arm64-apple-macosx14.0', '-o', helfer, 'src/suite/desktop/touch-id.swift']);
  return helfer;
}

// Mehrere Sitzungen können gleichzeitig fertig werden: Nur eine baut oder tauscht. Die Sperre hält der Kernel, ein Absturz gibt sie frei.
function sperren() {
  fs.mkdirSync(WERK, { recursive: true });
  const fd = fs.openSync(path.join(WERK, 'sperre'), 'a'); // bleibt bis zum Ende des Prozesses offen
  const { status } = spawnSync('/usr/bin/lockf', ['-s', '-t', '0', '3'], { stdio: ['ignore', 'inherit', 'inherit', fd] });
  if (status !== 0) throw new Error(status === 75 ? 'Ein anderer Lauf ist gerade dabei. Später noch einmal.' : 'Die Sperre lässt sich nicht setzen.');
}

async function wennZu(fn, minuten) {
  let gesagt = false;
  for (const bis = Date.now() + minuten * 60_000; ; await warte(3000)) {
    try { return fn(); } catch (e) { if (!(e instanceof AppLaeuft)) throw e; }
    if (Date.now() >= bis) throw new Error('Die App läuft noch, nichts ausgetauscht.');
    if (!gesagt) { sag(`Die App läuft noch. Ich warte bis zu ${minuten} Minuten, bis sie beendet ist (⌘Q).`); gesagt = true; }
  }
}

// Für die Einstellungen der App. Aus der Hauptkopie, nicht aus einem Worktree, der bald weg ist; Node ohne Versionsordner.
// Der Pfad von `which` übersteht eine Aktualisierung von Node eher als der des laufenden Programms
function nodeImPfad() {
  try { return execFileSync('/usr/bin/which', ['node'], { encoding: 'utf8' }).trim(); } catch { return process.execPath; }
}
function mcpStart() {
  try {
    const haupt = path.dirname(git(REPO, 'rev-parse', '--path-format=absolute', '--git-common-dir'));
    return { command: nodeImPfad(), script: path.join(haupt, 'nightly', 'claude-zugang.mjs') };
  } catch { return null; }
}

async function bauen(commit) {
  schritt('Pakete holen', 'npm', ['ci', '--no-audit', '--no-fund']);
  schritt('Tests', process.execPath, ['--test', 'tests/**/*.test.mjs']);
  // Der Bau zeichnet die Symbole mit Playwright; SKIP_GC lässt die Browser anderer Projekte liegen.
  schritt('Zeichen-Browser', 'npx', ['playwright', 'install', '--only-shell', 'chromium'], { PLAYWRIGHT_SKIP_BROWSER_GC: '1' });
  schritt('App bauen', process.execPath, ['scripts/suite/build-desktop.mjs', '--mac'], { OPENKNX_CHANNEL: '' }); // ohne Kanal kein Hinweis auf offizielle Updates
  const app = path.join(QUELLE, 'build', 'tmp', 'suite-desktop', 'mac-arm64', APP);
  const version = fs.readdirSync(path.join(QUELLE, 'build', 'suite-desktop')).map((n) => /-(\d{4}\.\d{2}\.\d{2}-\d{4})-mac-/.exec(n)?.[1]).find(Boolean);
  if (!version) throw new Error('Die Version des Baus ist nicht zu erkennen.');
  const { DATA_FORMAT: format } = await import(path.join(QUELLE, 'src', 'shared', 'repo', 'data-layout.mjs')); // für „zurueck“: was diese Fassung lesen kann
  fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'nightly.json'), `${JSON.stringify({ commit, version, format, mcp: mcpStart() }, null, 2)}\n`);
  const helfer = touchIdHelfer(app);
  eigeneKennung(path.join(app, 'Contents', 'MacOS', path.basename(APP, '.app')), APP_ID); // vor dem Signieren
  signieren(app);
  if (![0, 11].includes(spawnSync(helfer, ['available'], { stdio: 'ignore' }).status)) throw new Error('Der Touch-ID-Helfer startet nicht.'); // 11: Touch ID gerade nicht nutzbar, etwa bei zugeklapptem Mac
  return { app, version };
}

const meldeGeloescht = (namen) => { for (const n of namen) sag(`Alte Sicherung gelöscht: ${n}`); };

async function cmdEinspielen({ neu, minuten }) {
  const url = git(REPO, 'remote', 'get-url', 'origin');
  if (!fs.existsSync(path.join(QUELLE, '.git'))) execFileSync('git', ['clone', '--quiet', url, QUELLE], { stdio: 'inherit' });
  git(QUELLE, 'remote', 'set-url', 'origin', url);
  git(QUELLE, 'fetch', '--quiet', 'origin', 'main');
  const commit = git(QUELLE, 'rev-parse', 'FETCH_HEAD');
  const da = appInfo(o.app);
  if (!neu && da?.commit === commit) return sag(`Schon aktuell: ${da.version} (${commit.slice(0, 7)}).`);
  git(QUELLE, 'checkout', '--quiet', '--force', '--detach', commit);
  git(QUELLE, 'clean', '-ffdxq', '-e', 'node_modules');
  const { app, version } = await bauen(commit);
  sag('→ Probestart ohne Netz');
  await probestart(app);
  const r = await wennZu(() => einspielen(o, app, { pruefen: pruefeSignatur }), minuten);
  fs.rmSync(app, { recursive: true, force: true }); // sonst findet Spotlight die App zweimal
  sag(`Eingespielt: ${version} (${commit.slice(0, 7)}).`);
  if (r.sicherung) sag(`Vorige Fassung gesichert: ${r.sicherung.dir}`);
  meldeGeloescht(r.geloescht);
}

async function cmdZurueck({ name, mitDaten, minuten }) {
  const r = await wennZu(() => zurueck(o, { name, mitDaten, pruefen: pruefeSignatur }), minuten);
  sag(`Zurück auf ${r.von.version} (${r.von.commit?.slice(0, 7)}) aus ${r.von.name}${mitDaten ? ', samt Daten' : '; die Daten sind unverändert'}.`);
  if (r.sicherung) sag(`Der Stand davor liegt in ${r.sicherung.dir}`);
  meldeGeloescht(r.geloescht);
}

function cmdStatus() {
  const da = appInfo(o.app);
  sag(`Installiert: ${da ? `${da.version} (${da.commit.slice(0, 7)})` : 'nichts'}${laeuft(o.app) ? ', läuft gerade' : ''}`);
  for (const s of sicherungen(o)) sag(`Sicherung: ${s.name}  ${s.version ?? '–'}  ${[s.app && 'App', s.daten && 'Daten'].filter(Boolean).join(' + ')}`);
  git(REPO, 'fetch', '--quiet', 'origin', 'main');
  const main = git(REPO, 'rev-parse', 'origin/main');
  sag(`Eigener Hauptzweig: ${main.slice(0, 7)}, ${da?.commit === main ? 'ist installiert' : 'noch nicht installiert'}`);
  const tag = git(REPO, 'ls-remote', '--tags', OPENKNX).split('\n').map((z) => /refs\/tags\/(\d{4}-\d{2}-\d{2}-\d{4})$/.exec(z)?.[1]).filter(Boolean).sort().at(-1);
  if (!tag) return;
  git(REPO, 'fetch', '--quiet', '--no-tags', OPENKNX, `refs/tags/${tag}`);
  const drin = spawnSync('git', ['-C', REPO, 'merge-base', '--is-ancestor', 'FETCH_HEAD', main]).status === 0;
  sag(`Neueste OpenKNX-Veröffentlichung: ${tag}, ${drin ? 'schon enthalten' : 'noch nicht enthalten (docs/nightly.md)'}`);
}

try {
  const { values, positionals: [befehl, name = null] } = parseArgs({ allowPositionals: true, options: { neu: { type: 'boolean' }, 'mit-daten': { type: 'boolean' }, warten: { type: 'string', default: '120' } } });
  const minuten = Number(values.warten);
  if (process.platform !== 'darwin') throw new Error('Läuft nur auf dem Mac.');
  if (!(minuten >= 0)) throw new Error('--warten braucht Minuten.');
  if (befehl === 'einspielen') { sperren(); await cmdEinspielen({ neu: values.neu, minuten }); }
  else if (befehl === 'zurueck') { sperren(); await cmdZurueck({ name, mitDaten: values['mit-daten'], minuten }); }
  else if (befehl === 'status') cmdStatus();
  else { sag('nightly/nightly.mjs einspielen [--neu] | zurueck [Sicherung] [--mit-daten] | status   (--warten <Minuten>)'); process.exitCode = 2; }
} catch (e) {
  console.error(`FEHLER: ${e.message}`);
  process.exitCode = 1;
}
