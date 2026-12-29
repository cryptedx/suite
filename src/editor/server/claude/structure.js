// Beschriften und Ordnen im Projekt: Gruppenadressen, Gruppen, Geräte und Orte. Beschreibungen gibt es nie heraus, nur ob eine da ist: Dort stehen oft Zugangsdaten.
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { gaOf, gaStyleOf, walkGa } from '../../../shared/core/group-addresses.js';
import { spaceLabel, walk } from '../../../shared/core/buildings.js';
import { spaceType } from '../../../shared/core/space-types.js';
import { isKnownDpt, normalizeDpt } from '../../../shared/core/dpt-spec.js';
import { bad, deviceView, gaView, only, refuse } from './device.js';

export const STRUCTURE_STORE = ['updateGroupAddressTexts', 'addGroupAddress', 'removeGroupAddress', 'groupAddressAssociations', 'groupAddressInXml', 'updateDevice', 'updateSpace'];
const MAX_GAS = 200;

const L_GA = N_('MCP: Gruppenadresse {ga} geändert');
const L_GROUP = N_('MCP: Gruppe {ga} geändert');
const L_GAS = N_('MCP: {n} Gruppenadressen und Gruppen geändert');
const L_GA_ADD = N_('MCP: Gruppenadresse „{name}“ angelegt');
const L_GA_REMOVE = N_('MCP: Gruppenadresse {ga} gelöscht');
const L_DEVICE = N_('MCP: Gerät {name} beschriftet');
const L_SPACE = N_('MCP: Ort „{name}“ umbenannt');

// Worin Gruppenadressen je Gruppenadressansicht liegen
const PARENT = { ThreeLevel: ['middle', 'eine Mittelgruppe'], TwoLevel: ['main', 'eine Hauptgruppe'], Free: ['range', 'ein Gruppenbereich'] };
const LEVEL = { main: 'Hauptgruppe', middle: 'Mittelgruppe', range: 'Gruppenbereich', ga: 'Gruppenadresse' };
export const described = (x) => (x?.description ? 'vorhanden' : 'leer');

// Eigene Texte für Fehler, deren Meldung Namen verknüpfter Objekte nennt
const REFUSED = {
  dptSize: 'Der Datentyp passt nicht zur Größe der verknüpften Kommunikationsobjekte.',
  divergentMainType: 'Der Datentyp weicht vom Haupttyp der verknüpften Kommunikationsobjekte ab. Nur mit „trotzAnderemDatentyp“ möglich.',
};
function plain(fn) {
  try { return fn(); } catch (e) {
    const code = e instanceof StoreError ? e.extra?.code : null;
    throw code ? new StoreError(e.status, REFUSED[code] ?? 'Die App hat die Änderung abgelehnt.', { code }) : e;
  }
}

export function groupsOf(tree) {
  const out = [];
  walkGa(tree, (n, level) => { if (level !== 'ga') { const { id, adresse, name } = gaView(tree, n.id); out.push({ id, adresse, name, art: LEVEL[level], beschreibung: described(n) }); } });
  return out;
}
export function spacesOf(buildings) {
  const out = [];
  const paths = new Map();
  walk(buildings, (s, parent) => {
    const path = [...(paths.get(parent) ?? []), spaceLabel(s)];
    paths.set(s, path);
    out.push({ id: s.id, name: s.name ?? '', art: spaceType(s.type)?.label ?? '', pfad: path.join(' › ') });
  });
  return out;
}

const textField = (v, name) => { if (v !== undefined && typeof v !== 'string') throw bad(`„${name}“ muss Text sein.`); return v; };
const nameField = (v) => { if (textField(v, 'name') !== undefined && !v.trim()) throw bad('„name“ darf nicht leer sein.'); return v; };
function dptField(v) {
  if (textField(v, 'datentyp') === undefined || v === '') return v;
  if (!isKnownDpt(v)) throw bad('„datentyp“ muss ein bekannter Datentyp wie 1.001 oder 9.001 sein.');
  return normalizeDpt(v);
}
// Überschreiben geht nur ausdrücklich: Was dort steht, sieht das KI-Programm nicht
// Auch derselbe Text braucht den Schalter: Sonst ließe sich der alte erraten
const overwrites = (node, text) => text !== undefined && !!node.description;
const NEED_REPLACE = 'Dort steht schon eine Beschreibung. Sie ersetzen oder löschen geht nur mit „beschreibungErsetzen“.';
// Vorher und Nachher zeigen nicht jede Änderung: Alte Beschreibungen stehen nie da, und Räume können gleich heißen
export const CHANGED = Symbol('geaendert');
const textChanged = (node, text) => text !== undefined && text !== (node.description ?? '');
// Eine ersetzte Beschreibung holt nur das Fenster zurück: Mit Ersetzen und Zurücknehmen ließe sie sich sonst durchprobieren
export const REPLACED = Symbol('ersetzt');
const replaces = (node, text) => overwrites(node, text) && textChanged(node, text);
// Den alten Text nie, den selbst geschriebenen schon
const descriptionView = (node, text, after) => (text === undefined ? {} : { beschreibung: after && text ? text : described(node) });

export function createStructureActions({ store, project, deviceIn }) {
  const nodeIn = (p, wish, field = 'gruppenadresse') => {
    if (typeof wish !== 'string' || !wish) throw bad(`„${field}“ fehlt.`);
    const hits = [];
    walkGa(p.groupAddresses, (n) => { const f = gaOf(p.groupAddresses, n.id); if (n.id === wish || f.text === wish) hits.push(f); });
    return only('Die Gruppenadresse oder Gruppe gibt es im Projekt nicht.', 'Diese Angabe passt auf mehrere, bitte die Kennung nehmen.')(hits);
  };
  const spaceIn = (p, wish) => {
    if (typeof wish !== 'string' || !wish) throw bad('„ort“ fehlt.');
    return only('Den Ort gibt es im Projekt nicht.', 'Diese Kennung haben mehrere Orte.')(spacesOf(p.buildings).filter((s) => s.id === wish));
  };

  function gruppenadressenAendern({ prj, aenderungen, beschreibungErsetzen = false, trotzAnderemDatentyp = false }) {
    if (!Array.isArray(aenderungen) || !aenderungen.length || aenderungen.length > MAX_GAS || aenderungen.some((x) => !x || typeof x !== 'object')) throw bad(`„aenderungen“ muss eine Liste mit 1 bis ${MAX_GAS} Einträgen sein.`);
    const p = project(prj);
    const list = aenderungen.map((x) => {
      const f = nodeIn(p, x.gruppenadresse);
      const change = { id: f.node.id, name: nameField(x.name), description: textField(x.beschreibung, 'beschreibung')?.trim(), dpt: dptField(x.datentyp) };
      if (change.name === undefined && change.description === undefined && change.dpt === undefined) throw bad(`Für ${f.text} steht keine Änderung da.`);
      if (change.dpt !== undefined && f.level !== 'ga') throw bad(`${f.text} ist eine Gruppe, die hat keinen Datentyp.`);
      return { f, change };
    });
    if (new Set(list.map((x) => x.change.id)).size !== list.length) throw bad('Jede Gruppenadresse darf nur einmal vorkommen.');
    const kept = list.filter(({ f, change }) => overwrites(f.node, change.description));
    if (kept.length && beschreibungErsetzen !== true) throw refuse(NEED_REPLACE, 'beschreibungVorhanden', { betroffen: kept.map(({ f }) => f.text) });
    const view = (after) => { const tree = project(prj).groupAddresses; return list.map(({ change }) => ({ ...gaView(tree, change.id), ...descriptionView(gaOf(tree, change.id).node, change.description, after) })); };
    const vorher = view(false);
    const changed = list.some(({ f, change }) => textChanged(f.node, change.description));
    const replaced = list.some(({ f, change }) => replaces(f.node, change.description));
    const { f } = list[0];
    return {
      object: { kind: 'groupAddress', id: f.node.id }, step: list.length > 1 ? { key: L_GAS, params: { n: list.length } } : { key: f.level === 'ga' ? L_GA : L_GROUP, params: { ga: f.text } },
      run() { plain(() => store.updateGroupAddressTexts(prj, list.map((x) => ({ ...x.change, mixedDpt: trotzAnderemDatentyp === true })))); return { vorher, nachher: view(true), [CHANGED]: changed, [REPLACED]: replaced }; },
    };
  }

  function gruppenadresseAnlegen({ prj, gruppe, adresse, name, datentyp, beschreibung }) {
    if (nameField(name) === undefined) throw bad('„name“ fehlt.');
    const p = project(prj);
    const style = gaStyleOf(p.groupAddresses);
    const parent = nodeIn(p, gruppe, 'gruppe');
    const [level, text] = PARENT[style];
    if (parent.level !== level) throw bad(`„gruppe“ muss ${text} sein.`);
    let number;
    if (adresse !== undefined) {
      const m = /^(?:(.+)\/)?(\d{1,5})$/.exec(typeof adresse === 'string' ? adresse : '');
      if (!m || (style === 'Free' ? m[1] !== undefined : m[1] !== parent.text)) throw bad('„adresse“ muss eine ganze Gruppenadresse in der genannten Gruppe sein, z. B. 1/2/3 in 1/2.');
      number = Number(m[2]);
    }
    const input = { parent: parent.node.id, name, address: number, dpt: dptField(datentyp), description: textField(beschreibung, 'beschreibung')?.trim(), ...(style === 'Free' && { kind: 'ga' }) };
    return {
      object: { kind: 'groupAddress', id: parent.node.id }, step: { key: L_GA_ADD, params: { name: name.trim() } },
      run() { const { id } = plain(() => store.addGroupAddress(prj, input)); const tree = project(prj).groupAddresses; return { vorher: null, nachher: { ...gaView(tree, id), beschreibung: described(gaOf(tree, id).node) } }; },
    };
  }

  function gruppenadresseLoeschen({ prj, gruppenadresse }) {
    const p = project(prj);
    const f = nodeIn(p, gruppenadresse);
    if (f.level !== 'ga') throw refuse('Gruppen löscht dieser Zugang nicht. Das geht nur im Fenster der App.', 'nurImFenster');
    const { id } = f.node;
    // Auch Bezüge außerhalb der Geräte, etwa in Funktionen: Kennungen sind im Projekt eindeutig
    const { groupAddresses, ...rest } = p;
    // In der Projektdatei stehen auch Bezüge, die die App nicht auflösen kann, etwa von Geräten ohne Produktdaten
    if (store.groupAddressAssociations(prj, id).length || store.groupAddressInXml(prj, id) || JSON.stringify(rest).includes(JSON.stringify(id))) throw refuse('Die Gruppenadresse wird noch benutzt, von einem Gerät oder einer Funktion. Erst dort lösen.', 'nochVerknuepft');
    const vorher = { ...gaView(groupAddresses, id), beschreibung: described(f.node) };
    return { object: { kind: 'groupAddress', id: (f.middle ?? f.main ?? f.parent)?.id ?? null }, step: { key: L_GA_REMOVE, params: { ga: f.text } }, run() { plain(() => store.removeGroupAddress(prj, id)); return { vorher, nachher: null }; } };
  }

  function geraetBeschriften({ prj, geraet, name, beschreibung, raum, beschreibungErsetzen = false }) {
    const p = project(prj);
    const d = deviceIn(p, geraet);
    nameField(name);
    const description = textField(beschreibung, 'beschreibung')?.trim();
    if (name === undefined && description === undefined && raum === undefined) throw bad('Es fehlt eine Änderung: „name“, „beschreibung“ oder „raum“.');
    const space = raum === undefined ? undefined : raum === '' ? null : spaceIn(p, raum).id;
    if (overwrites(d, description) && beschreibungErsetzen !== true) throw refuse(NEED_REPLACE, 'beschreibungVorhanden');
    const view = (after) => { const now = project(prj); const x = now.devices.find((y) => y.id === d.id); return { ...deviceView(x), raum: placeOf(now, x), ...descriptionView(x, description, after) }; };
    const vorher = view(false);
    const replaced = replaces(d, description);
    const changed = textChanged(d, description) || (name !== undefined && name.trim() !== (d.name ?? '')) || (space !== undefined && space !== (d.space ?? null));
    return { device: d, step: { key: L_DEVICE, params: { name: vorher.adresse || vorher.name } }, run() { plain(() => store.updateDevice(prj, d.id, { name, description, space })); return { vorher, nachher: view(true), [CHANGED]: changed, [REPLACED]: replaced }; } };
  }

  function ortUmbenennen({ prj, ort, name }) {
    if (nameField(name) === undefined) throw bad('„name“ fehlt.');
    const vorher = spaceIn(project(prj), ort);
    return { object: { kind: 'space', id: vorher.id }, step: { key: L_SPACE, params: { name: name.trim() } }, run() { plain(() => store.updateSpace(prj, vorher.id, { name })); return { vorher, nachher: spaceIn(project(prj), vorher.id) }; } };
  }
  return { gruppenadressenAendern, gruppenadresseAnlegen, gruppenadresseLoeschen, geraetBeschriften, ortUmbenennen };
}

const placeOf = (p, d) => (d.space ? spacesOf(p.buildings).find((s) => s.id === d.space)?.pfad ?? '' : '');
export function placedDevice(p) {
  const places = new Map(spacesOf(p.buildings).map((s) => [s.id, s.pfad]));
  return (d) => ({ ...deviceView(d), ...(places.has(d.space) && { raum: places.get(d.space) }), beschreibung: described(d) });
}
