// Änderungen an einer Kopie des Geräts ausprobieren und sagen, was sie bewirken. Gespeichert wird hier nichts.
import { StoreError } from '../store/projects.js';
import { displayValue, dptLabel } from '../../../shared/core/logic.js';
import { visibleComs } from '../../../shared/core/upgrade.js';
import { comFunctionText, comName } from '../../../shared/core/com-settings.js';
import { applyParams, gaView, isData, lostLinks, paramViews, reloaded, shown } from './device.js';
import { textValues } from './secrets.js';

const MAX_LISTED = 30;
const MORE_TRIES = 20;
const LEFT_OUT = 'Was auch an einem gesperrten Feld hängt, fehlt unter „erscheint“, „verschwindet“ und „wechseltFassung“.';
const listed = (name, list) => (list.length ? { [name]: { gesamt: list.length, eintraege: list.slice(0, MAX_LISTED) } } : {});

// `applyParams` ersetzt `values` und `model`, ergänzt aber `defaults`
const copyOf = (dev) => ({ ...dev, st: { ...dev.st, defaults: { ...dev.st.defaults } } });
// `change` ändert die Kopie. Danach zählt, was nach dem Speichern wirklich dastünde.
export function tryOut(dev, change) {
  const copy = copyOf(dev);
  const result = change(copy);
  if (result) copy.st = reloaded(copy);
  return { copy, result };
}

// Probiert Reihenfolgen durch: Was gerade ausgeblendet oder festgehalten ist, kommt später dran. Geht es so nicht weiter, beginnt es mit einem anderen Wert.
export function applyInOrder(dev, changes, project, until = Infinity) {
  let left = (changes.length * (changes.length + 1)) / 2 + MORE_TRIES;
  const from = (now, rest) => {
    if (!rest.length) { dev.st = now.st; return []; }
    for (const [i, change] of rest.entries()) {
      if (--left < 0 || Date.now() > until) return null;
      const next = copyOf(now);
      try { applyParams(next, [change], project); } catch (e) { if (e instanceof StoreError) continue; throw e; }
      const order = from(next, [...rest.slice(i + 1), ...rest.slice(0, i)]);
      if (order) return [change, ...order];
    }
    return null;
  };
  return from(dev, changes);
}

function inView({ model, values }) {
  const { params, coms: pageByCom } = shown({ model, values });
  const text = textValues(model, values);
  const out = new Map();
  for (const x of params.values()) if (!isData(x.type)) out.set(x.ref, { art: 'parameter', name: x.name, seite: x.page });
  for (const [key, { com }] of visibleComs(model, values)) out.set(key, { art: 'ko', nummer: com.number, name: comName(model, text, com), funktion: comFunctionText(model, text, com), seite: pageByCom.get(com.id) ?? '' });
  return out;
}

// Dasselbe Objekt in anderer Fassung: Eine Verknüpfung bleibt daran, bedeutet aber womöglich etwas anderes
function swapped(before, after, tied) {
  const view = ({ model, values }) => {
    const text = textValues(model, values);
    return new Map([...visibleComs(model, values)].map(([key, { com }]) => [key.replace(/^_/, ''), { nummer: com.number, name: comName(model, text, com), funktion: comFunctionText(model, text, com), dpt: dptLabel(com.dpt) }]));
  };
  const [old, now] = [view(before), view(after)];
  const rest = ({ nummer, ...x }) => x;
  return [...now].filter(([ko]) => old.has(ko) && !tied.kos.has(ko) && !tied.variantKos.has(ko)).map(([ko, x]) => ({ art: 'ko', ko, nummer: x.nummer, vorher: rest(old.get(ko)), nachher: rest(x) }))
    .filter((x) => JSON.stringify(x.vorher) !== JSON.stringify(x.nachher));
}

export const lostView = (before, dev, tree) => lostLinks(before, dev).map((x) => ({ ko: x.com, nummer: x.number, gruppenadressen: x.gas.map((id) => gaView(tree, id)) }));

// `before` und der Stand danach sind beide gerechnet, die Werte gesperrter Felder kommen nicht vor. `tied` kommt aus `tiedToSecrets`.
export function effects(before, dev, tree, tied, wished) {
  const old = inView(before);
  const now = inView(dev.st);
  const open = (k) => !tied.refs.has(k) && !tied.kos.has(k.replace(/^_/, ''));
  const without = (a, b) => [...a].filter(([k]) => !b.has(k) && open(k)).map(([, x]) => x);
  return { ...listed('erscheint', without(now, old)), ...listed('verschwindet', without(old, now)), ...listed('wechseltFassung', swapped(before, dev.st, tied)), ...listed('verknuepfungenFallenWeg', lostView(before, dev, tree)), ...(tied.by(wished) && { hinweis: LEFT_OUT }) };
}

export const valueText = (x) => x?.anzeige ?? x?.wert;
// Auch wenn er danach nicht mehr dasteht
export const valueOf = ({ model, values }, ref) => ({ wert: values[ref] ?? '', ...(model.types?.[model.params?.[ref]?.type]?.kind === 'enum' && { anzeige: displayValue(model, values, ref) }) });
// Was sich geändert hat, ohne dass es jemand verlangt hat, etwa durch Zuweisungen der Applikation
export function changedToo(before, dev, wished, { unsure }) {
  const old = new Map(paramViews(before).map((x) => [x.ref, x]));
  const list = paramViews(dev.st).filter((x) => !wished.has(x.ref) && !unsure(x.ref) && !x.gesperrt && old.has(x.ref) && x.wert !== old.get(x.ref).wert);
  return listed('mitgeaendert', list.map((x) => ({ ref: x.ref, name: x.name, seite: x.seite, vorher: valueText(old.get(x.ref)), nachher: valueText(x) })));
}
