// Welche Parameter der Claude-Zugang nie zeigt und nie ändert. Strenger als share-secrets.js: Im Zweifel gesperrt.
import { isGuardPassword } from '../guard/known.js';
import { fmt, siblings } from '../../../shared/core/logic.js';
import { isSecretParam } from '../../../shared/core/share-secrets.js';
import { hiddenSwitches } from '../../../shared/device/hidden-switches.js';

const WORDS = [
  /pass(?:wor|phrase|code|key)/i, /kennw/i, /pwd/i, /geheim/i, /secret/i, /token/i, /credential/i, /zugang/i, /anmelde/i, /log-?in/i,
  /(?<![a-zäöü])(?:user|username|benutzer|benutzername)(?![a-zäöü])/i, /[a-z]User(?:name)?(?![a-z])/,
  /(?<!de|en)[ck]ode(?!r|c)/i, /schl(?:ü|ue)ssel/i, /(?<![a-z])keys?(?![a-z])/i, /[a-z]Keys?(?![a-z])/, /keyring/i, /backbone/i,
  /(?<![a-zäöü])p(?:in|uk)s?(?![a-zäöü])/i, /[a-z]Pin(?![a-z])/, /fdsk/i, /zertifikat/i, /certificate/i, /ssid/i, /w-?lan/i, /wi-?fi/i, /wpa/i, /psk/i, /mqtt/i,
];
export const looksSecret = (text) => typeof text === 'string' && WORDS.some((re) => re.test(text));
// Haupttypen, in denen kein Code stecken kann. Texte (4, 16, 28), Zugangsdaten (15) und lange Zahlen fehlen mit Absicht.
// Danach richtet sich, was der Tab „MCP“ zeigt und welche Gruppenadressen mit geheim klingendem Namen ein KI-Programm lesen darf.
export const CODE_FREE_DPTS = new Set(['1', '2', '3', '5', '9', '10', '11', '14', '17', '18', '20', '26']);
const CHOICE = new Set(['enum', 'checkbox']);
// Auswahlen verraten nichts: „WLAN: ein/aus“ bleibt lesbar
export const isChoice = (type) => CHOICE.has(type?.kind);

const KIDS = ['children', 'whens', 'default'];
const caches = [new WeakMap(), new WeakMap()];
// `choices`: auch Auswahlen sperren, für versteckte Einstellungen.
// Was am Modell selbst feststeht: die gesperrten Felder und alle Texte, die erst mit einem eingesetzten Wert nach Geheimnis klingen könnten
function factsOf(model, choices = false) {
  const cache = caches[Number(choices)];
  if (cache.has(model)) return cache.get(model);
  const locked = new Set();
  const assigns = [];
  const filled = [];
  const typeOf = (ref) => model.types?.[model.params?.[ref]?.type];
  const open = (ref) => !choices && isChoice(typeOf(ref));
  const fill = (tpr, texts, refs) => { const own = texts.filter((x) => x?.includes('{{')); if (tpr && own.length) filled.push({ tpr, texts: own, refs }); };
  for (const [ref, p] of Object.entries(model.params ?? {})) {
    if (typeOf(ref)?.kind === 'ip' || isSecretParam(p, typeOf(ref)) || isGuardPassword(ref) || (!open(ref) && [p.name, p.text].some(looksSecret))) locked.add(ref);
    if (!open(ref)) fill(p.tpr, [p.name, p.text], [ref]);
  }
  // Heißt das Feld nur „Wert“, die Seite darüber aber „WLAN-Zugang“, zählt die Seite, auch wenn sie erst durch Umbenennen so heißt
  const renamed = new Map();
  (function walk(v) {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    if (v.t === 'rn') renamed.set(v.ref, [...(renamed.get(v.ref) ?? []), v.text]);
    for (const k of KIDS) if (v[k]) walk(v[k]);
  })(model.dynamic ?? []);
  (function walk(v, secret, above) {
    if (Array.isArray(v)) { for (const x of v) walk(x, secret, above); return; }
    if (!v || typeof v !== 'object') return;
    if (v.t === 'as') assigns.push(v);
    if (v.t === 'p' && v.ref && !open(v.ref)) { if (secret) locked.add(v.ref); for (const refs of above) refs.push(v.ref); }
    const texts = v.children ? [v.text, v.name, ...(renamed.get(v.id) ?? [])] : [];
    const refs = v.children && v.tpr ? [] : null;
    if (refs) fill(v.tpr, texts, refs);
    for (const k of KIDS) if (v[k]) walk(v[k], secret || texts.some(looksSecret), refs ? [...above, refs] : above);
  })(model.dynamic ?? [], false, []);
  // Ein gesperrter Wert bleibt gesperrt, wenn die Applikation ihn in einen anderen Parameter überträgt, und ebenso das Feld, aus dem er stammt
  const spread = (start) => {
    const out = new Set(start);
    for (let size = -1; size !== out.size;) {
      size = out.size;
      // Mehrere Anzeigen desselben Parameters
      for (const ref of [...out]) if (model.params?.[ref]?.pid) for (const r of siblings(model, ref)) if (!open(r)) out.add(r);
      for (const a of assigns) {
        if (!a.target || !a.source) continue;
        if (out.has(a.source)) out.add(a.target);
        else if (out.has(a.target) && !open(a.source)) out.add(a.source);
      }
      for (const c of model.calcs ?? []) {
        const refs = [...(c.L ?? []), ...(c.R ?? [])].map((r) => r.ref);
        if (refs.some((r) => out.has(r))) for (const r of refs) out.add(r);
      }
    }
    return out;
  };
  const facts = { locked: spread(locked), filled, spread, byNames: new Map() };
  cache.set(model, facts);
  return facts;
}
// Immer gesperrt, gleich was im Gerät steht
export const lockedRefs = (model) => factsOf(model).locked;

const without = (values, refs) => { const out = Object.create(values); for (const ref of refs) out[ref] = ''; return out; };
function lockedIn(model, values, choices) {
  const { locked, filled, spread, byNames } = factsOf(model, choices);
  const text = without(values, lockedRefs(model));
  const hits = filled.filter(({ tpr, texts }) => texts.some((x) => looksSecret(fmt(model, text, x, tpr))));
  if (!hits.length) return { locked, names: [] };
  const key = hits.map((x) => filled.indexOf(x)).join();
  if (!byNames.has(key)) {
    const under = (list) => spread([...locked, ...list.flatMap((x) => x.refs)]);
    // Ein Name, den auch etwas anderes sperrt, bleibt verborgen
    byNames.set(key, { locked: under(hits), names: hits.map((x) => x.tpr).filter((ref) => !under(hits.filter((x) => x.tpr !== ref)).has(ref)) });
  }
  return byNames.get(key);
}
// Gesperrt beim jetzigen Stand: auch was gerade ausgeblendet ist und an irgendeiner Stelle unter einem solchen Titel steht. Die einzige Regel dafür.
export const lockedNow = (model, values) => lockedIn(model, values).locked;
// Versteckte Schalter sind strenger gesperrt: auch als Auswahl, denn anders als „WLAN: ein/aus“ steht ihr Wert sonst nirgends
export function lockedSwitches(model, values) {
  const locked = lockedIn(model, values, true).locked;
  return locked.size ? hiddenSwitches(model).filter((ref) => locked.has(ref)) : [];
}

// Werte zum Einsetzen in Texte: Seiten- und Objektnamen können sonst den Inhalt eines gesperrten Feldes zeigen.
// Der Name, der eine Seite sperrt, steht dort ohnehin und bleibt lesbar.
export function textValues(model, values) {
  const { locked, names } = lockedIn(model, values);
  return without(values, [...locked].filter((ref) => !names.includes(ref)));
}
