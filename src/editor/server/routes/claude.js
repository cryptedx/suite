// Zugang des MCP-Servers für KI-Programme (entstanden für Claude Code, daher die Namen): eine Adresse (POST /api/claude), eigene Unterschrift, feste Aktionen. Siehe docs/nightly.md.
import crypto from 'node:crypto';
import express from 'express';
import { handle, RequestAborted, sendError } from './kit.js';
import { projectExportingError } from './projects-guard.js';
import { ID_RE, StoreError } from '../store/projects.js';
import { ORPHAN_MS } from '../store/projects/edit-lock.js';
import { CLAUDE_PATH, createVerifier, signAnswer, SIGN_HEADER } from '../claude/signature.js';
import { encodeStepHeader } from '../../../shared/platform/api-client.js';
import { isLoopbackPeer } from '../../../shared/server/suite/peer-filter.js';
import { createActions, OP, STORE } from '../claude/actions.js';
import { isChange } from '../claude/structure.js';
import { BUS_STORE, createBusActions, createCouplerCheck, createLineCouplerCheck } from '../claude/bus.js';
import { BUS_NEEDS, createAccessStore } from '../claude/access.js';
import { claudeAccessRoutes } from './claude-access.js';
import { claudeLiveRoute } from './claude-live.js';

const CALL = Symbol('geprüfter Claude-Aufruf');
// Was das Fenster sonst mitschickt, setzt hier nur der Server
const WINDOW_HEADERS = ['x-openknx-op', 'x-openknx-page', 'x-openknx-batch', 'x-openknx-from', 'x-openknx-base', 'x-openknx-step', 'x-openknx-window', 'x-openknx-background'];

const ELSEWHERE = 'Ändern kann das nur der Nutzer in der App: Einstellungen > MCP-Server.';

const EXTRA_TEXT = { entladen: 'keine Geräte entladen', neustart: 'keine Geräte neu starten', scannen: 'keine Linie scannen', senden: 'keine Telegramme senden', werte: 'keine Werte vom Bus lesen', mehrere: 'nicht mehrere Geräte in einem Auftrag programmieren' };

// Diese gehen über die Adresse des Verlaufs und werden dort nicht selbst zu einem Schritt
const IN_HISTORY = { zuruecknehmen: 'undo', verlaufSpringen: 'jump' };
const inHistory = (aktion) => Object.hasOwn(IN_HISTORY, aktion);

const programName = (v) => (typeof v === 'string' ? v.replace(/[^\p{L}\p{N} ._()/+-]/gu, '').trim().slice(0, 60) : '');

export function claudeRoutes({ app, P, projects, catalog, lastValues, historyBusy, guardDevice, guardGroup, aheadRun, dataDir }) {
  const { claudeKey } = app.locals;
  const access = createAccessStore({ dataDir });
  app.locals.claudeAccess = access;
  function windowIn(prj) {
    const h = projects.editHolder(prj);
    return h && Date.now() - h.seen < ORPHAN_MS ? h.win : null;
  }
  // Welches Programm zuletzt da war, nach eigener Angabe und nur bis zum Ende der App
  let last = null;
  const live = claudeLiveRoute(app, { projects, access, claudeKey, windowIn });
  claudeAccessRoutes(app, { projects, access, claudeKey, lastUse: () => last, onChange: live.stale });
  if (!claudeKey) return;
  app.locals.mcpWindow = { isOpen: (prj) => windowIn(prj) !== null, changed: live.stale };
  const store = { ...Object.fromEntries(STORE.map((k) => [k, projects[k]])), globalProducts: () => catalog?.listProducts() ?? [] };
  const actions = createActions(store, { hiddenAllowed: access.hidden });
  const { monitor, projectConnections, device, program, programQueue, online, lineScan, progModeSearch, testRuns, programHooks, deviceBus, groupSend, groupSendLane, telegramLog, guard, guardModules } = app.locals;
  const services = [];
  app.locals.claudeBusy = () => services.some((o) => o.active());
  const bus = createBusActions({ services, store: Object.fromEntries(BUS_STORE.map((k) => [k, projects[k]])), writesCoupler: createCouplerCheck(projects), monitor, projectConnections, device, program, programQueue, online, lineScan, progModeSearch, testRuns, groupSend, guard,
    rightsVersion: access.version, scanning: { switchesCoupler: createLineCouplerCheck(projects) }, sending: { lane: groupSendLane, telegramLog, guardGroups: () => guardModules.groups({ fresh: true }).own, groupSendTargets: (prj, ga) => projects.groupSendTargets(prj, ga) }, reading: { lane: groupSendLane, telegramLog, guardTexts: () => guardModules.groups({ fresh: true }).text, lastValues },
    programming: { plan: programHooks.plan, written: (prj) => programHooks.onDevice({ project: prj }), closeSessions: (prj) => deviceBus.closeFor({ project: prj }), changed: (prj) => app.locals.events?.projectChanged(prj), touch: (prj) => projects.touchActivity(prj) } });
  const verify = createVerifier({ readKey: claudeKey.read });
  const no = (status, text, code) => new StoreError(status, text, { code });
  const notLocked = (prj) => { if (projects.lockState(prj).locked) throw no(423, 'Das Projekt ist gesperrt. Es lässt sich nur im Fenster der App öffnen.', 'gesperrt'); };
  const notOpen = () => no(409, 'Das Projekt ist in keinem Fenster der App geöffnet.', 'nichtGeoeffnet');
  // Gilt auch nach jedem Warten noch einmal: Das Recht kann inzwischen entzogen sein
  const allow = (prj, change) => {
    const right = access.right(prj);
    if (right === 'aus') throw no(403, `Für dieses Projekt hat der MCP-Server keinen Zugriff. ${ELSEWHERE}`, 'keinRecht');
    if (change && right !== 'aendern') throw no(403, `Dieses Projekt darf der MCP-Server nur lesen. ${ELSEWHERE}`, 'nurLesen');
  };
  const allowBus = (prj, { programming = false, extra = null } = {}) => {
    allow(prj, false);
    const right = access.bus(prj);
    if (right === 'aus') throw no(403, `Für dieses Projekt darf der MCP-Server nicht auf den KNX-Bus. ${ELSEWHERE}`, 'keinBusrecht');
    if (programming && right !== 'programmieren') throw no(403, `Für dieses Projekt darf der MCP-Server am KNX-Bus nur auslesen. ${ELSEWHERE}`, 'nurAuslesen');
    if (extra && !access.extra(prj).includes(extra)) throw no(403, `Für dieses Projekt darf der MCP-Server ${EXTRA_TEXT[extra]}. ${ELSEWHERE}`, 'nichtFreigegeben');
  };
  const stillOn = (key) => { if (claudeKey.readNow() !== key) throw no(403, 'Der MCP-Server wurde gerade ausgeschaltet.', 'ausgeschaltet'); };

  // Nach jedem Warten: Schalter, Recht und Fenster können inzwischen weg sein. Ohne Fenster gäbe es keinen Verlauf.
  const still = ({ args, win, key }, allowed) => {
    stillOn(key);
    allowed(args.prj);
    if (windowIn(args.prj) !== win) throw notOpen();
  };

  app.post(CLAUDE_PATH, express.raw({ type: 'application/json', limit: '256kb' }), async (req, res, next) => { try { if (await enter(req, res)) next(); } catch (e) { sendError(req, res, e); } });

  async function enter(req, res) {
    const who = isLoopbackPeer(req.socket?.remoteAddress) ? await verify(req, req.body) : null;
    if (!who) { live.unsigned(); res.status(401).json({ error: 'Kein Zugang.', code: 'keinZugang' }); return false; }
    res.set('Cache-Control', 'no-store');
    let entry;
    // Ab hier ist jede Antwort unterschrieben; interne Fehlertexte bleiben im Protokoll der App
    res.json = (body) => {
      const text = JSON.stringify(res.statusCode >= 500 ? { error: 'Interner Fehler in der App.', code: 'intern' } : body);
      live.answer(entry, res.statusCode, body);
      res.set(SIGN_HEADER, signAnswer(who.key, who.nonce, res.statusCode, text));
      return res.type('application/json').send(text);
    };
    let call;
    try { call = JSON.parse(req.body.toString('utf8')); } catch { entry = live.begin({}); throw no(400, 'Ungültiges JSON.', 'ungueltigeEingabe'); }
    const { aktion, projekt, programm, ...args } = call && typeof call === 'object' ? call : {};
    // Der eigene Befehl „status“ fragt ohne Namen nach den Projekten und zählt nicht
    if (programm !== undefined || aktion !== 'projekte') {
      last = { name: programName(programm), at: new Date().toISOString() };
      entry = live.begin({ action: aktion, project: projekt, program: last.name, device: args.geraet ?? args.adresse, approved: args.freigabe !== undefined });
      res.once('close', () => live.gone(entry));
    }
    if (aktion === 'projekte') {
      const all = actions.projects();
      const rights = access.rights(all.map((x) => x.id));
      res.json({ projekte: all.filter((x) => rights.get(x.id).right !== 'aus').map((x) => ({ ...x, geoeffnet: !x.gesperrt && !!windowIn(x.id), recht: rights.get(x.id).right, bus: rights.get(x.id).bus, busZusaetzlich: rights.get(x.id).extra, versteckteEinstellungen: rights.get(x.id).hidden })) });
      return false;
    }
    const onBus = Object.hasOwn(bus, aktion);
    const reads = onBus || Object.hasOwn(actions.read, aktion);
    if (!reads && !Object.hasOwn(actions.write, aktion) && !inHistory(aktion)) throw no(400, 'Diese Aktion kennt die laufende App nicht. Womöglich ist eine neuere Fassung gebaut, aber noch nicht eingespielt oder gestartet.', 'unbekannteAktion');
    if (typeof projekt !== 'string' || !ID_RE.test(projekt) || !projects.exists(projekt)) throw no(404, 'Das Projekt gibt es nicht.', 'nichtGefunden');
    if (onBus) allowBus(projekt, BUS_NEEDS[aktion]); else allow(projekt, !reads);
    notLocked(projekt);
    const win = windowIn(projekt);
    if (!win) throw notOpen();

    // Weiter über die Projektadresse: So gelten dieselben Sperren und derselbe Verlauf wie für das Fenster
    for (const k of WINDOW_HEADERS) delete req.headers[k];
    req.headers['x-openknx-window'] = win;
    if (reads) req.headers['x-openknx-background'] = '1'; // Lesen schiebt die Selbstsperre nicht hinaus
    req.forWindow = true; // Für das Fenster, aber kein Lebenszeichen von ihm
    req[CALL] = { aktion, args: { ...args, prj: projekt }, win, key: who.key, entry };
    if (!reads && !inHistory(aktion)) {
      const op = `${OP}${crypto.randomUUID()}`;
      req[CALL].op = op;
      req.headers['x-openknx-op'] = op;
      // Scheitert die Vorschau, meldet es die eigentliche Ausführung, dann hinter allen Sperren der App
      try {
        if (args.geraet !== undefined) await projects.devicesAhead(projekt, [actions.deviceId(projekt, args.geraet)]);
        allow(projekt, true);
        // Hier nur für den Text im Verlauf. Gerechnet und gespeichert wird unten auf dem dann aktuellen Stand.
        const { step, device, object = { kind: 'device', id: device.id } } = actions.write[aktion](req[CALL].args);
        req.headers['x-openknx-step'] = encodeStepHeader({ label: step, object });
      } catch (e) { if (!(e instanceof StoreError)) throw e; }
    }
    if (!reads) guardModules.groups({ fresh: true }); // merkt sich die Adressen des Schutzes, bevor die Änderung sie aus dem Projekt nimmt
    req.method = reads ? 'GET' : 'POST';
    req.url = `${P}/${projekt}/${inHistory(aktion) ? 'history/claude' : onBus ? 'claude/bus' : reads ? 'claude/lesen' : 'claude/aendern'}`;
    return true;
  }

  const inner = (fn) => [(req, res, next) => (req[CALL] ? next() : res.sendStatus(404)), handle(fn)];
  const gone = (res) => { const c = new AbortController(); res.once('close', () => c.abort()); return c.signal; };
  const tell = (res, prj) => res.once('finish', () => { if (res.statusCode < 400) app.locals.events?.projectChanged(prj); });

  app.get(`${P}/:prj/claude/lesen`, ...inner(async (req, res) => {
    const { aktion, args } = req[CALL];
    if (args.geraet !== undefined) args.geraet = actions.deviceId(args.prj, args.geraet);
    if (args.geraet) await projects.devicesAhead(args.prj, [args.geraet]);
    // Hat das KI-Programm aufgelegt, rechnet niemand weiter
    const check = () => { still(req[CALL], (prj) => allow(prj, false)); notLocked(args.prj); if (res.destroyed) throw new RequestAborted(); };
    check();
    res.json(await actions.read[aktion](args, { check, ahead: (dev) => projects.devicesAhead(args.prj, [dev]) }));
  }));
  app.get(`${P}/:prj/claude/bus`, ...inner(async (req, res) => {
    const { aktion, args, entry } = req[CALL];
    // Fürs Schreiben gilt dieselbe Sperre wie für das Fenster. Als Lebenszeichen des Fensters zählt der Aufruf nicht.
    const needed = Object.hasOwn(BUS_NEEDS, aktion) ? BUS_NEEDS[aktion] : {};
    const check = (need = needed) => { still(req[CALL], (prj) => allowBus(prj, need)); if (need.writes) { if (aktion !== 'auftragAbbrechen' && app.locals.exportLock?.active(args.prj)) throw projectExportingError(); projects.guardEdit(args.prj, req[CALL].win, { touch: false }); } };
    check();
    if (needed.writes) projects.touchActivity(args.prj);
    res.json(await bus[aktion](args, check, (order) => live.order(entry, order)));
  }));
  app.post(`${P}/:prj/claude/aendern`, ...inner(async (req, res) => {
    const { aktion, args, op } = req[CALL];
    if (args.geraet !== undefined) args.geraet = actions.deviceId(args.prj, args.geraet);
    // Mehrere Änderungen zusammen rechnen jedes Gerät gleich nach jedem Schritt. Dafür muss auch seine Vorlage schon geladen sein.
    // Beim Einfügen gilt dasselbe für die Vorlage des neuen Geräts.
    const { devices, products = [] } = ['aenderungenZusammen', 'geraetEinfuegen'].includes(aktion) ? actions.write[aktion](args) : {};
    const templates = [projects.devicesAhead(args.prj, devices ?? (args.geraet ? [args.geraet] : []), { facts: !devices }), ...products.map(({ pid, appId }) => projects.appAhead(args.prj, pid, appId, { uiLang: 'de' }))].filter(Boolean);
    let checked;
    // Rechnet erst, wenn die Änderungen davor fertig sind: Sonst gälte das Ergebnis schon nicht mehr
    const check = async (before) => { await before; checked = await actions.ahead[aktion](args, { signal: gone(res), checkApplication: projects.checkApplication }); };
    const wait = Object.hasOwn(actions.ahead, aktion) ? check(projects.aheadTail(args.prj)) : templates.length ? Promise.all(templates) : null;
    const result = await aheadRun(req, wait, () => {
      still(req[CALL], (prj) => allow(prj, true));
      const change = actions.write[aktion](args, checked);
      const guard = ({ devices: all, device, groups = [] }) => { for (const id of all ?? (device ? [device.id] : [])) guardDevice(args.prj, id); for (const id of groups) guardGroup(args.prj, id); };
      guard(change);
      try { return change.run(guard); } catch (e) {
        if (e?.extra?.code === 'halbGeaendert') app.locals.events?.projectChanged(args.prj); // Das Fenster soll zeigen, was jetzt wirklich drinsteht
        throw e;
      }
    });
    if (!isChange(result)) return res.json({ ...result, hinweis: 'Es war schon so. Im Verlauf steht kein neuer Schritt.' });
    actions.remember(op, result, args.geraet);
    tell(res, args.prj);
    res.json(result);
  }));
  app.post(`${P}/:prj/history/claude`, ...inner((req, res) => {
    const { aktion, args, win, key } = req[CALL];
    stillOn(key);
    allow(args.prj, true);
    let result;
    try { result = actions[IN_HISTORY[aktion]]({ ...args, win, busy: historyBusy }); } catch (e) {
      if (['sprungUnvollstaendig', 'nichtLesbar'].includes(e?.extra?.code)) app.locals.events?.projectChanged(args.prj);
      throw e;
    }
    if (aktion === 'zuruecknehmen' || result.schritte.length) tell(res, args.prj);
    res.json(result);
  }));
}
