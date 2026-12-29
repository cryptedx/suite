// Was der MCP-Zugang darf: eine feste Liste. `store` enthält nur die Projektfunktionen aus STORE, also weder Bus noch Schlüssel.
import { StoreError } from '../store/projects.js';
import { format, N_ } from '../../../shared/core/i18n.js';
import { walkGa } from '../../../shared/core/group-addresses.js';
import { applyParams, bad, comViews, deviceView, gaView, loadDevice, lostLinks, only, paramViews, refuse, stateToSave } from './device.js';
import { createStructureActions, REPLACED, described, groupsOf, placedDevice, spacesOf, STRUCTURE_STORE } from './structure.js';

export const STORE = ['listProjects', 'readProjectShared', 'getDeviceState', 'putDeviceState', 'localizedTemplate', 'linkDevice', 'unlinkDevice', 'historyState', 'historyUndo', 'currentComs', ...STRUCTURE_STORE];
export const OP = 'claude:';
const PAGE = 200;
const MAX_CHANGES = 50;

const L_PARAM = N_('MCP: Parameter „{name}“ geändert');
const L_PARAMS = N_('MCP: {n} Parameter geändert');
const L_LINK = N_('MCP: KO {num} mit {ga} verknüpft');
const L_UNLINK = N_('MCP: KO {num} von {ga} getrennt');

const pageOf = (list, { suche, ab = 0 }, fields) => {
  if (!Number.isInteger(ab) || ab < 0) throw bad('„ab“ muss eine Zahl ab 0 sein.');
  if (suche !== undefined && typeof suche !== 'string') throw bad('„suche“ muss Text sein.');
  const s = suche?.toLowerCase();
  const hits = s ? list.filter((x) => fields.some((f) => String(x[f] ?? '').toLowerCase().includes(s))) : list;
  return { gesamt: hits.length, ab, eintraege: hits.slice(ab, ab + PAGE), ...(ab + PAGE < hits.length && { weiterAb: ab + PAGE }) };
};

// Die Meldungen der App können Beschreibungen und ungefilterte Objektnamen enthalten
const ANYWAY = 'Nur mit „trotzAnderemDatentyp“ möglich.';
const REFUSED = {
  divergentSize: `Die Größe von Kommunikationsobjekt und Gruppenadresse passt nicht zusammen. ${ANYWAY}`, divergentMainType: `Der Datentyp von Kommunikationsobjekt und Gruppenadresse passt nicht zusammen. ${ANYWAY}`,
  objectSize: 'An der Gruppenadresse hängen Kommunikationsobjekte anderer Größe, das geht nicht.', dpTypes: 'An der Gruppenadresse hängen Kommunikationsobjekte mit anderem Datentyp, das geht nicht.', exists: 'Das ist schon verknüpft.',
};
function plain(fn) {
  try { return fn(); } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    const { code } = e.extra ?? {};
    throw new StoreError(e.status, REFUSED[code] ?? 'Die App hat die Änderung der Verknüpfung abgelehnt.', { code: code ?? 'abgelehnt' });
  }
}

export function createActions(store) {
  const project = (prj) => store.readProjectShared(prj);
  const deviceIn = (p, wish) => {
    if (typeof wish !== 'string' || !wish) throw bad('„geraet“ fehlt.');
    return only('Das Gerät gibt es im Projekt nicht.', 'Diese Adresse haben mehrere Geräte, bitte die Kennung nehmen.')((p.devices ?? []).filter((d) => d.id === wish || d.address === wish));
  };
  const allGas = (p) => {
    const out = [];
    walkGa(p.groupAddresses, (n, kind, main, middle, chain) => { if (kind === 'ga') out.push({ ...gaView(p.groupAddresses, n.id), gruppe: (chain ? chain.map((x) => x.name) : [main?.name, middle?.name]).filter(Boolean).join(' › '), beschreibung: described(n) }); });
    return out;
  };
  const gaIn = (p, wish) => {
    if (typeof wish !== 'string' || !wish) throw bad('„gruppenadresse“ fehlt.');
    return only('Die Gruppenadresse gibt es im Projekt nicht.', 'Die Gruppenadresse ist mehrdeutig.')(allGas(p).filter((g) => g.id === wish || g.adresse === wish));
  };
  const load = (prj, wish) => { const p = project(prj); const d = deviceIn(p, wish); return { p, d, dev: loadDevice(store, prj, d) }; };
  const comIn = (list, wish) => {
    if (typeof wish !== 'string' && !Number.isInteger(wish)) throw bad('„ko“ fehlt.');
    return only('Das Kommunikationsobjekt gibt es im Gerät gerade nicht (oder es ist ausgeblendet).', 'Diese Nummer haben mehrere Kommunikationsobjekte, bitte die Kennung nehmen.')(list.filter((c) => c.ko === wish || String(c.nummer) === String(wish)));
  };
  const comNow = (prj, d, ko) => {
    const p = project(prj);
    const now = p.devices.find((x) => x.id === d.id);
    const c = comViews(store, prj, loadDevice(store, prj, now), p.groupAddresses).find((x) => x.ko === ko);
    // Der Datentyp einer Gruppenadresse kann sich beim Verknüpfen mitändern
    return { ko: c?.ko ?? ko, nummer: c?.nummer, name: c?.name, funktion: c?.funktion, dpt: c?.dpt, gruppenadressen: c?.gruppenadressen ?? (now.links?.[ko] ?? []).map((id) => gaView(p.groupAddresses, id)) };
  };
  const keyNote = (r) => (r?.keyedAdd?.length || r?.keyedDrop?.length ? { hinweis: 'Die App hat dabei Gruppenschlüssel (KNX Secure) angelegt oder entfernt.' } : {});
  const lastStep = (prj) => { const H = store.historyState(prj); return H && H.cursor >= 0 ? H.steps[H.cursor] : null; };

  const read = {
    geraete: ({ prj, ...q }) => { const p = project(prj); return pageOf((p.devices ?? []).map(placedDevice(p)), q, ['adresse', 'name', 'id', 'raum']); },
    gruppen: ({ prj, ...q }) => pageOf(groupsOf(project(prj).groupAddresses), q, ['adresse', 'name', 'id']),
    orte: ({ prj, ...q }) => pageOf(spacesOf(project(prj).buildings), q, ['name', 'pfad', 'id']),
    parameter: ({ prj, geraet, ...q }) => { const { d, dev } = load(prj, geraet); return { geraet: deviceView(d), ...pageOf(paramViews(dev.st), q, ['ref', 'name', 'seite']) }; },
    kommunikationsobjekte: ({ prj, geraet, ...q }) => { const { p, d, dev } = load(prj, geraet); return { geraet: deviceView(d), ...pageOf(comViews(store, prj, dev, p.groupAddresses), q, ['ko', 'nummer', 'name', 'funktion']) }; },
    gruppenadressen: ({ prj, ...q }) => pageOf(allGas(project(prj)), q, ['adresse', 'name', 'gruppe', 'dpt']),
    verlauf: ({ prj }) => {
      const H = store.historyState(prj);
      const steps = (H?.steps ?? []).map((s, i) => {
        const ueberMcp = String(s.op ?? '').startsWith(OP);
        // Namen und Werte in fremden Schritten bleiben draußen
        const text = String(s.label?.key ?? '').replace(/\{(\w+)\}/g, (m, k) => (ueberMcp ? String(s.label.params?.[k] ?? '') : '…'));
        return { zeit: s.at, text, ueberMcp, zurueckgenommen: i > H.cursor };
      });
      return { gesamt: steps.length, eintraege: steps.slice(-PAGE) };
    },
  };

  // Jede Änderung: { step, run } und das `device` oder `object`, um das es geht. `step` benennt den Schritt im Verlauf, `run` speichert und liest danach neu.
  const write = {
    ...createStructureActions({ store, project, deviceIn }),
    parameterSetzen({ prj, geraet, werte, verknuepfungenLoesen = false }) {
      if (!Array.isArray(werte) || !werte.length || werte.length > MAX_CHANGES || werte.some((w) => typeof w?.ref !== 'string')) throw bad(`„werte“ muss eine Liste mit 1 bis ${MAX_CHANGES} Einträgen {ref, wert} sein.`);
      const { p, d, dev } = load(prj, geraet);
      const refs = new Set(werte.map((w) => w.ref));
      if (refs.size !== werte.length) throw bad('Jeder Parameter darf nur einmal vorkommen.');
      const view = (st) => paramViews(st).filter((x) => refs.has(x.ref)).map(({ ref, name, seite, wert, anzeige }) => ({ ref, name, seite, wert, ...(anzeige !== undefined && { anzeige }) }));
      const vorher = view(dev.st);
      // Ein gesetzter Parameter kann durch einen anderen aus derselben Liste erscheinen oder verschwinden
      const mitFehlenden = (own, other) => [...own, ...other.filter((x) => !own.some((y) => y.ref === x.ref)).map(({ ref, name, seite }) => ({ ref, name, seite, ausgeblendet: true }))];
      const before = applyParams(dev, werte, p);
      const lost = lostLinks(before, dev).map((x) => ({ ko: x.com, nummer: x.number, gruppenadressen: x.gas.map((id) => gaView(project(prj).groupAddresses, id)) }));
      if (lost.length && verknuepfungenLoesen !== true) throw refuse('Damit fallen verknüpfte Kommunikationsobjekte weg. Nur mit „verknuepfungenLoesen“ möglich.', 'verknuepfungenFallenWeg', { betroffen: lost });
      const name = vorher.find((x) => x.ref === werte[0].ref)?.name ?? werte[0].ref;
      return {
        device: d, step: werte.length === 1 ? { key: L_PARAM, params: { name } } : { key: L_PARAMS, params: { n: werte.length } },
        run() {
          store.putDeviceState(prj, d.id, stateToSave(dev), { appId: d.appId, base: dev.saved?.changedAt ?? 'none', ...(lost.length && { unlink: lost.map((x) => x.ko) }) });
          const nachher = view(load(prj, d.id).dev.st);
          return { vorher: mitFehlenden(vorher, nachher), nachher: mitFehlenden(nachher, vorher), ...(lost.length && { geloest: lost }) };
        },
      };
    },
    verknuepfen({ prj, geraet, ko, gruppenadresse, sendend = false, trotzAnderemDatentyp = false }) {
      const { p, d, dev } = load(prj, geraet);
      const com = comIn(comViews(store, prj, dev, p.groupAddresses), ko);
      const ga = gaIn(p, gruppenadresse);
      const vorher = comNow(prj, d, com.ko);
      return {
        device: d, step: { key: L_LINK, params: { num: com.nummer, ga: ga.adresse } },
        run() {
          const { gruppe, beschreibung, ...gaVorher } = ga;
          const force = trotzAnderemDatentyp === true;
          const r = plain(() => store.linkDevice(prj, d.id, { com: com.ko, ga: ga.id, send: sendend === true, adoptDpt: force, mixedDpt: force }));
          return { vorher, nachher: comNow(prj, d, com.ko), gruppenadresse: { vorher: gaVorher, nachher: gaView(project(prj).groupAddresses, ga.id) }, ...keyNote(r) };
        },
      };
    },
    verknuepfungLoesen({ prj, geraet, ko, gruppenadresse }) {
      const { p, d, dev } = load(prj, geraet);
      const com = comIn(comViews(store, prj, dev, p.groupAddresses), ko);
      const ga = gaIn(p, gruppenadresse);
      const vorher = comNow(prj, d, com.ko);
      return {
        device: d, step: { key: L_UNLINK, params: { num: com.nummer, ga: ga.adresse } },
        run() { const r = plain(() => store.unlinkDevice(prj, d.id, com.ko, ga.id)); return { vorher, nachher: comNow(prj, d, com.ko), ...keyNote(r) }; },
      };
    },
  };

  // Vorher und Nachher je eigenem Schritt, damit das Zurücknehmen beides umgekehrt melden kann
  const done = new Map();
  const replaced = new Set();
  const remember = (op, result) => { if (result[REPLACED]) replaced.add(op); done.set(op, result); if (done.size > 200) done.delete(done.keys().next().value); };
  function undo({ prj, win, busy }) {
    const s = lastStep(prj);
    if (!s || !String(s.op ?? '').startsWith(OP)) throw refuse('Der letzte Schritt im Verlauf kam nicht über den MCP-Server.', 'nichtUeberMcp');
    if (replaced.has(s.op)) throw refuse('Der letzte Schritt hat eine vorhandene Beschreibung ersetzt. Ihn zurücknehmen geht nur im Fenster.', 'nurImFenster');
    store.historyUndo(prj, win, s.id, { busy });
    const r = done.get(s.op);
    return { zurueckgenommen: format(String(s.label?.key ?? ''), s.label?.params), ...(r && { vorher: r.nachher, nachher: r.vorher }) };
  }

  return { read, write, undo, remember, deviceId: (prj, wish) => deviceIn(project(prj), wish).id, projects: () => store.listProjects().map((x) => ({ id: x.id, name: x.name, gesperrt: x.locked === true })) };
}
