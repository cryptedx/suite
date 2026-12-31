// Geräte im Projekt anlegen, kopieren und auf eine neuere Applikation heben. Gerechnet wird mit denselben Funktionen wie im Fenster.
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { walkGa } from '../../../shared/core/group-addresses.js';
import { chosenProduct, withoutHash } from '../../../shared/core/meta.js';
import { refMatcher } from '../../../shared/core/upgrade.js';
import { findLine, lineOf } from '../../../shared/core/topology.js';
import { etsVersion } from '../../../shared/core/format.js';
import { bad, comViews, deviceView, gaView, loadDevice, only, paramViews, refuse } from './device.js';
import { lockedNow } from './secrets.js';
import { nameField, placedDevice, spacesOf, textField } from './structure.js';

export const DEVICE_STORE = ['listCatalog', 'getCatalogEntry', 'knownVersions', 'hasNoAddress', 'addToCatalogUnsaved', 'addDevice', 'duplicateDevice', 'updateDevice', 'retargetTicket', 'changeWithTicket'];
export const KEYS_CHANGED = 'Die App hat dabei Gruppenschlüssel (KNX Secure) angelegt oder entfernt.';
const MAX_LISTED = 50;

const L_ADD = N_('MCP: Gerät „{name}“ eingefügt');
const L_COPY = N_('MCP: Gerät {name} als Kopie von {from} angelegt');
const L_UPDATE = N_('MCP: Applikation von {name} aktualisiert');

const NO_DESCRIPTION = 'Die Beschreibung ist nicht mitkopiert.';
const NO_CALC = 'Eine Berechnung des Herstellers lief nicht. Davon abhängige Werte können falsch sein.';
const NO_WAY = 'Für diese Fassung kennt die App keinen Weg, die Einstellungen zu übernehmen. Das geht nur im Fenster.';
const NO_ADDRESS = 'Das Gerät hat noch keine Adresse.';
const ADOPTED = 'Das Produkt kam dabei in den Projektkatalog.';
const KEPT = 'Dieselbe Version liegt mit anderem Inhalt schon im Projektkatalog. Genommen ist die aus dem Projekt.';
// Immer derselbe Satz: Schon ob ein gesperrtes Feld übernommen wurde, verriete etwas über seinen Inhalt
const UPDATED = 'Das Gerät arbeitet mit der alten Applikation weiter, bis es ganz neu programmiert ist. Gesperrte und ausgeblendete Felder nennt diese Antwort nicht: Ob sie übernommen sind, zeigt nur das Fenster.';

// Diese Meldungen der App nennen Produkte, Adressen, Orte und Gerätenamen, nie Beschreibungen oder Werte
// Ausnahme: `nameDeviceLabel` heißt, dass im Namen auch der Anfang der Beschreibung steht
export function plain(fn) {
  try { return fn(); } catch (e) {
    if (!(e instanceof StoreError) || e.status >= 500) throw e;
    if (e.params?.nameDeviceLabel !== undefined) throw refuse('Die Zusatzadressen (Tunnel) eines Geräts passen dort nicht.', 'abgelehnt');
    if (e.extra?.code === 'changeStale') throw refuse('Gerät oder Projekt wurden während der Prüfung geändert. Es wurde nichts geändert, bitte noch einmal versuchen.', 'projektGeaendert');
    throw new StoreError(e.status, e.text, { code: e.extra?.code === 'nurImFenster' ? 'nurImFenster' : 'abgelehnt' }, e.params);
  }
}
export const flag = (v, name) => { if (v !== undefined && typeof v !== 'boolean') throw bad(`„${name}“ muss true oder false sein.`); return v === true; };
const listed = (name, list) => (list.length ? { [name]: { gesamt: list.length, eintraege: list.slice(0, MAX_LISTED) } } : {});

export function placeIn(p, { linie, adresse, raum }) {
  if (linie !== undefined && adresse !== undefined) throw bad('Entweder „linie“ oder „adresse“, nicht beides.');
  if (linie !== undefined && !(typeof linie === 'string' && /^\d{1,2}\.\d{1,2}$/.test(linie))) throw bad('„linie“ muss eine Linie wie 1.1 sein.');
  if (adresse !== undefined && !(typeof adresse === 'string' && /^\d{1,2}\.\d{1,2}\.\d{1,3}$/.test(adresse))) throw bad('„adresse“ muss eine physikalische Adresse wie 1.1.5 sein.');
  // 1.1.00 ist 1.1.0
  const [wantedLine, address] = [linie, adresse].map((v) => v?.split('.').map(Number).join('.'));
  const line = address !== undefined ? lineOf(address) ?? '' : wantedLine;
  // Die App legte sie sonst still an
  if (line !== undefined && !findLine(p.topology, line)) throw new StoreError(404, 'Die Linie gibt es im Projekt nicht. Anlegen geht mit „linie_anlegen“.', { code: 'nichtGefunden' });
  const known = () => only('Den Raum gibt es im Projekt nicht.', 'Diese Kennung haben mehrere Räume.')(spacesOf(p.buildings).filter((s) => s.id === raum)).id;
  return { line, address, space: textField(raum, 'raum') === undefined ? undefined : raum === '' ? null : known() };
}

// Gruppenadressen mit einem Schlüssel für KNX Secure
export const keyedGas = (p) => { const ids = new Set(); walkGa(p.groupAddresses, (n, kind) => { if (kind === 'ga' && n.keyed) ids.add(n.id); }); return ids; };

export function createDeviceActions({ store, project, deviceIn, catalog }) {
  function view(prj, id) {
    const p = project(prj);
    const d = deviceIn(p, id);
    const app = store.getCatalogEntry(prj, d.pid)?.apps?.find((a) => a.id === d.appId);
    return { ...placedDevice(p)(d), ...(d.appId && { applikation: d.appId, version: etsVersion(app?.version) }) };
  }
  const keyed = (prj) => [...keyedGas(project(prj))].join();
  const hints = (prj, { id }, more = []) => { const all = [...more, ...(deviceIn(project(prj), id).address ? [] : [NO_ADDRESS])]; return all.length ? { hinweis: all.join(' ') } : {}; };

  // Ersetzt nie, was im Projekt schon liegt: Daran können andere Geräte hängen
  function adopt(prj, row) {
    let entry;
    let kept = false;
    try { ({ entry } = store.addToCatalogUnsaved(prj, { pid: row.pid, appId: row.appId, item: row.item })); } catch (e) {
      const id = e?.extra?.conflict?.entries?.[0]?.id;
      if (!id) plain(() => { throw e; });
      entry = store.getCatalogEntry(prj, id);
      kept = true;
    }
    // Ohne Katalogzeilen nähme `chosenProduct` irgendein Produkt mit dieser Applikation
    const hit = entry && !(row.item && !entry.items?.length) && chosenProduct(entry, { appId: row.appId, item: row.item, order: row.order });
    if (!hit) throw refuse('Im Projekt liegt schon ein anderer Stand dieses Produkts. Das geht nur im Fenster der App.', 'nurImFenster');
    return { row: { ...row, pid: entry.id, appId: hit.appId, item: hit.item?.id }, hint: kept ? KEPT : ADOPTED };
  }

  function geraetEinfuegen({ prj, produkt, name, beschreibung, raum, linie, adresse }) {
    if (typeof produkt !== 'string' || !produkt) throw bad('„produkt“ fehlt.');
    nameField(name);
    const description = textField(beschreibung, 'beschreibung')?.trim();
    const { address, space } = placeIn(project(prj), { linie, adresse, raum });
    const found = catalog.productIn(prj, produkt);
    return {
      object: { kind: 'project' }, step: { key: L_ADD, params: { name: name?.trim() ?? found.name } }, imports: !found.inProject,
      // Diese Vorlage lädt die App vorher, solange noch nichts wartet
      products: found.inProject && found.appId ? [{ pid: found.pid, appId: found.appId }] : [],
      run() {
        if (!found.inProject) store.checkpoint(prj, 'importCatalog');
        return store.allOrNothing(prj, [], () => {
          const { row, hint } = found.inProject ? { row: found } : adopt(prj, found);
          const { id } = plain(() => store.addDevice(prj, { pid: row.pid, appId: row.appId ?? undefined, item: row.item, productRef: row.productRef, name, description, line: linie, address, space }, { lang: 'de' }));
          const nachher = view(prj, id);
          return { vorher: null, nachher, ...hints(prj, nachher, hint ? [hint] : []) };
        });
      },
    };
  }

  function geraetKopieren({ prj, geraet, name, raum, linie, adresse, mitVerknuepfungen }) {
    const p = project(prj);
    const d = deviceIn(p, geraet);
    nameField(name);
    const links = flag(mitVerknuepfungen, 'mitVerknuepfungen');
    const { line, address, space } = placeIn(p, { linie, adresse, raum });
    const from = deviceView(d);
    return {
      object: { kind: 'project' }, step: { key: L_COPY, params: { name: name?.trim() ?? from.name, from: from.adresse || from.name } },
      run: () => store.allOrNothing(prj, [], () => {
        const keys = keyed(prj);
        const { id } = plain(() => store.duplicateDevice(prj, d.id, { space, links, line }));
        // Die App legte die Kopie sonst still ohne Adresse ab. Manche Produkte haben nie eine.
        if (linie !== undefined && !deviceIn(project(prj), id).address && !store.hasNoAddress(prj, d.pid, d.product?.productRefId)) throw new StoreError(409, 'Linie {line} hat keine freie Teilnehmeradresse.', { code: 'abgelehnt' }, { line: linie });
        // Die Beschreibung bleibt beim Original: An immer neuen Kopien ließe sie sich mit „geraet_beschriften“ durchprobieren
        const description = d.description ? '' : undefined;
        if ([name, address, description].some((v) => v !== undefined)) plain(() => store.updateDevice(prj, id, { name, address, description }));
        const nachher = view(prj, id);
        return { vorher: null, nachher, kopieVon: from, ...hints(prj, nachher, [...(d.description ? [NO_DESCRIPTION] : []), ...(keyed(prj) === keys ? [] : [KEYS_CHANGED])]) };
      }),
    };
  }

  function goalOf(prj, d, applikation) {
    if (applikation !== undefined && (typeof applikation !== 'string' || !applikation)) throw bad('„applikation“ muss eine Kennung aus „katalog_durchsuchen“ mit „fuerGeraet“ sein.');
    const { list } = catalog.newer(prj, d);
    const goal = applikation === undefined ? list.find((x) => x.keeps) ?? list[0] : list.find((x) => withoutHash(x.app.id) === withoutHash(applikation));
    if (!goal) throw new StoreError(404, applikation === undefined ? 'Eine neuere Fassung der Applikation gibt es weder im Projekt noch im Katalog der App.' : 'Diese Applikation ist keine neuere Fassung für das Gerät.', { code: 'nichtGefunden' });
    if (!goal.keeps) throw refuse(NO_WAY, 'nurImFenster');
    return goal;
  }
  // Rechnet die Übernahme samt Berechnungen des Herstellers durch und schreibt nichts. Ein Fehler kommt mit zurück und fällt erst hinter allen Sperren auf.
  async function check({ prj, geraet, applikation }, { checkApplication, signal }) {
    try {
      const d = deviceIn(project(prj), geraet);
      const goal = goalOf(prj, d, applikation);
      return { global: !goal.inProject, result: await checkApplication(prj, d.id, { pid: goal.pid, appId: goal.app.id, global: !goal.inProject }, { signal }).catch((e) => plain(() => { throw e; })) };
    } catch (error) { return { error }; }
  }
  // Was bisher gesperrt war, darf durch die neue Fassung nicht lesbar werden. Es zählen nur die Kennungen, nicht die Werte.
  function opens({ st: a }, { st: b }) {
    const match = refMatcher(a.model.params, a.model.id, b.model.params, b.model.id);
    const locked = lockedNow(b.model, b.values);
    return [...lockedNow(a.model, a.values)].map(match).some((ref) => ref && !locked.has(ref));
  }

  function applikationAktualisieren({ prj, geraet, verknuepfungenLoesen }, checked = null) {
    const p = project(prj);
    const d = deviceIn(p, geraet);
    const release = flag(verknuepfungenLoesen, 'verknuepfungenLoesen');
    const short = () => { const { id, adresse, name, applikation, version } = view(prj, d.id); return { id, adresse, name, applikation, version }; };
    const vorher = short();
    return {
      device: d, step: { key: L_UPDATE, params: { name: vorher.adresse || vorher.name } },
      run() {
        const { error, global, result } = checked;
        if (error) throw error;
        const { ticket, compat, variants } = result;
        if (compat !== 'upgrade' || !variants.migrate) throw refuse(NO_WAY, 'nurImFenster');
        const old = loadDevice(store, prj, d);
        const lost = variants.migrate.unlink.map((x) => ({ ko: x.com, nummer: x.number, gruppenadressen: x.gas.map((id) => gaView(p.groupAddresses, id)) }));
        if (lost.length && !release) throw refuse('Damit fallen verknüpfte Kommunikationsobjekte weg. Nur mit „verknuepfungenLoesen“ möglich.', 'verknuepfungenFallenWeg', { betroffen: lost });
        // Namen und Werte nur aus dem, was „parameter“ und „kommunikationsobjekte“ ohnehin zeigen
        const params = new Map(paramViews(old.st).filter((x) => !x.gesperrt).map((x) => [x.ref, x]));
        const coms = new Map(comViews(store, prj, old, p.groupAddresses).map((c) => [c.ko, c]));
        const noCalc = new Set(result.variants.migrate.warnings.filter((x) => x.calcSkipped).map((x) => x.ref));
        const shownOf = (list) => [...new Set(list.map((x) => x.ref))].filter((ref) => params.has(ref)).map((ref) => { const { name, seite, wert, anzeige } = params.get(ref); return { ref, name, seite, wert, ...(anzeige !== undefined && { anzeige }), ...(noCalc.has(ref) && { grund: NO_CALC }) }; });
        store.checkpoint(prj, 'changeApplication');
        const keys = keyed(prj);
        const r = store.allOrNothing(prj, [d.id], () => {
          if (global) plain(() => store.retargetTicket(prj, d.id, ticket, (to) => store.addToCatalogUnsaved(prj, to).entry));
          const done = plain(() => store.changeWithTicket(prj, d.id, { ticket, variant: 'migrate' }, { checkpointed: true }));
          if (opens(old, loadDevice(store, prj, deviceIn(project(prj), d.id)))) throw refuse('In der neuen Fassung wäre ein Feld lesbar, das bisher gesperrt ist. Das geht nur im Fenster.', 'nurImFenster');
          return done;
        });
        return {
          vorher, nachher: short(), ...listed('nichtUebernommen', shownOf(r.dropped)), ...listed('mitVorbehalt', shownOf(r.warnings)), ...(lost.length && { geloest: lost }),
          ...listed('objekteinstellungenVerloren', r.comSettings.map((c) => ({ ko: c.com, nummer: c.number, ...(coms.has(c.com) && { name: coms.get(c.com).name }), einstellungen: c.settings }))),
          hinweis: [...(global ? [ADOPTED] : []), ...(keyed(prj) === keys ? [] : [KEYS_CHANGED]), UPDATED].join(' '),
        };
      },
    };
  }
  return { write: { geraetEinfuegen, geraetKopieren, applikationAktualisieren }, ahead: { applikationAktualisieren: check } };
}
