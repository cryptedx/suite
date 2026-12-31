// Findet im Projekt das Sicherheitsmodul, das die Anlage gegen Programmieren sperrt, und sagt, was sich daran schalten lässt.
import { gaNumber, gaOf } from '../../../shared/core/group-addresses.js';
import { parseGroupAddress } from '../../../shared/core/cemi.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { deviceAddressText, deviceName } from '../../../shared/core/device-label.js';
import { effectiveComs, loadDevice } from '../claude/device.js';
import { KNOWN } from './known.js';

const PARTS = ['on', 'off', 'status'];
const TEXT_BYTES = 14;
const MEMO_MS = 2000;
const PROGRAMMED = ['address', 'application', 'parameters', 'groups'];

const all = (reason) => Object.fromEntries(PARTS.map((k) => [k, { reason }]));
const numberOf = (tree, id) => { const f = gaOf(tree, id); return f?.level === 'ga' ? (f.main ? gaNumber(f.main, f.middle, f.node) : parseGroupAddress(f.text)) : null; };
// Der Text im Telegramm: 14 Zeichen Latin-1, der Rest Nullen. Eine Null im Text selbst hieße dort Ende.
function bytesOf(text) {
  const codes = [...String(text ?? '')].map((c) => c.codePointAt(0));
  return codes.length && codes.length <= TEXT_BYTES && codes.every((c) => c > 0 && c < 256) ? [...codes, ...Array(TEXT_BYTES - codes.length).fill(0)] : null;
}

export function createGuardModules({ store, known = KNOWN, now = () => Date.now() }) {
  const kindOf = (appId) => known.find((k) => String(appId ?? '').startsWith(`${k.app}-`)) ?? null;
  let memo = null;
  const read = new Map(); // je Projekt der Stand, zu dem seine Adressen schon gelesen sind
  const seen = { text: new Set(), own: new Set() }; // bis zum Ende der App: Im Gerät gilt eine Adresse weiter, auch wenn sie im Projekt gelöst ist

  function look(prj) {
    const p = store.readProjectShared(prj);
    const devices = (p.devices ?? []).filter((d) => kindOf(d.appId));
    if (!devices.length) return null;
    const [d] = devices;
    const kind = kindOf(d.appId);
    const base = { dev: d.id, name: deviceName(d), address: deviceAddressText(d), ia: parseAddress(d.address) };
    if (devices.length > 1) return { view: { ...base, ...all('several') } };
    if (base.ia === null) return { view: { ...base, ...all('noAddress') } };
    let st;
    try { ({ st } = loadDevice(store, prj, d)); } catch { return { view: { ...base, ...all('unknownApp') } }; }
    const { params } = st.model;
    const inApp = new Set(Object.values(st.model.coms ?? {}).map((c) => c.oid));
    const ref = (x) => `${d.appId}_${x}`;
    const fits = (part) => inApp.has(ref(part.com)) && ref(part.enabled) in params && (!part.password || st.model.types?.[params[ref(part.password)]?.type]?.kind === 'text');
    const coms = effectiveComs(store, prj, { st, d });
    if (!PARTS.every((k) => fits(kind[k]) && (!coms.has(kind[k].com) || coms.get(kind[k].com).size === kind[k].size))) return { view: { ...base, ...all('unknownApp') } };
    const programmed = PROGRAMMED.every((k) => d.loaded?.[k] === true);
    const bytes = bytesOf(st.values[ref(kind.off.password)]);
    const part = (k) => {
      const { com, enabled } = kind[k];
      if (String(st.values[ref(enabled)]) !== '1' || !coms.has(com)) return { reason: 'disabled' };
      const ga = numberOf(p.groupAddresses, d.links?.[com]?.[0]); // die erste ist die sendende
      if (!ga) return { reason: 'notLinked' };
      if (store.groupSendTargets(prj, ga).secure) return { reason: 'secure' };
      if (k !== 'status' && !programmed) return { reason: 'notProgrammed' };
      return k === 'off' && !bytes ? { reason: 'password' } : { ga };
    };
    return { view: { ...base, ...Object.fromEntries(PARTS.map((k) => [k, part(k)])) }, bytes };
  }

  return {
    find: (prj) => look(prj)?.view ?? null,
    // Nur für das Senden (service.js): Nichts davon darf in eine Antwort, ein Ereignis oder ein Protokoll
    password: (prj) => { const m = look(prj); return m?.view.off.ga ? m.bytes : null; },
    // Die Gruppenadressen aller Module in offenen Projekten: „text“ trägt das Passwort, „own“ sind alle, die den Schutz schalten oder melden
    groups({ fresh = false } = {}) {
      if (memo && !fresh && now() - memo.at <= MEMO_MS) return memo;
      for (const row of store.listProjects()) {
        const { id } = row;
        const mark = JSON.stringify(row);
        if (row.locked || (!fresh && read.get(id) === mark)) continue;
        try {
          const p = store.readProjectShared(id);
          for (const d of p.devices ?? []) {
            const kind = kindOf(d.appId);
            for (const k of kind ? PARTS : []) for (const ga of d.links?.[kind[k].com] ?? []) {
              const n = numberOf(p.groupAddresses, ga);
              seen.own.add(n);
              if (k === 'off') seen.text.add(n);
            }
          }
          read.set(id, mark);
        } catch { /* gesperrt: Seine Adressen kennt die App gerade nicht */ }
      }
      memo = { at: now(), ...seen };
      return memo;
    },
  };
}
