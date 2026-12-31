// Projekt aufbauen: Orte, Bereiche und Linien, Geräte löschen und umadressieren, Flags. Gerechnet wird mit denselben Funktionen wie im Fenster, nichts geht an den Bus.
// Was dabei verloren geht, nennt die Antwort nur der Art nach: In Beschreibungen und Kommentaren stehen oft Zugangsdaten.
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { findSpace, SPACE_TYPES } from '../../../shared/core/buildings.js';
import { comRef } from '../../../shared/core/com-settings.js';
import { walkFunctions, walkTrades } from '../../../shared/core/functions.js';
import { COMPLETION_DEFAULT } from '../../../shared/core/project-info.js';
import { parseObjectPath } from '../../../shared/core/todo-path.js';
import { deviceLine, devicesInArea, devicesOnLine, findArea, findLine, lineOf, MEDIA, ownLineName, segmentsOf } from '../../../shared/core/topology.js';
import { tunnelAddresses, tunnelsOf } from '../../../shared/core/tunnels.js';
import { bad, comViews, deviceView, effectiveComs, loadDevice, paramViews, refuse } from './device.js';
import { flag, keyedGas, placeIn, plain } from './devices.js';
import { CHANGED, described, nameField, placedDevice, spaceIn, spacesOf, textField } from './structure.js';

export const BUILD_STORE = ['addSpace', 'removeSpaceUnsaved', 'addArea', 'updateArea', 'removeAreaUnsaved', 'addLine', 'updateLine', 'removeLineUnsaved', 'updateDevice', 'removeDeviceUnsaved', 'updateDeviceCom', 'isProtected', 'hasNoAddress', 'isCoupler', 'isCouplerProduct', 'currentComs'];
const MAX_LISTED = 50;

const L_SPACE_ADD = N_('MCP: Ort „{name}“ angelegt');
const L_SPACE_REMOVE = N_('MCP: Ort „{name}“ gelöscht');
const L_AREA_ADD = N_('MCP: Bereich {line} angelegt');
const L_AREA_REMOVE = N_('MCP: Bereich {line} gelöscht');
const L_AREA_NAME = N_('MCP: Bereich {line} umbenannt');
const L_LINE_ADD = N_('MCP: Linie {line} angelegt');
const L_LINE_REMOVE = N_('MCP: Linie {line} gelöscht');
const L_LINE_NAME = N_('MCP: Linie {line} umbenannt');
const L_DEVICE_REMOVE = N_('MCP: Gerät {name} gelöscht');
const L_MOVED = N_('MCP: {from} nach {to} umadressiert');
const L_FLAGS = N_('MCP: Flags von KO {num} geändert');

const ANYWAY = 'Nur mit „trotzVerlust“ möglich, und nur, wenn der Nutzer das bestätigt hat.';
// Immer derselbe Satz, ob dort etwas steht oder nicht
const HIDDEN = 'Gesperrte und ausgeblendete Felder des Geräts gehen auch verloren. Ob dort etwas eingestellt ist, nennt diese Antwort nicht.';
const STILL_THERE = 'Das echte Gerät am KNX-Bus bleibt, wie es ist.';
const KEYS = 'Am Gerät hängen Schlüssel, Passwörter oder ein Zertifikat (KNX Secure). Das geht nur im Fenster der App.';
const GROUP_KEYS = 'Dabei fiele ein Gruppenschlüssel (KNX Secure) weg oder käme neu dazu. Das geht nur im Fenster der App.';
const FLAGS = { kommunikation: 'c', lesen: 'r', schreiben: 'w', uebertragen: 't', aktualisieren: 'u', lesenBeiInit: 'i' };

const loss = (was, anzahl, more) => (anzahl ? [{ was, ...(Number.isInteger(anzahl) && { anzahl }), ...more }] : []);
const LABELS = { description: 'Beschreibung', comment: 'Kommentar', number: 'Nummer', usage: 'Nutzung', status: 'Status', line: 'zugeordnete Linie', segments: 'Segmente', domainAddress: 'Domänenadresse (Funk)', filterGroups: 'zusätzliche Gruppenadressen der Filtertabelle' };
const filled = (k, v) => !(v === undefined || v === null || v === '' || v === false || (k === 'status' && v === COMPLETION_DEFAULT) || (typeof v === 'object' && !Object.keys(v).length));
// Alles Gefüllte zählt, auch was hier keinen Namen hat: Sonst ginge etwas Neues von OpenKNX unbemerkt verloren
function lossesIn(el, known) {
  const kept = Object.keys(el).filter((k) => !known.includes(k) && filled(k, el[k]));
  return [...Object.keys(LABELS).filter((k) => kept.includes(k)).map((k) => ({ was: LABELS[k] })), ...loss('weitere Angaben', kept.some((k) => !LABELS[k]))];
}
const todosOf = (p, ids) => (p.todos ?? []).filter((t) => t.objectPath && parseObjectPath(t.objectPath).segments.some((s) => ids.includes(s))).length;

const areaText = (v) => (typeof v === 'string' && /^\d{1,2}$/.test(v.trim()) ? Number(v) : null);
function lineRow(p, address, el, art) {
  return { adresse: address, art, name: ownLineName(el.name, address), medium: el.mediumRaw ?? el.medium ?? 'TP', geraete: devicesOnLine(p.devices, address).length };
}
const areaRow = (p, a) => ({ adresse: String(a.address), art: 'Bereich', name: a.areaName ?? '', linien: a.lines.length, geraete: devicesInArea(p.devices, a.address).length });
// Der Bereich und seine Hauptlinie haben je einen eigenen Namen. Der Bereich 0 ist nur der Backbone.
export function linesOf(p) {
  return p.topology.areas.flatMap((a) => [
    ...(a.address ? [areaRow(p, a)] : []),
    { ...lineRow(p, `${a.address}.0`, a, a.address ? 'Hauptlinie' : 'Backbone-Linie'), beschreibung: described(a) },
    ...a.lines.map((l) => ({ ...lineRow(p, `${a.address}.${l.address}`, l, 'Linie'), beschreibung: described(l) })),
  ]);
}
export const placesOf = (p) => spacesOf(p.buildings).map((s) => { const { space } = findSpace(p.buildings, s.id); return { ...s, ...(space.line && { linie: space.line }), ...(space.description && { beschreibung: described(space) }) }; });

const touched = (list) => (list.length ? { betroffeneGeraete: { gesamt: list.length, eintraege: list.slice(0, MAX_LISTED).map(deviceView) } } : {});
const TOUCHED = 'Die Geräte unter „betroffeneGeraete“ arbeiten mit dem alten Stand weiter, bis sie neu programmiert sind.';
// Woran hängt es, ob das echte Gerät schon an der Adresse im Projekt hört? Nach dem Zurücknehmen kann es wieder stimmen, dann steht hier nichts.
const WHERE = Symbol('umadressiert');
const STALE = Symbol('betroffen');
export function addressNote(d, from = null) {
  if (!d?.address || d.loaded?.address === true) return null;
  const next = 'Der Nutzer muss es im Fenster der App neu adressieren, vorher lässt es sich nicht programmieren.';
  if (from) return `Nur im Projekt geändert: Das echte Gerät hat noch die Adresse ${from}. ${next}`;
  return `Nur im Projekt geändert. Welche Adresse das echte Gerät hat, weiß die App nicht. ${next}`;
}
// Hinweis und betroffene Geräte nach dem Zurücknehmen oder Wiederholen, nach dem Stand danach
export function laterNote(r, devices) {
  if (!r[STALE]) return null;
  const others = devices.filter((d) => r[STALE].get(d.id)?.some((k) => d.loaded?.[k] !== true));
  const notes = [r[WHERE] && addressNote(devices.find((d) => d.id === r[WHERE])), others.length && TOUCHED].filter(Boolean);
  return { ...touched(others), hinweis: notes.join(' ') || undefined };
}

export function createBuildActions({ store, project, deviceIn, comIn, comNow }) {
  const mediumField = (v) => { if (v !== undefined && !MEDIA.includes(v)) throw bad(`„medium“ muss eines davon sein: ${MEDIA.join(', ')}.`); return v; };
  const texts = ({ medium, beschreibung }) => ({ medium: mediumField(medium), description: textField(beschreibung, 'beschreibung')?.trim() });
  function agreed(betroffen, trotzVerlust, extra = {}) {
    if (betroffen.length && trotzVerlust !== true) throw refuse(`Dabei geht etwas verloren, siehe „betroffen“. ${ANYWAY}`, 'gehtVerloren', { betroffen, ...extra });
  }
  const notEmpty = (text) => refuse(text, 'nichtLeer');
  // Ein Schlüssel, der wegfiele, wäre für immer fort. Ein neuer wäre es nach dem Zurücknehmen, auch wenn ihn ein Gerät schon hat.
  function keepingKeys(prj, change) {
    const before = keyedGas(project(prj));
    change();
    const after = keyedGas(project(prj));
    if (before.size !== after.size || [...before].some((id) => !after.has(id))) throw refuse(GROUP_KEYS, 'nurImFenster');
  }
  // Geräte, die danach neu programmiert werden müssen, obwohl sie niemand genannt hat, etwa Koppler
  function stale(before, prj, own) {
    const lost = (d) => Object.entries(before.get(d.id) ?? {}).filter(([k, was]) => was === true && d.loaded?.[k] !== true).map(([k]) => k);
    const list = project(prj).devices.filter((d) => d.id !== own && lost(d).length);
    return { list, more: { ...touched(list), [STALE]: new Map(list.map((d) => [d.id, lost(d)])) } };
  }
  const loadedOf = (prj) => new Map(project(prj).devices.map((d) => [d.id, structuredClone(d.loaded ?? {})]));

  function ortAnlegen({ prj, art, name, in: wo, beschreibung, linie }) {
    if (nameField(name) === undefined) throw bad('„name“ fehlt.');
    const wish = String(art ?? '').trim().toLowerCase();
    const type = SPACE_TYPES.find((t) => t.label.toLowerCase() === (wish === 'stockwerk' ? 'etage' : wish));
    if (!type) throw bad(`„art“ muss eine davon sein: ${SPACE_TYPES.map((t) => t.label).join(', ')}.`);
    const p = project(prj);
    const parent = wo === undefined ? null : spaceIn(p, wo, 'in').id;
    const { line } = placeIn(p, { linie });
    const input = { parent, type: type.key, name, line, description: textField(beschreibung, 'beschreibung')?.trim() };
    return {
      object: { kind: 'space', id: parent }, step: { key: L_SPACE_ADD, params: { name: name.trim() } },
      run() { const { id } = plain(() => store.addSpace(prj, input)); return { vorher: null, nachher: spaceIn(project(prj), id) }; },
    };
  }

  function ortLoeschen({ prj, ort, trotzVerlust }) {
    flag(trotzVerlust, 'trotzVerlust');
    const p = project(prj);
    const vorher = spaceIn(p, ort);
    const { space, parent } = findSpace(p.buildings, vorher.id);
    const inside = [[space.spaces, 'Orte'], [p.devices.filter((d) => d.space === space.id), 'Geräte'], [space.functions, 'Funktionen']].filter(([list]) => list?.length).map(([, text]) => text);
    if (inside.length) throw notEmpty(`Der Ort ist nicht leer, darin liegen noch: ${inside.join(', ')}. Erst die umziehen oder löschen.`);
    const verloren = [...lossesIn(space, ['id', 'type', 'name', 'spaces', 'functions', 'ets']), ...loss('Aufgaben', todosOf(p, [space.ets?.id].filter(Boolean)))];
    agreed(verloren, trotzVerlust);
    return {
      object: { kind: 'space', id: parent?.id ?? null }, step: { key: L_SPACE_REMOVE, params: { name: vorher.name || vorher.art } },
      run() { store.checkpoint(prj, 'removeSpace'); plain(() => store.removeSpaceUnsaved(prj, vorher.id)); return { vorher, nachher: null, ...(verloren.length && { verloren }) }; },
    };
  }

  const TOPOLOGY = { kind: 'project' };
  function bereichAnlegen({ prj, adresse, name, ...rest }) {
    const address = adresse === undefined ? undefined : areaText(adresse);
    if (address !== undefined && !(address >= 1 && address <= 15)) throw bad('„adresse“ muss ein Bereich von 1 bis 15 sein.');
    const input = { address, areaName: nameField(name), ...texts(rest) };
    const { areas } = project(prj).topology;
    const free = address ?? Array.from({ length: 15 }, (_, i) => i + 1).find((n) => !areas.some((a) => a.address === n));
    return {
      object: TOPOLOGY, step: { key: L_AREA_ADD, params: { line: String(free ?? '') } },
      run() { const a = plain(() => store.addArea(prj, input)); const p = project(prj); return { vorher: null, nachher: areaRow(p, findArea(p.topology, a.address)) }; },
    };
  }

  function linieAnlegen({ prj, bereich, adresse, name, ...rest }) {
    if (bereich === undefined && adresse === undefined) throw bad('Es fehlt „bereich“ oder „adresse“.');
    if (adresse !== undefined && !(typeof adresse === 'string' && /^\d{1,2}\.([1-9]|1[0-5])$/.test(adresse))) throw bad('„adresse“ muss eine Linie wie 1.2 sein. Die Hauptlinie x.0 gehört zum Bereich.');
    const area = bereich === undefined ? Number(adresse.split('.')[0]) : areaText(bereich);
    if (!(area >= 1 && area <= 15)) throw bad('„bereich“ muss ein Bereich von 1 bis 15 sein.');
    if (adresse !== undefined && Number(adresse.split('.')[0]) !== area) throw bad('„adresse“ liegt nicht in „bereich“.');
    const found = findArea(project(prj).topology, area);
    if (!found) throw new StoreError(404, 'Den Bereich gibt es im Projekt nicht. Anlegen geht mit „bereich_anlegen“.', { code: 'nichtGefunden' });
    const address = adresse === undefined ? undefined : `${area}.${adresse.split('.')[1]}`;
    const input = { address, name: nameField(name), ...texts(rest) };
    const free = address ?? `${area}.${Array.from({ length: 15 }, (_, i) => i + 1).find((n) => !found.lines.some((l) => l.address === n)) ?? ''}`;
    return {
      object: TOPOLOGY, step: { key: L_LINE_ADD, params: { line: free } },
      run() { const { line } = plain(() => store.addLine(prj, area, input)); const p = project(prj); return { vorher: null, nachher: lineRow(p, line, findLine(p.topology, line), 'Linie') }; },
    };
  }

  // „1“ ist der Bereich, „1.0“ seine Hauptlinie, „1.1“ eine Linie
  function topologyIn(p, wish) {
    const text = typeof wish === 'string' ? wish.trim() : '';
    const m = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text);
    if (!m || Number(m[1]) > 15 || Number(m[2]) > 15 || (Number(m[1]) === 0 && m[2] === undefined)) throw bad('„linie“ muss ein Bereich wie 1 oder eine Linie wie 1.1 sein.');
    const address = m[2] === undefined ? String(Number(m[1])) : `${Number(m[1])}.${Number(m[2])}`;
    const row = linesOf(p).find((l) => l.adresse === address);
    if (!row) throw new StoreError(404, 'Den Bereich oder die Linie gibt es im Projekt nicht.', { code: 'nichtGefunden' });
    const { beschreibung, ...view } = row;
    return { address, view, area: findArea(p.topology, Number(m[1])), whole: m[2] === undefined, main: Number(m[2]) === 0 };
  }

  function linieUmbenennen({ prj, linie, name }) {
    if (nameField(name) === undefined) throw bad('„name“ fehlt.');
    const { address, view: vorher, area, whole, main } = topologyIn(project(prj), linie);
    return {
      object: TOPOLOGY, step: { key: whole ? L_AREA_NAME : L_LINE_NAME, params: { line: address } },
      run() {
        // „Linie“ und Ähnliches zeigt die App wie keinen Namen
        const wanted = whole ? name.trim() : ownLineName(name.trim(), address);
        if (wanted !== vorher.name) plain(() => (whole ? store.updateArea(prj, area.address, { areaName: name }) : main ? store.updateArea(prj, area.address, { name }) : store.updateLine(prj, address, { name })));
        return { vorher, nachher: topologyIn(project(prj), address).view };
      },
    };
  }

  function linieLoeschen({ prj, linie, trotzVerlust }) {
    flag(trotzVerlust, 'trotzVerlust');
    const p = project(prj);
    const { address, view: vorher, area, whole, main } = topologyIn(p, linie);
    if (main) throw bad('Die Hauptlinie x.0 gehört zum Bereich und lässt sich nicht einzeln löschen.');
    if (whole && area.lines.length) throw notEmpty('Im Bereich gibt es noch Linien. Erst die löschen.');
    if (vorher.geraete) throw notEmpty('Dort liegen noch Geräte, auch solche ohne Adresse zählen. Erst die umadressieren oder löschen.');
    const el = whole ? area : findLine(p.topology, address);
    const rooms = spacesOf(p.buildings).filter((s) => { const { line } = findSpace(p.buildings, s.id).space; return line && (whole ? line.split('.')[0] === address : line === address); }).length;
    const verloren = [
      ...lossesIn(el, ['address', 'name', 'areaName', 'medium', 'lines', 'ets']), ...loss('Name der Hauptlinie', whole && !!ownLineName(el.name, `${address}.0`)),
      ...loss('Zuordnung zu Räumen', rooms),
    ];
    agreed(verloren, trotzVerlust);
    return {
      object: TOPOLOGY, step: { key: whole ? L_AREA_REMOVE : L_LINE_REMOVE, params: { line: address } },
      run() {
        store.checkpoint(prj, whole ? 'removeArea' : 'removeLine');
        plain(() => (whole ? store.removeAreaUnsaved(prj, area.address) : store.removeLineUnsaved(prj, address)));
        return { vorher, nachher: null, ...(verloren.length && { verloren }) };
      },
    };
  }

  const allLinks = (d) => Object.values(d.links ?? {}).reduce((n, l) => n + l.length, 0);
  // Nur was „parameter“ und „kommunikationsobjekte“ ohnehin zeigen. Ein Gerät ohne Applikation hat beides nicht.
  function shownSettings(prj, p, d) {
    let dev;
    try { dev = loadDevice(store, prj, d); } catch (e) { if (e?.extra?.code === 'keineApplikation') return { params: 0, coms: 0, linked: [], links: allLinks(d), missing: !!d.appId }; throw e; }
    const own = store.currentComs(prj, d, dev.st) ?? {};
    const linked = comViews(store, prj, dev, p.groupAddresses).filter((c) => c.gruppenadressen.length).map(({ ko, nummer, name, gruppenadressen }) => ({ ko, nummer, name, gruppenadressen }));
    return {
      params: paramViews(dev.st, { kurz: true }).filter((x) => x.standard !== undefined).length,
      coms: [...effectiveComs(store, prj, dev).values()].filter((c) => own[comRef(d.appId, c.id)]).length,
      linked, links: linked.reduce((n, c) => n + c.gruppenadressen.length, 0),
    };
  }
  function deviceLosses(prj, p, d) {
    const { params, coms, linked, links, missing } = shownSettings(prj, p, d);
    let functions = 0;
    walkFunctions(p.buildings, (f) => { functions += (f.channels ?? []).filter((c) => c.device === d.id).length; });
    let trades = 0;
    walkTrades(p.trades ?? { trades: [] }, (t) => { trades += (t.devices ?? []).filter((x) => x === d.id).length; });
    return [
      ...loss('Verknüpfungen', links, linked.length && { objekte: linked.slice(0, MAX_LISTED) }),
      ...loss('Verknüpfungen von Tunneln', tunnelsOf(d).reduce((n, t) => n + (t.groups?.length ?? 0), 0)),
      ...loss('Einstellungen, die sich nicht nennen lassen: Die Applikation fehlt im Projekt', missing), ...loss('geänderte Parameter', params), ...loss('Einstellungen von Kommunikationsobjekten', coms),
      ...loss('Beschreibung', !!d.description), ...loss('Kommentar', !!d.comment), ...loss('Installationshinweise', !!d.installationHints),
      ...loss('Seriennummer', !!d.serialNumber), ...loss('IP-Einstellungen', filled('ipConfig', d.ipConfig)), ...loss('Zusatzadressen (Tunnel)', tunnelAddresses(tunnelsOf(d)).length),
      ...loss('Verbindungen mit Funktionen', functions), ...loss('Zuordnung zu Gewerken', trades), ...loss('Aufgaben', todosOf(p, [d.ets?.id].filter(Boolean))),
      ...loss('Stand der Programmierung', Object.values(d.loaded ?? {}).some((v) => v === true)),
    ];
  }

  function geraetLoeschen({ prj, geraet, trotzVerlust }) {
    flag(trotzVerlust, 'trotzVerlust');
    const p = project(prj);
    const d = deviceIn(p, geraet);
    if (store.isProtected(prj, d.id)) throw refuse(KEYS, 'nurImFenster');
    const verloren = deviceLosses(prj, p, d);
    // Immer mit Bestätigung: Dass es ohne geht, verriete, dass auch in gesperrten Feldern nichts steht
    if (trotzVerlust !== true) throw refuse(`Damit gehen die Einstellungen des Geräts verloren. ${ANYWAY}`, 'gehtVerloren', { betroffen: verloren, hinweis: HIDDEN });
    const { beschreibung, ...vorher } = placedDevice(p)(d);
    return {
      device: d, step: { key: L_DEVICE_REMOVE, params: { name: d.address || vorher.name } },
      run() {
        const loaded = loadedOf(prj);
        store.checkpoint(prj, 'removeDevice');
        store.allOrNothing(prj, [d.id], () => keepingKeys(prj, () => plain(() => store.removeDeviceUnsaved(prj, d.id))));
        const others = stale(loaded, prj, d.id);
        return { vorher, nachher: null, verloren, ...others.more, hinweis: [STILL_THERE, HIDDEN, ...(others.list.length ? [TOUCHED] : [])].join(' ') };
      },
    };
  }

  const segmentOf = (p, d) => { const line = d.segment && findLine(p.topology, deviceLine(d) ?? ''); return line ? segmentsOf(line).find((s) => s.number === d.segment)?.name || String(d.segment) : null; };
  const addressView = (p, d) => { const extra = d.address ? tunnelAddresses(tunnelsOf(d)).map((n) => `${lineOf(d.address)}.${n}`) : []; const segment = segmentOf(p, d); return { ...deviceView(d), ...(extra.length && { zusatzadressen: extra }), ...(segment && { segment }) }; };

  function geraetUmadressieren({ prj, geraet, adresse, linie, trotzVerlust }) {
    flag(trotzVerlust, 'trotzVerlust');
    const p = project(prj);
    const d = deviceIn(p, geraet);
    if (adresse === undefined && linie === undefined) throw bad('Es fehlt das Ziel: „adresse“ oder „linie“.');
    const { line, address } = placeIn(p, { linie, adresse });
    if (store.hasNoAddress(prj, d.pid, d.product?.productRefId)) throw refuse('Dieses Produkt hat keine physikalische Adresse.', 'abgelehnt');
    const same = address === undefined ? !!d.address && lineOf(d.address) === line : d.address === address;
    const coupler = !same && store.isCoupler(prj, d);
    // Segmentkoppler haben eine gewöhnliche Adresse
    const inSegment = coupler && !!d.address && !d.address.endsWith('.0') && !d.address.startsWith('0.');
    if (inSegment && address === undefined && !line.startsWith('0.')) throw refuse('Ein Segmentkoppler braucht eine genaue „adresse“: Auf „linie“ hin bekäme er die Adresse des Linienkopplers.', 'abgelehnt');
    if (address !== undefined && !same) {
      const zero = address.endsWith('.0');
      if (zero && !coupler) throw refuse('Teilnehmer 0 ist Kopplern vorbehalten.', 'abgelehnt');
      if (!zero && !inSegment && !address.startsWith('0.') && store.isCouplerProduct(prj, d)) throw refuse('Ein Koppler gehört auf Teilnehmer 0 seiner Linie.', 'abgelehnt');
    }
    const vorher = addressView(p, d);
    const from = d.address && d.loaded?.address === true ? d.address : null;
    const parked = !d.address;
    const segment = d.segment;
    const extra = tunnelAddresses(tunnelsOf(d)).length;
    return {
      device: d, step: { key: L_MOVED, params: { from: vorher.adresse || vorher.name, to: address ?? line } },
      run() {
        if (same) return { vorher, nachher: vorher };
        const loaded = loadedOf(prj);
        let verloren = [];
        store.allOrNothing(prj, [d.id], () => {
          keepingKeys(prj, () => plain(() => store.updateDevice(prj, d.id, address === undefined ? { line } : { address })));
          const now = deviceIn(project(prj), d.id);
          // Die App legte es sonst still ohne Adresse ab
          if (!now.address) throw new StoreError(409, 'Auf Linie {line} ist keine passende Adresse frei.', { code: 'abgelehnt' }, { line: line ?? lineOf(address) });
          verloren = [...loss('Zusatzadressen (Tunnel)', Math.max(0, extra - tunnelAddresses(tunnelsOf(now)).length)), ...loss('Segment', !!segment && !now.segment)];
          agreed(verloren, trotzVerlust);
        });
        const after = project(prj);
        const now = deviceIn(after, d.id);
        const others = stale(loaded, prj, d.id);
        const note = parked ? 'Das Gerät hatte im Projekt noch keine Adresse. Der Nutzer muss es im Fenster der App adressieren, vorher lässt es sich nicht programmieren.' : addressNote(now, from);
        return { vorher, nachher: addressView(after, now), ...(verloren.length && { verloren }), ...others.more, hinweis: [note, ...(others.list.length ? [TOUCHED] : [])].filter(Boolean).join(' '), [WHERE]: d.id };
      },
    };
  }

  function flagsSetzen({ prj, geraet, ko, flags }) {
    const names = flags && typeof flags === 'object' && !Array.isArray(flags) ? Object.keys(flags) : [];
    if (!names.length || names.some((k) => !Object.hasOwn(FLAGS, k) || typeof flags[k] !== 'boolean')) throw bad(`„flags“ muss mindestens eines davon mit true oder false nennen: ${Object.keys(FLAGS).join(', ')}.`);
    const p = project(prj);
    const d = deviceIn(p, geraet);
    const look = () => { const now = project(prj); const dev = loadDevice(store, prj, deviceIn(now, d.id)); return { dev, list: comViews(store, prj, dev, now.groupAddresses) }; };
    const { dev, list } = look();
    const com = comIn(list, ko);
    const own = effectiveComs(store, prj, dev).get(com.ko);
    const patch = Object.fromEntries(names.filter((k) => !!own.flags?.[FLAGS[k]] !== flags[k]).map((k) => [FLAGS[k], flags[k]]));
    const vorher = { ...comNow(prj, d, com.ko), flags: com.flags };
    return {
      device: d, step: { key: L_FLAGS, params: { num: com.nummer } },
      run() {
        if (!Object.keys(patch).length) return { vorher, nachher: vorher };
        plain(() => store.updateDeviceCom(prj, d.id, comRef(d.appId, own.id), { flags: patch }));
        return { vorher, nachher: { ...comNow(prj, d, com.ko), flags: look().list.find((c) => c.ko === com.ko)?.flags }, [CHANGED]: true, hinweis: 'Im Gerät wirkt es erst nach dem Programmieren.' };
      },
    };
  }

  return { ortAnlegen, ortLoeschen, bereichAnlegen, linieAnlegen, linieUmbenennen, linieLoeschen, geraetLoeschen, geraetUmadressieren, flagsSetzen };
}
