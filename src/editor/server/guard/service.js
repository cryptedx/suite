// Den Sicherheitsmodus lesen und schalten. „An“ und „aus“ sagt nur das Modul selbst, alles andere heißt „unklar“.
// Gesendet wird je Auftrag genau einmal: Nach mehreren falschen Passwörtern kann ein Modul Alarm geben.
import { abortError } from '../../../shared/core/abort.js';
import { buildGroupCemi, parseCemi } from '../../../shared/core/cemi.js';
import { KNXIP_MULTICAST } from '../../../shared/core/knxip.js';
import { createSendQueue } from '../../../shared/core/scan-transport.js';
import { forTarget, guardLink, openToolLink } from '../knxip/tool-link.js';

const TIMING = { readMs: 3000, switchMs: 5000, conMs: 3000 };
const stopped = (reason) => Object.assign(new Error(reason), { reason });

export function createGuardService({ modules, lane, connectionOf, busBusy, multicastOf, telegramLog, onChange, timing = {} }) {
  const T = { ...TIMING, ...timing };
  const known = new Map(); // je Projekt { state, reason, ga, ia }
  let active = null;
  let closed = false;

  const find = (prj) => { try { return modules.find(prj); } catch { return { locked: true }; } };
  // key: die Verbindung, über die der Stand kam. Er gilt nur, solange sie es bleibt.
  function put(prj, key, state, reason = null) {
    const old = known.get(prj);
    known.set(prj, { ...old, state, reason, key });
    if (old?.state !== state || old?.reason !== reason) onChange(prj);
  }
  // Woran ein Status des Moduls zu erkennen ist, für das Mithören
  function remember(prj, m) {
    const at = { ga: m?.status?.ga ?? null, ia: m?.ia ?? null };
    known.set(prj, { state: 'unclear', reason: 'notRead', ...known.get(prj), ...at });
    return at;
  }
  const stateIn = (t, at) => (t?.group && t.dst === at.ga && t.src === at.ia && t.small && ['write', 'response'].includes(t.service) ? (t.data[0] === 1 ? 'on' : 'off') : null);

  function why(prj, action) {
    const m = find(prj);
    if (!m) return 'none';
    if (m.locked) return 'locked';
    if (action !== 'read' && m[action].reason) return m[action].reason;
    if (m.status.reason) return 'status'; // ohne Rückmeldung bliebe jedes Schalten ein Raten
    return connectionOf(prj) ? null : 'noConnection';
  }
  const check = (prj, action) => { const reason = closed ? 'cancelled' : why(prj, action) ?? (active || busBusy() ? 'busy' : null); return reason ? { ok: false, reason } : { ok: true }; };

  async function run(prj, action) {
    const { signal } = active.stop;
    let line = null; // endet mit dem Abbruch und wenn die Verbindung abreißt
    const key = connectionOf(prj);
    const at = remember(prj, find(prj));
    let lease = null;
    let queue = null;
    let off = () => {};
    let heard = null;
    let wake = () => {};
    // Endet, sobald der gewünschte Stand kommt, spätestens nach `ms`
    const wait = (ms, wanted) => new Promise((resolve, reject) => {
      const end = (fn, v) => { clearTimeout(timer); line.signal.removeEventListener('abort', gone); wake = () => {}; fn(v); };
      const gone = () => end(reject, line.failure() ?? abortError());
      const timer = setTimeout(() => end(resolve), ms);
      wake = () => { if (wanted(heard)) end(resolve); };
      if (line.signal.aborted) gone(); else { line.signal.addEventListener('abort', gone, { once: true }); wake(); }
    });
    let halted = null;
    const send = async (telegram) => {
      // Die Schlange selbst wartet auch nach einem Abbruch noch auf die Bestätigung
      const { ok, unconfirmed } = await Promise.race([queue.send(buildGroupCemi(telegram)), halted]);
      if (ok !== true && !unconfirmed) throw stopped('notSent');
    };
    try {
      return await telegramLog.run({ kind: `guard-${action}`, device: null, project: prj }, async () => {
        const forIa = forTarget(null, key, multicastOf(prj) ?? KNXIP_MULTICAST, prj);
        const bus = lane.pick(key, forIa);
        lease = await bus.acquire({ key, forIa, signal });
        const { link } = await openToolLink(bus, { reserved: lane.reserved, signal, project: prj });
        if (signal.aborted) throw abortError();
        // Verbinden dauert: Gilt noch, was vorher galt?
        const reason = why(prj, action) ?? (connectionOf(prj) === key ? null : 'changed');
        if (reason) throw stopped(reason);
        const m = modules.find(prj);
        if (m.status.ga !== at.ga || m.ia !== at.ia) throw stopped('changed');
        line = guardLink(link, signal);
        halted = new Promise((_, reject) => { const stop = () => reject(line.failure() ?? abortError()); if (line.signal.aborted) stop(); else line.signal.addEventListener('abort', stop, { once: true }); });
        halted.catch(() => {});
        queue = createSendQueue({ link, conMs: T.conMs, signal: line.signal });
        off = link.listen((cemi) => { const s = stateIn(parseCemi(cemi), at); if (s) { heard = s; wake(); } });
        if (action !== 'read') {
          modules.groups({ fresh: true }); // sonst stünde der Text in Mitschnitten, solange die Adresse noch unbekannt ist
          const data = action === 'off' ? modules.password(prj) : [1];
          active.sent = true;
          await send({ dst: m[action].ga, data, small: action === 'on' });
          await wait(T.switchMs, (s) => s === action);
          if (heard === action) { put(prj, key, action); return { ok: true }; }
        }
        heard = null;
        await send({ dst: at.ga, service: 'read' });
        await wait(T.readMs, (s) => s !== null);
        const failed = heard === null ? 'noAnswer' : action !== 'read' && heard !== action ? 'refused' : null;
        put(prj, key, heard ?? 'unclear', failed);
        return failed ? { ok: false, reason: failed } : { ok: true };
      });
    } catch (e) {
      const reason = e?.name === 'AbortError' ? 'cancelled' : e?.reason ?? 'connection';
      if (reason !== 'cancelled' || active.sent) put(prj, key, 'unclear', reason);
      return { ok: false, reason };
    } finally { off(); line?.stop(); queue?.dispose(); lease?.release(); }
  }

  async function start(prj, action) {
    const can = check(prj, action);
    if (!can.ok) return can;
    active = { prj, action, stop: new AbortController(), sent: false, done: null };
    const done = active.done = run(prj, action).finally(() => { active = null; });
    onChange(prj);
    const result = await done;
    onChange(prj);
    return result;
  }

  return {
    check,
    read: (prj) => start(prj, 'read'),
    set: (prj, action) => start(prj, action),
    cancel: (prj) => { if (active?.prj === prj) active.stop.abort(); },
    busy: () => active !== null,
    switching: () => active !== null && active.action !== 'read',
    busyFor: (prj) => active?.prj === prj,
    // Jedes Gruppentelegramm, das die App ohnehin mithört. Eine andere Anlage kann dieselben Adressen haben, daher zählt nur die eigene Verbindung.
    hear(t, key) { for (const [prj, at] of known) { const s = stateIn(t, at); if (s && connectionOf(prj) === key) put(prj, key, s); } },
    forget(prj) { const old = known.get(prj); if (old) { known.set(prj, { ...old, state: 'unclear', reason: 'notRead' }); onChange(prj); } },
    view(prj) {
      const m = find(prj);
      if (!m || m.locked) return { module: null };
      remember(prj, m);
      const { key } = known.get(prj);
      if (key && connectionOf(prj) !== key) known.set(prj, { ...known.get(prj), state: 'unclear', reason: 'notRead', key: null });
      const { state, reason } = known.get(prj);
      return { module: { dev: m.dev, name: m.name, address: m.address }, state, reason, busy: active?.prj === prj ? active.action : null, connected: !!connectionOf(prj), blocked: Object.fromEntries(['on', 'off', 'status'].map((k) => [k, m[k].reason ?? null])) };
    },
    async close() { closed = true; active?.stop.abort(); await active?.done; },
  };
}
