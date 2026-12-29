// Aus einer Antwort des MCP-Servers das Wenige, was der MCP-Tab zeigt. Eine feste Auswahl: Was hier nicht genannt ist, kommt nicht hinein.
const MAX_ROWS = 50;
const MAX_TEXT = 200;
const MAX_CELLS = 20_000;

const text = (v) => (v === null || v === undefined ? null : String(v).replace(/\p{Cc}+/gu, ' ').slice(0, MAX_TEXT));
const count = (v) => (Number.isInteger(v) ? v : null);
const listOf = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : []);
const cut = (rows) => ({ rows: rows.slice(0, MAX_ROWS), ...(rows.length > MAX_ROWS && { more: rows.length - MAX_ROWS }) });

const keyOf = (x) => x.ref ?? x.ko ?? x.id;
const labelOf = (x) => text(x.ref !== undefined ? x.name : x.ko !== undefined ? [x.nummer, x.name].filter((v) => v !== undefined && v !== '').join(' ') : x.adresse ?? x.name);
const linksOf = (x) => listOf(x?.gruppenadressen).map((g) => g.adresse ?? '?').join(', ');
const FIELDS = [['name', (x) => x.name ?? ''], ['dpt', (x) => x.dpt ?? ''], ['room', (x) => x.raum ?? ''], ['links', linksOf]];

// Ein Parameter ohne Wert, der nicht ausgeblendet ist, ist gesperrt. Dann fällt auch der Wert der anderen Seite weg.
const lockedParam = (x) => !!x && x.ausgeblendet !== true && x.wert === undefined;
const paramValue = (x) => (!x || x.ausgeblendet ? null : text(x.anzeige ?? x.wert));
function rowsOf(before, after) {
  const x = before ?? after;
  const label = labelOf(x);
  if (x.ref !== undefined) return [{ label, page: text(x.seite), field: 'value', ...(lockedParam(before) || lockedParam(after) ? { locked: true } : { before: paramValue(before), after: paramValue(after) }) }];
  if (!before || !after) return [{ label, field: before ? 'removed' : 'added', before: before ? text(before.name) : null, after: after ? text(after.name) : null }];
  const rows = FIELDS.filter(([, get]) => get(before) !== get(after)).map(([field, get]) => ({ label, field, before: text(get(before)), after: text(get(after)) }));
  // Von einer Beschreibung nur, dass es um sie ging: Dort stehen oft Zugangsdaten
  if (before.beschreibung !== undefined) rows.push({ label, field: 'description' });
  return rows;
}

export function changeResult(body) {
  if (body.vorher !== undefined && (typeof body.vorher === 'string' || body.nachher?.verbindung !== undefined)) return { rows: [{ label: null, field: 'connection', before: null, after: text(body.nachher?.name) }], count: 1 };
  const before = new Map(listOf(body.vorher).map((x) => [keyOf(x), x]));
  const after = new Map(listOf(body.nachher).map((x) => [keyOf(x), x]));
  const keys = [...new Set([...before.keys(), ...after.keys()])];
  return { count: keys.length, ...cut(keys.flatMap((k) => rowsOf(before.get(k), after.get(k)))), ...(typeof body.hinweis === 'string' && /schon so/.test(body.hinweis) && { unchanged: true }) };
}

// Worum es ging, wenn es kein Gerät ist: eine Linie oder eine Gruppenadresse
export const targetOf = ({ line, group }) => (typeof line === 'string' ? { line: text(line) } : group?.adresse ? { group: text(group.adresse), name: text(group.name) } : null);

export function readResult(action, body) {
  if (action?.endsWith('Vorbereiten') && action !== 'programmierenVorbereiten') return { prepared: true };
  if (action === 'programmierenVorbereiten') return { mode: body.art === 'ganz' ? 'full' : 'partial', upToDate: body.schonAktuell === true };
  const list = body.projekte ?? body.verbindungen;
  return { count: count(body.gesamt) ?? (Array.isArray(list) ? list.length : null) };
}

const MODE = { 'programmieren (ganz)': 'full', 'programmieren (teilweise)': 'partial' };
const STATE = { done: 'done', cancelled: 'cancelled' };
const linkRow = (field) => (x) => ({ label: text(x.gruppenadresse), field, before: null, after: text([x.ko, x.objekt].filter((v) => v !== undefined && v !== '').join(' ')) });

function readDevice(r) {
  const v = r.verknuepfungen;
  return {
    reachable: r.erreichbar === true, sameApp: r.applikation?.gleich ?? null,
    ...(v && !v.fehler && { links: { same: count(v.gleich), missing: v.fehlenImGeraet.length, extra: v.nurImGeraet.length }, ...cut([...v.fehlenImGeraet.map(linkRow('missing')), ...v.nurImGeraet.map(linkRow('extra'))]) }),
  };
}
const comparison = (r, cells) => ({
  equal: r.gleich, compared: count(r.verglichen), differ: count(r.unterschiede), unread: count(r.nichtVerglichen),
  ...cut(r.abweichend.map((x) => ({ label: text(x.name), page: text(x.seite), field: 'value', ...(x.gesperrt ? { locked: true } : { before: text(x.imGeraet), after: text(x.imProjekt) }) }))),
  ...(typeof cells === 'string' && cells.length <= MAX_CELLS && { cells }),
});

// Nur Datentypen, in denen kein Code stecken kann. Texte (4, 16, 28), Zugangsdaten (15) und lange Zahlen zeigt der Tab nicht.
const HARMLESS = new Set(['1', '2', '3', '5', '9', '10', '11', '14', '17', '18', '20', '26']);
const NAMED = new Set(['1', '17', '18', '26']); // Schalten und Szenen: Hier sagt die Bedeutung mehr als die Zahl
function sentResult(ergebnis, order) {
  const { wert, bedeutung, datentyp } = order.target;
  const main = String(datentyp).split('.')[0];
  return { sent: ergebnis?.gesendet ?? null, confirmed: order.sent === true, value: HARMLESS.has(main) ? text(NAMED.has(main) ? bedeutung ?? wert : wert) : null };
}
// Wer fehlt und wer nicht im Projekt steht, das andere ist unauffällig
const scanned = (r) => {
  const unknown = r.gefunden.filter((d) => !d.imProjekt.length);
  return {
    found: r.gefunden.length, unknown: unknown.length, silent: r.antwortenNicht.length, unchecked: r.nichtPruefbar.length,
    ...cut([...r.antwortenNicht.map((d) => ({ label: text(d.adresse), field: 'silent', before: null, after: text(d.name) })), ...unknown.map((d) => ({ label: text(d.adresse), field: 'unknown', before: null, after: text(d.applikation) }))]),
  };
};
const written = (r, order) => ({ mode: MODE[order.art] ?? null, written: r?.geschrieben ?? null, unloaded: r?.entladen ?? null, restarted: r?.neustart === true, upToDate: r?.schonAktuell === true || r?.schonEntladen === true });
const RESULTS = {
  programmierenStarten: written, geraetEntladen: written, telegrammSenden: sentResult,
  geraetNeustarten: (r) => ({ restarted: r?.neustart ?? null, alive: r?.antwortetWieder ?? null }),
  parameterVergleichen: (r, order) => r && comparison(r, order.cells), linieScannen: (r) => r && scanned(r), geraetAuslesen: (r) => r && readDevice(r),
};

export function orderResult(action, order) {
  const { ergebnis, fehler } = order.view() ?? {}; // ein abgebrochenes Auslesen sagt nichts
  const result = RESULTS[action]?.(ergebnis, order) ?? null;
  // „Nicht erreichbar“ meldet das Auslesen als fertig. Wer zusieht, soll es nicht für gelungen halten.
  const silent = result?.reachable === false;
  return { state: silent ? 'failed' : STATE[order.state] ?? 'failed', code: fehler ? text(fehler.code) : silent ? text(ergebnis.fehler?.code ?? 'noReply') : null, result };
}
