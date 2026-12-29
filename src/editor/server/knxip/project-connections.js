import { CONNECTION_AUTO } from '../../../shared/core/knxip.js';
import { cloudSerialOf } from '../../../shared/core/cloud-connect.js';
import { usbIdOf } from '../../../shared/core/usb-connect.js';
import { writeFileAtomicDurable } from '../../../shared/server/durable-write.js';
import { readJsonState } from '../store/read-safe.js';

const KEY_RE = /^(tunnel:[0-9.]{7,15}:\d{1,5}|routing:[^\0\r\n]{1,200})$/;

export const validProjectChoice = (key) => key === null || key === CONNECTION_AUTO || (typeof key === 'string' && (KEY_RE.test(key) || cloudSerialOf(key) !== null || usbIdOf(key) !== null));

// `file` keeps the choice when the project is closed and across restarts. Only open projects are held in memory:
// a monitor still running after the project was closed gets the choice without bringing the project back.
export function createProjectConnections({ file = null, rename = null, isOpen = () => true, onForget = null } = {}) {
  const map = new Map();
  const monitors = new Map();
  const loaded = new Set();
  const read = () => readJsonState(file, (v) => !!v && typeof v === 'object' && !Array.isArray(v));
  const chosen = (prj) => {
    if (!file || typeof prj !== 'string' || !prj || loaded.has(prj)) return map.get(prj) ?? null;
    const { state, data } = read();
    const saved = state === 'ok' && Object.hasOwn(data, prj) ? data[prj] : null;
    const key = saved !== CONNECTION_AUTO && validProjectChoice(saved) ? saved : null;
    if (state !== 'io' && isOpen(prj)) { loaded.add(prj); if (key) map.set(prj, key); }
    return key;
  };
  // If saving fails, the choice still applies until the project is closed
  const save = (prj, key) => {
    if (!file) return;
    try {
      const { state, data, error } = read();
      if (state === 'io') throw error;
      const { [prj]: old, ...rest } = data ?? {};
      if ((old ?? null) === key && state !== 'broken') return;
      writeFileAtomicDurable(file, `${JSON.stringify(key === null ? rest : { ...rest, [prj]: key }, null, 2)}\n`, { ...(rename && { rename }) });
    } catch (e) { console.error(`Verbindung des Projekts nicht gespeichert: ${e?.code ?? e?.message ?? e}`); }
  };
  const forget = (prj) => { map.delete(prj); loaded.delete(prj); for (const [id, c] of monitors) if (c.project === prj) monitors.delete(id); try { onForget?.(prj); } catch { } };
  return {
    get: chosen,
    set(prj, key) {
      if (typeof prj !== 'string' || !prj) return;
      const choice = key === undefined || key === CONNECTION_AUTO ? null : key;
      loaded.add(prj);
      if (choice === null) map.delete(prj); else map.set(prj, choice);
      save(prj, choice);
    },
    monitorCloud: (id) => monitors.get(id) ?? null,
    setMonitorCloud(id, choice) { if (choice) monitors.set(id, choice); else monitors.delete(id); },
    // Project closed or locked: the saved choice stays
    forget,
    // Project deleted
    remove(prj) { forget(prj); save(prj, null); },
    // Choices of the open projects, plus the one of `prj` even if it is closed
    choices(prj = null) { const key = chosen(prj); return { ...Object.fromEntries(map), ...(key && { [prj]: key }) }; },
  };
}
