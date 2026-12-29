// Freigaben für alles, was am Bus etwas bewirkt: erst vorbereiten, dann genau das ausführen. Einmal gültig und nur kurz.
import crypto from 'node:crypto';
import { refuse } from './device.js';

const APPROVAL_MS = 10 * 60_000;
const KEEP = 20;
export const STALE = { code: 'freigabeUngueltig', text: 'Projekt oder Verbindung haben sich seit dem Vorbereiten geändert. Bitte neu vorbereiten.' };

// `version` ändert sich mit jeder Änderung an den Rechten des Projekts
export function createApprovals({ version = () => null } = {}) {
  const open = new Map();
  return {
    give(approval) {
      const freigabe = crypto.randomBytes(12).toString('base64url');
      const bis = Date.now() + APPROVAL_MS;
      open.set(freigabe, { ...approval, bis, rechte: version(approval.prj) });
      if (open.size > KEEP) open.delete(open.keys().next().value);
      return { freigabe, gueltigBis: new Date(bis).toISOString() };
    },
    // `ziel` ist das Gerät, die Linie oder die Gruppenadresse. Verbraucht wird sie erst mit `used`, wenn der Auftrag wirklich beginnt.
    find(freigabe, { prj, aktion, ziel, verbindung }) {
      const approval = typeof freigabe === 'string' ? open.get(freigabe) : null;
      if (approval?.prj !== prj || approval.aktion !== aktion || approval.bis < Date.now()) throw refuse('Diese Freigabe gibt es nicht, sie ist abgelaufen oder schon benutzt. Bitte neu vorbereiten.', 'freigabeUngueltig');
      if (approval.ziel !== ziel) throw refuse('Diese Freigabe gilt für ein anderes Ziel.', 'freigabeUngueltig');
      if (verbindung !== undefined && approval.verbindung !== verbindung) throw refuse('Die Verbindung ist eine andere als beim Vorbereiten. Bitte neu vorbereiten.', 'freigabeUngueltig');
      if (approval.rechte !== version(prj)) throw refuse('Die Rechte wurden seit dem Vorbereiten geändert. Bitte neu vorbereiten.', 'freigabeUngueltig');
      return approval;
    },
    used: (freigabe) => open.delete(freigabe),
  };
}
