// Was ein KI-Programm über den MCP-Server in welchem Projekt darf. Eigene Datei: Eine ältere Sicherung der Einstellungen soll kein entzogenes Recht zurückbringen.
import fs from 'node:fs';
import path from 'node:path';
import { renameSync, writeFileDurable } from '../fs-retry.js';
import { readJsonState, unreadableError } from '../store/read-safe.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { N_ } from '../../../shared/core/i18n.js';

export const RIGHTS = ['aus', 'lesen', 'aendern'];
export const DEFAULT_RIGHT = 'lesen';
export const BUS_RIGHTS = ['aus', 'auslesen', 'programmieren'];
// Eigener Schlüssel neben den Projekten (deren Kennungen sind länger): So liest auch eine ältere Fassung die Projektrechte noch
const BUS = 'bus';
const EXTRA = 'extra';
// Einzeln freizugeben, zusätzlich zum Busrecht und unabhängig von „programmieren“
export const BUS_EXTRAS = ['entladen', 'neustart', 'scannen', 'senden'];
// Was eine Busaktion über das Auslesen hinaus braucht, auch schon zum Vorbereiten: „Auslesen und programmieren“ oder eine einzelne Freigabe.
// `writes`: Es gelten dieselben Sperren wie für das Fenster.
export const BUS_NEEDS = {
  programmierenVorbereiten: { programming: true, writes: true }, programmierenStarten: { programming: true, writes: true },
  geraetEntladen: { extra: 'entladen', writes: true }, geraetNeustarten: { extra: 'neustart', writes: true }, telegrammSenden: { extra: 'senden', writes: true }, linieScannen: { extra: 'scannen' },
};
const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export function createAccessStore({ dataDir }) {
  const file = dataLayout(dataDir).editor.claudeAccess;
  const read = () => readJsonState(file, (v) => !!v && typeof v === 'object' && !Array.isArray(v));
  // Nur eine fehlende Datei heißt „noch nichts eingestellt“. Ist sie nicht lesbar oder kaputt, ist alles zu.
  const rightIn = ({ state, data }, prj) => {
    if (state === 'none' || (state === 'ok' && !Object.hasOwn(data, prj))) return DEFAULT_RIGHT;
    return state === 'ok' && RIGHTS.includes(data[prj]) ? data[prj] : 'aus';
  };
  // Den Bus gibt es nur, wenn er ausdrücklich eingestellt ist, und nie ohne Zugriff auf das Projekt
  const busIn = (now, prj) => {
    const all = now.state === 'ok' ? now.data[BUS] : null;
    const bus = all && typeof all === 'object' && Object.hasOwn(all, prj) ? all[prj] : 'aus';
    return rightIn(now, prj) !== 'aus' && BUS_RIGHTS.includes(bus) ? bus : 'aus';
  };
  const extraIn = (now, prj) => {
    const all = busIn(now, prj) === 'aus' ? {} : plain(now.data[EXTRA]);
    const list = Object.hasOwn(all, prj) && Array.isArray(all[prj]) ? all[prj] : [];
    return BUS_EXTRAS.filter((x) => list.includes(x));
  };
  // Zählt jede Änderung an den Rechten: Eine vorher gegebene Freigabe soll ein Aus- und Wiedereinschalten nicht überleben
  const changes = new Map();
  let switched = 0;
  const unreadable = () => unreadableError('claudeAccessUnreadable', N_('Die Rechte für den MCP-Server sind gerade nicht lesbar, es wurde nichts geändert. Bitte später erneut versuchen.'));
  const store = {
    version: (prj) => `${switched}/${changes.get(prj) ?? 0}`,
    // Der Zugang als Ganzes wurde aus- oder eingeschaltet
    toggled() { switched++; },
    right: (prj) => rightIn(read(), prj),
    bus: (prj) => busIn(read(), prj),
    extra: (prj) => extraIn(read(), prj),
    rights: (ids) => { const now = read(); return new Map(ids.map((id) => [id, { right: rightIn(now, id), bus: busIn(now, id), extra: extraIn(now, id) }])); },
    // Für die Einstellungen: „gerade nicht lesbar“ soll dort nicht wie „Kein Zugriff“ aussehen
    check() { if (read().state === 'io') throw unreadable(); },
    // „Kein Zugriff“ nimmt auch das Busrecht weg und „Kein KNX-Bus“ die einzelnen Freigaben, sonst lebten sie später still wieder auf.
    // Eine kaputte Datei wird ersetzt. Die übrigen Projekte bleiben dabei zu, statt auf die Vorgabe zu fallen.
    set(prj, { right, bus, extra }, ids) {
      const now = read();
      if (now.state === 'io') throw unreadable();
      if (right === 'aus') bus = 'aus';
      changes.set(prj, (changes.get(prj) ?? 0) + 1);
      const extras = new Set(extraIn(now, prj));
      if (extra) { if (extra.on) extras.add(extra.name); else extras.delete(extra.name); }
      if ((bus ?? busIn(now, prj)) === 'aus') extras.clear();
      const kept = now.state === 'broken' ? Object.fromEntries(ids.map((id) => [id, 'aus'])) : now.data ?? {};
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeFileDurable(`${file}.tmp`, JSON.stringify({ ...kept, ...(right && { [prj]: right }), ...(bus && { [BUS]: { ...plain(kept[BUS]), [prj]: bus } }), ...((extras.size || kept[EXTRA] !== undefined) && { [EXTRA]: { ...plain(kept[EXTRA]), [prj]: [...extras] } }) }, null, 2));
      renameSync(`${file}.tmp`, file);
    },
    // Die Kopie eines Projekts ohne Zugriff bleibt ohne Zugriff. Den Bus bekommt eine Kopie nie von selbst.
    copied(from, to, ids) { if (store.right(from) === 'aus') store.set(to, { right: 'aus' }, ids); },
  };
  return store;
}
