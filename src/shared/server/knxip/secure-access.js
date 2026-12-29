import { createHmac, randomBytes } from 'node:crypto';
import { createSecureAccessRam } from './secure-access-ram.js';
import { accessChain, accessList, withoutReserved } from '../knx-secure/secure-attempts.js';

export function createSecureAccess({ keyring = null, ram = createSecureAccessRam(), log = (m) => console.warn(m), projectSource = null, legacySources = () => [] } = {}) {
  const slotOf = (tg) => `${tg?.key}|${tg?.purpose === 'management' ? 'management' : 'tunnel'}`;
  const rejected = new Set();
  const hmacKey = randomBytes(32);
  const idOf = (tg, a) => createHmac('sha256', hmacKey).update(JSON.stringify([slotOf(tg), a.user, a.password])).digest('hex');

  function fromRam(tg) {
    const a = ram.get(tg);
    if (!a) return null;
    const mark = { entered: true, accepted: () => { rejected.delete(idOf(tg, a)); } };
    if (!a.remember) return { ...a, ...mark };
    const { remember: _r, remembered, ...rest } = a;
    return { ...rest, ...mark, confirm: ({ tunnelIa = null } = {}) => remember(tg, a, tunnelIa, remembered) };
  }
  function withDiscard(tg, a, source, own) {
    const id = idOf(tg, a);
    return { ...a, ...(rejected.has(id) && { demoted: true }), accepted: () => { rejected.delete(id); }, discard: ({ ask = true } = {}) => {
      rejected.add(id);
      const r = ram.get(tg);
      if (r && idOf(tg, r) === id) r.discard({ ask: false });
      if (ask) ram.wrong(tg, own && !ram.get(tg) ? 'entered' : source);
    } };
  }
  function remember(tg, a, tunnelIa, remembered) {
    try {
      if (!keyring) return;
      if (!tg?.hostIa) { log('Schlüsselbund: Zugang nicht gemerkt – die Individualadresse der Schnittstelle ist nicht bekannt.', { code: 'noHostIa' }); remembered(); return; }
      if (tg.purpose === 'management') keyring.addManagement({ host: tg.hostIa, password: a.password, authCode: a.authCode, serial: tg.serial ?? null });
      else if (tunnelIa) keyring.addInterface({ host: tg.hostIa, tunnelIa, user: a.user, password: a.password, authCode: a.authCode });
      else { log('Schlüsselbund: Zugang nicht gemerkt – die Tunneladresse ist nicht bekannt.', { code: 'noTunnelIa' }); remembered(); return; }
      remembered();
    } catch (e) {
      log(`Schlüsselbund: Zugang nicht gemerkt (${e?.code ?? 'Fehler'}).`, { code: 'notRemembered', reason: e?.code ?? 'error' });
      if (e?.code === 'invalid' || e?.code === 'format') remembered();
    }
  }
  function refresh(tg, a, tunnelIa) {
    try {
      if (!keyring || tg.purpose === 'management' || !tunnelIa) return;
      const own = keyring.state().interfaces.filter((i) => i.host === tg.hostIa && i.user === a.user && i.tunnelIa);
      if (own.length === 1 && own[0].tunnelIa !== tunnelIa) keyring.addInterface({ host: tg.hostIa, tunnelIa, user: a.user, password: a.password, authCode: a.authCode });
    } catch (e) { log(`Schlüsselbund: Tunneladresse nicht aktualisiert (${e?.code ?? 'Fehler'}).`, { code: 'notRefreshed', reason: e?.code ?? 'error' }); }
  }

  const fromProject = (tg) => (projectSource ? projectSource(tg) : null);
  const fromKeyring = (tg) => {
    if (!keyring || !(tg?.hostIa || tg?.serial)) return null;
    return keyring.findInterface({ hostIa: tg.hostIa ?? null, serial: tg.serial ?? null, tunnelIa: null, purpose: tg.purpose === 'management' ? 'management' : 'tunnel' });
  };
  const stored = [
    { find: fromProject, source: 'project' },
    { find: fromKeyring, source: 'keyring', extra: (tg, a) => ({ confirm: ({ tunnelIa = null } = {}) => refresh(tg, a, tunnelIa) }) },
    ...legacySources().map((find) => ({ find, source: 'legacy' })),
  ];
  const listOf = async (find, tg) => { try { return accessList((await find(tg)) ?? null).map(({ alternatives: _a, ...a }) => a); } catch { return []; } };

  return {
    async resolve(tg) {
      const all = [];
      const own = !!ram.get(tg);
      for (const { find, source, extra } of stored) {
        const before = [...all];
        for (const a of await listOf(find, tg)) {
          const twin = before.find((x) => idOf(tg, x) === idOf(tg, a));
          if (!twin) all.push({ ...withDiscard(tg, a, source, own), ...extra?.(tg, a) });
          else if (!twin.tunnels?.length && a.tunnels?.length) twin.tunnels = a.tunnels;
        }
      }
      const usable = withoutReserved(all);
      const fixed = tg?.purpose === 'management' ? null : tg?.tunnelUser ?? null;
      const found = accessChain([...usable.filter((a) => !a.demoted), fromRam(tg), ...usable.filter((a) => a.demoted)].filter((a) => a && (fixed === null || a.user === fixed)));
      if (!found) {
        // Fest gewählt, aber reserviert: melden statt nach dem Zugang fragen
        if (fixed !== null && all.some((a) => a.user === fixed && !usable.includes(a))) ram.forget(tg); else ram.miss(tg);
        return found;
      }
      if (fixed !== null) found.fixedTunnel = true;
      found.askMore = (info) => ram.more(tg, info);
      const reservedTunnels = all.filter((a) => !usable.includes(a)).flatMap((a) => a.tunnels ?? []);
      if (reservedTunnels.length) found.reservedTunnels = reservedTunnels;
      return found;
    },
    async candidates(tg) {
      const want = { ...tg, purpose: 'tunnel' };
      const out = [];
      for (const [find, source] of [[tg?.serial ? fromProject : () => null, 'project'], [fromKeyring, 'keyring']]) {
        for (const a of await listOf(find, want)) if (Number.isInteger(a.user) && a.password) out.push({ user: a.user, password: a.password, authCode: a.authCode ?? null, ...(a.tunnels?.length && { tunnels: a.tunnels }), ...(a.reserved && { reserved: true }), source });
      }
      return accessList(accessChain(withoutReserved(out))).map(({ alternatives: _a, ...a }) => a);
    },
    // Bekannte Tunnel ohne Zugangsdaten, für die feste Auswahl
    async tunnels(tg) {
      const want = { ...tg, purpose: 'tunnel' };
      const all = [];
      for (const { find } of stored) all.push(...(await listOf(find, want)).filter((a) => a.user >= 2));
      const usable = withoutReserved(all);
      const byUser = new Map();
      for (const a of all) {
        const e = byUser.get(a.user) ?? { user: a.user, seats: [], reserved: false };
        if (!e.seats.length) e.seats = a.seats ?? [];
        if (!usable.includes(a)) e.reserved = true;
        byUser.set(a.user, e);
      }
      return [...byUser.values()];
    },
    ram,
    keyring,
  };
}
