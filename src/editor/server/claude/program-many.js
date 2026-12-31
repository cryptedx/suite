// Mehrere Geräte in einem Auftrag programmieren, eins nach dem anderen. Jedes läuft wie einzeln (program.js), mit denselben Prüfungen; hier kommen nur die Liste, ihre Freigabe und das Anhalten dazu.
import { applicationText } from '../../../shared/core/line-scan-catalog.js';
import { compareDevicesByAddress } from '../../../shared/core/device-label.js';
import { expectedApp } from '../../../shared/core/device-app.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { StoreError } from '../store/projects.js';
import { BUS_NEEDS } from './access.js';
import { STALE } from './approvals.js';
import { bad, deviceView, refuse } from './device.js';

export const MAX_DEVICES = 20;
const MINUTE = 60_000;
const LIMIT = { teilweise: 3 * MINUTE, ganz: 10 * MINUTE };
const MAX_LIMIT = 120 * MINUTE;
// Danach beginnt kein weiteres Gerät
export const limitMs = (list) => Math.min(MAX_LIMIT, list.reduce((sum, { art }) => sum + LIMIT[art], 0));
const PLAN_MS = 40_000; // Der MCP-Server wartet höchstens 60 Sekunden auf eine Antwort
const MAX_LISTED = 50;
const ACTION = 'geraeteProgrammieren';
const NO_ADDRESS = 'Laut Projekt hat das Gerät seine Adresse noch nicht bekommen. Das geht nur im Fenster der App.';
// Daran ist nicht das Gerät schuld
const NOT_ITS_FAULT = ['freigabeUngueltig', 'busBelegt'];
const codeOf = (e) => (e instanceof StoreError ? e.extra?.code : undefined);
const targetKey = (list) => JSON.stringify(list.map(({ adresse, art }) => [adresse, art]).sort());
// Ohne „config“: Das haben nur Geräte mit IP-Einstellungen, und die gehen ohnehin nur im Fenster
const isOpen = (d) => ['address', ...(d.appId ? ['application', 'parameters', 'groups'] : [])].some((k) => d.loaded?.[k] !== true);
const listed = (name, rows) => (rows.length ? { [name]: rows.slice(0, MAX_LISTED), ...(rows.length > MAX_LISTED && { [`${name}Weitere`]: rows.length - MAX_LISTED }) } : {});

function listIn(geraete) {
  if (!Array.isArray(geraete) || !geraete.length || geraete.length > MAX_DEVICES) throw bad(`„geraete“ muss eine Liste mit 1 bis ${MAX_DEVICES} Geräten sein.`);
  const list = geraete.map((g) => {
    if (typeof g?.adresse !== 'string' || parseAddress(g.adresse) === null) throw bad('Jedes Gerät braucht „adresse“, eine physikalische Adresse wie 1.1.5.');
    if (!Object.hasOwn(LIMIT, g.art ?? '')) throw bad('Jedes Gerät braucht „art“: „teilweise“ oder „ganz“.');
    return { adresse: g.adresse, art: g.art };
  });
  if (new Set(list.map((g) => g.adresse)).size < list.length) throw bad('Jedes Gerät darf nur einmal in der Liste stehen.');
  return list;
}

// `one` plant und schreibt ein einzelnes Gerät (program.js)
export function createManyActions({ store, one, touch, approvals, base }) {
  let active = null;

  function openDevices(prj) {
    const open = (store.readProjectShared(prj).devices ?? []).filter(isOpen).sort(compareDevicesByAddress);
    const never = open.filter((d) => !d.address || d.loaded?.address !== true);
    const list = [...new Set(open.filter((d) => !never.includes(d)).map((d) => d.address))].map((adresse) => ({ adresse, art: 'teilweise' }));
    return { list, impossible: never.map((d) => ({ adresse: d.address || null, name: deviceView(d).name, code: 'nurImFenster', grund: NO_ADDRESS })) };
  }
  const nameAt = (prj, adresse) => { try { return { name: deviceView(base.deviceAt(prj, adresse)).name }; } catch { return {}; } };

  async function prepare({ prj, geraete, alleOffenen }, check) {
    if (alleOffenen !== undefined && typeof alleOffenen !== 'boolean') throw bad('„alleOffenen“ muss true oder false sein.');
    if ((alleOffenen === true) === (geraete !== undefined)) throw bad('Entweder „geraete“ oder „alleOffenen: true“ angeben.');
    const connection = base.fixedConnection(prj);
    const { list, impossible } = alleOffenen ? openDevices(prj) : { list: listIn(geraete), impossible: [] };
    const until = Date.now() + PLAN_MS;
    const ready = []; const upToDate = [];
    let at = 0;
    for (; at < list.length && ready.length < MAX_DEVICES && (at === 0 || Date.now() < until); at++) {
      const { adresse, art } = list[at];
      let p;
      try { p = await one.planned(prj, adresse, art, check); } catch (e) {
        // Recht, Fenster oder Verbindung weg betrifft alle
        check();
        if (base.fixedConnection(prj).verbindung !== connection.verbindung) throw refuse(STALE.text, STALE.code);
        const code = codeOf(e);
        if (!code || code === STALE.code) throw e;
        impossible.push({ adresse, ...nameAt(prj, adresse), art, code, grund: e.message });
        continue;
      }
      if (p.connection.verbindung !== connection.verbindung) throw refuse(STALE.text, STALE.code);
      if (p.item.plan.upToDate) upToDate.push({ adresse, name: deviceView(p.d).name });
      else ready.push({ adresse, name: deviceView(p.d).name, art, applikation: applicationText(expectedApp(p.d.appId)), offenLautProjekt: one.openFlags(p.d), schreibt: one.partsOf(art, p.item), stand: p.stand });
    }
    const later = list.slice(at);
    const view = { ...(ready.length && base.guardNote(prj)), verbindung: connection, geraete: ready.map(({ stand, ...g }) => g), ...listed('schonAktuell', upToDate), ...listed('gehtNicht', impossible), ...(later.length && { spaeter: { anzahl: later.length, geraete: later.slice(0, MAX_LISTED), hinweis: 'Diese passten nicht mehr in den Auftrag. Danach neu vorbereiten.' } }) };
    if (!ready.length) return { ...view, hinweis: later.length ? 'Unter den geprüften ist keines, das sich so programmieren lässt. Die übrigen stehen unter „spaeter“: für sie neu vorbereiten.' : impossible.length ? 'Keines dieser Geräte lässt sich so programmieren.' : 'Laut Projekt ist nichts zu programmieren.' };
    return { ...view, hinweis: 'Noch ist nichts geschrieben. Dem Nutzer jedes Gerät mit Adresse und Art nennen, dazu die Verbindung und was nicht geht, und sein Ja abwarten, dann „geraete_programmieren_starten“ mit genau diesen Geräten.',
      ...approvals.give({ prj, aktion: ACTION, ziel: targetKey(ready), verbindung: connection.verbindung, liste: ready.map(({ adresse, name, art, schreibt, stand }) => ({ adresse, name, art, stand, parts: schreibt })) }) };
  }

  const STATES = { done: 'fertig', error: 'gescheitert', cancelled: 'abgebrochen' };
  const failure = (e) => (codeOf(e) ? { code: codeOf(e), text: e.message } : one.failure(e));
  // Was am Gerät geschah. Wurde dort nichts geschrieben und liegt es nicht an ihm, hat es nicht begonnen.
  function stateOf({ child, notBegun }, ended) {
    if (!child) return ended ? 'nicht begonnen' : 'wartet';
    if (child.state === 'running') return 'läuft';
    return notBegun ? 'nicht begonnen' : STATES[child.state];
  }

  function start({ prj, geraete, freigabe }, check, onOrder) {
    const ziel = targetKey(listIn(geraete));
    const find = (verbindung) => approvals.find(freigabe, { prj, aktion: ACTION, ziel, verbindung });
    find();
    const connection = base.fixedConnection(prj);
    const approval = find(connection.verbindung);
    base.notBusy();
    approvals.used(freigabe);

    const rows = approval.liste.map((g) => ({ ...g, child: null, notBegun: false }));
    const until = Date.now() + limitMs(rows);
    let now = null; // das Gerät, das gerade dran ist
    let blocked = null;
    let version = 0; let told = -1;
    let waiting = [];
    const news = () => { version += 1; for (const wake of waiting) wake(); waiting = []; };
    // Vor jedem Gerät und noch einmal direkt vor dem Schreiben. Ein Aus- und Wiedereinschalten überlebt der Auftrag nicht.
    const guard = () => {
      try {
        if (Date.now() > until) throw refuse('Der Auftrag hat zu lange gedauert. Es beginnt kein weiteres Gerät.', 'auftragszeit');
        check();
        if (base.rightsVersion(prj) !== approval.rechte) throw refuse('Die Rechte wurden währenddessen geändert. Es beginnt kein weiteres Gerät.', 'freigabeUngueltig');
      } catch (e) { blocked = e; throw e; }
    };

    const rowView = (row) => {
      const zustand = stateOf(row, order.state !== 'running');
      const view = { adresse: row.adresse, name: row.name, art: row.art, zustand };
      if (zustand === 'wartet') return view;
      if (zustand === 'läuft') return { ...view, ...row.child.view() };
      if (zustand === 'nicht begonnen') return { ...view, geschrieben: false, entladen: false };
      const { ergebnis, fehler } = row.child.view();
      return { ...view, ...ergebnis, ...(fehler && { fehler }) };
    };
    const order = {
      prj, writes: true, need: BUS_NEEDS.geraeteProgrammierenStarten, art: 'programmieren (mehrere)', connection, devices: rows.map(({ adresse, name }) => ({ adresse, name })), halts: true,
      state: 'running', cancelled: false, error: null, onChild: null,
      get loading() { return rows.some((r) => r.child?.loading); },
      // Ein begonnenes Gerät läuft zu Ende, ein Abbruch ließe es entladen zurück
      cancel() { order.cancelled = true; if (now?.child?.loading) return 'vorgemerkt'; now?.child?.cancel(); return undefined; },
      // Auf Neues muss niemand warten: Die erste Antwort kommt sofort, damit sich der Auftrag abbrechen lässt, jede weitere, sobald das nächste Gerät dran ist
      news: () => (version !== told ? Promise.resolve() : new Promise((resolve) => { waiting.push(resolve); })),
      rows: () => rows.map(rowView),
      view() {
        told = version;
        const all = order.rows();
        if (order.state === 'running') return { schritt: now ? `Gerät ${rows.indexOf(now) + 1} von ${rows.length}: ${now.child?.phase ?? 'Planen'}` : 'Planen', geraete: all, ...(order.cancelled && { hinweis: 'Der Abbruch ist vorgemerkt: Ein begonnenes Gerät läuft zu Ende, danach beginnt keines mehr.' }) };
        const count = (z) => all.filter((g) => g.zustand === z).length;
        return { ...(order.error && { fehler: order.error }), ergebnis: { fertig: count('fertig'), gescheitert: count('gescheitert'), abgebrochen: count('abgebrochen'), nichtBegonnen: count('nicht begonnen') }, geraete: all,
          ...(order.state !== 'done' && { hinweis: 'Der Auftrag hat angehalten. Nichts von selbst wiederholen: Dem Nutzer jedes Gerät mit seinem Zustand nennen. Für die übrigen neu vorbereiten, wenn er das will.' }) };
      },
      progress: () => ({ phase: now?.child?.progress().phase ?? 'plan', unit: 'devices', done: rows.filter((r) => r.child?.state === 'done').length, total: rows.length }),
    };
    const end = (state, error = null) => { order.state = state; order.error = error; };

    async function run() {
      // Erst die ganze Liste ohne Bus: Hat sich bei einem etwas geändert, beginnt keines
      for (const { adresse, art, stand } of rows) {
        guard();
        if (order.cancelled) return end('cancelled');
        let p;
        try { p = await one.planned(prj, adresse, art, guard); } catch (e) {
          if (blocked) throw e;
          return end('error', { ...failure(e), adresse });
        }
        if (p.stand !== stand || p.connection.verbindung !== approval.verbindung) return end('error', { ...STALE, adresse });
      }
      for (const [i, row] of rows.entries()) {
        if (order.cancelled) return end('cancelled');
        guard();
        const child = one.newOrder({ prj, adresse: row.adresse, art: row.art, aktion: 'programmieren', need: order.need, connection, parts: row.parts });
        child.place = { n: i + 1, total: rows.length };
        now = Object.assign(row, { child });
        child.settled = one.execute(child, { adresse: row.adresse, art: row.art, verbindung: approval.verbindung, stand: row.stand }, guard, order);
        order.onChild?.(child);
        news();
        await child.settled;
        touch(prj); // sonst sperrte sich das Projekt mitten in einem langen Auftrag
        row.notBegun = child.state !== 'done' && !child.loading && (!!blocked || child.state === 'cancelled' || !child.info || NOT_ITS_FAULT.includes(child.error?.code));
        if (blocked && child.state !== 'done') return end('error', failure(blocked));
        if (child.state === 'cancelled') return end('cancelled');
        if (child.state !== 'done') return end('error', { ...child.error, adresse: row.adresse });
        if (child.projectError && i < rows.length - 1) return end('error', { code: 'nichtVermerkt', text: 'Das Gerät ist geladen, sein neuer Stand ließ sich aber nicht im Projekt vermerken. Es beginnt kein weiteres Gerät.', adresse: row.adresse });
      }
      return end('done');
    }
    active = order;
    order.settled = run().catch((e) => end('error', failure(e))).finally(() => { active = null; news(); });
    return base.add(order, check, onOrder);
  }

  return { active: () => active, actions: { geraeteProgrammierenVorbereiten: prepare, geraeteProgrammierenStarten: start } };
}
