// Manche Schnittstelle schickt die Telegramme eines gesicherten Tunnels unverschlüsselt. Die App muss sie annehmen, aber nur bis zum ersten verschlüsselten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { setTimeout as warte } from 'node:timers/promises';
import { createBusHub } from '../../src/editor/server/knxip/bus-hub.js';
import { createSecureSessions } from '../../src/virtual/knxip/secure-session.mjs';
import { SECURE_SERVICE, passwordHash, deviceAuthenticationCode } from '../../src/shared/server/knx-secure/ip-secure-wire.js';
import { TUNNEL_SERVICE as S, buildTunnelingRequest } from '../../src/shared/core/knxip-tunnel.js';

const KANAL = 7;
const telegramm = (wert) => Uint8Array.from([0x29, 0x00, 0xbc, 0xe0, 0x11, 0x05, 0x08, 0x01, 0x01, 0x00, 0x80 | wert]);
const frame = (service, body) => Uint8Array.from([0x06, 0x10, service >> 8, service & 0xff, 0, 6 + body.length, ...body]);

/** Verbindet die App mit einer nachgebauten Schnittstelle, die offen (`offen`) oder verschlüsselt (`geheim`) senden kann. */
async function verbinde(t) {
  let sitzung = null;
  let leitung = null;
  const dienste = [];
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
        if (!inner || !sessions.handle(session, inner).forward) continue;
        const service = (inner[2] << 8) | inner[3];
        dienste.push(service);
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
  const protokoll = [];
  const telegramLog = { enabled: () => true, conn: (ereignis) => protokoll.push(ereignis), frame() {} };
  const hub = createBusHub({ telegramLog, timing: { settleMs: 0, disconnectMs: 300 }, secureAccess: async () => ({ user: 3, password: 'pw', authCode: 'code' }) });
  const empfangen = [];
  const h = hub.attach({ key: `tunnel:127.0.0.1:${port}`, kind: 'tunnel', ip: '127.0.0.1', port, secured: true, occupancy: null }, { onFrame: (cemi) => empfangen.push(cemi.at(-1) & 1) });
  await h.ready;
  let nr = 0;
  return {
    empfangen, dienste, protokoll,
    async offen(wert, kanal = KANAL) { leitung.write(Buffer.from(buildTunnelingRequest(kanal, nr++, telegramm(wert)))); await warte(50); },
    async geheim(wert) { sitzung.senden(buildTunnelingRequest(KANAL, nr++, telegramm(wert))); await warte(50); },
    async roh(f) { leitung.write(Buffer.from(f)); await warte(50); },
    async ende() { h.release(); await hub.settled(); },
  };
}

test('nimmt unverschlüsselte Telegramme an, solange kein verschlüsseltes kam', async (t) => {
  const v = await verbinde(t);
  await v.offen(1);
  await v.offen(0);
  assert.deepEqual(v.empfangen, [1, 0]);
  await v.geheim(1);
  await v.offen(0);
  assert.deepEqual(v.empfangen, [1, 0, 1], 'nach dem ersten verschlüsselten zählt kein offenes mehr');
  assert.equal(v.protokoll.filter((x) => x === 'unencrypted').length, 1);
  await v.ende();
});

test('nimmt offen nur Telegramme des eigenen Kanals an', async (t) => {
  const v = await verbinde(t);
  await v.offen(1, KANAL + 1);
  assert.deepEqual(v.empfangen, []);
  await v.ende();
});

test('andere offene Dienste bleiben gesperrt', async (t) => {
  const v = await verbinde(t);
  await v.roh(frame(S.TUNNELING_FEATURE_INFO, [4, KANAL, 0, 0, 1, 0]));
  await v.roh(frame(SECURE_SERVICE.SESSION_STATUS, [5, 0]));
  await v.offen(1);
  assert.deepEqual(v.empfangen, [1], 'die Sitzung lebt weiter');
  await v.ende();
  assert.equal(v.dienste.at(-1), S.DISCONNECT_REQUEST);
});

test('nimmt eine offene Trennung durch die Schnittstelle an und bestätigt sie', async (t) => {
  const v = await verbinde(t);
  await v.roh(frame(S.DISCONNECT_REQUEST, [KANAL, 0, 8, 2, 0, 0, 0, 0, 0, 0]));
  for (let i = 0; i < 100 && v.dienste.at(-1) !== S.DISCONNECT_RESPONSE; i++) await warte(20); // auf einem ausgelasteten Rechner reichen 50 ms nicht immer
  assert.equal(v.dienste.at(-1), S.DISCONNECT_RESPONSE);
  await v.ende();
});
