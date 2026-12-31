// Innerhalb einer gesicherten Verbindung zählt nur, was verschlüsselt ankommt. Offene Telegramme und Trennungen verwirft die App.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as warte } from 'node:timers/promises';
import { createConnectionStore } from '../../src/shared/server/knxip/connections.js';
import { createBusHub } from '../../src/editor/server/knxip/bus-hub.js';
import { openTunnelLink } from '../../src/devices/filetransfer/tunnel-link.mjs';
import { createSecureSessions } from '../../src/virtual/knxip/secure-session.mjs';
import { SECURE_SERVICE, passwordHash, deviceAuthenticationCode } from '../../src/shared/server/knx-secure/ip-secure-wire.js';
import { TUNNEL_SERVICE as S, buildTunnelingRequest } from '../../src/shared/core/knxip-tunnel.js';

const KANAL = 7;
const telegramm = (wert) => Uint8Array.from([0x29, 0x00, 0xbc, 0xe0, 0x11, 0x05, 0x08, 0x01, 0x01, 0x00, 0x80 | wert]);
const frame = (service, body) => Uint8Array.from([0x06, 0x10, service >> 8, service & 0xff, 0, 6 + body.length, ...body]);

/** Nachgebaute Schnittstelle, die offen (`offen`) oder verschlüsselt (`geheim`) senden kann. */
async function schnittstelle(t) {
  let sitzung = null;
  let leitung = null;
  const server = net.createServer((sock) => {
    leitung = sock;
    sock.on('error', () => {});
    const sessions = createSecureSessions({
      serial: Uint8Array.from([0, 1, 2, 3, 4, 5]), write: (conn, f) => conn.write(Buffer.from(f)),
      config: () => ({ deviceAuthCode: () => deviceAuthenticationCode('code'), passwordHash: () => passwordHash('pw') }),
    });
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 6 && buf.length >= buf.readUInt16BE(4)) {
        const f = Uint8Array.from(buf.subarray(0, buf.readUInt16BE(4)));
        buf = buf.subarray(f.length);
        if (((f[2] << 8) | f[3]) === SECURE_SERVICE.SESSION_REQUEST) { sessions.request(f, sock); continue; }
        const { session, inner } = sessions.open(f, sock);
        if (!inner) continue;
        const { forward } = sessions.handle(session, inner);
        if (!forward) continue;
        const service = (inner[2] << 8) | inner[3];
        sitzung = { senden: (g) => sessions.send(session, g) };
        if (service === S.CONNECT_REQUEST) sitzung.senden(frame(S.CONNECT_RESPONSE, [KANAL, 0, 8, 2, 0, 0, 0, 0, 0, 0, 4, 4, 0x11, 21]));
        else if (service === S.DISCONNECT_REQUEST) sitzung.senden(frame(S.DISCONNECT_RESPONSE, [KANAL, 0]));
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address();
  let nr = 0;
  return {
    port, ziel: { key: `tunnel:127.0.0.1:${port}`, kind: 'tunnel', ip: '127.0.0.1', port, secured: true, occupancy: null },
    async offen(wert) { leitung.write(Buffer.from(buildTunnelingRequest(KANAL, nr++, telegramm(wert)))); await warte(50); },
    async geheim(wert) { sitzung.senden(buildTunnelingRequest(KANAL, nr++, telegramm(wert))); await warte(50); },
    weiter() { nr = 0; }, // Verworfenes zählt für die Folgenummer nicht
    async roh(f) { leitung.write(Buffer.from(f)); await warte(50); },
  };
}
const zugang = async () => ({ user: 3, password: 'pw', authCode: 'code' });

const wege = {
  Editor: async (t, s, empfangen, enden) => {
    const hub = createBusHub({ timing: { settleMs: 0, disconnectMs: 300 }, secureAccess: zugang });
    const h = hub.attach(s.ziel, { onFrame: (cemi) => empfangen.push(cemi.at(-1) & 1), onLoss: (code) => enden.push(code) });
    t.after(async () => { h.release(); await hub.settled(); });
    await h.ready;
  },
  Gerätemanager: async (t, s, empfangen, enden) => {
    const { link, close } = await openTunnelLink({ target: s.ziel, secureAccess: { resolve: zugang } });
    t.after(close);
    link.listen((cemi) => empfangen.push(cemi.at(-1) & 1), (e) => enden.push(e.code));
  },
};

for (const [name, verbinde] of Object.entries(wege)) test(`${name}: Offenes wird verworfen, die Verbindung lebt weiter`, async (t) => {
  const s = await schnittstelle(t);
  const empfangen = [];
  const enden = [];
  await verbinde(t, s, empfangen, enden);
  await s.offen(0);
  await s.roh(frame(S.DISCONNECT_REQUEST, [KANAL, 0, 8, 2, 0, 0, 0, 0, 0, 0]));
  assert.deepEqual([empfangen, enden], [[], []]);
  s.weiter();
  await s.geheim(1);
  assert.deepEqual([empfangen, enden], [[1], []]);
});

test('Ein früher gespeichertes Häkchen „plain“ stört nicht und fällt beim Speichern weg', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offen-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const file = path.join(dataDir, 'connections.json');
  const alt = { id: 'a1', name: 'Alt', ip: '192.0.2.1', port: 3671, nat: false, protocol: 'auto', plain: true };
  fs.writeFileSync(file, JSON.stringify({ version: 1, connections: [alt] }));
  const store = createConnectionStore({ file, bak: `${file}.bak`, dataDir });
  const { plain, ...ohne } = alt;
  assert.deepEqual(store.list(), [ohne]);
  store.update('a1', { ...ohne, name: 'Neu' });
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /plain/);
});
