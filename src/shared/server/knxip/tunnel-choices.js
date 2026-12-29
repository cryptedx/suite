// Welche Tunnel sich für eine Verbindung fest wählen lassen. Festgemacht am Benutzer, nicht an der Adresse: Manche Schnittstelle vergibt eine andere als im Projekt.
import dgram from 'node:dgram';
import { FAMILY, KNXIP_PORT, parseTargets } from '../../core/knxip.js';
import { validTunnelUser } from './connections.js';
import { searchExtendedAt } from './tunnel-occupancy.js';

const plainHost = (ip) => { const p = parseTargets(ip, { max: 1 }); return p.ok && p.addresses.length === 1 && p.addresses[0] === ip; };

/** `known`: Tunnel mit Zugang, `count`: Zahl der Plätze, die die Schnittstelle meldet. Platz n gehört sonst Benutzer n + 1, außer Tunnel teilen sich ein Passwort: Dann ist der Benutzer der übrigen unbekannt. */
export function tunnelChoices(known, count = 0) {
  const out = known.map(({ user, seats = [], reserved = false }) => ({ user, seats: seats.map(({ slot, name }) => ({ slot, name: name ?? null })), reserved }));
  const taken = new Set(out.flatMap((x) => x.seats.map((s) => s.slot)));
  const shifted = out.some((x) => x.seats.some((s) => s.slot !== x.user - 1));
  for (let slot = 1; !shifted && slot <= count && validTunnelUser(slot + 1); slot++) {
    if (taken.has(slot)) continue;
    const own = out.find((x) => x.user === slot + 1);
    if (!own) out.push({ user: slot + 1, seats: [{ slot, name: null }], reserved: false });
    else if (!own.seats.length) own.seats.push({ slot, name: null });
  }
  return out.sort((a, b) => a.user - b.user);
}

export function createTunnelChoices({ secureAccess, getResult = () => null, search = (o) => searchExtendedAt({ ...o, createUdp: () => dgram.createSocket({ type: 'udp4' }) }) } = {}) {
  return async (input) => {
    const ip = typeof input?.ip === 'string' ? input.ip.trim() : '';
    const port = Number(input?.port ?? KNXIP_PORT);
    if (!plainHost(ip) || !Number.isInteger(port) || port < 1 || port > 65535) return { state: 'unknown', tunnels: [] };
    let dev = (getResult()?.devices ?? []).find((d) => d.control?.ip === ip && d.control?.port === port && !d.unreachable) ?? null;
    if (!dev?.tunnelling) { try { dev = (await search({ ip, port })).dev ?? dev; } catch { } }
    const secured = (dev?.secured ?? []).some((f) => f.id === FAMILY.TUNNELLING && f.version > 0);
    // Ältere Schnittstellen kennen die erweiterte Suche und damit IP Secure nicht
    const told = !!dev && (!!dev.tunnelling || !!dev.extended || (dev.families?.length > 0 && !dev.families.some((f) => f.id === FAMILY.CORE && f.version > 1)));
    // Ohne IP Secure ginge es nur über die Adresse des Tunnels, und auf die ist kein Verlass
    if (told && !secured) return { state: 'plain', tunnels: [] };
    const hostIa = /^\d+\.\d+\.\d+$/.test(dev?.individualAddress ?? '') ? dev.individualAddress : null;
    const known = dev && secureAccess?.tunnels ? await secureAccess.tunnels({ key: `tunnel:${ip}:${port}`, serial: dev.serial ?? null, hostIa }) : [];
    return { state: secured ? 'secure' : 'unknown', tunnels: tunnelChoices(known, secured ? dev.tunnelling?.slots?.length ?? 0 : 0) };
  };
}
