// Bit für Bit: Steht im Gerät, was das Programmieren aus diesem Projektstand schreiben würde? Entscheidet über „gleich“, unabhängig vom Zurückrechnen.
import { computeMemory, writeOrder } from '../../../shared/core/memory.js';
import { withPropertySegments } from '../../../shared/core/memory-export.js';
import { imageParts } from '../../../shared/core/reconstruct-instances.js';
import { memoryPlan, tableCounts } from '../../../shared/core/reconstruct-memory.js';
import { deviceOfImage, overwrittenParams } from '../../../shared/core/load-overwrite.js';

// Parameter, deren Wert andere ein- oder ausblendet
function switches(nodes, out = new Set()) {
  for (const n of nodes ?? []) {
    if (n.t === 'choose' && n.ref) out.add(n.ref);
    switches(n.children, out);
    for (const w of n.whens ?? []) switches(w.children, out);
  }
  return out;
}
// Dasselbe für ganze Module: Schalter und Zähler, die bestimmen, welche davon es gibt. Fehlt eins im Projekt, kennt der Vergleich seine Stellen nicht.
function moduleSwitches(nodes, out = new Set()) {
  let found = false;
  for (const n of nodes ?? []) {
    const inside = [n.children, ...(n.whens ?? []).map((w) => w.children)].map((x) => moduleSwitches(x, out)).some(Boolean);
    if (inside && (n.t === 'choose' || n.t === 'repeat') && n.ref) out.add(n.ref);
    found ||= inside || n.t === 'module';
  }
  return found && out;
}
function hiddenModules(level, nowhere) {
  return [...(moduleSwitches(level.dynamic) || [])].some((ref) => nowhere(level, ref)) || Object.values(level.moduleDefs ?? level.subDefs ?? {}).some((d) => hiddenModules(d, nowhere));
}
const COUPLER_TYPE = 'prop:t6/59';
const bitAt = (bytes, pos) => (bytes[pos >> 3] >> (7 - (pos & 7))) & 1;

// Gemeinsamer Speicherplatz zweier Parameter, auch wenn er nur ein Bit groß ist
export function sharesMemory(model, others) {
  const { memParams = {}, params, types } = withPropertySegments(model);
  const place = (ref) => { const p = params[ref]; const m = p && memParams[p.pid]; const size = types?.[p?.type]?.size; return m?.seg && size ? { seg: m.seg, from: m.bit, to: m.bit + size } : null; };
  const taken = [...others].map(place).filter(Boolean);
  return (ref) => { const x = place(ref); return !!x && taken.some((y) => y.seg === x.seg && y.from < x.to && x.from < y.to); };
}

// Kennungen der Parameter: „differ“ weicht ab, „unread“ ist nicht gelesen, „lost“ überschreibt das Laden immer, „same“ stimmt.
// „elsewhere“: An einer Stelle, die im Projekt gerade kein Parameter benutzt, steht etwas anderes als nach dem Programmieren.
export function memoryDiff({ model, values }, image, { charset, hasAp2 = null, template }) {
  const view = withPropertySegments(model);
  const mem = computeMemory(view, values, { charset, download: true });
  const { blocks, read } = imageParts(model, image);
  const device = new Map(blocks.map((b) => [b.id, b.bytes]));
  const plan = memoryPlan(model, { mask: Number.isInteger(image.mask) ? image.mask : null });
  const lostPids = overwrittenParams(model, plan, { hasAp2, counts: tableCounts(image), device: deviceOfImage(image, blocks) });
  const out = { differ: new Set(), unread: new Set(), lost: new Set(), same: new Set(), elsewhere: false, blocks };
  for (const seg of mem.segments) {
    const bytes = device.get(seg.id);
    const ranges = read.get(seg.id);
    const known = (pos) => !!bytes && (pos >> 3) < bytes.length && (!ranges || ranges.some(([from, to]) => (pos >> 3) >= from && (pos >> 3) < to));
    const each = (e, fn) => { for (let pos = e.bit; pos < e.bit + e.size && (pos >> 3) < seg.size; pos++) fn(pos); };
    const entries = seg.entries.filter((e) => e.size);
    // Die Art des Kopplers setzt das Programmieren selbst ein
    if (plan.coupler && seg.id === COUPLER_TYPE) for (const e of entries) lostPids.set(e.pid, { code: 'festeVorgabe' });
    const skip = new Set();
    for (const e of entries.filter((x) => lostPids.has(x.pid))) { if (e.active) out.lost.add(e.pid); each(e, (pos) => skip.add(pos)); }
    // Teilen sich Parameter eine Stelle, gehört sie dem, der sie zuletzt schreibt
    const owner = new Map();
    for (const e of entries.filter((x) => x.active && x.written).sort((a, b) => writeOrder(a.key, b.key))) each(e, (pos) => owner.set(pos, e.pid));
    for (const e of entries) {
      if (lostPids.has(e.pid)) continue;
      each(e, (pos) => {
        if (!e.active) { if (!skip.has(pos) && !owner.has(pos) && known(pos) && bitAt(bytes, pos) !== bitAt(seg.bytes, pos)) out.elsewhere = true; return; }
        if (!known(pos)) out.unread.add(e.pid);
        else if (bitAt(bytes, pos) !== bitAt(seg.bytes, pos)) { if (owner.get(pos) === e.pid) out.differ.add(e.pid); else if (lostPids.has(owner.get(pos))) out.unread.add(e.pid); }
      });
      if (e.active && !e.written) out.unread.add(e.pid);
      if (e.active && !out.differ.has(e.pid) && !out.unread.has(e.pid)) out.same.add(e.pid);
    }
  }
  // Hat jeder Schalter, der Parameter ein- oder ausblendet, seinen Platz im Gerät, sind unbenutzte Stellen belanglos
  const nowhere = (level, ref) => { const p = level.params?.[ref] ?? model.params[ref]; return !p || lostPids.has(p.pid) || !(level.memParams?.[p.pid] ?? view.memParams?.[p.pid]); };
  out.hiddenSwitch = [...switches(model.dynamic)].some((ref) => nowhere(model, ref));
  out.hiddenModules = hiddenModules(template, nowhere);
  return out;
}
