// Lange Antworten in handlichen Teilen: Listen nach Anzahl und Größe begrenzt, große Geräte zuerst als Gliederung nach Seiten.
import { StoreError } from '../store/projects.js';
import { bad, TRAIL } from './device.js';

// Mehr passt bei KI-Programmen nicht sicher in eine Antwort
export const MAX_CHARS = 40_000;
export const PAGE = 200;
export const sizeOf = (x) => JSON.stringify(x).length + 1;

export function startOf(ab = 0) {
  if (!Number.isInteger(ab) || ab < 0) throw bad('„ab“ muss eine Zahl ab 0 sein.');
  return ab;
}
export function textOf(v, name) {
  if (v !== undefined && typeof v !== 'string') throw bad(`„${name}“ muss Text sein.`);
  return v;
}

export function having(list, suche, fields) {
  const s = suche.toLowerCase();
  return list.filter((x) => fields.some((f) => String(x[f] ?? '').toLowerCase().includes(s)));
}

export function pageOf(list, { suche, ab }, fields) {
  const start = startOf(ab);
  const hits = textOf(suche, 'suche') ? having(list, suche, fields) : list;
  let end = start;
  for (let chars = 0; end < hits.length && end - start < PAGE; end++) {
    chars += sizeOf(hits[end]);
    // Ein einzelner großer Eintrag kommt trotzdem, sonst ginge es nie weiter
    if (chars > MAX_CHARS && end > start) break;
  }
  return { gesamt: hits.length, ab: start, eintraege: hits.slice(start, end), ...(end < hits.length && { weiterAb: end }) };
}

// Eine Seite umfasst ihre Unterseiten. Leer meint, was auf keiner Seite steht.
const within = (page, wish) => page === wish || (wish !== '' && page.startsWith(`${wish}${TRAIL}`));
export const onPage = (list, seite) => (textOf(seite, 'seite') === undefined ? list : list.filter((x) => within(x.seite, seite)));
export const hasPage = (pages, seite) => pages.some((p) => within(p, seite));
export function checkPage(pages, seite) {
  if (textOf(seite, 'seite') !== undefined && !hasPage(pages, seite)) throw new StoreError(404, 'Die Seite gibt es im Gerät gerade nicht (oder sie ist ausgeblendet).', { code: 'nichtGefunden' });
}

// Je Seite, was darauf steht. Wird das selbst zu lang, zählen die Unterseiten bei ihrer oberen Seite mit.
export function outline(pages, params, coms, maxChars = MAX_CHARS) {
  for (let depth = Math.max(0, ...pages.map((p) => p.split(TRAIL).length)); depth > 0; depth--) {
    const top = (page) => page.split(TRAIL).slice(0, depth).join(TRAIL);
    const rows = new Map(pages.map((p) => [top(p), { parameter: 0, geaendert: 0, ko: 0, verknuepft: 0 }]));
    for (const x of params) { const r = rows.get(top(x.seite)); r.parameter += 1; if (x.standard !== undefined) r.geaendert += 1; }
    for (const x of coms) { const r = rows.get(top(x.seite)); r.ko += 1; if (x.gruppenadressen.length) r.verknuepft += 1; }
    const out = [...rows].map(([seite, r]) => ({ seite, ...Object.fromEntries(Object.entries(r).filter(([, n]) => n)) })).filter((r) => r.parameter || r.ko);
    if (sizeOf(out) <= maxChars) return out.length > 1 ? out : null;
  }
  return null;
}
