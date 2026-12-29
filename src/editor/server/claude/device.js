// Ein Gerät so laden, zeigen und ändern, wie es das Gerätefenster tut, ohne Berechnungen und Prüfskripte des Herstellers.
import { StoreError } from '../store/projects.js';
import { changedValues, newAllocatorErrors, newState, syncModel, useTemplate } from '../../../shared/device/state.js';
import { activeAssigns, applyAssigns, displayValue, dptLabel, expand, fmt, renamedText, stateMemo } from '../../../shared/core/logic.js';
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
import { isChoice, lockedRefs, looksSecret, textValues } from './secrets.js';

const VIEW = ['lang', ...VIEW_KEYS];
const NO_EDIT = new Set(['raw', 'none', 'picture', 'ip']);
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
  const st = newState(d.pid, d.appId, null, { lang: saved?.lang ?? null });
  useTemplate(st, template, saved);
  return { st, saved, d };
}

const titleOf = (model, values, text, n, memo) => fmt(model, text, renamedText(model, values, n, memo), n.tpr);

function shownParams({ model, values }) {
  const memo = stateMemo(model, values);
  const text = textValues(model, values);
  const out = new Map();
  (function walk(nodes, trail, ro) {
    for (const n of expand(nodes, values, [], memo)) {
      if (n.access === 'None') continue;
      const p = n.t === 'p' ? model.params?.[n.ref] : null;
      if (p) {
        if (p.access !== 'None' && !out.has(n.ref)) out.set(n.ref, { ref: n.ref, p, type: model.types?.[p.type], page: trail.join(' › '), name: fmt(model, text, p.text || p.name, p.tpr), readOnly: ro || p.access === 'Read' });
      } else if (n.children) {
        const title = n.t === 'ch' || n.t === 'pb' ? titleOf(model, values, text, n, memo) : '';
        walk(n.children, title ? [...trail, title] : trail, ro || n.access === 'Read');
      }
    }
  })(model.dynamic ?? [], [], false);
  return out;
}

const computed = (model, ref) => calcIndex(model).has(ref) || validationsOf(model, ref).length > 0;
function reasonNot(model, x, assigned) {
  // Der angezeigte Titel kann erst durch einen eingesetzten Wert nach Geheimnis klingen
  if (lockedRefs(model).has(x.ref) || (!isChoice(x.type) && [x.name, x.page].some(looksSecret))) return 'gesperrt';
  if (!x.type || NO_EDIT.has(x.type.kind)) return 'nur im Fenster';
  if (x.readOnly || assigned.has(x.ref)) return 'schreibgeschützt';
  return computed(model, x.ref) ? 'nur im Fenster (Berechnung des Herstellers)' : null;
}

function paramView(model, values, x, assigned) {
  const reason = reasonNot(model, x, assigned);
  const base = { ref: x.ref, name: x.name, seite: x.page };
  if (reason === 'gesperrt') return { ...base, gesperrt: true };
  const { kind, min, max, enums } = x.type ?? {};
  return {
    ...base, wert: values[x.ref] ?? '', ...(kind === 'enum' && { anzeige: displayValue(model, values, x.ref), auswahl: (enums ?? []).map((e) => ({ wert: e.v, text: e.text })) }),
    typ: kind ?? null, ...(Number.isFinite(min) && { min }), ...(Number.isFinite(max) && { max }), aenderbar: !reason, ...(reason && { grund: reason }),
  };
}

export function paramViews(st) {
  const assigned = activeAssigns(st.model, st.values);
  return [...shownParams(st).values()].filter((x) => x.type?.kind !== 'raw' && x.type?.kind !== 'picture').map((x) => paramView(st.model, st.values, x, assigned));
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

// Rechnet die Änderung auf einer Kopie durch. Speichern tut erst der Aufrufer.
export function applyParams({ st }, changes, project = null) {
  const before = { model: st.model, values: copyValues(st.values) };
  for (const { ref, wert } of changes) {
    const x = shownParams(st).get(ref);
    if (!x) throw refuse('Den Parameter gibt es im Gerät gerade nicht (oder er ist ausgeblendet).', 'unbekannterParameter', { ref });
    const reason = reasonNot(st.model, x, activeAssigns(st.model, st.values));
    if (reason) throw refuse(`Der Parameter „${x.name}“ ist nicht änderbar: ${reason}.`, reason === 'gesperrt' ? 'gesperrterParameter' : 'nichtAenderbar', { ref });
    const text = convert(st.model, st.values, x, wert, project);
    if (text === null) throw refuse(`Der Wert passt nicht zum Parameter „${x.name}“.`, 'ungueltigerWert', { ref });
    const model = st.model;
    const old = st.values;
    const next = copyValues(old);
    setAll(model, next, [ref], text);
    if (newAllocatorErrors(st, next).length) throw refuse(`Mit diesem Wert für „${x.name}“ passt die Applikation nicht mehr zusammen.`, 'ungueltigerWert', { ref });
    st.values = next;
    // Kommen Parameter hinzu, können Zuweisungen der Applikation gleich auf sie wirken
    if (syncModel(st)) { applyAssigns(st.model, st.values); syncModel(st); }
    const locked = lockedRefs(st.model);
    for (const r of new Set([...Object.keys(old), ...Object.keys(st.values)])) {
      const was = Object.hasOwn(old, r) ? old[r] : st.defaults?.[r];
      if (r === ref || !Object.hasOwn(st.values, r) || was === st.values[r]) continue;
      if (locked.has(r)) throw refuse(`„${x.name}“ ändert ein gesperrtes Feld mit.`, 'gesperrterParameter', { ref });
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

export function comViews(store, prj, { st, d }, tree) {
  const { model, values } = st;
  const text = textValues(model, values);
  const settings = store.currentComs(prj, d, { model, values }) ?? {};
  return [...visibleComs(model, values)].map(([key, { com }]) => {
    const c = effectiveCom(com, settings[comRef(d.appId, com.id)]);
    const ko = key.replace(/^_/, '');
    return {
      ko, nummer: c.number, name: comName(model, text, c), funktion: comFunctionText(model, text, c), groesse: c.size ?? null, dpt: dptLabel(c.dpt),
      flags: Object.entries(c.flags ?? {}).filter(([, on]) => on).map(([k]) => k.toUpperCase()).join(''),
      // Die erste Gruppenadresse ist die sendende
      gruppenadressen: (d.links?.[ko] ?? []).map((id) => gaView(tree, id)),
    };
  }).sort((a, b) => a.nummer - b.nummer);
}
