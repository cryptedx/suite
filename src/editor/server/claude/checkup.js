// Das Projekt auf Auffälliges durchsehen, nur lesend. Erst, was im Projekt selbst steht, dann Gerät für Gerät mit Pausen wie in across.js.
import { StoreError } from '../store/projects.js';
import { associationIndex, walkGa } from '../../../shared/core/group-addresses.js';
import { functionsByGa } from '../../../shared/core/functions.js';
import { spaceLabel, walk } from '../../../shared/core/buildings.js';
import { objectSizeBits } from '../../../shared/core/dpt.js';
import { dptFitsBits } from '../../../shared/core/dpt-spec.js';
import { mainTypeDiffers } from '../../../shared/core/link-rules.js';
import { bad, comViews, deviceView, effectiveComs, gaView, loadDevice } from './device.js';
import { MAX_CHARS, PAGE, pageOf, sizeOf, startOf } from './pages.js';
import { groupKind } from './structure.js';

const MAX_MS = 15_000;
const MAX_NAMED = 20;
const IN_PROJECT = ['ohneVerknuepfung', 'ohneDatentyp', 'doppelterName', 'doppelteAdresse'];
const IN_DEVICE = ['groesse', 'datentyp', 'ausgeblendet'];
const CHECKS = [...IN_PROJECT, ...IN_DEVICE];
const CUT = 'Bei den Geräten unter „gekuerzt“ gibt es weitere Befunde. Sie erscheinen, sobald die genannten behoben sind, oder mit weniger „arten“.';
const pause = () => new Promise((r) => { setImmediate(r); });

// Gleich heißt hier: ohne Groß- und Kleinschreibung und Leerzeichen am Rand, und am selben Platz
function twice(art, was, list) {
  const named = list.filter((x) => x.name?.trim());
  const groups = Map.groupBy(named, (x) => JSON.stringify([x.at ?? null, x.name.trim().toLowerCase()]));
  return [...groups.values()].filter((g) => g.length > 1).map((g) => ({ art, was, name: g[0].name.trim(), anzahl: g.length, eintraege: g.slice(0, MAX_NAMED).map((x) => x.view()) }));
}

function inProject(p, arten) {
  const tree = p.groupAddresses;
  const devices = p.devices ?? [];
  const index = associationIndex(p);
  const inFunction = functionsByGa(p.buildings);
  const nodes = [];
  walkGa(tree, (n, level, main, middle, chain) => {
    const above = chain ? chain.filter((x) => x !== n).at(-1) : level === 'ga' ? middle ?? main : level === 'middle' ? main : null;
    nodes.push({ n, level, name: n.name, at: above?.id, view: () => { const { id, adresse, name } = gaView(tree, n.id); return { id, adresse, name }; } });
  });
  const gas = nodes.filter((x) => x.level === 'ga');
  const finding = (art) => ({ n }) => ({ art, gruppenadresse: gaView(tree, n.id), ...(art === 'ohneVerknuepfung' && inFunction.has(n.id) && { nurInFunktion: true }) });
  const spaces = [];
  walk(p.buildings, (s, parent) => { spaces.push({ name: s.name, at: parent?.id, view: () => ({ id: s.id, name: spaceLabel(s) }) }); });
  const checks = {
    ohneVerknuepfung: () => gas.filter(({ n }) => !index.has(n.id)).map(finding('ohneVerknuepfung')),
    ohneDatentyp: () => gas.filter(({ n }) => index.has(n.id) && !n.dpt).map(finding('ohneDatentyp')),
    doppelterName: () => [
      ...twice('doppelterName', 'Gruppenadresse', gas),
      ...[...Map.groupBy(nodes.filter((x) => x.level !== 'ga'), (x) => x.level)].flatMap(([level, list]) => twice('doppelterName', groupKind(level), list)),
      ...twice('doppelterName', 'Gerät', devices.map((d) => ({ name: d.name, at: d.space, view: () => deviceView(d) }))),
      ...twice('doppelterName', 'Ort', spaces),
    ],
    doppelteAdresse: () => twice('doppelteAdresse', 'Gerät', devices.map((d) => ({ name: d.address, view: () => deviceView(d) }))).map(({ name, ...x }) => ({ ...x, adresse: name })),
  };
  return IN_PROJECT.filter((a) => arten.has(a)).flatMap((a) => checks[a]());
}

// Dieselben Regeln, mit denen das Fenster beim Verknüpfen warnt. Von einem ausgeblendeten Objekt nur die Kennung.
function inDevice(store, prj, p, dev, arten, { nodes, bits }) {
  const { d } = dev;
  const coms = effectiveComs(store, prj, dev);
  const views = new Map(comViews(store, prj, dev, p.groupAddresses).map((x) => [x.ko, x]));
  const out = [];
  for (const [ko, list] of Object.entries(d.links ?? {})) {
    for (const id of new Set(list)) {
      const node = nodes.get(id);
      if (!node) continue;
      const c = coms.get(ko);
      // Je Verknüpfung ein Befund, der schwerste zuerst von denen, nach denen gefragt ist
      const found = !c ? ['ausgeblendet'] : [!dptFitsBits(node.dpt, objectSizeBits(c.size), bits) && 'groesse', mainTypeDiffers(node.dpt, c.dpt) && 'datentyp'];
      const art = found.find((x) => arten.has(x));
      if (!art) continue;
      const { nummer, name, funktion, groesse, dpt } = views.get(ko) ?? {};
      out.push({ art, geraet: deviceView(d), ko, ...(c && { nummer, name, funktion, groesse, dpt }), gruppenadresse: gaView(p.groupAddresses, id) });
    }
  }
  return out;
}

function parts(list, maxChars) {
  const out = [];
  let chars = 0;
  for (const x of list) {
    const size = sizeOf(x);
    if (!out.length || out.at(-1).length >= PAGE || chars + size > maxChars) { out.push([]); chars = 0; }
    out.at(-1).push(x);
    chars += size;
  }
  return out;
}

export function createCheckup({ store, project, maxMs = MAX_MS, maxChars = MAX_CHARS }) {
  return async function projektPruefen({ prj, arten, ab }, { ahead, check }) {
    if (arten !== undefined && (!Array.isArray(arten) || !arten.length || arten.some((a) => !CHECKS.includes(a)))) throw bad(`„arten“ muss eine Liste sein, möglich sind: ${CHECKS.join(', ')}.`);
    const start = startOf(ab);
    const until = Date.now() + maxMs;
    const wanted = new Set(arten ?? CHECKS);
    const p = project(prj);
    const linked = (d) => Object.values(d.links ?? {}).some((l) => l.length);
    // Baugleiche hintereinander: So lädt die App jede Applikation nur einmal
    const devices = IN_DEVICE.some((a) => wanted.has(a)) ? (p.devices ?? []).filter(linked).sort((a, b) => String(a.appId).localeCompare(String(b.appId))) : [];
    // `ab` zählt Teile: erst die Befunde aus dem Projekt in ganzen Antworten, danach je Gerät einer
    const units = [...parts(inProject(p, wanted), maxChars).map((list) => ({ list })), ...devices.map(({ id }) => ({ id }))];
    const bits = devices.length ? new Map(store.listDpts(prj).filter((x) => Number.isFinite(x.bits)).map((x) => [x.id, x.bits])) : null;
    const eintraege = [];
    const nichtLesbar = [];
    const gekuerzt = [];
    let chars = 0;
    let i = start;
    for (; i < units.length && (i === start || Date.now() < until); i++) {
      let { list } = units[i];
      let d;
      if (!list) {
        await ahead(units[i].id);
        await pause();
        check();
        const now = project(prj);
        d = now.devices.find((x) => x.id === units[i].id);
        if (!d) continue;
        const nodes = new Map();
        walkGa(now.groupAddresses, (n, level) => { if (level === 'ga') nodes.set(n.id, n); });
        try { list = inDevice(store, prj, now, loadDevice(store, prj, d), wanted, { nodes, bits }); } catch (e) { if (!(e instanceof StoreError)) throw e; nichtLesbar.push(deviceView(d)); continue; }
      }
      const part = pageOf(list, {}, []);
      const size = sizeOf(part.eintraege);
      if (eintraege.length && (eintraege.length + part.eintraege.length > PAGE || chars + size > maxChars)) break;
      eintraege.push(...part.eintraege);
      chars += size;
      if (d && part.weiterAb !== undefined) gekuerzt.push({ ...deviceView(d), weitere: list.length - part.weiterAb });
    }
    return { treffer: eintraege.length, geraete: devices.length, eintraege, ...(nichtLesbar.length && { nichtLesbar }), ...(gekuerzt.length && { gekuerzt, hinweis: CUT }), ...(i < units.length && { weiterAb: i }) };
  };
}
