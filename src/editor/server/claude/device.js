// Ein Gerät so laden, zeigen und ändern, wie es das Gerätefenster tut, ohne Berechnungen und Prüfskripte des Herstellers.
import { StoreError } from '../store/projects.js';
import { changedValues, newAllocatorErrors, newState, syncModel, useTemplate } from '../../../shared/device/state.js';
import { activeAssigns, applyAssigns, atStandard, displayValue, dptLabel, expand, fmt, renamedText, standardOf, stateMemo } from '../../../shared/core/logic.js';
import { setAll, valueForRef } from '../../../shared/core/multi-page.js';
import { calcIndex } from '../../../shared/core/calc/plan.js';
import { convertScriptValue } from '../../../shared/core/calc/script-write.js';
import { copyValues, validationsOf } from '../../../shared/platform/sandbox.js';
import { hiddenLinks, visibleComs } from '../../../shared/core/upgrade.js';
import { comFunctionText, comName, comRef, effectiveCom } from '../../../shared/core/com-settings.js';
import { VIEW_KEYS } from '../../../shared/device/state-handover.js';
import { deviceAddressText, deviceName } from '../../../shared/core/device-label.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { gaOf } from '../../../shared/core/group-addresses.js';
import { effectiveCharset } from '../../../shared/core/charset.js';
import { lockedNow, lockedSwitches, textValues } from './secrets.js';

export const TRAIL = ' › ';
const VIEW = ['lang', ...VIEW_KEYS];
export const NO_EDIT = new Set(['raw', 'none', 'picture', 'ip']);
// Rohdaten und Bilder zeigt auch das Fenster nicht als Wert
export const isData = (type) => type?.kind === 'raw' || type?.kind === 'picture';
export const MAX_CHANGES = 50;
export const refuse = (text, code, extra = {}) => new StoreError(409, text, { code, ...extra });
export const bad = (text) => new StoreError(400, text, { code: 'ungueltigeEingabe' });
// Adressen kommen je nach Quelle als Text oder als Zahl
export const sameAddress = (ia, address) => ia === address || (Number.isInteger(ia) && ia === parseAddress(address));
export const only = (none, many) => (list) => { if (list.length === 1) return list[0]; throw list.length ? refuse(many, 'mehrdeutig') : new StoreError(404, none, { code: 'nichtGefunden' }); };
export const deviceView = (d) => ({ id: d.id, adresse: deviceAddressText(d), name: deviceName(d) });

export function loadDevice(store, prj, d) {
  if (!d.pid || !d.appId) throw refuse('Das Gerät hat keine Applikation.', 'keineApplikation');
  const saved = store.getDeviceState(prj, d.id);
  const template = store.localizedTemplate(prj, d.pid, d.appId, saved?.lang ?? 'de-DE');
  if (!template) throw refuse('Die Applikation des Geräts ist nicht im Projekt.', 'keineApplikation');
  return { st: stateFrom(d, template, saved), saved, d };
}
function stateFrom(d, template, saved) {
  const st = newState(d.pid, d.appId, null, { lang: saved?.lang ?? null });
  useTemplate(st, template, saved);
  return st;
}
// Der Stand, wie ihn die App nach dem Speichern wieder lädt. Hängen Zuweisungen im Kreis voneinander ab, kann er abweichen.
export const reloaded = (dev) => stateFrom(dev.d, dev.st.template ?? dev.st.model, stateToSave(dev));

export const titleOf = (model, values, text, n, memo) => fmt(model, text, renamedText(model, values, n, memo), n.tpr);

// Sichtbare Seiten in ihrer Reihenfolge, dazu auf welcher jeder Parameter und jedes Kommunikationsobjekt zuerst steht
export function shown({ model, values }) {
  const memo = stateMemo(model, values);
  const text = textValues(model, values);
  const params = new Map();
  const coms = new Map();
  const pages = new Set();
  const titles = new Map();
  // „Read“ an einer Seite sperrt wie im Fenster nichts, es zählt nur am Parameter selbst
  (function walk(nodes, trail, hidden) {
    const page = trail.join(TRAIL);
    pages.add(page);
    for (const n of expand(nodes, values, [], memo)) {
      if (n.t === 'co' && !coms.has(n.ref)) coms.set(n.ref, page);
      if (hidden || n.access === 'None') {
        // Eine unsichtbare Seite verbirgt ihre Parameter, nicht ihre Kommunikationsobjekte
        if (n.children) walk(n.children, trail, true);
        continue;
      }
      const p = n.t === 'p' ? model.params?.[n.ref] : null;
      if (p) {
        if (p.access !== 'None' && !params.has(n.ref)) params.set(n.ref, { ref: n.ref, p, type: model.types?.[p.type], page, name: fmt(model, text, p.text || p.name, p.tpr), readOnly: p.access === 'Read' });
      } else if (n.children) {
        const title = n.t === 'ch' || n.t === 'pb' ? titleOf(model, values, text, n, memo) : '';
        const inner = title ? [...trail, title] : trail;
        if (n.id) titles.set(n.id, { title, page: inner.join(TRAIL) });
        walk(n.children, inner, false);
      }
    }
  })(model.dynamic ?? [], [], false);
  return { params, coms, pages, titles };
}
const shownParams = (st) => shown(st).params;
export const pagesOf = (st) => [...shown(st).pages];

export const computed = (model, ref) => calcIndex(model).has(ref) || validationsOf(model, ref).length > 0;
function reasonNot(model, x, assigned, locked) {
  if (locked.has(x.ref)) return 'gesperrt';
  if (!x.type || NO_EDIT.has(x.type.kind)) return 'nur im Fenster';
  if (x.readOnly || assigned.has(x.ref)) return 'schreibgeschützt';
  return computed(model, x.ref) ? 'nur im Fenster (Berechnung des Herstellers)' : null;
}

export function paramView({ model, values, defaults }, x, { assigned, locked, kurz }) {
  const reason = reasonNot(model, x, assigned, locked);
  const base = { ref: x.ref, name: x.name, seite: x.page };
  if (reason === 'gesperrt') return { ...base, gesperrt: true };
  const { kind, min, max, enums } = x.type ?? {};
  const wert = values[x.ref] ?? '';
  const anzeige = kind === 'enum' ? { anzeige: displayValue(model, values, x.ref) } : {};
  // Erst nach „gesperrt“: Schon dass ein Passwort vom Standard abweicht, verriete etwas
  const standard = atStandard(model, defaults, x.ref, values[x.ref]) ? {} : { standard: displayValue(model, { [x.ref]: standardOf(model, defaults, x.ref) }, x.ref) };
  if (kurz) return { ...base, ...(kind === 'enum' ? anzeige : { wert }), ...standard, ...(reason && { aenderbar: false }) };
  return {
    ...base, wert, ...anzeige, ...standard, ...(kind === 'enum' && { auswahl: (enums ?? []).map((e) => ({ wert: e.v, text: e.text })) }),
    typ: kind ?? null, ...(Number.isFinite(min) && { min }), ...(Number.isFinite(max) && { max }), aenderbar: !reason, ...(reason && { grund: reason }),
  };
}

export function paramViews(st, { kurz = false } = {}) {
  const how = { assigned: activeAssigns(st.model, st.values), locked: lockedNow(st.model, st.values), kurz };
  return [...shownParams(st).values()].filter((x) => !isData(x.type)).map((x) => paramView(st, x, how));
}

const realDate = (text) => { const d = new Date(`${text}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(text); };

function convert(model, values, x, raw, project) {
  const { kind, enums } = x.type;
  if (!['string', 'number', 'boolean'].includes(typeof raw)) return null;
  if (kind === 'enum') {
    const hit = (enums ?? []).find((e) => e.v === String(raw)) ?? (enums ?? []).filter((e) => e.text === raw);
    return Array.isArray(hit) ? (hit.length === 1 ? hit[0].v : null) : hit.v;
  }
  // Ganze Zahlen nicht still runden
  if ((kind === 'number' || kind === 'time') && !/^\s*-?\d+\s*$/.test(String(raw))) return null;
  if (kind === 'checkbox') return ['0', '1', 'true', 'false'].includes(String(raw)) ? valueForRef(model, values, x.ref, Number(raw === true || ['1', 'true'].includes(String(raw)))) : null;
  if (typeof raw === 'boolean' || (kind === 'date' && !(/^\d{4}-\d{2}-\d{2}$/.test(raw) && realDate(raw)))) return null;
  const r = convertScriptValue(model, values, x.ref, raw, effectiveCharset(model, { project }).charset);
  return r.text ?? null;
}

// Rechnet die Änderung auf einer Kopie durch. Speichern tut erst der Aufrufer. `switchOf` lässt versteckte Schalter zu.
export function applyParams({ st }, changes, project = null, switchOf = () => undefined) {
  const before = { model: st.model, values: copyValues(st.values) };
  const locked = lockedNow(st.model, st.values);
  const switches = lockedSwitches(st.model, st.values);
  for (const { ref, wert } of changes) {
    const x = shownParams(st).get(ref) ?? switchOf(st, ref);
    if (!x) throw refuse('Den Parameter gibt es im Gerät gerade nicht (oder er ist ausgeblendet).', 'unbekannterParameter', { ref });
    const reason = reasonNot(st.model, x, activeAssigns(st.model, st.values), lockedNow(st.model, st.values));
    if (reason) throw refuse(`Der Parameter „${x.name}“ ist nicht änderbar: ${reason}.`, reason === 'gesperrt' ? 'gesperrterParameter' : 'nichtAenderbar', { ref });
    const text = convert(st.model, st.values, x, wert, project);
    if (text === null) throw refuse(`Der Wert passt nicht zum Parameter „${x.name}“.`, 'ungueltigerWert', { ref });
    x.fits?.(text);
    const model = st.model;
    const old = st.values;
    const next = copyValues(old);
    setAll(model, next, [ref], text);
    if (newAllocatorErrors(st, next).length) throw refuse(`Mit diesem Wert für „${x.name}“ passt die Applikation nicht mehr zusammen.`, 'ungueltigerWert', { ref });
    st.values = next;
    // Kommen Parameter hinzu, können Zuweisungen der Applikation gleich auf sie wirken
    if (syncModel(st)) { applyAssigns(st.model, st.values); syncModel(st); }
    const touches = refuse(`Dieser Wert für „${x.name}“ ändert ein gesperrtes Feld mit oder gäbe es frei. Das geht nur im Fenster.`, 'gesperrterParameter', { ref });
    // Es zählt, was am Anfang gesperrt war. Was erst ein neuer Seitentitel sperrt, war bis eben offen.
    const kept = [...locked].filter((r) => st.model.params[r]);
    // Mancher Wert ist nur durch den Titel seiner Seite gesperrt. Heißt sie anders, stünde er offen da, sofort oder beim nächsten Einblenden.
    const now = lockedNow(st.model, st.values);
    const still = switches.length ? lockedSwitches(st.model, st.values) : [];
    if (kept.some((r) => !now.has(r)) || switches.some((r) => st.model.params[r] && !still.includes(r))) throw touches;
    // Bekäme ein gesperrtes Feld seinen Wert danach woandersher: immer ablehnen, sonst verriete die Antwort, ob er derselbe ist
    const [from, to] = [activeAssigns(model, old), activeAssigns(st.model, st.values)];
    if (kept.some((r) => from.get(r)?.source !== to.get(r)?.source)) throw touches;
    for (const r of new Set([...Object.keys(old), ...Object.keys(st.values)])) {
      const had = Object.hasOwn(old, r) ? old[r] : st.defaults?.[r];
      if (r === ref || !Object.hasOwn(st.values, r) || had === st.values[r]) continue;
      if (locked.has(r)) throw touches;
      if (computed(model, r) || computed(st.model, r)) throw refuse(`„${x.name}“ löst eine Berechnung des Herstellers aus, das geht nur im Fenster.`, 'nichtAenderbar', { ref });
    }
    if (computed(st.model, ref)) throw refuse(`„${x.name}“ löst eine Berechnung des Herstellers aus, das geht nur im Fenster.`, 'nichtAenderbar', { ref });
  }
  return before;
}
export const lostLinks = (before, { st, d }) => hiddenLinks(before.model, before.values, st.values, d.links ?? {}, st.model);
export const stateToSave = ({ st, saved }) => ({ ...Object.fromEntries(VIEW.filter((k) => saved?.[k] !== undefined).map((k) => [k, saved[k]])), values: changedValues(st) });

export function gaView(tree, id) {
  const f = gaOf(tree, id);
  return f ? { id, adresse: f.text, name: f.node.name ?? '', dpt: dptLabel(f.node.dpt) } : { id };
}

// Je sichtbarem Kommunikationsobjekt, was mit den Einstellungen des Geräts gilt. Namen darin sind noch ungefiltert.
export function effectiveComs(store, prj, { st: { model, values }, d }) {
  const settings = store.currentComs(prj, d, { model, values }) ?? {};
  return new Map([...visibleComs(model, values)].map(([key, { com }]) => [key.replace(/^_/, ''), effectiveCom(com, settings[comRef(d.appId, com.id)])]));
}
export function comViews(store, prj, dev, tree) {
  const { st: { model, values }, d } = dev;
  const text = textValues(model, values);
  const pageByCom = shown({ model, values }).coms;
  return [...effectiveComs(store, prj, dev)].map(([ko, c]) => {
    return {
      ko, nummer: c.number, name: comName(model, text, c), funktion: comFunctionText(model, text, c), seite: pageByCom.get(c.id) ?? '', groesse: c.size ?? null, dpt: dptLabel(c.dpt),
      flags: Object.entries(c.flags ?? {}).filter(([, on]) => on).map(([k]) => k.toUpperCase()).join(''),
      // Die erste Gruppenadresse ist die sendende
      gruppenadressen: (d.links?.[ko] ?? []).map((id) => gaView(tree, id)),
    };
  }).sort((a, b) => a.nummer - b.nummer);
}
