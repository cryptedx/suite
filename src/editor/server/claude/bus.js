// Was Claude am KNX-Bus darf: Verbindung ansehen und wählen, genau ein Gerät auslesen, eines (program.js) oder mehrere nacheinander (program-many.js) programmieren. Getrennt von actions.js, das nur das Projekt kennt.
import crypto from 'node:crypto';
import { StoreError } from '../store/projects.js';
import { format } from '../../../shared/core/i18n.js';
import { connectionAvailable, FAMILY, hasRouting, isTunnel, KNXIP_MULTICAST, routingInterfaces, routingSecuredBySearch } from '../../../shared/core/knxip.js';
import { fixedTunnelMessage } from '../../../shared/core/bus-status-text.js';
import { usbKey } from '../../../shared/core/usb-connect.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { expectedApp, sameApp } from '../../../shared/core/device-app.js';
import { applicationText } from '../../../shared/core/line-scan-catalog.js';
import { LOAD_STATE_TEXT, loadStateKey } from '../../../shared/core/device-info.js';
import { targetFromSearch } from '../knxip/bus-target.js';
import { rfLineScanOf, rfOnlineContextOf } from '../knxip/rf-online.js';
import { busFailure } from '../knxip/routes.js';
import { createApprovals } from './approvals.js';
import { createProgramActions } from './program.js';
import { createManyActions } from './program-many.js';
import { createScanActions } from './scan.js';
import { createSendActions } from './send.js';
import { createValueActions } from './values.js';
import { assertComparable, cellsOf, comparisonView } from './compare.js';
import { bad, comViews, deviceView, loadDevice, refuse, sameAddress } from './device.js';

export const BUS_STORE = ['readProjectShared', 'devicesAhead', 'infoTarget', 'memoryTarget', 'deviceParamsFromImage', 'backboneMulticast', 'getDeviceState', 'localizedTemplate', 'currentComs', 'hasLine'];
const WAIT_MS = 20_000;
const KEEP = 50;
const WATCH_MS = 2000;

const STATE = { running: 'läuft', done: 'fertig', error: 'fehlgeschlagen', cancelled: 'abgebrochen' };
// Nur eigene Texte: Die Einzelheiten eines Fehlers bleiben im Protokoll der App
const FAILED = {
  busy: 'In der App läuft gerade ein anderer Busauftrag.', timeout: 'Das Gerät antwortet nicht.', noReply: 'Das Gerät antwortet nicht.', refused: 'Das Gerät lehnt die Verbindung ab.',
  noApplication: 'Das Gerät hat im Projekt keine Applikation, oder sie lässt sich nicht laden.', appMismatch: 'Im Gerät ist eine andere Applikation als im Projekt.', notLoaded: 'Die Applikation im Gerät ist nicht geladen.',
  noAccess: 'Das Gerät erlaubt das Lesen nicht.', noTables: 'Die Tabellen des Geräts sind nicht lesbar.', noTableRef: 'Die Tabellen des Geräts sind nicht lesbar.', tableInvalid: 'Die Tabellen des Geräts sind nicht lesbar.',
  secureNoSync: 'Das Gerät antwortet nicht auf den gesicherten Zugriff, der Schlüssel im Projekt passt nicht.', secureUnsupported: 'Das Gerät ist gesichert (KNX Secure), im Projekt ist die sichere Inbetriebnahme aber aus.',
  secureApduTooSmall: 'Der Weg zum Gerät erlaubt zu kurze Telegramme für KNX Secure.', rfSemiUnreachable: 'Das Funkgerät ist gerade nicht erreichbar.', unsupportedMask: 'Diese Geräteart kann die App nicht auslesen.', unknownMask: 'Diese Geräteart kann die App nicht auslesen.',
};
const failure = (e) => {
  const code = e?.code ?? 'connect';
  const fixed = fixedTunnelMessage(e);
  if (fixed) return { code, text: format(fixed.text, fixed.params) };
  return { code, text: FAILED[code] ?? busFailure({ t: format }, { ...e, code, detail: '' })?.error ?? 'Der Auftrag am Bus ist fehlgeschlagen.' };
};
const stateText = (n) => LOAD_STATE_TEXT[loadStateKey(n)] ?? null;
const measured = (s) => (s?.total > 0 && Number.isFinite(s.done) ? { done: s.done, total: s.total } : {});
const hex = (n) => (Number.isInteger(n) ? n.toString(16).toUpperCase().padStart(4, '0') : null);

function connectionView(st, own, key, group) {
  const result = { ...st.result, usb: st.usb?.devices ?? [], cloud: own?.cloud ?? [] };
  const reachable = connectionAvailable(result, key);
  const kind = key.slice(0, key.indexOf(':'));
  const target = targetFromSearch(st, key, new Map());
  const iface = kind === 'routing' ? (result.interfaces ?? []).find((i) => `routing:${i.name}` === key) : null;
  // Unbekannt ist nicht „ungesichert“: Neuere Schnittstellen nennen es nur in der erweiterten Antwort
  const told = (devices) => devices.length > 0 && devices.every((d) => d.extended || !(d.families ?? []).some((f) => f.id === FAMILY.CORE && f.version > 1));
  const tunnels = (result.devices ?? []).filter((d) => d.control && `tunnel:${d.control.ip}:${d.control.port}` === key);
  const routers = (result.devices ?? []).filter((d) => hasRouting(d) && ((d.found ?? []).includes(iface?.address) || (d.via ?? []).some((v) => v.address === iface?.address || v.name === iface?.name)));
  const secured = { tunnel: () => target?.secured === true || (told(tunnels) ? false : null), routing: () => routingSecuredBySearch(result, iface, group) || (told(routers) ? false : null), cloud: () => true, usb: () => null }[kind];
  return { verbindung: key, name: result.cloud.find((c) => c.key === key)?.name || target?.name || key, art: { tunnel: 'Tunnel', routing: 'Routing', usb: 'USB', cloud: 'Cloud' }[kind], gesichert: reachable && secured ? secured() : null, erreichbar: reachable };
}

// Auf diesen Wegen schreibt die App schon beim Lesen kurz in einen Koppler (Freigabe im Secure Proxy, Funkbetriebsart)
export const createCouplerCheck = (projects) => (prj, address) => {
  const rf = rfOnlineContextOf({ projects, project: prj, address });
  return projects.blockingProxies(prj).length > 0 || (rf?.coupler?.multi === true && rf.direct !== true);
};

export const createLineCouplerCheck = (projects) => (project, line) => rfLineScanOf({ projects, project, line }) !== null;

export function createBusActions({ store, writesCoupler, monitor, projectConnections, device, program, programQueue, online, lineScan, progModeSearch, testRuns, groupSend, guard = null, programming = null, scanning = null, sending = null, reading = null, rightsVersion, waitMs = WAIT_MS, watchMs = WATCH_MS, services = [] }) {
  const orders = new Map();
  const busy = (order = null) => !!(services.some((o) => o.active() && o.active() !== order) || groupSend?.busy() || guard?.busy() || program.busy() || programQueue.busy() || online.busy() || device.busy() || lineScan.busy() || progModeSearch.busy() || testRuns?.runningProjects().length);
  const notBusy = (order) => { if (busy(order)) throw refuse(FAILED.busy, 'busBelegt'); };

  function connections(prj) {
    monitor.needUsb?.(); // sonst veraltet die Liste der USB-Schnittstellen, solange das Fenster nicht in der Diagnose steht
    const st = monitor.state(prj);
    const own = st.projects?.[prj] ?? {};
    const keys = [
      ...(st.result?.devices ?? []).filter((d) => isTunnel(d) && d.control).map((d) => `tunnel:${d.control.ip}:${d.control.port}`),
      ...routingInterfaces(st.result).map((i) => `routing:${i.name}`), ...(st.usb?.devices ?? []).map((d) => usbKey(d.id)), ...(own.cloud ?? []).map((c) => c.key), ...(own.chosen ? [own.chosen] : []),
    ];
    const group = store.backboneMulticast(prj) ?? KNXIP_MULTICAST;
    return { own, list: [...new Set(keys)].map((key) => connectionView(st, own, key, group)) };
  }
  // Die App nimmt sonst nach einer Weile irgendeine andere Schnittstelle, womöglich an einem anderen Bus
  function fixedConnection(prj) {
    const { own, list } = connections(prj);
    if (!own.chosen) throw refuse('Für das Projekt ist keine Verbindung fest gewählt, sie steht auf „Automatisch“. Erst „verbindung_waehlen“ oder in der App wählen.', 'keineVerbindungGewaehlt');
    const view = list.find((x) => x.verbindung === own.chosen);
    if (own.auto || own.unreachable || own.active !== own.chosen || !view?.erreichbar) throw refuse('Die gewählte Verbindung ist gerade nicht erreichbar. Auf eine andere weicht dieser Zugang nicht aus.', 'verbindungNichtErreichbar');
    return view;
  }
  function deviceAt(prj, address) {
    if (typeof address !== 'string' || parseAddress(address) === null) throw bad('„adresse“ muss eine physikalische Adresse wie 1.1.5 sein.');
    const hits = (store.readProjectShared(prj).devices ?? []).filter((d) => d.address === address);
    if (!hits.length) throw new StoreError(404, 'Diese physikalische Adresse hat kein Gerät im Projekt.', { code: 'nichtGefunden' });
    if (hits.length > 1) throw refuse('Diese physikalische Adresse haben im Projekt mehrere Geräte. Bitte zuerst im Projekt klären.', 'mehrdeutig');
    return hits[0];
  }

  const onlyThisDevice = (prj, d) => { if (writesCoupler(prj, d.address)) throw refuse('Auf dem Weg zu diesem Gerät müsste die App einen Koppler umstellen, auch zum Lesen (Funk oder Secure Proxy). Das geht nur im Fenster.', 'nurImFenster'); };
  const isInterface = (prj, address, key) => {
    const target = targetFromSearch(monitor.state(prj), key, new Map());
    return [target?.deviceIa, ...(target?.addresses ?? []), ...(target?.tunnels ?? []), program.plannedTarget({ project: prj, address })?.interfaceIa].some((ia) => sameAddress(ia, address));
  };

  // Namen der Objekte aus dem eigenen Filter: Die der App können den Inhalt gesperrter Felder zeigen
  function objectNames(prj, d) {
    try { return new Map(comViews(store, prj, loadDevice(store, prj, d), store.readProjectShared(prj).groupAddresses).map((c) => [c.nummer, [c.name, c.funktion].filter(Boolean).join(' – ')])); } catch { return new Map(); }
  }
  function readView(info, d, names) {
    if (!info.reachable) return { erreichbar: false, ...(info.error && { fehler: failure({ code: info.error }) }) };
    const app = info.application && !info.application.empty ? info.application : null;
    const expected = d.appId ? expectedApp(d.appId) : null;
    const rows = info.groups?.rows ?? [];
    const row = (state) => rows.filter((r) => r.state === state).map((r) => ({ gruppenadresse: r.text, name: r.name, ko: r.asap, objekt: names.get(r.asap) ?? '' }));
    return {
      erreichbar: true, maske: hex(info.mask),
      applikation: { zustand: stateText(info.loadState), imGeraet: app ? applicationText(app) : null, imProjekt: expected ? applicationText(expected) : null, gleich: app && expected ? sameApp(app, expected) : null },
      ...(info.tables && { tabellen: { adressen: stateText(info.tables.address), zuordnungen: stateText(info.tables.association), objekte: stateText(info.tables.groupObject) } }),
      seriennummerWieImProjekt: info.serial && d.serialNumber ? String(info.serial).replace(/\W/g, '').toUpperCase() === String(d.serialNumber).replace(/\W/g, '').toUpperCase() : null,
      programmiermodus: info.progMode ?? null, ...(info.conflict && { hinweis: 'Auf diese Adresse antworten womöglich mehrere Geräte.' }),
      ...(info.groupsError ? { verknuepfungen: { fehler: failure(info.mask === 0xffff ? { code: 'secureUnsupported' } : info.groupsError) } } : info.groups && { verknuepfungen: { ...(info.groups.issues?.length && { hinweis: 'Die Tabellen im Gerät sind nicht ganz schlüssig.' }), imGeraet: rows.filter((r) => r.state !== 'missing').length, objekteImGeraet: info.groups.links, gleich: rows.filter((r) => r.state === 'same').length, fehlenImGeraet: row('missing'), nurImGeraet: row('extra') } }),
      parameter: 'nicht verglichen: Ob die Parameter im Gerät zum Projekt passen, sagt „parameter_vergleichen“',
    };
  }

  const waiting = (job) => (job.meta.waitPress === true ? { hinweis: 'Am Gerät muss die Programmiertaste gedrückt werden.' } : {});
  async function readable(prj, address, check) {
    await store.devicesAhead(prj, [deviceAt(prj, address).id]);
    check();
    const d = deviceAt(prj, address);
    const connection = fixedConnection(prj);
    onlyThisDevice(prj, d);
    notBusy();
    return { d, connection };
  }

  function orderIn(prj, id) {
    const order = typeof id === 'string' ? orders.get(id) : null;
    if (order?.prj !== prj) throw new StoreError(404, 'Diesen Auftrag gibt es nicht (mehr).', { code: 'nichtGefunden' });
    return order;
  }
  const orderView = (order) => ({ auftrag: order.id, art: order.art, zustand: STATE[order.state], ...(order.device && { geraet: order.device }), ...(order.line && { linie: order.line }), ...(order.target && { gruppenadresse: order.target }), ...(order.targets && { gruppenadressen: order.targets.map((g) => g.adresse) }), verbindung: order.connection, ...order.view() });
  // Der Projektstand, von dem die Parameter im Gerät abhängen; gibt es das Gerät so nicht mehr, ist es auch ein anderer Stand
  function paramStand(prj, id, address) {
    try { const now = deviceAt(prj, address); const st = store.getDeviceState(prj, id); return JSON.stringify([now.id, now.pid, now.appId, st?.values ?? {}, st?.lang, store.readProjectShared(prj).charset]); } catch { return null; }
  }
  // Was die App vom Laden weiß: Auch Entladen und Zurücksetzen im Fenster beenden einen Vergleich
  const loadMark = (d) => [d.lastDownload ?? null, d.loaded?.application === true, d.loaded?.parameters === true];
  // Nur für die Anzeige, deshalb wirft es nie
  function standNow(prj, id, address) {
    try { return { stand: paramStand(prj, id, address), loadedAt: loadMark(deviceAt(prj, address)) }; } catch { return { stand: null, loadedAt: null }; }
  }
  // `state`, `settled`, `cancel` und `view` bringt der Auftrag mit. `onOrder` erfährt nur davon, für die Anzeige im MCP-Tab.
  function add(order, check, onOrder) {
    order.id = crypto.randomBytes(9).toString('base64url');
    orders.set(order.id, order);
    onOrder?.(order);
    // Recht, Schalter oder Fenster weg: Lesen hört gleich auf. Schreiben nicht, ein Abbruch ließe das Gerät entladen zurück.
    if (!order.writes) {
      const watch = setInterval(() => { try { check(); } catch { order.cancel(); } }, watchMs);
      order.settled.finally(() => clearInterval(watch));
    }
    if (orders.size > KEEP) orders.delete(orders.keys().next().value);
    return settled(order, check);
  }
  async function settled(order, check, ms = waitMs, news = order.news) {
    let timer;
    await Promise.race([order.settled, ...(news ? [news()] : []), new Promise((r) => { timer = setTimeout(r, ms); })]);
    clearTimeout(timer);
    try { check(); } catch (e) {
      if (!order.loading || !(e instanceof StoreError)) throw e;
      // Ohne Einzelheiten, aber nicht so, als wäre nichts geschehen
      throw new StoreError(e.status, `${e.message} Der Auftrag hatte schon begonnen${order.state !== 'running' ? '' : order.halts ? ', nach dem begonnenen Gerät hält er an' : ' und läuft zu Ende'}. Wie er ausging, sagt „auftrag“, sonst das Fenster der App.`, { ...e.extra, auftrag: order.id });
    }
    return orderView(order);
  }

  const approvals = createApprovals({ version: rightsVersion });
  // Ist der Schutz an, lehnen die Geräte jedes Schreiben ab
  const guardNote = (prj) => (guard?.view(prj).state === 'on' ? { schutz: 'Der Schutz der Anlage (Sicherheitsmodus) ist an, so scheitert jedes Schreiben. Ausschalten kann ihn nur der Nutzer im Fenster der App, mit dem Schild oben in der Leiste. Bitte ihn vorher darum.' } : {});
  const base = { guardNote, deviceAt, fixedConnection, onlyThisDevice, isInterface, notBusy, standNow, add, failure, rightsVersion };
  if (programming) {
    const single = createProgramActions({ store, device, program, ...programming, approvals, base });
    services.push(single, createManyActions({ store, one: single.one, touch: programming.touch, approvals, base }));
  }
  if (sending) services.push(createSendActions({ store, ...sending, approvals, base }));
  if (reading) services.push(createValueActions({ store, ...reading, approvals, base }));
  return {
    ...Object.assign({}, ...services.map((o) => o.actions)),
    ...(scanning && createScanActions({ store, lineScan, ...scanning, approvals, base })),
    // `check` prüft Schalter, Rechte und Fenster und läuft nach jedem Warten noch einmal
    verbindungen({ prj }) {
      const { own, list } = connections(prj);
      return { gewaehlt: own.chosen ?? 'Automatisch', aktiv: own.active ?? null, verbindungen: list };
    },
    verbindungWaehlen({ prj, verbindung }) {
      const hit = connections(prj).list.find((x) => x.verbindung === verbindung);
      if (!hit) throw new StoreError(404, 'Diese Verbindung gibt es nicht. Bitte eine aus „verbindungen“ nehmen.', { code: 'nichtGefunden' });
      if (!hit.erreichbar) throw refuse('Diese Verbindung ist gerade nicht erreichbar.', 'verbindungNichtErreichbar');
      notBusy();
      const vorher = projectConnections.get(prj) ?? 'Automatisch';
      projectConnections.set(prj, verbindung);
      return { vorher, nachher: hit };
    },
    async geraetAuslesen({ prj, adresse }, check, onOrder) {
      const { d, connection } = await readable(prj, adresse, check);
      const { model, projectGroups } = store.infoTarget(prj, d.id);
      const names = objectNames(prj, d);
      let job;
      try {
        // Ohne Suche nach Geräten im Programmiermodus: Die fragt alle Geräte am Bus
        job = device.startInfo(d.address, { model, groups: true, project: prj, key: connection.verbindung, progModeSearch: false, projectGroups: projectGroups && (() => ({ ...projectGroups(), koName: () => '' })) });
      } catch (e) { const { code, text } = failure(e); throw refuse(text, code); }
      return add({
        prj, art: 'auslesen', device: deviceView(d), connection, settled: job.settled, cancel: () => device.cancel(job.id), get state() { return job.state; },
        view: () => ({ running: () => waiting(job), done: () => ({ ergebnis: readView(job.result, d, names) }), error: () => ({ fehler: failure(job.meta.failure) }) }[job.state]?.()),
        progress: () => ({ phase: 'read' }),
      }, check, onOrder);
    },
    async parameterVergleichen({ prj, adresse }, check, onOrder) {
      const { d, connection } = await readable(prj, adresse, check);
      const { model } = store.memoryTarget(prj, d.id);
      assertComparable(model);
      let job;
      try { job = device.startRead(d.address, model, { project: prj, key: connection.verbindung }); } catch (e) { const { code, text } = failure(e); throw refuse(text, code); }
      const stand = () => paramStand(prj, d.id, d.address);
      const before = stand();
      const order = {
        prj, art: 'parameter vergleichen', device: deviceView(d), connection, state: 'running', result: null, cancelled: false, cancel: () => { order.cancelled = true; device.cancel(job.id); },
        view: () => order.result ?? waiting(job), stand: before, loadedAt: loadMark(d), cells: null,
        // Gilt der Vergleich später noch? Der Projektstand von dann, für die Anzeige
        again: () => standNow(prj, d.id, d.address),
        progress: () => (job.state === 'running' ? { phase: 'read', ...measured(job.steps.read) } : { phase: 'compare' }),
      };
      const finish = (state, result = {}) => { order.result = result; order.state = state; };
      const failed = (code, text) => finish('error', { fehler: { code, text } });
      const moved = () => stand() !== before && (failed('projektGeaendert', 'Das Projekt wurde beim Auslesen geändert. Bitte noch einmal vergleichen.'), true);
      order.settled = job.settled.then(async () => {
        if (job.state !== 'done') return finish(job.state, job.state === 'error' ? { fehler: failure(job.meta.failure) } : {});
        if (order.cancelled) return finish('cancelled');
        if (job.result.bus?.conflict) return failed('addressConflict', 'Auf diese Adresse antworten womöglich mehrere Geräte.');
        if (moved()) return undefined;
        // Das Zurückrechnen kann dauern, erst danach ist der Auftrag fertig
        const params = await store.deviceParamsFromImage(prj, d.id, job.result);
        if (order.cancelled) return finish('cancelled');
        return moved() || finish('done', { ergebnis: comparisonView(params, job.result, (diff) => { order.cells = cellsOf(params.project.model, diff); }) });
      }).catch((e) => { console.warn('Parametervergleich:', e?.code ?? '', e?.message ?? e); failed('nichtVergleichbar', 'Das Gerät ist gelesen, aber die Parameter ließen sich nicht mit dem Projekt vergleichen.'); });
      return add(order, check, onOrder);
    },
    // Was ein Auftrag gelesen hat, gibt es nur mit demselben Recht. Wie ein schreibender ausging, soll man auch nach einem Entzug erfahren.
    auftrag({ prj, auftrag }, check) {
      const order = orderIn(prj, auftrag);
      const allowed = () => check(order.writes ? undefined : order.need);
      allowed();
      return settled(order, allowed);
    },
    auftragAbbrechen({ prj, auftrag }, check) {
      const order = orderIn(prj, auftrag);
      const allowed = () => check(order.need);
      allowed();
      // Läuft das begonnene Gerät noch zu Ende, kommt die Antwort gleich
      const noted = order.cancel() === 'vorgemerkt';
      return settled(order, allowed, noted ? 0 : waitMs, null);
    },
  };
}
