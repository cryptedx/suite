// Das ganze Gerät samt allem, was gerade ausgeblendet ist. Nur zum Suchen: Ob etwas wirklich erscheint, zeigt erst das Ausprobieren am echten Stand.
import { instantiate } from '../../../shared/core/instances.js';
import { fmt, occurrences, paramDefaults } from '../../../shared/core/logic.js';
import { suffixOf, visibleComs } from '../../../shared/core/upgrade.js';
import { comFunctionText, comName, comRef } from '../../../shared/core/com-settings.js';
import { bad, isData, shown, titleOf, TRAIL } from './device.js';
import { pageOf } from './pages.js';
import { lockedNow, lockedSwitches, textValues } from './secrets.js';

const each = (all, fn) => Object.fromEntries(Object.entries(all ?? {}).map(([id, x]) => [id, fn(x)]));

// Alle Module zugleich haben oft nicht genug Platz, deshalb auf einer Kopie ohne Grenzen. Nummern aus diesem Modell stimmen dann nicht.
function wholeModel({ template, model, values }) {
  if (!template) return { model, values };
  const open = (allocators) => each(allocators, (a) => ({ ...a, max: null }));
  const defs = (all) => each(all, (d) => ({ ...d, allocators: open(d.allocators), subDefs: defs(d.subDefs) }));
  const whole = instantiate({ ...template, allocators: open(template.allocators), moduleDefs: defs(template.moduleDefs) }, values, { force: () => true });
  return { model: whole, values: { ...paramDefaults(whole), ...values } };
}

export const koOf = (model, com) => (suffixOf(com.oid, model.id) ?? com.oid).replace(/^_/, '');

// Je Parameter und Kommunikationsobjekt, wo es steht. Eine Stelle ist die Kette der Bedingungen bis dorthin.
export function wholeDevice({ st, d }) {
  const { model, values } = wholeModel(st);
  const text = textValues(model, values);
  const locked = new Set([...lockedNow(model, values), ...lockedSwitches(model, values)]);
  const nowText = textValues(st.model, st.values);
  const now = shown(st);
  const active = new Set([...visibleComs(st.model, st.values).values()].flatMap((x) => [...x.refs]));
  const params = new Map();
  const coms = new Map();
  const assigns = new Map();
  const nodes = [];
  const chooses = new Map();
  const addParam = (ref, page, place) => {
    const def = model.params?.[ref];
    const type = model.types?.[def?.type];
    if (!def || def.access === 'None' || isData(type)) return;
    if (!params.has(ref)) {
      const here = now.params.get(ref);
      const name = here?.name ?? fmt(model, text, def.text || def.name, def.tpr);
      const seite = here?.page ?? page;
      params.set(ref, { art: 'parameter', ref, name, seite, sichtbar: !!here, readOnly: def.access === 'Read', gesperrt: locked.has(ref), type, places: [] });
    }
    params.get(ref).places.push(place);
  };
  const addCom = (id, page, place) => {
    const com = model.coms?.[id];
    if (!com) return;
    if (!coms.has(id)) {
      const here = active.has(id) ? [st.model, nowText, st.model.coms[id]] : [model, text, com];
      coms.set(id, { art: 'ko', id, ko: koOf(model, com), koRef: comRef(d.appId, id) ?? id, ...(active.has(id) && { nummer: here[2].number }), name: comName(...here), funktion: comFunctionText(...here), seite: now.coms.get(id) ?? page, sichtbar: active.has(id), com, places: [], verknuepft: d.links?.[koOf(model, com)]?.length > 0 });
    }
    coms.get(id).places.push(place);
  };
  (function walk(list, trail, at) {
    for (const n of list) {
      const page = trail.join(TRAIL);
      if (n.t === 'choose') { chooses.set(n.ref, [...(chooses.get(n.ref) ?? []), n]); for (const w of n.whens) walk(w.children, trail, { ...at, chain: [...at.chain, { c: n, w }] }); }
      else if (n.t === 'co') addCom(n.ref, page, { chain: at.chain, owner: at.owner });
      else if (n.t === 'as') { if (n.target) assigns.set(n.target, [...(assigns.get(n.target) ?? []), { source: n.source || null, value: n.value ?? '', chain: at.chain }]); }
      else if (n.t === 'p') { if (!at.hidden && n.access !== 'None') addParam(n.ref, page, { chain: at.chain }); }
      else if (n.children) {
        const hidden = at.hidden || n.access === 'None';
        const own = n.t === 'ch' || n.t === 'pb' ? titleOf(model, values, text, n) : '';
        const title = hidden ? '' : own;
        const inner = title ? [...trail, title] : trail;
        // Nummern aus Modulen stimmen nur im echten Stand
        const here = now.titles.get(n.id);
        const node = { n, name: here?.title || own || n.name || '', seite: here?.page ?? inner.join(TRAIL), parent: at.owner };
        nodes.push(node);
        walk(n.children, inner, { chain: at.chain, hidden, owner: node });
      }
    }
  })(model.dynamic ?? [], [], { chain: [], hidden: false, owner: null });
  const follow = followers(model, assigns);
  return { model, values, params, coms, assigns, nodes, chooses, locked, follow, secrets: follow(locked) };
}

// Welche Parameter sich mit den genannten ändern können: weil die Applikation sie dann setzt, oder weil sie erst dann überhaupt gelten
function followers(model, assigns) {
  const leads = new Map();
  const add = (from, to) => { if (!leads.has(from)) leads.set(from, new Set()); leads.get(from).add(to); };
  for (const [ref, list] of assigns) for (const a of list) for (const from of [...a.chain.map((l) => l.c.ref), a.source]) if (from) add(from, ref);
  for (const ref of Object.keys(model.params ?? {})) {
    const chains = occurrences(model, ref);
    if (chains.every((chain) => chain.length)) for (const chain of chains) for (const l of chain) add(l.c.ref, ref);
  }
  return (start) => { const out = new Set(start); for (const ref of out) for (const r of leads.get(ref) ?? []) out.add(r); return out; };
}

// Was auch an einem gesperrten Feld hängt: Schon ob es erscheint oder sich ändern lässt, verriete dessen Wert
export function tiedToSecrets({ params, coms, assigns, locked, secrets, follow }) {
  const on = (chain, refs) => chain.some((l) => refs.has(l.c.ref));
  // Ein Parameter zählt dort, wo er zuerst steht. Bei einem Objekt genügt irgendeine Stelle ohne Bedingung.
  const free = ({ art, places }) => (art === 'ko' ? places : places.slice(0, 1)).some((p) => !p.chain.length);
  const tied = (x) => x.places.some(({ chain }) => on(chain, secrets)) && !free(x);
  const refs = new Set([...params.values()].filter(tied).map((x) => x.ref));
  // Alle Fassungen eines Objekts zusammen: Es fällt erst weg, wenn keine mehr da ist
  const grouped = [...Map.groupBy(coms.values(), (x) => x.ko)].map(([ko, all]) => ({ art: 'ko', ko, places: all.flatMap((x) => x.places), verknuepft: all[0].verknuepft }));
  const objects = grouped.filter(tied);
  const kos = new Set(objects.map((x) => x.ko));
  // Hier hängt wenigstens an einer Stelle, in welcher Fassung das Objekt dasteht
  const variants = grouped.filter((x) => x.places.some(({ chain }) => on(chain, secrets)));
  const variantKos = new Set(variants.map((x) => x.ko));
  const moves = (x, moved) => x.places.some(({ chain }) => on(chain, moved));
  // Ob er sich ändern lässt und wo er danach steht, hängt am gesperrten Feld
  const unsure = (ref) => secrets.has(ref) || refs.has(ref);
  return {
    refs, kos, variantKos, has: tied, unsure,
    // Genannt wird dann, wo er vorher stand
    where: (x, old) => (refs.has(x.ref) && old ? { ...x, seite: old.seite } : x),
    by: (wished) => { const moved = follow(wished); return [...params.values()].some((x) => refs.has(x.ref) && moves(x, moved)) || variants.some((x) => moves(x, moved)); },
    // Was herauskommt, wäre je nach Inhalt eines gesperrten Feldes verschieden, und verschweigen ließe es sich nicht. Dann heißt es immer nein.
    blocks: (wished) => {
      const moved = follow(wished);
      if (objects.some((x) => x.verknuepft && moves(x, moved))) return true;
      const by = (a, set) => on(a.chain, set) || set.has(a.source);
      const driven = new Set([...assigns].filter(([, list]) => list.some((a) => by(a, moved))).map(([ref]) => ref));
      // Ob die Applikation ein gesperrtes Feld überschreibt, verriete schon die Ablehnung, wenn sie es je nach Inhalt eines anderen oder über Zwischenschritte tut.
      // Ebenso der neue Wert, wenn sie so den geänderten Parameter selbst überschreibt.
      return [...assigns].some(([ref, list]) => (locked.has(ref) || wished.has(ref)) && list.some((a) => by(a, moved)) && list.some((a) => on(a.chain, secrets) || (locked.has(ref) && by(a, driven))));
    },
  };
}

export const thing = ({ art, ref, ko, koRef, name, funktion, seite }) => (art === 'ko' ? { art, ko, koRef, name, funktion, seite } : { art, ref, name, seite });

export function findSettings(dev, { suche, ab }) {
  if (typeof suche !== 'string' || !suche.trim()) throw bad('„suche“ fehlt.');
  const { params, coms } = wholeDevice(dev);
  const list = [...params.values(), ...coms.values()].map((x) => ({ ...thing(x), sichtbar: x.sichtbar, ...(x.nummer !== undefined && { nummer: x.nummer }), ...(x.gesperrt && { gesperrt: true }) }));
  return pageOf(list, { suche: suche.trim(), ab }, ['name', 'funktion', 'seite', 'ref', 'ko', 'koRef']);
}
