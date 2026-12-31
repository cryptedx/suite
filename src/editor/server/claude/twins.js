// Zwei Geräte derselben Applikation vergleichen. Gerechnet wird nur mit dem, was „parameter“ und „kommunikationsobjekte“ für beide ohnehin zeigen: So kann der Vergleich nichts über gesperrte Felder verraten.
import { bad, comViews, deviceView, loadDevice, paramViews, refuse } from './device.js';
import { pageOf } from './pages.js';

const PARTS = ['parameter', 'verknuepfungen'];
const NOT_COMPARED = 'Gesperrte Felder, Bilder und Rohdaten sind nicht verglichen, auch nicht, ob sie gleich sind. Verknüpfungen an Objekten, die in beiden ausgeblendet sind, fehlen; die findet „projekt_pruefen“.';
const HIDDEN = { ausgeblendet: true };

const both = (a, b, key) => { const maps = [a, b].map((list) => new Map(list.map((x) => [x[key], x]))); return [...new Set([...maps[0].keys(), ...maps[1].keys()])].map((k) => maps.map((m) => m.get(k))); };
const valueView = (x) => (x ? { wert: x.wert, ...(x.anzeige !== undefined && { anzeige: x.anzeige }) } : HIDDEN);

export function compareParams(a, b) {
  const pairs = both(a, b, 'ref');
  const locked = ([x, y]) => x?.gesperrt || y?.gesperrt;
  const eintraege = pairs.filter((pair) => !locked(pair) && pair[0]?.wert !== pair[1]?.wert).map(([x, y]) => { const { ref, name, seite } = x ?? y; return { art: 'parameter', ref, name, seite, erstes: valueView(x), zweites: valueView(y) }; });
  return { eintraege, gesperrteFelder: pairs.filter(locked).length };
}
function compareLinks(a, b) {
  const ids = (x) => (x?.gruppenadressen ?? []).map((g) => g.id).join();
  return both(a, b, 'ko').filter(([x, y]) => ids(x) !== ids(y)).map(([x, y]) => { const { ko, nummer, name, funktion, seite } = x ?? y; return { art: 'verknuepfung', ko, nummer, name, funktion, seite, erstes: x?.gruppenadressen ?? HIDDEN, zweites: y?.gruppenadressen ?? HIDDEN }; });
}

export function createTwins({ store, project, deviceIn }) {
  return async function geraeteVergleichen({ prj, geraet, mit, nur, ...q }, { ahead, check }) {
    if (typeof mit !== 'string' || !mit) throw bad('„mit“ fehlt.');
    if (nur !== undefined && !PARTS.includes(nur)) throw bad(`„nur“ muss eines davon sein: ${PARTS.join(', ')}.`);
    const wanted = [geraet, mit].map((w) => deviceIn(project(prj), w).id);
    if (wanted[0] === wanted[1]) throw bad('„geraet“ und „mit“ sind dasselbe Gerät.');
    for (const id of wanted) await ahead(id);
    check();
    const p = project(prj);
    const devices = wanted.map((id) => deviceIn(p, id));
    if (devices[0].appId !== devices[1].appId) throw refuse('Die beiden Geräte haben nicht dieselbe Applikation. Vergleichen lassen sich nur baugleiche.', 'andereApplikation');
    const [a, b] = devices.map((d) => loadDevice(store, prj, d));
    const params = nur === 'verknuepfungen' ? { eintraege: [] } : compareParams(paramViews(a.st), paramViews(b.st));
    const links = nur === 'parameter' ? [] : compareLinks(comViews(store, prj, a, p.groupAddresses), comViews(store, prj, b, p.groupAddresses));
    return { geraet: deviceView(devices[0]), mit: deviceView(devices[1]), ...pageOf([...params.eintraege, ...links], q, ['name', 'funktion', 'seite', 'ref', 'ko']), ...(params.gesperrteFelder && { gesperrteFelder: params.gesperrteFelder }), hinweis: NOT_COMPARED };
  };
}
