// Sichern, Austauschen und Zurückholen der installierten Nightly. Ohne Bau und Netz, damit es sich testen lässt.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

export const APP = 'OpenKNX Suite Nightly.app';
export const BEHALTEN = 5;
const NAME = /^\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?$/;
const INFO = 'sicherung.json';

export const orte = (home) => ({
  app: path.join('/Applications', APP),
  daten: path.join(home, 'Library', 'Application Support', 'OpenKNX', 'Suite Nightly'),
  sicherungen: path.join(home, 'Backups', '2026-12-27-openknx-nightly'), // eigener Ordner, damit das Löschen nie neben fremden Sicherungen arbeitet
});

// Nachbarn auf demselben Volume, damit Umbenennen in einem Zug geht
const neben = (ziel, art) => path.join(path.dirname(ziel), `.${path.basename(ziel)}.${art}`);
const klonen = (von, nach) => execFileSync('/bin/cp', ['-Rpc', von, nach]);
// --no-dereference: Chromium lässt nach einem Absturz Verweise ins Leere zurück
const istGleich = (a, b) => spawnSync('/usr/bin/diff', ['-rq', '--no-dereference', a, b], { stdio: 'ignore' }).status === 0;
const kopieren = (von, nach) => { klonen(von, nach); if (!istGleich(von, nach)) throw new Error(`Die Sicherung von ${von} weicht ab.`); };
const weg = (p) => fs.rmSync(p, { recursive: true, force: true });
// Zuerst die Kennzeichnung: Bricht das Löschen ab, gilt der Rest nicht mehr als vollständige Sicherung.
const verwerfen = (dir) => { weg(path.join(dir, INFO)); weg(dir); };
const liesJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

export const appInfo = (app) => liesJson(path.join(app, 'Contents', 'Resources', 'nightly.json'));
const datenFormat = (daten) => liesJson(path.join(daten, 'version.json'))?.format ?? 0;

export function laeuft(app, liste = () => execFileSync('/bin/ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' })) {
  return liste().split('\n').some((z) => z.replace(/^\s*\d+\s+/, '').startsWith(`${app}/Contents/`));
}

export class AppLaeuft extends Error {}
const darfTauschen = (o) => { if (laeuft(o.app, o.prozesse)) throw new AppLaeuft('Die App läuft noch.'); };

// Reste eines abgebrochenen Laufs. „.alt“ kann der einzige aktuelle Datenstand sein: zurückstellen oder beiseitelegen, nie löschen.
function aufraeumen(o) {
  for (const ziel of [o.app, o.daten]) {
    if (fs.lstatSync(ziel, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${ziel} ist ein Verweis, das kann das Skript nicht sichern.`);
    const alt = neben(ziel, 'alt');
    if (fs.existsSync(alt) && !fs.existsSync(ziel)) fs.renameSync(alt, ziel);
    else if (fs.existsSync(alt)) {
      fs.mkdirSync(o.sicherungen, { recursive: true, mode: 0o700 });
      const ablage = fs.mkdtempSync(path.join(o.sicherungen, 'liegengeblieben-'));
      fs.renameSync(alt, path.join(ablage, path.basename(ziel)));
      throw new Error(`Ein früherer Lauf wurde mitten im Tausch abgebrochen. Der Stand davor liegt jetzt in ${ablage}. Bitte erst prüfen, ob dort Daten liegen, die in ${ziel} fehlen, dann noch einmal starten.`);
    }
    weg(neben(ziel, 'neu'));
  }
}

export function sicherungen(o) {
  if (!fs.existsSync(o.sicherungen)) return [];
  return fs.readdirSync(o.sicherungen).filter((n) => NAME.test(n)).flatMap((name) => {
    const dir = path.join(o.sicherungen, name);
    const info = liesJson(path.join(dir, INFO));
    return info?.zeit ? [{ name, dir, ...info }] : []; // unfertig oder fremd: nie anfassen
  }).sort((a, b) => b.zeit.localeCompare(a.zeit));
}

function sichern(o, jetzt = new Date()) {
  const app = fs.existsSync(o.app);
  const daten = fs.existsSync(o.daten);
  if (!app && !daten) return null;
  const z = (n) => String(n).padStart(2, '0');
  const basis = `${jetzt.getFullYear()}-${z(jetzt.getMonth() + 1)}-${z(jetzt.getDate())}-${z(jetzt.getHours())}${z(jetzt.getMinutes())}${z(jetzt.getSeconds())}`;
  fs.mkdirSync(o.sicherungen, { recursive: true, mode: 0o700 });
  let name = basis;
  for (let i = 2; fs.existsSync(path.join(o.sicherungen, name)); i++) name = `${basis}-${i}`;
  const dir = path.join(o.sicherungen, name);
  fs.mkdirSync(dir, { mode: 0o700 });
  try {
    if (app) kopieren(o.app, path.join(dir, APP));
    if (daten) kopieren(o.daten, path.join(dir, 'daten'));
    const info = { zeit: jetzt.toISOString(), app, daten, ...(appInfo(o.app) ?? {}) };
    fs.writeFileSync(path.join(dir, INFO), `${JSON.stringify(info, null, 2)}\n`); // zuletzt: erst damit gilt sie als vollständig
    return { name, dir, ...info };
  } catch (e) {
    weg(dir); // halbe Kopie, das Original ist unberührt
    darfTauschen(o); // Schreibt die gerade gestartete App mit, weicht die Kopie ab: dann warten statt scheitern
    throw e;
  }
}

function ausduennen(o, frisch) {
  // Die eben angelegte zählt immer als neueste, auch wenn die Uhr zurückgestellt wurde
  const alte = sicherungen(o).filter((s) => s.name !== frisch?.name).slice(BEHALTEN - (frisch ? 1 : 0));
  for (const s of alte) verwerfen(s.dir);
  return alte.map((s) => s.name);
}

// Sichert, tauscht und dünnt aus. Bei einem Fehler steht wieder alles wie vorher, auch die Liste der Sicherungen.
function einsetzen(o, { app, daten = null, pruefen = () => {} }) {
  const ziele = daten ? [o.app, o.daten] : [o.app];
  const sicherung = sichern(o);
  const neuDa = [];
  const rein = (ziel) => { fs.renameSync(neben(ziel, 'neu'), ziel); neuDa.push(ziel); };
  const raus = (ziel) => { if (fs.existsSync(ziel)) fs.renameSync(ziel, neben(ziel, 'alt')); };
  try {
    for (const [quelle, ziel] of [[app, o.app], [daten, o.daten]]) {
      if (!quelle) continue;
      fs.mkdirSync(path.dirname(ziel), { recursive: true });
      klonen(quelle, neben(ziel, 'neu'));
    }
    pruefen(neben(o.app, 'neu'));
    darfTauschen(o);
    raus(o.app); // ab hier kann niemand mehr die App starten
    darfTauschen(o);
    if (daten) {
      // Lief die App seit der Sicherung kurz, fehlen darin die letzten Änderungen: noch einmal von vorn.
      if (fs.existsSync(o.daten) && !(sicherung?.daten && istGleich(o.daten, path.join(sicherung.dir, 'daten')))) throw new AppLaeuft('Die Daten haben sich während der Sicherung geändert.');
      raus(o.daten);
      rein(o.daten);
    }
    rein(o.app);
  } catch (e) {
    // Erst alles zurückstellen, dann löschen. Wirft hier etwas, bleiben Sicherung und „.alt“ für aufraeumen() liegen.
    for (const z of neuDa) fs.renameSync(z, neben(z, 'neu'));
    for (const z of ziele) if (fs.existsSync(neben(z, 'alt'))) fs.renameSync(neben(z, 'alt'), z);
    for (const z of ziele) weg(neben(z, 'neu'));
    if (sicherung) verwerfen(sicherung.dir); // gleicher Stand wie installiert, soll keine ältere Fassung verdrängen
    throw e;
  }
  for (const z of ziele) weg(neben(z, 'alt'));
  return { sicherung, geloescht: ausduennen(o, sicherung) };
}

export function einspielen(o, neueApp, { pruefen } = {}) {
  darfTauschen(o);
  aufraeumen(o);
  return einsetzen(o, { app: neueApp, pruefen });
}

export function zurueck(o, { name = null, mitDaten = false, pruefen } = {}) {
  darfTauschen(o);
  aufraeumen(o);
  const jetzt = appInfo(o.app)?.commit ?? null;
  const s = sicherungen(o).find((x) => x.app && (name ? x.name === name : x.commit !== jetzt));
  if (!s) throw new Error(name ? `Keine Sicherung mit App: ${name}` : 'Keine Sicherung mit einer anderen Fassung vorhanden.');
  if (mitDaten && !s.daten) throw new Error(`In ${s.name} liegen keine Daten.`);
  // Eine ältere App verweigert Daten mit neuerem Format (src/shared/server/data-version.js).
  if (!mitDaten && datenFormat(o.daten) > (s.format ?? 0)) {
    throw new Error(`Die Daten haben inzwischen ein neueres Format, das ${s.version} nicht lesen kann. ${s.daten ? `Nur mit --mit-daten möglich: Dann gilt der Datenstand aus ${s.name}, der jetzige wird vorher gesichert.` : 'Passende Daten liegen nicht in der Sicherung.'}`);
  }
  return { von: s, ...einsetzen(o, { app: path.join(s.dir, APP), daten: mitDaten ? path.join(s.dir, 'daten') : null, pruefen }) };
}
