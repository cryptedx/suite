// Versteckte Schalter: Parameter, an denen eine Bedingung hängt, die der Hersteller aber ohne Zugriff oder nur auf unsichtbaren Seiten angelegt hat.
// Nicht dabei: reine Speicherwerte, Rechengrößen, Geheimes und was über eine andere Einstellung ohnehin sichtbar wird.
import { activeParamRefs } from '../core/active-refs.js';
import { candidateValues } from '../core/branch-infer.js';
import { calcIndex } from '../core/calc/plan.js';
import { comFunctionText, comName } from '../core/com-settings.js';
import { applyAssigns, assignHistory, displayValue, dptLabel, dynamicEffect, expand, fmt, occurrences, setAssignHistory, siblings, stateMemo } from '../core/logic.js';
import { setAll, valueFits, valueForRef } from '../core/multi-page.js';
import { isSecretParam, maskedValue } from '../core/share-secrets.js';
import { hiddenLinks, visibleComs } from '../core/upgrade.js';
import { newAllocatorErrors, syncModel } from './state.js';

function placesOf(model) {
  const seen = new Set();
  const assigned = new Set();
  const chooses = new Map();
  (function walk(nodes, hidden) {
    for (const n of nodes ?? []) {
      if (n.t === 'choose') { chooses.set(n.ref, [...(chooses.get(n.ref) ?? []), n]); for (const w of n.whens) walk(w.children, hidden); }
      else if (n.t === 'as') { if (n.target) assigned.add(n.target); }
      else if (n.t === 'p') { if (!hidden && n.access !== 'None' && model.params[n.ref] && model.params[n.ref].access !== 'None') seen.add(model.params[n.ref].pid); }
      else walk(n.children, hidden || n.access === 'None');
    }
  })(model.dynamic, false);
  return { seen, assigned, chooses };
}

// Was ein Schalter steuert und es ohne ihn nirgends gibt: Parameter in allen Fassungen und Kommunikationsobjekte. Was Module erst mitbringen, fehlt.
const targets = new WeakMap();
export function switchTargets(model, ref) {
  if (!targets.has(model)) {
    const all = new Map();
    const add = (key, item, chain) => { const old = all.get(key); all.set(key, { item: old?.item ?? item, refs: old ? old.refs.filter((r) => chain.includes(r)) : chain }); };
    (function walk(nodes, chain, hidden) {
      for (const n of nodes ?? []) {
        if (n.t === 'choose') for (const w of n.whens) walk(w.children, [...chain, n.ref], hidden);
        else if (n.t === 'co') { if (model.coms?.[n.ref]) add(model.coms[n.ref].oid, { t: 'co', ref: n.ref }, chain); }
        else if (n.t === 'p') { const p = model.params[n.ref]; if (p && p.access !== 'None' && n.access !== 'None' && !hidden) add(p.pid, { t: 'p', ref: n.ref }, chain); }
        else walk(n.children, chain, hidden || n.access === 'None');
      }
    })(model.dynamic, [], false);
    targets.set(model, [...all.values()]);
  }
  return targets.get(model).filter((x) => x.refs.includes(ref)).map((x) => x.item);
}
const comView = ({ model, values }, com) => ({ number: com.number, name: comName(model, values, com), fn: comFunctionText(model, values, com) });
export const comText = ({ number, name, fn }) => [`${number}`, name, fn].filter(Boolean).join(' · ');
export const targetName = (model, values, { t, ref }) => (t === 'p' ? switchName(model, values, ref) : comText(comView({ model, values }, model.coms[ref])));
// Manche geben nur Platzhalter frei
const isPlaceholder = (model, { t, ref }) => { const x = t === 'p' ? model.params[ref] : model.coms[ref]; return /^\s*dummy/i.test(x.text || x.name || ''); };

const bringsModules = (model, chooses) => chooses.some((c) => c.whens.some((w) => model.moduleWhens?.has(w)));

const found = new WeakMap();
export function hiddenSwitches(model) {
  if (found.has(model)) return found.get(model);
  const { seen, assigned, chooses } = placesOf(model);
  const calcs = calcIndex(model);
  const list = [...chooses].filter(([ref, own]) => {
    const p = model.params?.[ref];
    if (!p || seen.has(p.pid)) return false;
    // Was für eine Fassung des Parameters gilt, gilt für alle: Im Gerät teilen sie sich eine Stelle
    const all = siblings(model, ref);
    if (all.some((r) => assigned.has(r) || calcs.has(r) || isSecretParam(model.params[r], model.types?.[model.params[r].type]))) return false;
    // Eine Bedingung gilt nur, wenn ihr Parameter irgendwo steht. Stehen mehrere Fassungen da, ist offen, welche ins Gerät kommt.
    if (all.filter((r) => occurrences(model, r).length).join() !== ref) return false;
    if (!own.some((c) => c.whens.some((w) => w.children?.length)) && !bringsModules(model, own)) return false;
    const [first, ...rest] = candidateValues(model, ref).map((v) => valueForRef(model, {}, ref, v)).filter((v) => v !== null);
    return rest.some((v) => dynamicEffect(model, ref, first, v).branches);
  }).map(([ref]) => ref);
  const useful = new Map(list.map((ref) => [ref, bringsModules(model, chooses.get(ref)) || switchTargets(model, ref).some((x) => !isPlaceholder(model, x))]));
  list.sort((a, b) => useful.get(b) - useful.get(a));
  found.set(model, list);
  return list;
}

// Steht er gerade in einem abgewählten Zweig, bekommt das Gerät beim Laden ohnehin den Standard
export const switchWorks = (model, values, ref) => activeParamRefs(model, values).has(ref);

export const switchName = (model, values, ref) => { const p = model.params[ref]; return fmt(model, values, p.text || p.name, p.tpr) || ref; };

function visibleParams(model, values) {
  const memo = stateMemo(model, values);
  const out = new Map();
  (function walk(nodes, page) {
    for (const n of expand(nodes ?? [], values, [], memo)) {
      if (n.access === 'None') continue;
      if (n.t === 'p') { if (model.params[n.ref] && model.params[n.ref].access !== 'None') out.set(n.ref, { name: switchName(model, values, n.ref), value: displayValue(model, values, n.ref), page }); }
      else walk(n.children, n.t === 'pb' ? n.id : page);
    }
  })(model.dynamic, '');
  return out;
}

const viewOf = ({ model, values }) => ({ params: visibleParams(model, values), coms: visibleComs(model, values) });
function onlyIn(a, b, st) {
  const coms = [...a.coms].filter(([k]) => !b.coms.has(k)).map(([, { com }]) => comView(st, com));
  return { params: [...a.params].filter(([r]) => !b.params.has(r)).map(([, x]) => x.name), coms: coms.sort((x, y) => x.number - y.number) };
}

// Dasselbe Objekt in anderer Fassung: Eine Verknüpfung bleibt daran, bedeutet aber womöglich etwas anderes
function swapped(old, now, before, after) {
  const text = (st, com) => { const { name, fn } = comView(st, com); return [name, fn, dptLabel(com.dpt)].filter(Boolean).join(' · '); };
  return [...now.coms].filter(([k]) => old.coms.has(k)).map(([k, { com }]) => ({ name: `${com.number}`, before: text(before, old.coms.get(k).com), after: text(after, com) })).filter((x) => x.before !== x.after);
}

// Manche Schalter tauschen eine Einstellung gegen eine gleichnamige auf derselben Seite, oft nur mit mehr Auswahl. Für den Nutzer ist das dieselbe.
// Der eingestellte Wert kommt dabei nicht mit. Steht der Name mehrfach auf der Seite, ist offen, was zusammengehört.
function replaced(old, now) {
  const groups = (a, b) => Map.groupBy([...a.params].filter(([r]) => !b.params.has(r)), ([, x]) => JSON.stringify([x.page, x.name]));
  const [gone, appears] = [groups(old, now), groups(now, old)];
  return [...gone].filter(([k, list]) => list.length === 1 && appears.get(k)?.length === 1).map(([k, [[before]]]) => ({ before, after: appears.get(k)[0][0] }));
}

export function changedView(model, ref, { name, before, after }) {
  const p = model.params[ref];
  const shown = (v) => maskedValue(p, model.types?.[p.type], v);
  return { name, before: shown(before), after: shown(after) };
}

// Rechnet auf einer Kopie. `null`: Der Wert passt nicht. Berechnungen des Herstellers laufen hier nicht mit.
export function previewSwitch(st, links, ref, value) {
  if (!valueFits(st.model, ref, value, st.values)) return null;
  const next = { ...st, values: { ...st.values }, defaults: { ...st.defaults } };
  setAssignHistory(next.values, assignHistory(st.values));
  setAll(next.model, next.values, [ref], value);
  if (newAllocatorErrors(st, next.values).length) return null;
  if (syncModel(next)) { applyAssigns(next.model, next.values); syncModel(next); }
  const [old, now] = [viewOf(st), viewOf(next)];
  const pairs = replaced(old, now);
  const wasOf = new Map(pairs.map((x) => [x.after, x.before]));
  const was = (r) => old.params.get(wasOf.get(r) ?? r);
  const changed = [...now.params].filter(([r, x]) => r !== ref && was(r) && was(r).value !== x.value).map(([r, x]) => changedView(next.model, r, { name: x.name, before: was(r).value, after: x.value }));
  const typeOf = ({ model }, r) => JSON.stringify(model.types[model.params[r].type]);
  const choices = pairs.filter((x) => typeOf(st, x.before) !== typeOf(next, x.after)).map((x) => now.params.get(x.after).name);
  for (const x of pairs) { old.params.delete(x.before); now.params.delete(x.after); }
  return { choices, appears: onlyIn(now, old, next), gone: onlyIn(old, now, st), changed: [...swapped(old, now, st, next), ...changed], links: hiddenLinks(st.model, st.values, next.values, links ?? {}, next.model) };
}
