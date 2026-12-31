// Parameter im Gerät mit dem Projekt vergleichen: Ob etwas abweicht, sagt der Speicher selbst, Namen und Werte das Zurückrechnen. Gespeichert wird nichts. Gesperrte Felder ohne Wert.
import { activeParamRefs } from '../../../shared/core/active-refs.js';
import { sameParamValue } from '../../../shared/core/knxproj-values.js';
import { storedValue } from '../../../shared/core/memory-export.js';
import { memoryPlan } from '../../../shared/core/reconstruct-memory.js';
import { paramViews, refuse } from './device.js';
import { memoryDiff, sharesMemory } from './memory-diff.js';
import { lockedNow } from './secrets.js';

const MAX_ROWS = 200;
const WHY_NOT = { unsupportedMask: 'Bei dieser Geräteart kann die App den Speicher nicht lesen.', unknownMask: 'Die Applikation nennt die Geräteart nicht.', noProperties: 'Diese Geräteart gibt ihre Parameter nicht heraus.', noAddress: 'Die Applikation nennt keine feste Stelle im Speicher.' };

// Vor dem Bus: Lässt sich hier überhaupt etwas vergleichen?
export function assertComparable(model) {
  const plan = memoryPlan(model, { params: true });
  const code = !plan.ok ? plan.code : plan.segments.length || plan.properties.length ? null : plan.skipped[0]?.code ?? 'noParams';
  if (code) throw refuse(`Die Parameter lassen sich bei diesem Gerät nicht vergleichen. ${WHY_NOT[code] ?? 'Die Applikation legt keine Parameter lesbar im Gerät ab.'}`, 'nichtVergleichbar');
}

const shown = (v) => (v ? v.anzeige ?? v.wert ?? null : 'ausgeblendet');
// Ein Zeichen je Parameter für das Raster im MCP-Tab: gleich, anders, nicht gelesen, beim Laden überschrieben
const CELL = [['differ', 'd'], ['unread', 'u'], ['lost', 'l'], ['same', 's']];
export function cellsOf({ params }, diff) {
  const pids = new Set(Object.values(params).map((p) => p.pid));
  return [...pids].map((pid) => CELL.find(([k]) => diff[k].has(pid))?.[1] ?? '').join('');
}

export function comparisonView({ template, mode, charset, hasAp2, calcsOpen, project, device }, image, onDiff = null) {
  const diff = memoryDiff(project, image, { charset, hasAp2, template });
  try { onDiff?.(diff); } catch { } // nur für die Anzeige, der Vergleich braucht es nicht
  const pidOf = (ref) => (device.model.params[ref] ?? project.model.params[ref])?.pid;
  const active = activeParamRefs(project.model, project.values);
  // Weicht der Speicher ab, zählt der rohe Wert: Beim Zurückrechnen überdecken ihn feste Zuweisungen der Applikation
  const raw = new Map([...active].filter((ref) => diff.differ.has(pidOf(ref))).map((ref) => [ref, storedValue(project.model, diff.blocks, ref, { charset })]));
  const invalid = new Set([...device.invalidItems.map((x) => x.ref), ...[...raw].filter(([, v]) => v === null).map(([ref]) => ref)]);
  const inDeviceState = { ...device, values: { ...device.values, ...Object.fromEntries([...raw].filter(([ref, v]) => v !== null && Object.hasOwn(device.model.params, ref))) } };
  const views = [project, inDeviceState].map((st) => new Map(paramViews(st).map((v) => [v.ref, v])));
  const [inProject, inDevice] = views;
  const differs = (ref) => {
    if ([diff.same, diff.lost, diff.unread].some((x) => x.has(pidOf(ref)))) return false;
    if (invalid.has(ref)) return true;
    if (!Object.hasOwn(project.model.params, ref)) return device.refs.has(ref);
    return !sameParamValue(device.model.types?.[device.model.params[ref]?.type], device.values[ref], project.values[ref]);
  };
  // Je Parameter eine Zeile, auch wenn er an mehreren Stellen der Oberfläche steht
  const visible = (ref) => inProject.has(ref) || inDevice.has(ref);
  const byPid = new Map();
  for (const ref of [...raw.keys(), ...Object.keys(device.model.params).filter(differs)]) if (!byPid.has(pidOf(ref)) || (!visible(byPid.get(pidOf(ref))) && visible(ref))) byPid.set(pidOf(ref), ref);
  const refs = [...byPid.values()];
  // Liegt an derselben Stelle ein gesperrtes Feld, zeigte der Wert dessen Inhalt
  const locked = [project, device].map(({ model, values }) => lockedNow(model, values));
  const onSecret = [project, device].map(({ model }, i) => sharesMemory(model, locked[i]));
  const rows = refs.filter(visible).map((ref) => {
    const both = views.map((m) => m.get(ref));
    const { name, seite } = both.find(Boolean);
    if (locked.some((x) => x.has(ref)) || onSecret.some((f) => f(ref))) return { ref, name, seite, gesperrt: true };
    return { ref, name, seite, imProjekt: shown(both[0]), imGeraet: invalid.has(ref) ? 'ungültiger Wert' : shown(both[1]) };
  });
  const { params, memParams, types } = project.model;
  const notStored = [...inProject.keys()].filter((ref) => types?.[params[ref]?.type]?.size && !memParams?.[params[ref].pid]).length;
  const appKnown = !!image.deviceApp;
  const unread = (image.errors ?? []).some((e) => e.part === 'params');
  const compared = diff.same.size + diff.differ.size;
  const elsewhere = diff.elsewhere && diff.hiddenSwitch;
  const onlyDerived = !diff.differ.size && refs.length > 0;
  const notes = [
    !appKnown && 'Das Gerät nennt seine Applikation nicht. Ob es die aus dem Projekt ist, bleibt offen, und damit auch der Vergleich.',
    calcsOpen && 'Berechnungen des Herstellers sind nicht fertig geworden. Einzelne Unterschiede können deshalb falsch sein.',
    unread && 'Ein Teil des Parameterspeichers ließ sich nicht lesen.',
    diff.unread.size > 0 && `${diff.unread.size} Parameter waren nicht lesbar.`,
    !compared && 'Im Gerät ließ sich kein Parameter vergleichen.',
    refs.length > 0 && (mode === 'no' || device.unstable) && 'Die Werte im Gerät lassen sich nicht sicher zurückrechnen. Einzelne Angaben unter „imGeraet“ können deshalb falsch sein.',
    onlyDerived && 'Im Speicher steht, was das Projekt dort ablegen würde. Die genannten Unterschiede sind nur erschlossen, etwa aus Verknüpfungen.',
    elsewhere && 'An Stellen, die im Projekt gerade kein Parameter benutzt, steht im Gerät etwas anderes. Womöglich steht dort ein Schalter anders, den das Gerät nicht speichert.',
    diff.hiddenModules && 'Welche Module das Gerät benutzt, speichert es nicht. Zusätzliche fielen hier nicht auf.',
    diff.lost.size > 0 && `${diff.lost.size} Parameter überschreibt das Laden im Gerät immer, sie stehen dort nie und zählen nicht mit.`,
    notStored > 0 && `${notStored} Parameter legt die Applikation nicht im Gerät ab. Ihr Wert steht nur im Projekt und lässt sich nicht vergleichen.`,
    refs.length > rows.length && 'Unterschiede gibt es auch in Feldern, die hier nicht einzeln stehen (ausgeblendet, Rohdaten oder Bilder).',
    rows.length > MAX_ROWS && `Gezeigt sind die ersten ${MAX_ROWS} Unterschiede.`,
  ].filter(Boolean);
  // „gleich“ nur, wenn jeder Parameter des Projekts, der im Gerät einen Platz hat, dort genauso steht
  const sure = appKnown && !calcsOpen && !unread && !diff.unread.size && compared > 0 && !elsewhere && !diff.hiddenModules && !onlyDerived;
  const gleich = diff.differ.size ? false : sure ? true : null;
  return { gleich, verglichen: compared, unterschiede: refs.length, abweichend: rows.slice(0, MAX_ROWS), nichtVerglichen: diff.unread.size, nurImProjekt: notStored, ...(notes.length && { hinweise: notes }) };
}
