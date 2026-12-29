// Welche Parameter der Claude-Zugang nie zeigt und nie ändert. Strenger als share-secrets.js: Im Zweifel gesperrt.
import { siblings } from '../../../shared/core/logic.js';
import { isSecretParam } from '../../../shared/core/share-secrets.js';

const WORDS = [
  /pass(?:wor|phrase|code|key)/i, /kennw/i, /pwd/i, /geheim/i, /secret/i, /token/i, /credential/i, /zugang/i, /anmelde/i, /log-?in/i,
  /(?<![a-zäöü])(?:user|username|benutzer|benutzername)(?![a-zäöü])/i, /[a-z]User(?:name)?(?![a-z])/,
  /(?<!de|en)[ck]ode(?!r|c)/i, /schl(?:ü|ue)ssel/i, /(?<![a-z])keys?(?![a-z])/i, /[a-z]Keys?(?![a-z])/, /keyring/i, /backbone/i,
  /(?<![a-zäöü])p(?:in|uk)s?(?![a-zäöü])/i, /[a-z]Pin(?![a-z])/, /fdsk/i, /zertifikat/i, /certificate/i, /ssid/i, /w-?lan/i, /wi-?fi/i, /wpa/i, /psk/i, /mqtt/i,
];
export const looksSecret = (text) => typeof text === 'string' && WORDS.some((re) => re.test(text));
const CHOICE = new Set(['enum', 'checkbox']);
// Auswahlen verraten nichts: „WLAN: ein/aus“ bleibt lesbar
export const isChoice = (type) => CHOICE.has(type?.kind);

const cache = new WeakMap();
export function lockedRefs(model) {
  if (cache.has(model)) return cache.get(model);
  const locked = new Set();
  const assigns = [];
  const typeOf = (ref) => model.types?.[model.params?.[ref]?.type];
  const open = (ref) => isChoice(typeOf(ref));
  for (const [ref, p] of Object.entries(model.params ?? {})) {
    if (typeOf(ref)?.kind === 'ip' || isSecretParam(p, typeOf(ref)) || (!open(ref) && [p.name, p.text].some(looksSecret))) locked.add(ref);
  }
  // Heißt das Feld nur „Wert“, die Seite darüber aber „WLAN-Zugang“, zählt die Seite, auch wenn sie erst durch Umbenennen so heißt
  const kids = ['children', 'whens', 'default'];
  const renamed = new Set();
  (function walk(v) {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    if (v.t === 'rn' && looksSecret(v.text)) renamed.add(v.ref);
    for (const k of kids) if (v[k]) walk(v[k]);
  })(model.dynamic ?? []);
  (function walk(v, secret) {
    if (Array.isArray(v)) { for (const x of v) walk(x, secret); return; }
    if (!v || typeof v !== 'object') return;
    if (v.t === 'as') assigns.push(v);
    if (v.t === 'p' && v.ref && secret && !open(v.ref)) locked.add(v.ref);
    const here = secret || (!!v.children && (renamed.has(v.id) || [v.text, v.name].some(looksSecret)));
    for (const k of kids) if (v[k]) walk(v[k], here);
  })(model.dynamic ?? [], false);
  // Ein gesperrter Wert bleibt gesperrt, wenn die Applikation ihn in einen anderen Parameter überträgt, und ebenso das Feld, aus dem er stammt
  for (let size = -1; size !== locked.size;) {
    size = locked.size;
    // Mehrere Anzeigen desselben Parameters
    for (const ref of [...locked]) if (model.params?.[ref]?.pid) for (const r of siblings(model, ref)) if (!open(r)) locked.add(r);
    for (const a of assigns) {
      if (!a.target || !a.source) continue;
      if (locked.has(a.source)) locked.add(a.target);
      else if (locked.has(a.target) && !open(a.source)) locked.add(a.source);
    }
    for (const c of model.calcs ?? []) {
      const refs = [...(c.L ?? []), ...(c.R ?? [])].map((r) => r.ref);
      if (refs.some((r) => locked.has(r))) for (const r of refs) locked.add(r);
    }
  }
  cache.set(model, locked);
  return locked;
}

// Werte zum Einsetzen in Texte: Seiten- und Objektnamen können sonst den Inhalt eines gesperrten Feldes zeigen
export function textValues(model, values) {
  const out = { ...values };
  for (const ref of lockedRefs(model)) out[ref] = '';
  return out;
}
