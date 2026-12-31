// Welche Einstellungen etwas Ausgeblendetes sichtbar machen. Gesucht wird in den Bedingungen der Applikation, geprüft durch Ausprobieren.
import { StoreError } from '../store/projects.js';
import { checkboxOn } from '../../../shared/core/format.js';
import { holds } from '../../../shared/core/branch-infer.js';
import { activeAssigns, isAssignTarget, occurrences, unconditional } from '../../../shared/core/logic.js';
import { visibleComs } from '../../../shared/core/upgrade.js';
import { bad, computed, MAX_CHANGES, NO_EDIT, paramViews, shown } from './device.js';
import { thing, tiedToSecrets, wholeDevice } from './hidden.js';
import { applyInOrder, effects, tryOut, valueOf, valueText } from './trial.js';

const MAX_MS = 1500;
const MAX_STEPS = 20_000;
const MAX_TRIED = 30;
const MAX_WAYS = 3;
const MAX_RELEASES = 20;
const NO_WAY = 'Dafür wurde kein Weg gefunden. Womöglich geht es nur im Fenster der App, nur über eine vom Hersteller versteckte Einstellung (versteckte_einstellungen) oder gar nicht.';
const STOPPED = 'Es gibt zu viele Möglichkeiten, die Suche ist unvollständig.';
const HOW_TO_USE = 'Die Werte gelten zusammen und in dieser Reihenfolge.';
const HAS_EXAMPLE = '„beispiel“ heißt: Irgendein Text genügt, den richtigen kennt der Nutzer.';
const pause = () => new Promise((r) => { setImmediate(r); });

const rightSides = (links) => links.flatMap(({ c }) => c.whens.flatMap((w) => String(w.test ?? '').trim().split(/\s+/))).map((t) => t.replace(/^(?:<=|>=|!=|<>|=|<|>)/, ''));
// `not`: Dieser Fall darf gerade nicht gelten
const fits = (links, v) => links.every(({ c, w, not = false }) => holds(c, w, v) !== not);
// Werte, die alle Bedingungen erfüllen, der Standard zuerst. `other`: weitere Bedingungen am selben Parameter, die nicht gelten müssen
export function candidates({ kind, enums, min, max, ...type }, standard, links, other = []) {
  const rhs = rightSides(links);
  const more = rightSides(other);
  let all = [];
  let able = () => true;
  if (kind === 'enum' || kind === 'checkbox') {
    all = kind === 'enum' ? (enums ?? []).map((e) => e.v) : ['0', checkboxOn({ min, ...type })];
    able = (v) => all.includes(v);
  } else if (kind === 'number' || kind === 'time' || kind === 'float') {
    const near = (list) => list.filter((t) => t !== '').map(Number).filter(Number.isFinite).flatMap((n) => [n, n + 1, n - 1]);
    all = [...near(rhs), 0, 1, min, max, ...near(more)].map(String);
    able = (v) => { const n = Number(v); return String(v).trim() !== '' && Number.isFinite(n) && !(n < min) && !(n > max) && (kind === 'float' || Number.isInteger(n)); };
  // Irgendein Text, der in keiner Bedingung steht
  } else if (kind === 'text') all = [...rhs, String([1, 2, 3, ...[...rhs, ...more].map((_, i) => i + 4)].find((n) => ![...rhs, ...more].includes(String(n)))), ...more];
  return [...new Set([standard, ...all])].filter((v) => v !== undefined && able(v) && fits(links, v));
}

function createSearch({ model, values, params, assigns, chooses, secrets }) {
  const ids = new Map();
  const idOf = ({ w, not, live }) => { if (!ids.has(w)) ids.set(w, ids.size); return `${not ? '-' : ''}${ids.get(w)}${live ? '!' : ''}`; };
  const settable = (ref) => { const x = params.get(ref); return !!x?.type && !x.readOnly && !NO_EDIT.has(x.type.kind) && !computed(model, ref); };
  const standard = (ref) => model.params[ref]?.value;
  // Von mehreren Stellen genügen die mit den wenigsten Bedingungen. Eine, die ihren eigenen Parameter schon voraussetzt, macht ihn nie aktiv.
  const fewest = (ref, chains) => {
    const list = chains.filter((chain) => !chain.some(({ c }) => c.ref === ref)).map((chain) => ({ chain, set: new Set(chain.map(({ w }) => w)) }));
    const covers = (a, b) => a.set.size <= b.set.size && [...a.set].every((w) => b.set.has(w));
    return list.filter((x, i) => !list.some((y, j) => j !== i && covers(y, x) && (y.set.size < x.set.size || j < i))).map((x) => x.chain);
  };
  const memo = new Map();
  const once = (name, ref, make) => { const k = `${name} ${ref}`; if (!memo.has(k)) memo.set(k, make()); return memo.get(k); };
  const activeAt = (ref) => once('aktiv', ref, () => fewest(ref, occurrences(model, ref).filter((chain) => !isAssignTarget(model, ref, chain))));
  const shownAt = (ref) => once('sichtbar', ref, () => fewest(ref, params.get(ref).places.map((x) => x.chain)));
  // Zuweisungen, die gerade gelten. Fallen sie weg, setzt die App ihr Ziel auf den Standard zurück.
  // Der Aufruf berechnet auch die Verweise zwischen den Bedingungen. Ohne sie gälte unten jede als aktiv.
  const holding = activeAssigns(model, values);
  const activeOn = (ref) => (holding.has(ref) ? assigns.get(ref).filter((a) => a.chain.every((l) => fits([l], values[l.c.ref]))) : []);
  // Damit keine dieser Zuweisungen mehr gilt, muss von jeder eine Bedingung fallen
  const letGo = (list) => list.reduce((out, a) => out.flatMap((x) => a.chain.map(({ c, w }) => [...x, { c, w, not: true }])).slice(0, MAX_RELEASES), [[]]);
  const valuesFor = (ref, links) => candidates(params.get(ref).type, standard(ref), links, (chooses.get(ref) ?? []).map((c) => ({ c })));
  // Von Werten, die in allen Bedingungen dasselbe bewirken, genügt der erste
  const different = (ref, list) => {
    const seen = new Set();
    return list.filter((v) => { const k = (chooses.get(ref) ?? []).map((c) => c.whens.map((w) => Number(holds(c, w, v))).join('')).join(' '); return !seen.has(k) && seen.add(k); });
  };
  const possible = (ref, links) => fits(links, values[ref]) || (holding.has(ref) && fits(links, standard(ref))) || (settable(ref) && valuesFor(ref, links).length > 0) || (assigns.get(ref) ?? []).some((a) => a.source || fits(links, a.value));
  // „parameter_setzen“ nimmt bei Kontrollkästchen 0 und 1, gespeichert wird je nach Applikation -1
  const setting = (ref, links, i) => {
    const v = different(ref, valuesFor(ref, links))[i];
    const { kind } = params.get(ref).type;
    return v === undefined ? null : { ref, wert: kind === 'checkbox' && v !== '0' ? '1' : v, beispiel: kind === 'text' && v !== standard(ref) && !rightSides(links).includes(v) };
  };

  // Ein Zustand: je steuerndem Parameter seine Bedingungen (`need`), wie sie erfüllt werden (`how`) und was noch offen ist
  function add(state, links) {
    const need = new Map(state.need);
    const how = new Map(state.how);
    const todo = [...links];
    let { steps } = state;
    while (todo.length) {
      const l = todo.pop();
      const ref = l.source ?? l.c.ref;
      // Was an einem gesperrten Feld hängt, bleibt ungelöst: Schon ob es geht, verriete dessen Wert
      if (secrets.has(ref) || !model.params?.[ref]) return null;
      const known = need.get(ref) ?? [];
      const live = !l.source && !l.not && !unconditional(l.c);
      if (known.some((k) => k.w === l.w && k.live === live && !k.not === !l.not)) continue;
      const all = [...known, { c: l.c, w: l.w, live, not: l.not }];
      if (!possible(ref, all)) return null;
      need.set(ref, all);
      const h = how.get(ref);
      if (!h) continue;
      if ((h.by === 'now' && !fits(all, values[ref])) || (live && !h.live)) how.delete(ref);
      else if (h.by === 'set' && !valuesFor(ref, all).length) return null;
      else if (h.by === 'release' && !fits(all, standard(ref))) return null;
      else if (h.by === 'assign') { if (h.a.source) todo.push({ ...l, source: h.a.source }); else if (!fits(all, h.a.value)) return null; }
    }
    steps += 1;
    return { need, how, steps, sets: [...how.values()].filter((h) => h.by === 'set').length };
  }
  const decide = (state, ref, h, chain, extra = []) => add({ ...state, how: new Map(state.how).set(ref, h) }, [...chain, ...extra]);

  function next(state) {
    const open = [...state.need.keys()].filter((ref) => !state.how.has(ref));
    const ref = open.find((r) => !fits(state.need.get(r), values[r])) ?? open[0];
    const links = state.need.get(ref);
    const live = links.some((l) => l.live);
    const out = [];
    // Eine Bedingung zählt nur, wenn ihr Parameter selbst irgendwo aktiv ist
    const stays = live ? activeAt(ref) : [[]];
    const now = fits(links, values[ref]);
    if (now) for (const chain of stays) out.push(decide(state, ref, { by: 'now', live }, chain));
    // Auch ein passender Wert muss gesetzt werden, wenn er mit seiner Zuweisung wegfiele
    if ((!now || holding.has(ref)) && settable(ref) && valuesFor(ref, links).length) {
      // Was jetzt dasteht, lässt sich setzen, auch wenn es danach woanders steht
      const { sichtbar } = params.get(ref);
      for (const chain of sichtbar ? stays : shownAt(ref)) for (const gone of letGo(activeOn(ref))) out.push(decide(state, ref, { by: 'set', live: live || !sichtbar }, chain, gone));
    }
    if (holding.has(ref) && fits(links, standard(ref))) for (const chain of stays) for (const gone of letGo(activeOn(ref))) out.push(decide(state, ref, { by: 'release', live }, chain, gone));
    const all = assigns.get(ref) ?? [];
    for (const [i, a] of all.entries()) {
      if (!a.source && !fits(links, a.value)) continue;
      const same = a.source ? links.map(({ c, w, not }) => ({ c, w, not, source: a.source })) : [];
      // Die letzte Zuweisung gilt
      const later = activeOn(ref).filter((b) => all.indexOf(b) > i && (b.source || !fits(links, b.value)));
      for (const gone of letGo(later)) out.push(decide(state, ref, { by: 'assign', live: true, a }, a.chain, [...same, ...gone]));
    }
    return out.filter(Boolean);
  }

  const key = (state) => [...state.need].map(([ref, links]) => `${ref}:${state.how.get(ref)?.by ?? ''}${state.how.get(ref)?.a ? [...assigns.get(ref)].indexOf(state.how.get(ref).a) : ''}:${links.map(idOf).sort().join(',')}:${state.pick?.get(ref) ?? 0}`).sort().join('|');

  // Die mit den wenigsten Einstellungen zuerst. `other` stellt sich hinten an: dieselben Einstellungen, eine davon mit einem anderen Wert
  return function* solutions(places) {
    const queue = [];
    const seen = new Set();
    const put = (state) => { const k = state && key(state); if (state && !seen.has(k)) { seen.add(k); queue.push(state); } };
    for (const { chain } of places) put(add({ need: new Map(), how: new Map(), steps: 0 }, chain));
    while (queue.length) {
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i].sets < queue[best].sets || (queue[i].sets === queue[best].sets && queue[i].steps > queue[best].steps)) best = i;
      const [state] = queue.splice(best, 1);
      if ([...state.need.keys()].some((ref) => !state.how.has(ref))) { next(state).forEach(put); yield null; continue; }
      const refs = [...state.how].filter(([, h]) => h.by === 'set').map(([ref]) => ref);
      const pick = (ref) => state.pick?.get(ref) ?? 0;
      const sets = refs.map((ref) => setting(ref, state.need.get(ref), pick(ref)));
      if (sets.every(Boolean)) yield { sets, other: () => { for (const ref of refs) put({ ...state, sets: state.sets + 1, pick: new Map(state.pick).set(ref, pick(ref) + 1) }); } };
      else yield null;
    }
  };
}

function targetOf(whole, { ref, ko, koRef }) {
  const given = [ref, ko, koRef].filter((v) => v !== undefined);
  if (given.length !== 1 || typeof given[0] !== 'string' || !given[0]) throw bad('Genau eines von „ref“, „ko“ oder „koRef“ angeben.');
  const found = ref !== undefined ? [whole.params.get(ref)].filter(Boolean) : [...whole.coms.values()].filter((x) => (ko !== undefined ? x.ko === ko : x.koRef === koRef));
  if (!found.length) throw new StoreError(404, 'Das gibt es in der Applikation des Geräts nicht. Kennungen liefert „einstellung_suchen“.', { code: 'nichtGefunden' });
  return found;
}
const isShown = (st, targets) => targets.some((x) => (x.art === 'parameter' ? shown(st).params.has(x.ref) : [...visibleComs(st.model, st.values).values()].some(({ refs }) => refs.has(x.id))));

export async function planWays(dev, wish, { project, tree, check, maxMs = MAX_MS }) {
  const until = Date.now() + maxMs;
  const whole = wholeDevice(dev);
  const targets = targetOf(whole, wish);
  const sichtbar = isShown(dev.st, targets);
  const ziel = thing(targets.find((x) => x.sichtbar) ?? targets[0]);
  if (wish.ko !== undefined) delete ziel.koRef;
  if (sichtbar) return { ziel, sichtbar, gesamt: 0, wege: [] };
  const tied = tiedToSecrets(whole);
  // Steht das Ziel auch hinter einem gesperrten Feld, ließe sich nicht sagen, über welche Stelle es erschien
  const open = targets.filter((x) => !tied.has(x));
  const names = new Map(paramViews(dev.st).map((x) => [x.ref, x]));
  const ways = [];
  let steps = 0;
  const tried = new Set();
  let stopped = false;
  for (const found of createSearch(whole)(open.flatMap((x) => x.places))) {
    const { sets, other } = found ?? {};
    if (Date.now() > until || ++steps > MAX_STEPS) { stopped = true; break; }
    // Mehr nähme „parameter_setzen“ nicht an, und was an einem gesperrten Feld hinge, lehnt auch der Probelauf ab
    if (!sets?.length || sets.length > MAX_CHANGES || (sets.length > 1 && sets.some((x) => tied.unsure(x.ref))) || tied.blocks(new Set(sets.map((x) => x.ref)))) { if (steps % 200 === 0) { await pause(); check(); } continue; }
    const same = JSON.stringify(sets.map((x) => [x.ref, x.wert]).sort());
    if (tried.has(same)) continue;
    // Wer schon mit weniger auskommt, macht den längeren Weg überflüssig
    if (ways.some((w) => w.werte.every((a) => sets.some((b) => a.ref === b.ref && a.wert === b.wert)))) continue;
    tried.add(same);
    await pause();
    check();
    const { copy, result: werte } = tryOut(dev, (c) => applyInOrder(c, sets.map(({ ref, wert }) => ({ ref, wert })).reverse(), project, until));
    const reached = werte && isShown(copy.st, open);
    if (reached) {
      const after = new Map(paramViews(copy.st).map((x) => [x.ref, x]));
      ways.push({
        werte,
        einstellungen: werte.map(({ ref }) => {
          const x = tied.where(after.get(ref) ?? names.get(ref) ?? thing(whole.params.get(ref)), names.get(ref));
          const old = valueText(names.get(ref));
          return { ref, name: x.name, seite: x.seite, ...(old !== undefined && { vorher: old }), nachher: valueText(valueOf(copy.st, ref)), ...(sets.find((s) => s.ref === ref).beispiel && { beispiel: true }) };
        }),
        ...effects(dev.st, copy, tree, tied, new Set(werte.map((x) => x.ref))),
      });
    }
    // Womöglich geht es mit anderen Werten, oder ohne Verknüpfungen zu verlieren
    if (!reached || ways.at(-1).verknuepfungenFallenWeg) other();
    if (tried.size >= MAX_TRIED) { stopped = ways.length < MAX_WAYS; break; }
  }
  const rank = (w) => [w.verknuepfungenFallenWeg?.gesamt ?? 0, w.werte.length, w.verschwindet?.gesamt ?? 0];
  ways.sort((a, b) => { const x = rank(a); const y = rank(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  const wege = ways.slice(0, MAX_WAYS);
  const hinweis = [!wege.length && !stopped && NO_WAY, stopped && STOPPED, wege.length && HOW_TO_USE, wege.some((w) => w.einstellungen.some((x) => x.beispiel)) && HAS_EXAMPLE].filter(Boolean).join(' ');
  return { ziel, sichtbar, gesamt: wege.length, wege, ...(stopped && { abgebrochen: true }), hinweis };
}
