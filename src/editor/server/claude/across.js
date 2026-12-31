// Einen Parameter über viele Geräte vergleichen, Gerät für Gerät mit Pausen: Der Editor soll dabei bedienbar bleiben.
import { StoreError } from '../store/projects.js';
import { bad, loadDevice, pagesOf, paramViews } from './device.js';
import { having, hasPage, MAX_CHARS, onPage, PAGE, sizeOf, startOf, textOf } from './pages.js';

const MAX_MS = 15_000;
const TOO_MANY = 'Geräte unter „zuVieleTreffer“ fehlen im Ergebnis. Dort genauer suchen oder mit „seite“ eingrenzen.';
const NO_PAGE = 'Diese Seite gibt es in keinem der gelesenen Geräte (oder sie ist ausgeblendet).';
const pause = () => new Promise((r) => { setImmediate(r); });

// Je Parameter eine Zeile, darin je Wert die Geräte. Die „ref“ beginnt mit der Applikation, trifft also nur baugleiche.
function withDevice(rows, d, where, hits) {
  const out = structuredClone(rows);
  for (const { ref, name, seite, wert, anzeige, gesperrt } of hits) {
    if (!out.has(ref)) out.set(ref, { ref, name, seite, applikation: d.appId });
    const row = out.get(ref);
    // Titel können aus einem Parameter kommen, etwa dem Namen des Kanals, und je Gerät anders lauten
    if (row.name !== name || row.seite !== seite) (row.andersBenannt ??= []).push({ geraet: where, name, seite });
    if (gesperrt) { (row.gesperrt ??= []).push(where); continue; }
    row.werte ??= [];
    let same = row.werte.find((w) => w.wert === wert);
    if (!same) row.werte.push(same = { wert, ...(anzeige !== undefined && { anzeige }), geraete: [] });
    same.geraete.push(where);
  }
  return out;
}

export function createAcrossDevices({ store, project, deviceIn, maxMs = MAX_MS, maxChars = MAX_CHARS }) {
  return async function parameterMehrererGeraete({ prj, suche, seite, geraete, applikation, ab }, { ahead, check }) {
    if (typeof suche !== 'string' || !suche.trim()) throw bad('„suche“ fehlt.');
    if (geraete !== undefined && (!Array.isArray(geraete) || !geraete.length)) throw bad('„geraete“ muss eine Liste mit mindestens einem Gerät sein.');
    const start = startOf(ab);
    textOf(seite, 'seite');
    textOf(applikation, 'applikation');
    const p = project(prj);
    const wished = geraete ? geraete.map((w) => deviceIn(p, w)) : (p.devices ?? []).filter((d) => d.pid && d.appId);
    // Baugleiche hintereinander: So lädt die App jede Applikation nur einmal
    const byApp = (a, b) => String(a.appId).localeCompare(String(b.appId));
    const ids = [...new Set(wished.filter((d) => applikation === undefined || d.appId === applikation).sort(byApp).map((d) => d.id))];
    if (!ids.length) throw new StoreError(404, applikation === undefined ? 'Im Projekt hat kein Gerät eine Applikation.' : 'Kein Gerät mit dieser Applikation im Projekt.', { code: 'nichtGefunden' });
    const until = Date.now() + maxMs;
    const addresses = (p.devices ?? []).map((d) => d.address);
    // Dieselbe Adresse kann mehreren Geräten gehören
    const label = (d) => (d.address && addresses.indexOf(d.address) === addresses.lastIndexOf(d.address) ? d.address : d.id);
    const nichtLesbar = [];
    const zuVieleTreffer = [];
    const tooLong = (list) => list.size > PAGE || sizeOf([...list.values()]) > maxChars;
    let rows = new Map();
    let i = start;
    let known = seite === undefined;
    for (; i < ids.length && (i === start || Date.now() < until); i++) {
      await ahead(ids[i]);
      await pause();
      check();
      const d = project(prj).devices.find((x) => x.id === ids[i]);
      if (!d) continue;
      let dev;
      try { dev = loadDevice(store, prj, d); } catch (e) { if (!(e instanceof StoreError)) throw e; nichtLesbar.push(label(d)); continue; }
      const hits = having(onPage(paramViews(dev.st), seite), suche.trim(), ['name', 'ref']);
      known ||= hits.length > 0 || hasPage(pagesOf(dev.st), seite);
      const next = withDevice(rows, d, label(d), hits);
      if (!tooLong(next)) rows = next;
      // Schon allein zu lang: nennen und weiter. Sonst kommt es in der nächsten Antwort zuerst dran.
      else if (tooLong(withDevice(new Map(), d, label(d), hits))) zuVieleTreffer.push(label(d));
      else break;
    }
    return { treffer: rows.size, geraete: ids.length, ab: start, gelesen: i - start, eintraege: [...rows.values()], ...(nichtLesbar.length && { nichtLesbar }), ...(zuVieleTreffer.length && { zuVieleTreffer, hinweis: TOO_MANY }), ...(!known && { hinweis: NO_PAGE }), ...(i < ids.length && { weiterAb: i }) };
  };
}
