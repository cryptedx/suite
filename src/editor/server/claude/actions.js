// Was der MCP-Zugang darf: eine feste Liste. `store` enthält nur die Projektfunktionen aus STORE, also weder Bus noch Schlüssel.
import { StoreError } from '../store/projects.js';
import { format, N_ } from '../../../shared/core/i18n.js';
import { walkGa } from '../../../shared/core/group-addresses.js';
import { applyParams, bad, comViews, deviceView, gaView, loadDevice, MAX_CHANGES, only, pagesOf, paramViews, refuse, stateToSave } from './device.js';
import { checkPage, MAX_CHARS, onPage, outline, PAGE, pageOf, sizeOf } from './pages.js';
import { createAcrossDevices } from './across.js';
import { freeChannels } from './channels.js';
import { findSettings, tiedToSecrets, wholeDevice } from './hidden.js';
import { changedToo, effects, lostView, tryOut, valueOf } from './trial.js';
import { createTwins } from './twins.js';
import { createCheckup } from './checkup.js';
import { createTogether } from './together.js';
import { planWays } from './ways.js';
import { checkAllowed, notAllowed, SWITCHED, switchOf, switchValues, switchViews } from './switches.js';
import { createCatalog } from './catalog.js';
import { createDeviceActions, DEVICE_STORE, KEYS_CHANGED } from './devices.js';
import { BUILD_STORE, createBuildActions, laterNote, linesOf, placesOf } from './build.js';
import { createStructureActions, REPLACED, described, groupsOf, placedDevice, STRUCTURE_STORE } from './structure.js';

// `globalProducts` kommt dazu: der Katalog der App, den es ohne Projekt gibt
export const STORE = [...new Set(['listProjects', 'readProjectShared', 'getDeviceState', 'putDeviceState', 'localizedTemplate', 'linkDevice', 'unlinkDevice', 'historyState', 'historyUndo', 'historyGoto', 'listDpts', 'currentComs', 'allOrNothing', 'removeGroupAddressUnsaved', 'checkpoint', ...STRUCTURE_STORE, ...DEVICE_STORE, ...BUILD_STORE])];
export const OP = 'claude:';

const L_PARAM = N_('MCP: Parameter „{name}“ geändert');
const L_PARAMS = N_('MCP: {n} Parameter geändert');
const L_LINK = N_('MCP: KO {num} mit {ga} verknüpft');
const L_UNLINK = N_('MCP: KO {num} von {ga} getrennt');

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

function wishedRefs(werte) {
  if (!Array.isArray(werte) || !werte.length || werte.length > MAX_CHANGES || werte.some((w) => typeof w?.ref !== 'string')) throw bad(`„werte“ muss eine Liste mit 1 bis ${MAX_CHANGES} Einträgen {ref, wert} sein.`);
  const refs = new Set(werte.map((w) => w.ref));
  if (refs.size !== werte.length) throw bad('Jeder Parameter darf nur einmal vorkommen.');
  return refs;
}
const valuesOf = (st, refs) => [...paramViews(st).filter((x) => refs.has(x.ref)), ...switchValues(st, refs)].map(({ ref, name, seite, wert, anzeige }) => ({ ref, name, seite, wert, ...(anzeige !== undefined && { anzeige }) }));
// Ein gesetzter Parameter kann durch einen anderen aus derselben Liste erscheinen oder verschwinden
const withMissing = (own, other) => [...own, ...other.filter((x) => !own.some((y) => y.ref === x.ref)).map(({ ref, name, seite }) => ({ ref, name, seite, ausgeblendet: true }))];

const OUTLINE = 'Zu viele Parameter für eine Antwort, deshalb erst die Gliederung. Eine Seite samt Unterseiten holt „seite“, nur Geändertes „nurGeaenderte“, alles der Reihe nach „ab“ mit 0. Unterseiten mit eigener Zeile zählen nur dort.';
const DIRECT = ' Unter „eintraege“ steht schon, was direkt auf dieser Seite ist.';

const own = (s) => String(s?.op ?? '').startsWith(OP);
// Die App zählt nach dem Schließen eines Projekts wieder von vorn. Mit der Zeit dabei trifft eine alte Kennung nichts Neues.
const stepId = (s) => `${s.id}-${Date.parse(s.at).toString(36)}`;

export function createActions(store, { maxMs, maxChars, planMs, togetherMs, togetherAllMs, hiddenAllowed = () => false } = {}) {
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
  const catalog = createCatalog({ store, project, deviceIn });
  const keyNote = (r) => (r?.keyedAdd?.length || r?.keyedDrop?.length ? { hinweis: KEYS_CHANGED } : {});
  const lastStep = (prj) => { const H = store.historyState(prj); return H && H.cursor >= 0 ? H.steps[H.cursor] : null; };

  const read = {
    geraete: ({ prj, ...q }) => { const p = project(prj); const place = placedDevice(p); return pageOf((p.devices ?? []).map((d) => ({ ...place(d), ...(d.appId && { applikation: d.appId }) })), q, ['adresse', 'name', 'id', 'raum', 'applikation']); },
    gruppen: ({ prj, ...q }) => pageOf(groupsOf(project(prj).groupAddresses), q, ['adresse', 'name', 'id']),
    orte: ({ prj, ...q }) => pageOf(placesOf(project(prj)), q, ['name', 'pfad', 'id']),
    linien: ({ prj, ...q }) => pageOf(linesOf(project(prj)), q, ['adresse', 'name', 'art']),
    parameter({ prj, geraet, seite, nurGeaenderte, kurz, ...q }) {
      const { p, d, dev } = load(prj, geraet);
      const pages = pagesOf(dev.st);
      checkPage(pages, seite);
      const params = onPage(paramViews(dev.st, { kurz: kurz === true }), seite);
      const part = pageOf(nurGeaenderte === true ? params.filter((x) => x.standard !== undefined) : params, q, ['ref', 'name', 'seite']);
      const whole = q.suche === undefined && q.ab === undefined && nurGeaenderte !== true;
      if (!whole || part.weiterAb === undefined) return { geraet: deviceView(d), ...part };
      // Sonst brächte „seite“ für eine Seite mit großen Unterseiten immer nur wieder die Gliederung
      const eintraege = params.filter((x) => x.seite === seite);
      const gliederung = outline(pages, params, onPage(comViews(store, prj, dev, p.groupAddresses), seite), MAX_CHARS - sizeOf(eintraege));
      return { geraet: deviceView(d), ...(gliederung ? { gesamt: part.gesamt, gliederung, ...(eintraege.length && { eintraege }), hinweis: `${OUTLINE}${eintraege.length ? DIRECT : ''}` } : part) };
    },
    kommunikationsobjekte({ prj, geraet, seite, ...q }) {
      const { p, d, dev } = load(prj, geraet);
      checkPage(pagesOf(dev.st), seite);
      return { geraet: deviceView(d), ...pageOf(onPage(comViews(store, prj, dev, p.groupAddresses), seite), q, ['ko', 'nummer', 'name', 'funktion']) };
    },
    einstellungSuchen({ prj, geraet, ...q }) { const { d, dev } = load(prj, geraet); return { geraet: deviceView(d), ...findSettings(dev, q) }; },
    async einblendenPlanen({ prj, geraet, ref, ko, koRef }, { check }) {
      const { p, d, dev } = load(prj, geraet);
      return { geraet: deviceView(d), ...(await planWays(dev, { ref, ko, koRef }, { project: p, tree: p.groupAddresses, check, maxMs: planMs })) };
    },
    versteckteEinstellungen({ prj, geraet, ...q }) {
      if (!hiddenAllowed(prj)) throw notAllowed();
      const { d, dev } = load(prj, geraet);
      return { geraet: deviceView(d), ...pageOf(switchViews(dev), q, ['ref', 'name']) };
    },
    parameterProbelauf({ prj, geraet, werte }) {
      const { p, d, dev } = load(prj, geraet);
      const refs = wishedRefs(werte);
      checkAllowed(dev, refs, hiddenAllowed(prj));
      const whole = wholeDevice(dev);
      const tied = tiedToSecrets(whole);
      if (tied.blocks(refs)) throw refuse('Was dabei herauskommt, hängt an einem gesperrten Feld. Das geht nur im Fenster.', 'gesperrterParameter');
      // Ob ein Wert nach dem anderen noch zu setzen ist, hinge sonst vom Inhalt des gesperrten Feldes ab
      const hidden = refs.size > 1 && werte.filter((w) => tied.unsure(w.ref)).map((w) => whole.params.get(w.ref)).find(Boolean);
      if (hidden) throw refuse(`„${hidden.name}“ hängt an einem gesperrten Feld und lässt sich nur einzeln ausprobieren.`, 'gesperrterParameter', { ref: hidden.ref });
      const vorher = valuesOf(dev.st, refs);
      const { copy } = tryOut(dev, (c) => applyParams(c, werte, p, switchOf(c, hiddenAllowed(prj))));
      // Steht oder fällt ein Parameter mit einem gesperrten Feld, bleibt offen, ob er danach noch da ist: nur sein neuer Wert
      const after = new Map(valuesOf(copy.st, refs).map((x) => [x.ref, x]));
      for (const x of vorher) if (tied.unsure(x.ref)) after.set(x.ref, { ...x, ...valueOf(copy.st, x.ref) });
      const nachher = [...refs].filter((ref) => after.has(ref)).map((ref) => tied.where(after.get(ref), vorher.find((x) => x.ref === ref)));
      return { geraet: deviceView(d), gesamt: werte.length, vorher: withMissing(vorher, nachher), nachher: withMissing(nachher, vorher), ...changedToo(dev.st, copy, refs, tied), ...effects(dev.st, copy, p.groupAddresses, tied, refs) };
    },
    freieKanaele({ prj, geraet, ...q }) { const { d, dev } = load(prj, geraet); return { geraet: deviceView(d), ...freeChannels(dev, q) }; },
    geraeteVergleichen: createTwins({ store, project, deviceIn }),
    katalogDurchsuchen: catalog.katalogDurchsuchen,
    projektPruefen: createCheckup({ store, project, maxMs, maxChars }),
    parameterMehrererGeraete: createAcrossDevices({ store, project, deviceIn, maxMs, maxChars }),
    gruppenadressen: ({ prj, ...q }) => pageOf(allGas(project(prj)), q, ['adresse', 'name', 'gruppe', 'dpt']),
    verlauf: ({ prj }) => {
      const H = store.historyState(prj);
      const steps = (H?.steps ?? []).map((s, i) => {
        const ueberMcp = own(s);
        // Namen und Werte in fremden Schritten bleiben draußen
        const text = String(s.label?.key ?? '').replace(/\{(\w+)\}/g, (m, k) => (ueberMcp ? String(s.label.params?.[k] ?? '') : '…'));
        return { schritt: stepId(s), zeit: s.at, text, ueberMcp, zurueckgenommen: i > H.cursor };
      });
      return { gesamt: steps.length, eintraege: steps.slice(-PAGE) };
    },
  };

  const devices = createDeviceActions({ store, project, deviceIn, catalog });
  // Jede Änderung: { step, run } und das `device` oder `object`, um das es geht. `step` benennt den Schritt im Verlauf, `run` speichert und liest danach neu.
  const write = {
    ...createStructureActions({ store, project, deviceIn }),
    ...devices.write,
    ...createBuildActions({ store, project, deviceIn, comIn, comNow }),
    parameterSetzen({ prj, geraet, werte, verknuepfungenLoesen = false }) {
      const refs = wishedRefs(werte);
      const { p, d, dev } = load(prj, geraet);
      checkAllowed(dev, refs, hiddenAllowed(prj));
      const vorher = valuesOf(dev.st, refs);
      const switches = new Set();
      const before = applyParams(dev, werte, p, switchOf(dev, hiddenAllowed(prj), switches));
      const lost = lostView(before, dev, p.groupAddresses);
      if (lost.length && verknuepfungenLoesen !== true) throw refuse('Damit fallen verknüpfte Kommunikationsobjekte weg. Nur mit „verknuepfungenLoesen“ möglich.', 'verknuepfungenFallenWeg', { betroffen: lost });
      const name = vorher.find((x) => x.ref === werte[0].ref)?.name ?? werte[0].ref;
      return {
        device: d, step: werte.length === 1 ? { key: L_PARAM, params: { name } } : { key: L_PARAMS, params: { n: werte.length } },
        run() {
          store.putDeviceState(prj, d.id, stateToSave(dev), { appId: d.appId, base: dev.saved?.changedAt ?? 'none', ...(lost.length && { unlink: lost.map((x) => x.ko) }) });
          const nachher = valuesOf(load(prj, d.id).dev.st, refs);
          return { vorher: withMissing(vorher, nachher), nachher: withMissing(nachher, vorher), ...(lost.length && { geloest: lost }), [SWITCHED]: switches.size > 0 };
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

  // Zusammen stellt der äußere Aufruf alles zurück, die Schritte tun es dann nicht selbst
  const inside = { store: { ...store, removeGroupAddress: store.removeGroupAddressUnsaved, allOrNothing: (prj, devs, run) => run(), checkpoint: () => {} }, project, deviceIn, catalog, comIn, comNow };
  const unsaved = { ...createStructureActions(inside), ...createDeviceActions(inside).write, ...createBuildActions(inside) };
  write.aenderungenZusammen = createTogether({ store, write: { ...write, ...unsaved }, deviceIn, project, maxMs: togetherMs, maxAllMs: togetherAllMs });

  // Vorher und Nachher je eigenem Schritt, damit das Zurücknehmen beides umgekehrt melden kann
  const done = new Map();
  const replaced = new Set();
  // Über Schritte mit versteckten Schaltern geht es nur mit der Freigabe, vor wie zurück: Beides kann einen Wert setzen
  const switched = new Set();
  const mayMove = (prj, steps) => { if (steps.some((s) => switched.has(s.op)) && !hiddenAllowed(prj)) throw notAllowed(); };
  const remember = (op, result, device) => { if (result[SWITCHED]) switched.add(op); if (result[REPLACED]) replaced.add(op); done.set(op, { ...result, device: result.kopieVon ? undefined : device }); if (done.size > 200) done.delete(done.keys().next().value); };
  const turned = ({ vorher, nachher, gruppenadresse: ga }, back) => (back ? { vorher: nachher, nachher: vorher, ...(ga && { gruppenadresse: { vorher: ga.nachher, nachher: ga.vorher } }) } : { vorher, nachher, ...(ga && { gruppenadresse: ga }) });
  // Was ein Schritt beim Zurücknehmen oder Wiederholen ändert. Das Gerät heißt darin, wie es danach heißt, nicht wie damals.
  function told(prj, op, back) {
    const r = done.get(op);
    if (!r) return {};
    const { devices } = project(prj);
    const deviceNow = (g) => { const d = devices.find((x) => x.id === g.id); return d ? deviceView(d) : g; };
    // Ein gelöschtes Gerät heißt, wie es zuletzt hieß
    const short = (g) => (g?.id === r.device && { id: g.id, adresse: g.adresse, name: g.name }) || null;
    const reload = (s) => laterNote(s, devices) ?? staleToo(s);
    const staleToo = ({ betroffeneGeraete: b, hinweis }) => b && { betroffeneGeraete: { ...b, eintraege: b.eintraege.map(deviceNow) }, hinweis };
    if (!r.schritte) return { ...(r.device && { geraet: deviceNow(short(r.vorher) ?? { id: r.device }) }), ...turned(r, back), ...reload(r) };
    return { schritte: (back ? r.schritte.toReversed() : r.schritte).map((s) => ({ schritt: s.schritt, werkzeug: s.werkzeug, ...(s.geraet && { geraet: deviceNow(s.geraet) }), ...turned(s, back), ...reload(s) })) };
  }
  const labelOf = (s) => format(String(s.label?.key ?? ''), s.label?.params);
  // Auch nach einem Fehler kann sich etwas bewegt haben. Dann muss das Fenster nachladen, und die inneren Angaben der App gehören nicht in die Antwort.
  function travel(prj, from, to, go) {
    try { return go(); } catch (e) {
      const cursor = store.historyState(prj)?.cursor;
      if (cursor === from) throw e;
      throw refuse(cursor === to ? 'Die Schritte sind ausgeführt, aber das Projekt ließ sich danach nicht lesen. Bitte nicht wiederholen, sondern mit „verlauf“ nachsehen.' : 'Nur ein Teil der Schritte ging. Das Projekt steht jetzt dazwischen, „verlauf“ zeigt, wo.', cursor === to ? 'nichtLesbar' : 'sprungUnvollstaendig');
    }
  }
  function undo({ prj, win, busy }) {
    const s = lastStep(prj);
    if (!own(s)) throw refuse('Der letzte Schritt im Verlauf kam nicht über den MCP-Server.', 'nichtUeberMcp');
    if (replaced.has(s.op)) throw refuse('Der letzte Schritt hat eine vorhandene Beschreibung ersetzt. Ihn zurücknehmen geht nur im Fenster.', 'nurImFenster');
    mayMove(prj, [s]);
    const { cursor } = store.historyState(prj);
    return travel(prj, cursor, cursor - 1, () => { store.historyUndo(prj, win, s.id, { busy }); return { zurueckgenommen: labelOf(s), ...told(prj, s.op, true) }; });
  }

  // Danach ist `bis` der letzte ausgeführte Schritt. Zurück bleibt er selbst unberührt, vorwärts wird auch er wieder ausgeführt.
  function jump({ prj, win, busy, bis }) {
    if (typeof bis !== 'string' || !bis) throw bad('„bis“ fehlt: „schritt“ aus „verlauf“ oder „anfang“.');
    const { steps, cursor: from } = store.historyState(prj) ?? { steps: [], cursor: -1 };
    const to = bis === 'anfang' ? -1 : steps.findIndex((s) => stepId(s) === bis);
    if (to < 0 && bis !== 'anfang') throw new StoreError(404, 'Diesen Schritt gibt es im Verlauf nicht oder nicht mehr.', { code: 'nichtGefunden' });
    if (to === from) return { schritte: [], hinweis: 'Es war schon so. Dieser Schritt ist schon der letzte ausgeführte.' };
    const back = to < from;
    const moved = back ? steps.slice(to + 1, from + 1).reverse() : steps.slice(from + 1, to + 1);
    if (!moved.every(own)) throw refuse('Dazwischen liegt ein Schritt, der nicht über den MCP-Server kam. Es wurde nichts geändert.', 'nichtUeberMcp');
    if (moved.some((s) => replaced.has(s.op))) throw refuse('Einer der Schritte hat eine vorhandene Beschreibung ersetzt. Darüber springen geht nur im Fenster.', 'nurImFenster');
    mayMove(prj, moved);
    return travel(prj, from, to, () => {
      store.historyGoto(prj, win, steps[to]?.id ?? null, { busy });
      const short = moved.map((s) => ({ schritt: stepId(s), text: labelOf(s) }));
      let left = MAX_CHARS - sizeOf(short);
      const schritte = moved.map((s, i) => {
        if (left < 0) return short[i];
        const more = told(prj, s.op, back);
        left -= sizeOf(more);
        return left < 0 ? short[i] : { ...short[i], ...more };
      });
      return { richtung: back ? 'zurück' : 'vor', schritte, ...(left < 0 && { hinweis: 'Für Vorher und Nachher aller Schritte ist die Antwort zu lang. Wo sie fehlen, den Stand neu lesen.' }) };
    });
  }

  return { read, write, ahead: devices.ahead, undo, jump, remember, deviceId: (prj, wish) => deviceIn(project(prj), wish).id, projects: () => store.listProjects().map((x) => ({ id: x.id, name: x.name, gesperrt: x.locked === true })) };
}
