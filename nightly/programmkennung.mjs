// Jede Electron-App derselben Version trägt im Hauptprogramm dieselbe Kennung (LC_UUID). macOS ordnet die Freigabe
// „Lokales Netzwerk“ auch darüber zu (Apple TN3179) und verwechselt sonst die Nightly mit anderen Electron-Apps.
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const MH_MAGIC_64 = 0xfeedfacf;
const LC_UUID = 0x1b;
const KOPF = 32;

/** Fest je App-Kennung, damit die Freigabe eine neue Fassung übersteht. */
export function kennungFuer(appId) {
  const b = createHash('sha256').update(`LC_UUID ${appId}`).digest().subarray(0, 16);
  b[6] = (b[6] & 0x0f) | 0x80; // UUID Version 8: selbst gebildet
  b[8] = (b[8] & 0x3f) | 0x80;
  return b;
}

/** Stelle der 16 Bytes in einem Mach-O-Programm (64 Bit, eine Architektur). */
export function kennungStelle(bild) {
  if (bild.length < KOPF || bild.readUInt32LE(0) !== MH_MAGIC_64) throw new Error('Kein Mach-O-Programm mit 64 Bit und einer Architektur.');
  const anzahl = bild.readUInt32LE(16);
  const ende = KOPF + bild.readUInt32LE(20);
  if (ende > bild.length) throw new Error('Mach-O-Kopf ist unvollständig.');
  let gefunden = null;
  for (let i = 0, p = KOPF; i < anzahl; i++) {
    const groesse = p + 8 <= ende ? bild.readUInt32LE(p + 4) : 0;
    if (groesse < 8 || p + groesse > ende) throw new Error('Mach-O-Kopf ist beschädigt.');
    if (bild.readUInt32LE(p) === LC_UUID) {
      if (groesse !== 24 || gefunden !== null) throw new Error('Programmkennung ist nicht eindeutig.');
      gefunden = p + 8;
    }
    p += groesse;
  }
  if (gefunden === null) throw new Error('Das Programm hat keine Programmkennung.');
  return gefunden;
}

/** Vor dem Signieren aufrufen: Die Änderung macht eine vorhandene Signatur ungültig. */
export function eigeneKennung(programm, appId) {
  const bild = fs.readFileSync(programm);
  kennungFuer(appId).copy(bild, kennungStelle(bild));
  fs.writeFileSync(programm, bild);
}
