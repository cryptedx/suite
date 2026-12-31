// Welche Kanäle eines Geräts noch frei sind: ohne eine einzige Verknüpfung, auch wenn sie gerade ausgeblendet sind.
import { isBareChannel } from '../../../shared/core/model.js';
import { pageOf } from './pages.js';
import { wholeDevice } from './hidden.js';
import { candidates } from './ways.js';

const NONE = 'In diesem Gerät sind keine Kanäle zu erkennen: Die Applikation nennt keine, und es gibt keine gleich aufgebauten Seiten.';
const SHARED = 'Die Kanäle teilen sich alle Kommunikationsobjekte. Welcher frei ist, lässt sich daran nicht erkennen.';
const IN_USE = '„geteilt“ sind verknüpfte Objekte, die auch zu anderen Kanälen gehören. Ob der Kanal damit schon benutzt wird, zeigt erst ein Blick darauf.';

const LIMITED = new Set(['enum', 'checkbox', 'number', 'time', 'text']);
// Ob diese Bedingungen zugleich gelten können. Was sich nicht durchprobieren lässt, gilt als möglich.
const canHold = (model, chain) => [...Map.groupBy(chain, (l) => l.c.ref)].every(([ref, links]) => {
  const def = model.params?.[ref];
  const type = model.types?.[def?.type];
  return !LIMITED.has(type?.kind) || candidates(type, def.value, links).length > 0;
});
// Ob zwei Objekte zugleich da sein können. Viele stehen unter denselben Bedingungen, deshalb wird jedes Paar davon nur einmal geprüft.
function createTogether(model) {
  const known = new Map();
  const hold = (a, b) => {
    if (!known.has(a)) known.set(a, new Map());
    const of = known.get(a);
    if (!of.has(b)) of.set(b, canHold(model, [...a, ...b]));
    return of.get(b);
  };
  return (x, y) => x.places.some((p) => y.places.some((q) => hold(p.chain, q.chain)));
}

const parents = (node) => { const out = []; for (let n = node; n; n = n.parent) out.push(n); return out; };

function realChannels({ model, values, coms, nodes }) {
  const channels = new Map(nodes.filter(({ n }) => n.t === 'ch' && !isBareChannel(model, values, n)).map((node) => [node, { node, coms: [] }]));
  for (const x of coms) for (const [owner, places] of Map.groupBy(x.places, (p) => parents(p.owner).find((n) => channels.has(n)))) if (owner) channels.get(owner).coms.push({ ...x, places });
  return [...channels.values()].filter((x) => x.coms.length);
}

// Manche Applikation kennt keine Kanäle. Dann die oberste Ebene, auf der sich Seiten bis auf ihre Nummern gleichen.
function likePages({ coms, nodes }) {
  const under = new Map(nodes.filter(({ n }) => n.t === 'pb' && !n.inline && n.access !== 'None').map((node) => [node, { node, coms: [] }]));
  for (const x of coms) for (const owner of new Set(x.places.flatMap((p) => parents(p.owner)))) under.get(owner)?.coms.push({ ...x, places: x.places.filter((p) => parents(p.owner).includes(owner)) });
  const shape = (x) => x.coms.map(({ com, funktion }) => `${com.size}|${funktion.replace(/\d+/g, '#')}`).sort().join('\n');
  const levels = new Map();
  for (const x of under.values()) {
    if (!x.coms.length) continue;
    const depth = parents(x.node).length;
    if (!levels.has(depth)) levels.set(depth, new Map());
    const at = levels.get(depth);
    // Geschwister: gleiche Seite darüber, gleicher Aufbau
    const key = JSON.stringify([nodes.indexOf(x.node.parent), shape(x)]);
    at.set(key, [...(at.get(key) ?? []), x]);
  }
  for (const [, groups] of [...levels].sort(([a], [b]) => a - b)) {
    const same = [...groups.values()].filter((g) => g.length > 1).flat();
    if (same.length) return same;
  }
  return [];
}

// Zwei Fassungen desselben Kanals haben ein Objekt gemeinsam, das nie in beiden zugleich da ist
function relations(together, channels) {
  const by = new Map();
  for (const x of channels) for (const [ko, coms] of Map.groupBy(x.coms, (c) => c.ko)) by.set(ko, [...(by.get(ko) ?? []), { x, coms }]);
  const near = new Map(channels.map((x) => [x, new Set()]));
  for (const list of by.values()) {
    // Was zwei Kanäle zugleich haben, etwa „Zentral“, sagt nichts darüber, ob sie Fassungen voneinander sind
    if (list.some((a, i) => list.slice(i + 1).some((b) => a.coms.some((c) => b.coms.some((d) => together(c, d)))))) continue;
    for (const a of list) for (const b of list) if (a !== b) near.get(a.x).add(b.x);
  }
  return near;
}
const kosOf = (x) => new Set(x.coms.map((c) => c.ko));

// Ein Paar wie „A+B“ ist die andere Fassung zweier Kanäle, die es sonst nebeneinander gibt, und zählt nicht selbst.
// Seine Objekte gehen an diese Kanäle, was nur das Paar hat, an beide. Es bleibt stehen, wenn sonst ein Objekt nirgends mehr stünde.
function withoutPairs(together, channels, near) {
  const beside = (a, b) => a.coms.some((c) => b.coms.some((d) => together(c, d)));
  const isPair = (x) => { const parts = [...near.get(x)]; return parts.some((a, i) => parts.slice(i + 1).some((b) => beside(a, b))); };
  const all = new Map(channels.map((x) => [x, kosOf(x)]));
  const left = new Map(all);
  const pairs = channels.filter(isPair);
  const elsewhere = (map, x, ko) => [...map].some(([y, kos]) => y !== x && kos.has(ko));
  for (const x of pairs) if ([...all.get(x)].every((ko) => !elsewhere(all, x, ko) || elsewhere(left, x, ko))) left.delete(x);
  const gone = pairs.filter((x) => !left.has(x));
  return [...left].map(([x, kos]) => ({ channel: x, coms: [...x.coms, ...gone.flatMap((p) => p.coms.filter((c) => kos.has(c.ko) || (near.get(p).has(x) && !elsewhere(all, p, c.ko))))] }));
}

function merged(channels, together) {
  const near = relations(together, channels);
  const out = [];
  for (const x of withoutPairs(together, channels, near)) {
    const same = out.find((y) => y.parts.some((p) => near.get(p).has(x.channel)));
    if (same) { same.parts.push(x.channel); same.coms.push(...x.coms); } else out.push({ parts: [x.channel], coms: [...x.coms] });
  }
  return out;
}

export function freeChannels(dev, q) {
  const whole = wholeDevice(dev);
  const all = { ...whole, coms: [...whole.coms.values()] };
  const real = realChannels(all);
  const channels = merged(real.length ? real : likePages(all), createTogether(whole.model));
  const linked = (ko) => dev.d.links?.[ko]?.length > 0;
  const uses = new Map();
  for (const x of channels) for (const ko of new Set(x.coms.map((c) => c.ko))) uses.set(ko, (uses.get(ko) ?? 0) + 1);
  // Ein Objekt für mehrere Kanäle, etwa „Zentral“, belegt keinen davon sicher
  const own = channels.map((x) => ({ ...x, coms: x.coms.filter((c) => uses.get(c.ko) === 1), shared: x.coms.filter((c) => uses.get(c.ko) > 1) })).filter((x) => x.coms.length);
  const free = own.filter((x) => !x.coms.some((c) => linked(c.ko))).map(({ parts, coms, shared }) => {
    const at = parts.map((x) => x.node);
    const first = coms.find((c) => c.sichtbar) ?? coms[0];
    const node = at.find((n) => first.places.some((p) => parents(p.owner).includes(n))) ?? at[0];
    const used = [...new Map(shared.filter((c) => linked(c.ko)).map(({ ko, name, funktion }) => [ko, { ko, name, funktion }])).values()];
    return { kanal: node.name, seite: node.seite, sichtbar: coms.some((c) => c.sichtbar), ko: new Set(coms.map((c) => c.ko)).size, beispiel: { koRef: first.koRef, name: first.name, funktion: first.funktion }, ...(used.length && { geteilt: used }) };
  }).sort((a, b) => Number(!!a.geteilt) - Number(!!b.geteilt));
  const hinweis = own.length ? free.some((x) => x.geteilt) && IN_USE : channels.length ? SHARED : NONE;
  return { kanaele: own.length, ...pageOf(free, q, ['kanal', 'seite']), ...(hinweis && { hinweis }) };
}
