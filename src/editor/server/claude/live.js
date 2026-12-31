// Mitschrift für den MCP-Tab: was über den MCP-Server läuft und lief. Nur im Speicher. Sie hört bloß zu: Keine Methode wirft, und gerechnet wird erst nach dem Aufruf.
// Hinein kommt nur Ausgewähltes aus der Antwort an das KI-Programm, die ist schon gefiltert. Nie: seine Angaben, Suchtexte, Beschreibungen, Fehlertexte (nur ihr Kürzel).
import crypto from 'node:crypto';
import { changeResult, orderResult, readResult, targetOf } from './live-result.js';

export const MAX_ENTRIES = 500;
const TICK_MS = 200;
const SEND_MS = 40; // Was so dicht aufeinander folgt, geht zusammen ans Fenster
const UNSIGNED_TOGETHER_MS = 10 * 60_000;

// Farbe und Einordnung im Tab. Unbekannte Aktionen kommen von außen und erscheinen deshalb ohne Namen.
const KINDS = {
  read: ['projekte', 'geraete', 'parameter', 'parameterMehrererGeraete', 'einstellungSuchen', 'einblendenPlanen', 'versteckteEinstellungen', 'parameterProbelauf', 'freieKanaele', 'kommunikationsobjekte', 'gruppenadressen', 'gruppen', 'orte', 'linien', 'verlauf', 'geraeteVergleichen', 'projektPruefen', 'katalogDurchsuchen', 'verbindungen', 'programmierenVorbereiten', 'geraeteProgrammierenVorbereiten', 'letzteWerte', 'auftrag', 'auftragAbbrechen'],
  change: ['parameterSetzen', 'verknuepfen', 'verknuepfungLoesen', 'gruppenadressenAendern', 'gruppenadresseAnlegen', 'gruppenadresseLoeschen', 'gruppeAnlegen', 'gruppenadresseVerschieben', 'verlaufSpringen', 'geraetBeschriften', 'ortUmbenennen', 'ortAnlegen', 'ortLoeschen', 'bereichAnlegen', 'linieAnlegen', 'linieUmbenennen', 'linieLoeschen', 'geraetLoeschen', 'geraetUmadressieren', 'flagsSetzen', 'geraetEinfuegen', 'geraetKopieren', 'applikationAktualisieren', 'aenderungenZusammen', 'zuruecknehmen', 'verbindungWaehlen'],
  busRead: ['geraetAuslesen', 'parameterVergleichen', 'linieScannen', 'werteLesen'],
  write: ['programmierenStarten', 'geraeteProgrammierenStarten', 'geraetEntladen', 'geraetNeustarten', 'telegrammSenden'],
};
export const kindOf = (action) => Object.keys(KINDS).find((k) => KINDS[k].includes(action)) ?? null;
// Ohne Freigabe sehen diese nur nach und senden nichts. Ihr Eintrag heißt dann „…Vorbereiten“ und zählt als Lesen.
export const TWO_STEPS = ['geraetEntladen', 'geraetNeustarten', 'linieScannen', 'telegrammSenden', 'werteLesen'];
// Nur diese ändern, was in Applikation und Parametern des Geräts steht
const LOADS = ['programmierenStarten', 'geraetEntladen'];
// Hier nennt der Aufruf ein anderes Gerät als das neue
const ADDS = ['geraetEinfuegen', 'geraetKopieren'];
// Nachfragen zu einem laufenden Auftrag stehen schon in dessen Eintrag
const QUIET = new Set(['auftrag']);
// Danach gibt es das Gerät nicht mehr oder nicht mehr unter dieser Adresse: Der Eintrag nimmt es aus der Antwort
const GONE = ['geraetLoeschen', 'geraetUmadressieren'];

// Mit dem letzten Laden: Hat das Fenster inzwischen geschrieben, gilt der Vergleich nicht mehr
const stamp = ({ stand, loadedAt }) => (typeof stand === 'string' ? crypto.createHash('sha256').update(JSON.stringify([stand, loadedAt])).digest('base64url') : null);

export function createLive({ send, isLocked, hasProject = (prj) => typeof prj === 'string', findDevice = () => null, now = Date.now, tickMs = TICK_MS, sendMs = SEND_MS, max = MAX_ENTRIES, log = (e) => console.warn('MCP-Tab:', e?.message ?? e) }) {
  const entries = new Map();
  const orders = new Map(); // laufende Aufträge je Eintrag
  const again = new Map(); // je Vergleich die Frage nach dem heutigen Stand
  const stands = new Map(); // je Vergleich der Projektstand, gegen den er lief, als Prüfsumme. Bleibt hier.
  const lost = new WeakSet(); // Einträge, deren Anrufer weg ist. Die Arbeit kann trotzdem weitergehen.
  const dirty = new Set();
  let queue = [];
  let stale = false;
  let seq = 0;
  let last = 0;
  let timer = null;
  let ticker = null;

  const quietly = (fn) => { try { return fn(); } catch (e) { try { log(e); } catch { } return undefined; } };
  const wake = () => { if (!timer) { timer = setTimeout(flush, sendMs); timer.unref?.(); } };
  const later = (fn) => { queue.push(fn); wake(); };
  const touch = (e) => { if (!entries.has(e.id)) return; e.rev += 1; dirty.add(e.id); wake(); };

  const forget = (id) => { stands.delete(id); again.delete(id); };

  function add(e) {
    entries.set(e.id, e);
    for (const old of entries.keys()) {
      if (entries.size <= max) break;
      if (entries.get(old).state === 'running') continue; // Laufendes meldet sein Ende noch
      entries.delete(old);
      forget(old);
      dirty.delete(old);
    }
    touch(e);
  }
  // Endgültig: Auch nach dem Entsperren kommt nichts davon zurück
  function hide(e) {
    if (e.hidden) return;
    Object.assign(e, { hidden: true, device: null, target: null, result: null, basis: null, ...(e.place && { place: null }) });
    if (e.progress) e.progress = { phase: e.progress.phase };
    forget(e.id);
    touch(e);
  }
  const lockedNow = (prj) => { try { return isLocked(prj); } catch { return true; } };
  function sweep(list) {
    const seen = new Map();
    for (const e of list) {
      if (!e.project || e.hidden) continue;
      if (!seen.has(e.project)) seen.set(e.project, lockedNow(e.project));
      if (seen.get(e.project)) hide(e);
    }
  }

  const work = () => { const todo = queue; queue = []; for (const fn of todo) quietly(fn); };
  function flush() {
    timer = null;
    work();
    quietly(() => {
      sweep([...dirty].map((id) => entries.get(id)));
      const out = [...dirty].map((id) => view(entries.get(id)));
      dirty.clear();
      clearTimeout(timer);
      timer = null;
      if (!out.length && !stale) return;
      seq += 1;
      const refetch = stale;
      stale = false;
      send({ seq, entries: out, ...(refetch && { stale: true }) });
    });
  }
  const view = ({ wish, ...e }) => e;

  // Jüngster Vergleich desselben Geräts mit demselben Projektstand, seither nicht beschrieben: Nur dann sagen seine Werte, was dieses Schreiben ändert
  function basisOf(e, stand) {
    for (const x of [...entries.values()].reverse()) {
      if (x === e || x.project !== e.project || x.device?.id !== e.device?.id) continue;
      if (LOADS.includes(x.action) && x.state !== 'refused') return null;
      if (x.action === 'parameterVergleichen' && x.state === 'done') return stand && x.result?.equal === false && stands.get(x.id) === stand ? x.id : null;
    }
    return null;
  }

  // Ein geschriebener Stand gilt, bis sich Projekt oder Gerät wieder ändern. Je Gerät zählt nur das jüngste Schreiben.
  function followWrite(e, order) {
    if (e.hidden || e.action !== 'programmierenStarten' || e.basis === null || e.basis === undefined || e.result?.written !== true || !order.again) return;
    for (const x of entries.values()) if (x !== e && x.action === e.action && x.project === e.project && x.device?.id === e.device?.id) forget(x.id);
    stands.set(e.id, stamp(order.again()));
    again.set(e.id, order.again);
  }

  // Auch im Fenster kann jemand das Gerät geändert oder geladen haben
  function recheck() {
    for (const [id, ask] of [...again]) {
      const e = entries.get(id);
      let same = false;
      try { same = stamp(ask()) === stands.get(id); } catch { }
      if (same || !e || e.hidden) continue;
      again.delete(id);
      e.outdated = true;
      touch(e);
    }
  }

  function settleBasis(e, order) {
    if (e.action !== 'programmierenStarten' || !order.stand || e.hidden || e.basis !== undefined) return false;
    e.basis = order.parts?.includes('Parameter') ? basisOf(e, stamp(order)) : null;
    return true;
  }

  function tick() {
    for (const [id, { order, shown }] of orders) quietly(() => {
      const e = entries.get(id);
      if (order.state !== 'running') return;
      let changed = settleBasis(e, order);
      const p = order.progress?.() ?? null;
      const text = JSON.stringify(p);
      if (text !== shown) { orders.get(id).shown = text; e.progress = e.hidden && p ? { phase: p.phase } : p; changed = true; }
      if (changed) touch(e);
    });
  }
  const watch = () => {
    if (!orders.size) { clearInterval(ticker); ticker = null; } else if (!ticker) { ticker = setInterval(tick, tickMs); ticker.unref?.(); }
  };

  function finish(e, state, { code = null, result = null } = {}) {
    Object.assign(e, { state, code, end: now(), progress: null });
    if (!e.hidden) e.result = result;
    // Das Raster ist groß, und nur das jüngste je Gerät ist noch zu sehen
    if (result?.cells) for (const x of entries.values()) if (x !== e && x.result?.cells && x.project === e.project && x.device?.id === e.device?.id) { delete x.result.cells; forget(x.id); touch(x); }
    touch(e);
  }

  const live = {
    // Gibt den Eintrag zurück, an dem die übrigen Methoden hängen. `device` ist Kennung oder Adresse, gezeigt wird nur ein gefundenes Gerät. `approved`: Der Aufruf bringt eine Freigabe mit.
    begin({ action = null, project: wanted = null, program = '', device, approved = false }) {
      return quietly(() => {
        const prepares = !approved && TWO_STEPS.includes(action);
        const known = prepares ? 'read' : kindOf(action);
        const project = hasProject(wanted) ? wanted : null;
        const e = { id: ++last, rev: 0, kind: known ?? 'read', action: prepares ? `${action}Vorbereiten` : known ? action : null, project, device: null, target: null, wish: typeof device === 'string' && !ADDS.includes(action) ? device.slice(0, 100) : undefined, program, start: now(), end: null, state: 'running', code: null, progress: null, result: null, basis: undefined, hidden: false };
        if (!QUIET.has(action)) later(() => {
          if (e.project && lockedNow(e.project)) e.hidden = true;
          if (e.wish && !e.hidden) e.device = quietly(() => findDevice(e.project, e.wish)) ?? null;
          e.wish = undefined;
          add(e);
        });
        return e;
      });
    },
    answer(e, status, body) {
      if (!e) return;
      const at = now();
      later(() => {
        if (orders.has(e.id) || (e.state !== 'running' && !lost.has(e))) return; // der Auftrag meldet sein Ende selbst
        lost.delete(e);
        if (status >= 400) { if (!entries.has(e.id)) add(e); finish(e, status >= 500 ? 'failed' : 'refused', { code: status >= 500 ? 'intern' : String(body?.code ?? 'intern').slice(0, 60) }); } else if (entries.has(e.id)) {
          if (!e.hidden && e.action?.endsWith('Vorbereiten')) e.target = targetOf({ line: body?.linie, group: body?.gruppenadresse, groups: body?.gruppenadressen ?? body?.geraete });
          const gone = !e.hidden && !e.device && GONE.includes(e.action) && (body?.nachher ?? body?.vorher);
          if (gone) e.device = { id: gone.id, address: gone.adresse, name: gone.name };
          finish(e, 'done', { result: e.kind === 'change' ? changeResult(body) : readResult(e.action, body) });
        }
        e.end = at;
      });
    },
    // Die Verbindung ist weg, ehe es eine Antwort gab
    gone(e) { if (e) later(() => { if (entries.has(e.id) && !orders.has(e.id) && e.state === 'running') { lost.add(e); finish(e, 'cancelled'); } }); },
    // `order` ist ein Busauftrag aus bus.js: Der Eintrag endet mit ihm, nicht mit der Antwort, die auch „läuft“ heißen kann
    order(e, order) {
      if (!e) return;
      quietly(() => {
        later(() => {
          if (!entries.has(e.id)) add(e);
          if (lost.delete(e)) Object.assign(e, { state: 'running', end: null });
          orders.set(e.id, { order, shown: null });
          if (!e.hidden) Object.assign(e, { device: order.device ? { id: order.device.id, address: order.device.adresse, name: order.device.name } : null, target: targetOf({ line: order.line, group: order.target, groups: order.targets ?? order.devices }) });
          touch(e);
          tick();
          watch();
        });
        // Mehrere Geräte in einem Auftrag: Jedes begonnene bekommt einen eigenen Eintrag. Was am ganzen Auftrag verborgen ist, bleibt es auch hier.
        order.onChild = (child) => quietly(() => {
          const c = { id: ++last, rev: 0, kind: 'write', action: 'programmierenStarten', project: e.project, device: null, target: null, program: e.program, start: now(), end: null, state: 'running', code: null, progress: null, result: null, basis: undefined, hidden: false, parent: e.id, place: child.place };
          later(() => { if (e.hidden || (c.project && lockedNow(c.project))) Object.assign(c, { hidden: true, place: null }); });
          live.order(c, child);
        });
        order.settled.then(() => later(() => {
          tick();
          orders.delete(e.id);
          watch();
          const { state, code, result } = quietly(() => orderResult(e.action, order)) ?? { state: 'failed', code: 'intern', result: null };
          if (e.action === 'parameterVergleichen' && state === 'done' && !e.hidden) { stands.set(e.id, stamp(order)); if (order.again) again.set(e.id, order.again); }
          settleBasis(e, order);
          finish(e, state, { code, result });
          followWrite(e, order);
        }), () => {});
      });
    },
    // Aufrufe ohne gültige Unterschrift: ein Eintrag mit Zähler, sonst verdrängten sie alles andere
    unsigned() {
      later(() => {
        const old = [...entries.values()].findLast((x) => x.code === 'keinZugang');
        if (old && now() - old.end < UNSIGNED_TOGETHER_MS) { old.end = now(); old.times += 1; touch(old); return; }
        add({ id: ++last, rev: 0, kind: 'read', action: null, project: null, device: null, target: null, program: '', start: now(), end: now(), state: 'refused', code: 'keinZugang', progress: null, result: null, basis: null, hidden: false, times: 1 });
      });
    },
    // Rechte, Schalter oder ein Projekt haben sich geändert: Das Fenster holt den Stand neu
    stale() { stale = true; wake(); },
    locked(prj) {
      const shut = lockedNow(prj); // auch wenn es gleich wieder entsperrt wird
      later(() => { if (shut || lockedNow(prj)) for (const e of entries.values()) if (e.project === prj) hide(e); });
      stale = true;
    },
    snapshot() {
      work();
      tick();
      sweep([...entries.values()]);
      recheck();
      return { seq, entries: [...entries.values()].map(view) };
    },
  };
  return live;
}
