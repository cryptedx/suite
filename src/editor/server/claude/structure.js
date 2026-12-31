// Beschriften und Ordnen im Projekt: Gruppenadressen, Gruppen, Geräte und Orte. Beschreibungen gibt es nie heraus, nur ob eine da ist: Dort stehen oft Zugangsdaten.
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { gaOf, gaSecurity, gaStyleOf, gaSubtreeIds, walkGa } from '../../../shared/core/group-addresses.js';
import { spaceLabel, walk } from '../../../shared/core/buildings.js';
import { spaceType } from '../../../shared/core/space-types.js';
import { isKnownDpt, normalizeDpt } from '../../../shared/core/dpt-spec.js';
import { bad, deviceView, gaView, only, refuse } from './device.js';

export const STRUCTURE_STORE = ['updateGroupAddressTexts', 'addGroupAddress', 'updateGroupAddress', 'moveGroupAddress', 'removeGroupAddress', 'groupAddressAssociations', 'groupAddressInXml', 'updateDevice', 'updateSpace'];
const MAX_GAS = 200;
const MAX_DEVICES = 50;

const L_GA = N_('MCP: Gruppenadresse {ga} geändert');
const L_GROUP = N_('MCP: Gruppe {ga} geändert');
const L_GAS = N_('MCP: {n} Gruppenadressen und Gruppen geändert');
const L_GA_ADD = N_('MCP: Gruppenadresse „{name}“ angelegt');
const L_GA_REMOVE = N_('MCP: Gruppenadresse {ga} gelöscht');
const L_GROUP_ADD = N_('MCP: Gruppe „{name}“ angelegt');
const L_MOVE = N_('MCP: {ga} nach {to} verschoben');
const L_MOVE_UP = N_('MCP: {ga} auf die oberste Ebene verschoben');
const L_DEVICE = N_('MCP: Gerät {name} beschriftet');
const L_SPACE = N_('MCP: Ort „{name}“ umbenannt');

// Worin Gruppenadressen je Gruppenadressansicht liegen
const PARENT = { ThreeLevel: ['middle', 'eine Mittelgruppe'], TwoLevel: ['main', 'eine Hauptgruppe'], Free: ['range', 'ein Gruppenbereich'] };
const LEVEL = { main: 'Hauptgruppe', middle: 'Mittelgruppe', range: 'Gruppenbereich', ga: 'Gruppenadresse' };
export const groupKind = (level) => LEVEL[level];
// Aus welchen Ebenen eine Adresse besteht. In der freien Ansicht ist sie nur eine Zahl.
const DEPTH = { ThreeLevel: ['main', 'middle', 'ga'], TwoLevel: ['main', 'ga'], Free: ['ga'] };
const EXAMPLE = { 1: '5', 2: '1/2', 3: '1/2/3' };
export const described = (x) => (x?.description ? 'vorhanden' : 'leer');

// Eigene Texte für Fehler, deren Meldung Namen verknüpfter Objekte nennt
const REFUSED = {
  dptSize: 'Der Datentyp passt nicht zur Größe der verknüpften Kommunikationsobjekte.',
  divergentMainType: 'Der Datentyp weicht vom Haupttyp der verknüpften Kommunikationsobjekte ab. Nur mit „trotzAnderemDatentyp“ möglich.',
};
// Warum etwas in der freien Ansicht nicht an seinen Platz passt. Diese Meldungen nennen nur Adressen und Gruppen.
const NO_PLACE = new Set(['outside', 'overlap', 'gaInTarget', 'noParent', 'inChild', 'taken', 'full', 'content', 'childTarget']);
function plain(fn) {
  try { return fn(); } catch (e) {
    const code = e instanceof StoreError ? e.extra?.code : null;
    if (NO_PLACE.has(code)) throw new StoreError(e.status, e.text, { code: 'platzPasstNicht' }, e.params);
    if (code) throw new StoreError(e.status, REFUSED[code] ?? 'Die App hat die Änderung abgelehnt.', { code });
    // Etwa eine vergebene Nummer: Die Meldung passt, nur einen Code hat sie nicht
    throw e instanceof StoreError && e.status < 500 ? new StoreError(e.status, e.text, { code: 'abgelehnt' }, e.params) : e;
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
export function spaceIn(p, wish, field = 'ort') {
  if (typeof wish !== 'string' || !wish) throw bad(`„${field}“ fehlt.`);
  return only('Den Ort gibt es im Projekt nicht.', 'Diese Kennung haben mehrere Orte.')(spacesOf(p.buildings).filter((s) => s.id === wish));
}

// Die App schreibt Bereiche mit langem Strich, auf der Tastatur liegt der kurze
const RANGE = /^(\d{1,5})\s*[-–]\s*(\d{1,5})$/;
// „adresse“ als Nummer, dazu die Gruppe, in der sie liegt
function placeOfText(style, level, adresse) {
  if (adresse === undefined) return {};
  const text = typeof adresse === 'string' ? adresse.trim() : '';
  if (level === 'range') {
    const m = RANGE.exec(text);
    if (!m) throw bad('„adresse“ muss bei einem Gruppenbereich Anfang und Ende nennen, z. B. 1000-1999.');
    return { number: { start: Number(m[1]), end: Number(m[2]) } };
  }
  const depth = DEPTH[style].indexOf(level) + 1;
  const all = text.split('/');
  if (all.length !== depth || !all.every((x) => /^\d{1,5}$/.test(x))) throw bad(`„adresse“ muss hier eine ganze Adresse wie ${EXAMPLE[depth]} sein.`);
  return { number: { address: Number(all.at(-1)) }, ...(depth > 1 && { above: all.slice(0, -1).map(Number).join('/') }) };
}
// In der freien Ansicht steht der Bereich nicht in der Adresse: Es ist der innerste, in dem die Nummer liegt
function rangeOf(tree, a) {
  let id = null;
  walkGa(tree, (n, level) => { if (level === 'range' && a >= n.start && a <= n.end) id = n.id; });
  return id && gaOf(tree, id);
}
const parentOf = (f) => f.parent ?? (f.level === 'ga' ? f.middle ?? f.main : f.level === 'middle' ? f.main : null);

export const textField = (v, name) => { if (v !== undefined && typeof v !== 'string') throw bad(`„${name}“ muss Text sein.`); return v; };
export const nameField = (v) => { if (textField(v, 'name') !== undefined && !v.trim()) throw bad('„name“ darf nicht leer sein.'); return v; };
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
// Bei einem einzelnen Schritt wie bei mehreren zusammen: Sonst stünde da „geändert“, und im Verlauf fehlte der Schritt
export const isChange = (r) => r[CHANGED] === true || JSON.stringify([r.vorher, r.gruppenadresse?.vorher]) !== JSON.stringify([r.nachher, r.gruppenadresse?.nachher]);
const textChanged = (node, text) => text !== undefined && text !== (node.description ?? '');
// Eine ersetzte Beschreibung holt nur das Fenster zurück: Mit Ersetzen und Zurücknehmen ließe sie sich sonst durchprobieren
export const REPLACED = Symbol('ersetzt');
// Den alten Text nie, den selbst geschriebenen schon
const descriptionView = (node, text, after) => (text === undefined ? {} : { beschreibung: after && text ? text : described(node) });

export function createStructureActions({ store, project, deviceIn }) {
  const nodeIn = (p, wish, field = 'gruppenadresse') => {
    if (typeof wish !== 'string' || !wish) throw bad(`„${field}“ fehlt.`);
    const text = wish.trim().replace(RANGE, '$1–$2');
    const hits = [];
    walkGa(p.groupAddresses, (n) => { const f = gaOf(p.groupAddresses, n.id); if (n.id === wish || f.text === text) hits.push(f); });
    return only('Die Gruppenadresse oder Gruppe gibt es im Projekt nicht.', 'Diese Angabe passt auf mehrere, bitte die Kennung nehmen.')(hits);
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
    const { f } = list[0];
    return {
      object: { kind: 'groupAddress', id: f.node.id }, step: list.length > 1 ? { key: L_GAS, params: { n: list.length } } : { key: f.level === 'ga' ? L_GA : L_GROUP, params: { ga: f.text } },
      run() { plain(() => store.updateGroupAddressTexts(prj, list.map((x) => ({ ...x.change, mixedDpt: trotzAnderemDatentyp === true })))); return { vorher, nachher: view(true), [CHANGED]: changed, [REPLACED]: kept.length > 0 }; },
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

  // Wohin: „gruppe“ oder die Gruppe aus „adresse“. Sind beide da, müssen sie dieselbe meinen.
  function targetIn(p, gruppe, above) {
    const named = gruppe === undefined ? null : nodeIn(p, gruppe, 'gruppe');
    const target = above === undefined ? named : nodeIn(p, above, 'adresse');
    if (named && target.node !== named.node) throw bad('„adresse“ liegt nicht in „gruppe“.');
    return target;
  }

  function gruppeAnlegen({ prj, gruppe, adresse, name, beschreibung }) {
    if (nameField(name) === undefined) throw bad('„name“ fehlt.');
    const p = project(prj);
    const style = gaStyleOf(p.groupAddresses);
    const free = style === 'Free';
    const inside = gruppe !== undefined || String(adresse).includes('/');
    if (inside && style === 'TwoLevel') throw bad('In der zweistufigen Ansicht gibt es nur Hauptgruppen: ohne „gruppe“ und mit einer „adresse“ wie 5.');
    const level = free ? 'range' : inside ? 'middle' : 'main';
    const { number, above } = placeOfText(style, level, adresse);
    const parent = targetIn(p, gruppe, above);
    if (parent && parent.level !== (free ? 'range' : 'main')) throw bad(`„gruppe“ muss ${free ? 'ein Gruppenbereich' : 'eine Hauptgruppe'} sein.`);
    const input = { parent: parent?.node.id ?? null, name, description: textField(beschreibung, 'beschreibung')?.trim(), ...number, ...(free && { kind: 'range' }) };
    return {
      object: { kind: 'groupAddress', id: parent?.node.id ?? null }, step: { key: L_GROUP_ADD, params: { name: name.trim() } },
      run() { const { id } = plain(() => store.addGroupAddress(prj, input)); return { vorher: null, nachher: groupsOf(project(prj).groupAddresses).find((g) => g.id === id) }; },
    };
  }

  function gruppenadresseVerschieben({ prj, gruppenadresse, gruppe, adresse }) {
    const p = project(prj);
    const f = nodeIn(p, gruppenadresse);
    if (gruppe === undefined && adresse === undefined) throw bad('Es fehlt das Ziel: „gruppe“, „adresse“ oder beides.');
    const { id } = f.node;
    const style = gaStyleOf(p.groupAddresses);
    const free = style === 'Free';
    const { number, above } = placeOfText(style, f.level, adresse);
    const here = parentOf(f);
    const top = free && f.level === 'range' && gruppe === '';
    if (f.level === 'main' && gruppe !== undefined) throw bad('Eine Hauptgruppe liegt in keiner anderen. Umnummerieren geht mit „adresse“.');
    const target = top ? null : targetIn(p, gruppe, above) ?? (free && f.level === 'ga' ? rangeOf(p.groupAddresses, number.address) : null);
    const [level, text] = f.level === 'middle' ? ['main', 'eine Hauptgruppe'] : PARENT[style];
    if (target && target.level !== level) throw bad(`Das Ziel muss ${text} sein.`);
    // Bei einem Bereich ändert „adresse“ nur die Grenzen, der Inhalt bleibt auf seinen Nummern. Beides auf einmal hieße, dass er mitzieht.
    if (free && f.level === 'range' && gruppe !== undefined && number) throw bad('Bei einem Gruppenbereich geht nur „gruppe“ (mit Inhalt verschieben) oder „adresse“ (Grenzen ändern).');
    const moves = top ? !!here : !!target && target.node !== here;
    if (moves && !free) {
      // Gruppen vererben ihre Einstellung für KNX Secure. Umziehen darf sie nicht still ändern, das entscheidet nur der Nutzer.
      // Gilt für eine Gruppe danach dasselbe, dann auch für alles darin.
      const secure = (parent) => gaSecurity(f.node, [parent.node, parent.main]);
      if (secure(target) !== secure(gaOf(p.groupAddresses, here.id))) throw refuse('In der Zielgruppe gilt eine andere Einstellung für KNX Secure. Das geht nur im Fenster der App.', 'nurImFenster');
    }
    const ids = new Set(gaSubtreeIds(f.node));
    const look = () => {
      const now = project(prj);
      const g = gaOf(now.groupAddresses, id);
      const parent = parentOf(g);
      const addresses = new Map([...ids].map((x) => [x, gaOf(now.groupAddresses, x)]).filter(([, x]) => x?.level === 'ga').map(([x, y]) => [x, y.text]));
      return { devices: now.devices, addresses, view: { id, adresse: g.text, name: g.node.name ?? '', gruppe: parent ? gaOf(now.groupAddresses, parent.id).text : null }, loaded: new Set(now.devices.filter((d) => d.loaded?.groups).map((d) => d.id)) };
    };
    const change = () => plain(() => {
      if (moves) { if (free) store.updateGroupAddress(prj, id, { parent: target?.node.id ?? null }); else store.moveGroupAddress(prj, id, { parent: target.node.id }); }
      if (number) store.updateGroupAddress(prj, id, number);
    });
    return {
      groups: [id], object: { kind: 'groupAddress', id }, step: top && !number ? { key: L_MOVE_UP, params: { ga: f.text } } : { key: L_MOVE, params: { ga: f.text, to: adresse ?? target?.text } },
      run() {
        const before = look();
        // Verschieben und bestimmte Nummer sind zwei Schritte: Scheitert der zweite, darf der erste nicht bleiben
        if (moves && number) store.allOrNothing(prj, [], change); else change();
        const after = look();
        const renumbered = new Set([...ids].filter((x) => before.addresses.get(x) !== after.addresses.get(x)));
        // Auch Koppler: Ihre Filtertabelle hängt an den Adressen, verknüpft sind sie nicht
        const touched = after.devices.filter((d) => (before.loaded.has(d.id) && !after.loaded.has(d.id)) || [...Object.values(d.links ?? {}), ...(d.tunnels ?? []).map((x) => x.groups ?? [])].some((l) => l.some((g) => renumbered.has(g))));
        return {
          vorher: before.view, nachher: after.view, ...(f.level !== 'ga' && { enthalten: after.addresses.size }),
          ...(touched.length && { betroffeneGeraete: { gesamt: touched.length, eintraege: touched.slice(0, MAX_DEVICES).map(deviceView) }, hinweis: 'Diese Geräte arbeiten mit den alten Adressen weiter, bis sie neu programmiert sind.' }),
        };
      },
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
    const replaced = overwrites(d, description);
    if (replaced && beschreibungErsetzen !== true) throw refuse(NEED_REPLACE, 'beschreibungVorhanden');
    const view = (after) => { const now = project(prj); const x = now.devices.find((y) => y.id === d.id); return { ...deviceView(x), raum: placeOf(now, x), ...descriptionView(x, description, after) }; };
    const vorher = view(false);
    const changed = textChanged(d, description) || (name !== undefined && name.trim() !== (d.name ?? '')) || (space !== undefined && space !== (d.space ?? null));
    return { device: d, step: { key: L_DEVICE, params: { name: vorher.adresse || vorher.name } }, run() { plain(() => store.updateDevice(prj, d.id, { name, description, space })); return { vorher, nachher: view(true), [CHANGED]: changed, [REPLACED]: replaced }; } };
  }

  function ortUmbenennen({ prj, ort, name }) {
    if (nameField(name) === undefined) throw bad('„name“ fehlt.');
    const vorher = spaceIn(project(prj), ort);
    return { object: { kind: 'space', id: vorher.id }, step: { key: L_SPACE, params: { name: name.trim() } }, run() { plain(() => store.updateSpace(prj, vorher.id, { name })); return { vorher, nachher: spaceIn(project(prj), vorher.id) }; } };
  }
  return { gruppenadressenAendern, gruppenadresseAnlegen, gruppenadresseLoeschen, gruppeAnlegen, gruppenadresseVerschieben, geraetBeschriften, ortUmbenennen };
}

const placeOf = (p, d) => (d.space ? spacesOf(p.buildings).find((s) => s.id === d.space)?.pfad ?? '' : '');
export function placedDevice(p) {
  const places = new Map(spacesOf(p.buildings).map((s) => [s.id, s.pfad]));
  return (d) => ({ ...deviceView(d), ...(places.has(d.space) && { raum: places.get(d.space) }), beschreibung: described(d) });
}
