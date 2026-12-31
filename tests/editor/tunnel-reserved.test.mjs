// Run with: node --test tests/editor/tunnel-reserved.test.mjs
// A tunnel whose name says it is reserved must never be used by the app itself. Invented project and passwords only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { createSecurity } from '../../src/editor/server/store/projects/security.js';
import { createBusHub } from '../../src/editor/server/knxip/bus-hub.js';
import { createSecureSessions } from '../../src/virtual/knxip/secure-session.mjs';
import { SECURE_SERVICE, passwordHash, deviceAuthenticationCode } from '../../src/shared/server/knx-secure/ip-secure-wire.js';
import { TUNNEL_SERVICE as S } from '../../src/shared/core/knxip-tunnel.js';
import { createSecureAccess } from '../../src/shared/server/knxip/secure-access.js';
import { accessList, tryAccesses } from '../../src/shared/server/knx-secure/secure-attempts.js';
import { projectSecureAccess } from '../../src/devices/projects/project-secure-access.mjs';
import { tunnelReserved } from '../../src/shared/core/tunnels.js';

const SERIAL = '00FAAF1E0001';
const TG = { key: 'tunnel:192.0.2.1:3671', serial: SERIAL, hostIa: '1.1.5' };
const NAMES = ['Tunnel 1 - Home Assistant', 'Tunnel 2', undefined, 'Tunnel 4'];

function editorSecurity(t, names, passwordOf = (n) => `invented-${n}`, project = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tunnel-reserved-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tunnels = names.map((name, i) => ({ address: 201 + i, bus: `bus-${i + 1}`, busType: 'Tunneling', hasPassword: true, ...(name && { name }) }));
  const device = { id: 'd1', address: '1.1.5', serialNumber: SERIAL, secureCommissioning: true, ets: { id: 'e1' }, tunnels };
  Object.assign(project, { id: 'x', devices: [device] });
  return createSecurity({
    retiredAccess: new Map(), dirOf: () => dir, listProjects: () => [{ id: 'x', locked: false }], warmProducts: async () => {}, xmlProjectBare: () => project, readProjectShared: () => project,
    rawInfo: () => ({ devices: new Map([['e1', { ipSecurity: { managementPassword: 'invented-management', authenticationCode: 'invented-code' } }]]) }),
    rawExtras: () => new Map([['e1', { busInterfaces: tunnels.map((x, i) => ({ refId: x.bus, password: passwordOf(i + 1) })) }]]),
  });
}
function editorSource(...args) {
  const security = editorSecurity(...args);
  return (tg) => security.interfaceAccessOfAsync(tg.serial, { purpose: tg.purpose ?? null });
}
const busy = async () => { throw Object.assign(new Error('busy'), { code: 'status', detail: 'E_NO_MORE_CONNECTIONS' }); };
const slots = (free) => async () => ['1.1.201', '1.1.202', '1.1.203', '1.1.204'].map((address) => ({ address, free: free.includes(address) }));
const keyringWith = (...users) => ({ findInterface: () => { const [first, ...rest] = users.map((user) => ({ user, password: `kept-${user}`, authCode: null })); return { ...first, alternatives: rest }; } });
const usersOf = (access) => accessList(access).map((a) => a.user);

test('reserved: the name decides', () => {
  for (const name of ['Tunnel 1 - Home Assistant', 'reserviert', 'HomeAssistant', 'Home_Assistant', 'Reserved for logging']) assert.equal(tunnelReserved(name), true, name);
  for (const name of [undefined, '', 'Tunnel 1', 'Home', 'Assistant', 'Preserved']) assert.equal(tunnelReserved(name), false, String(name));
});

test('reserved: the app never opens this tunnel, even if it is the only free one', async (t) => {
  const access = await createSecureAccess({ projectSource: editorSource(t, NAMES) }).resolve(TG);
  assert.deepEqual(usersOf(access), [3, 4, 5]);
  const tried = [];
  const occupancy = async () => ['1.1.201', '1.1.202', '1.1.203', '1.1.204'].map((address, i) => ({ address, free: i === 0 }));
  await assert.rejects(tryAccesses(access, async (a) => { tried.push(a.user); throw Object.assign(new Error('busy'), { code: 'status', detail: 'E_NO_MORE_CONNECTIONS' }); }, { occupancy }));
  assert.deepEqual(tried.sort(), [3, 4, 5]);
});

test('reserved: also after security was switched off in the project but not yet in the device', async (t) => {
  const project = {};
  const security = editorSecurity(t, NAMES, undefined, project);
  const [device] = project.devices;
  device.secureLoaded = true;
  security.retireTunnelAccess('x', project, device);
  device.secureCommissioning = false;
  const retired = security.retiredTunnelAccess(SERIAL);
  assert.deepEqual(accessList(retired).map((a) => [a.user, a.reserved === true, a.loaded]), [[2, true, false], [3, false, false], [4, false, false], [5, false, false]]);
  assert.deepEqual(usersOf(await createSecureAccess({ legacySources: () => [() => retired] }).resolve(TG)), [3, 4, 5]);
});

test('reserved: the app does not ask for this login, but still for another free tunnel', async (t) => {
  const asked = [];
  const run = async (free) => {
    const access = await createSecureAccess({ projectSource: editorSource(t, NAMES.slice(0, 3)) }).resolve(TG);
    access.askMore = (info) => asked.push(info.free);
    return tryAccesses(access, busy, { occupancy: slots(free) }).catch((e) => e.params.noAccess);
  };
  assert.deepEqual(await run(['1.1.201']), []);
  assert.deepEqual(asked, []);
  assert.deepEqual(await run(['1.1.201', '1.1.204']), ['1.1.204']);
  assert.deepEqual(asked, [['1.1.204']]);
});

test('reserved: the way through the cloud leaves this tunnel alone too', (t) => {
  assert.deepEqual(usersOf(editorSecurity(t, NAMES).cloudTunnelAccess('x', SERIAL)), [3, 4, 5]);
  assert.equal(editorSecurity(t, ['reserviert']).cloudTunnelAccess('x', SERIAL), null);
});

test('reserved: the connection test leaves this tunnel alone too', async (t) => {
  const list = await createSecureAccess({ projectSource: editorSource(t, NAMES) }).candidates(TG);
  assert.deepEqual(list.map((a) => a.user), [3, 4, 5]);
});

test('reserved: a copy of the login in the keyring is not used either', async (t) => {
  const secure = createSecureAccess({ projectSource: editorSource(t, NAMES), keyring: keyringWith(2, 6) });
  assert.deepEqual(usersOf(await secure.resolve(TG)), [3, 4, 5, 6]);
  assert.deepEqual((await secure.candidates(TG)).map((a) => a.user), [3, 4, 5, 6]);
});

test('reserved: tunnels sharing the password of a reserved one are left alone, the management user does not step in', async (t) => {
  const access = await createSecureAccess({ projectSource: editorSource(t, NAMES, () => 'invented-same') }).resolve(TG);
  assert.equal(access, null);
});

test('reserved: it also counts if an earlier tunnel has the same password', async (t) => {
  const source = editorSource(t, ['Tunnel 1', 'reserviert', 'Tunnel 3'], (n) => (n < 3 ? 'invented-same' : 'invented-3'));
  assert.deepEqual(usersOf(await createSecureAccess({ projectSource: source }).resolve(TG)), [3]);
});

test('reserved: device management still works', async (t) => {
  const access = await createSecureAccess({ projectSource: editorSource(t, NAMES) }).resolve({ ...TG, purpose: 'management' });
  assert.deepEqual(usersOf(access), [1]);
});

test('without a reserved name all tunnels are used as before', async (t) => {
  const access = await createSecureAccess({ projectSource: editorSource(t, [undefined, 'Tunnel 2', undefined, undefined]) }).resolve(TG);
  assert.deepEqual(usersOf(access), [2, 3, 4, 5]);
});

test('reserved: the device manager reads the name from the project as well', async () => {
  const xml = `<KNX><Project><Installations><Installation><Topology><Area Address="1"><Line Address="1"><DeviceInstance Address="5" SerialNumber="${Buffer.from(SERIAL, 'hex').toString('base64')}">
<Security DeviceManagementPassword="invented-management" DeviceAuthenticationCode="invented-code" />
<AdditionalAddresses><Address Address="201" /><Address Address="202" /></AdditionalAddresses>
<BusInterfaces><BusInterface RefId="M_BI-1" Name="Home Assistant" Password="invented-1" /><BusInterface RefId="M_BI-2" Password="invented-2" /></BusInterfaces>
</DeviceInstance></Line></Area></Topology></Installation></Installations></Project></KNX>`;
  const project = projectSecureAccess(xml);
  const access = await createSecureAccess({ projectSource: (tg) => project.access(tg.serial, { purpose: tg.purpose ?? null }) }).resolve(TG);
  assert.deepEqual(usersOf(access), [3]);
  const same = projectSecureAccess(xml.replace('invented-2', 'invented-1'));
  assert.equal(accessList(await createSecureAccess({ projectSource: (tg) => same.access(tg.serial) }).resolve(TG)).length, 0);
});

// Interface that accepts every known login but hands out a tunnel only to user 1.
async function interfaceForUser1(t, passwords) {
  const asked = [];
  const frame = (service, body) => Uint8Array.from([0x06, 0x10, service >> 8, service & 0xff, 0, 6 + body.length, ...body]);
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    const sessions = createSecureSessions({
      serial: Uint8Array.from([0, 1, 2, 3, 4, 5]), write: (conn, f) => conn.write(Buffer.from(f)),
      config: () => ({ deviceAuthCode: () => deviceAuthenticationCode('invented-code'), passwordHash: (user) => (passwords[user] ? passwordHash(passwords[user]) : null) }),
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
        if (service === S.CONNECT_REQUEST) {
          asked.push(session.user);
          sessions.send(session, session.user === 1 ? frame(S.CONNECT_RESPONSE, [7, 0, 8, 2, 0, 0, 0, 0, 0, 0, 4, 4, 0x11, 201]) : frame(S.CONNECT_RESPONSE, [0, 0x22]));
        } else if (service === S.DISCONNECT_REQUEST) sessions.send(session, frame(S.DISCONNECT_RESPONSE, [7, 0]));
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return { asked, port: server.address().port };
}

test('way back: with every tunnel reserved the app asks and connects as the typed user 1', async (t) => {
  const passwords = { 1: 'invented-management', 2: 'invented-1', 3: 'invented-2' };
  const { asked, port } = await interfaceForUser1(t, passwords);
  let names = ['Tunnel 1', 'Tunnel 2'];
  const secure = createSecureAccess({ projectSource: (tg) => editorSource(t, names)(tg) });
  const target = { key: `tunnel:127.0.0.1:${port}`, kind: 'tunnel', ip: '127.0.0.1', port, serial: SERIAL, secured: true, occupancy: null };
  const connect = async () => {
    const hub = createBusHub({ timing: { settleMs: 0, disconnectMs: 300 }, secureAccess: (tg) => secure.resolve(tg) });
    const h = hub.attach(target, { onFrame() {} });
    try { await h.ready; return 'connected'; } catch (e) { return e.code; } finally { h.release(); await hub.settled(); }
  };
  assert.equal(await connect(), 'status');
  assert.equal(secure.ram.pending(), null, 'refused, but the app does not ask');
  names = ['reserviert', 'reserviert'];
  assert.equal(await connect(), 'secureNoAccess');
  assert.equal(secure.ram.pending()?.key, target.key, 'now it asks');
  secure.ram.set(target, { user: 1, password: passwords[1], authCode: 'invented-code' });
  asked.length = 0;
  assert.equal(await connect(), 'connected');
  assert.deepEqual(asked, [1]);
});
