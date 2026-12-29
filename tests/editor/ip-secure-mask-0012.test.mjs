// Run with: node --test tests/editor/ip-secure-mask-0012.test.mjs
// Simulated device only, in-process bus, invented keys and passwords.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createProducts } from '../../src/virtual/plant/products.mjs';
import { createDummy } from '../../src/virtual/device/device.mjs';
import { profileOf } from '../../src/virtual/device/profiles.mjs';
import { createDummyLine } from '../../src/virtual/bus/line.mjs';
import { parseMaster } from '../../src/editor/core/load-master.js';
import { planDeviceProgram } from '../../src/editor/core/program-plan.js';
import { ipSecureLayout } from '../../src/editor/core/ip-secure-steps.js';
import { createProgramService } from '../../src/editor/server/knxip/program.js';
import { buildProgramTargets } from '../../src/editor/server/knxip/program-target.js';
import { deactivateOnDevice } from '../../src/editor/server/knxip/secure-off.js';
import { initialValues } from '../../src/shared/core/logic.js';
import { ipSecureHash, EMPTY_PASSWORD_HASH } from '../../src/shared/core/device-security.js';

const master = parseMaster(`<KNX xmlns="http://knx.org/xml/project/23"><MasterData Version="1"><MaskVersions>
<MaskVersion Id="MV-0012" MaskVersion="18" Name="1.2" ManagementModel="Bcu1" MediumTypeRefId="MT-0"><HawkConfigurationData><Features /><Resources /><Procedures>
<Procedure ProcedureType="Load" ProcedureSubType="all" Access="remote local1 local2"><LdCtrlConnect />
<LdCtrlWriteMem Address="269" Size="1" Verify="true" InlineData="00" /><LdCtrlWriteMem Address="281" Size="230" Verify="true" /><LdCtrlWriteMem Address="269" Size="1" Verify="true" InlineData="FF" />
<LdCtrlRestart /></Procedure></Procedures></HawkConfigurationData></MaskVersion></MaskVersions></MasterData></KNX>`);
const products = createProducts({ manifest: fileURLToPath(new URL('../../src/virtual/products/manifest.json', import.meta.url)) });

const IA = 0x1105;
const SERIAL = [0x00, 0xfa, 0xaf, 0x1e, 0x00, 0x01];
const SERIAL_TEXT = '00FAAF1E0001';
const FDSK = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const TOOL_KEY = Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i);
const TIMING = { conMs: 200, ackMs: 300, replyMs: 300, restartMs: 50 };
const NO_TABLES = { active: false, issues: [], groupKeys: { count: 0 }, individualAddresses: { count: 0 }, goFlags: { count: 0 } };
const hex = (b) => Buffer.from(b).toString('hex');
const hash = (kind, text) => Uint8Array.from(Buffer.from(ipSecureHash(kind, text), 'base64'));

// The interface's own tunnel, opened under its factory address. Writing the tunnel addresses moves it at once, without a restart:
// What the old tunnel sends from then on carries the new address, so the device takes it for a stranger. The old address gets a
// T_Disconnect or nothing at all, and only a newly opened tunnel answers under the new one.
// answers: Frames that still reach the old address after the move. Three are the confirmation, the T_ACK and the response to the write.
const FACTORY_TUNNEL = 0xfff1;
function ownTunnel(line, dev, { disconnects = true, moves = true, answers = 0, unasked = false, first = FACTORY_TUNNEL, interfaceIa = null, serial = null, cloud = false, comesBack = true, closesWhenSecured = false, onDrop = () => {} } = {}) {
  const opened = [];
  let link = null;
  let closedUntil = 0;
  const open = () => {
    const ia = (moves && dev.ipObject.additionalAddresses()[0]) || first;
    const tool = line.tool(ia);
    const moved = () => { const list = dev.ipObject.additionalAddresses(); return list.length > 0 && list[0] !== ia; };
    const lost = new Set();
    const listeners = new Set();
    let mover = null;
    const sender = () => {
      if (!moved()) return tool;
      if (!mover) { mover = line.tool(dev.ipObject.additionalAddresses()[0]); mover.listen((cemi) => { for (const fn of [...listeners]) fn(cemi); }); }
      return mover;
    };
    let told = false;
    opened.push(ia);
    const isSecured = () => dev.ipSecure?.toJSON().families[4] === 1;
    const plain = !isSecured();
    const drop = () => { link = null; closedUntil = comesBack ? Date.now() + 100 : Infinity; for (const fn of [...lost]) fn(Object.assign(new Error('closed'), { code: 'closed' })); };
    link = {
      ia, interfaceIa, maxApdu: 254, send: async (cemi) => {
        if (closesWhenSecured && plain && isSecured()) { if (link) { dev.transport.closeAll({ disconnect: false }); drop(); } throw Object.assign(new Error('closed'), { code: 'closed' }); }
        return sender().send(cemi);
      },
      ...((serial || cloud) && { endpoint: { key: 'sim', serial, ...(cloud && { cloud: true }) } }),
      listen: (fn, onError) => {
        if (onError) lost.add(onError);
        listeners.add(fn);
        let left = answers;
        const off = tool.listen((cemi) => {
          if (!moved() || left-- > 0) { fn(cemi); if (unasked && moved() && left === 0) hangUp(); return; }
          if (!disconnects || told) return;
          hangUp();
        });
        const hangUp = () => {
          if (told) return;
          setImmediate(() => {
            if (told) return;
            told = true;
            tool.send(Uint8Array.of(0x11, 0, 0xb0, 0x60, 0, 0, IA >> 8, IA & 0xff, 0, 0x81)); // the device has closed the connection on its side too
          });
          fn(Uint8Array.of(0x29, 0, 0xb0, 0x60, IA >> 8, IA & 0xff, ia >> 8, ia & 0xff, 0, 0x81));
        };
        return () => { off(); listeners.delete(fn); lost.delete(onError); };
      },
      dropTunnel: () => { onDrop(); drop(); },
    };
    return link;
  };
  return { opened, link: () => {
    if (Date.now() < closedUntil) throw Object.assign(new Error('closed'), { code: 'closed' });
    return link ?? open();
  } };
}

function setup({ secure = true, propertyExt = true, maxApdu = 55, reportsApdu = true, deviceMask = null, faults = {}, memoryExt = false, users = 5, timing = {}, timeFactor = 0.01, startIa = IA, maxTunnels = 8, changePlan = () => {}, refuseIndex0 = false, families = null, tables = {}, tunnel = null, telegramLog = null } = {}) {
  const product = products.get('af1e');
  const model = structuredClone(product.model());
  model.secure = secure;
  if (!propertyExt) delete model.options.SupportsExtendedPropertyServices;
  const base = profileOf(product.mask, { extObjects: true, extMemory: memoryExt, secure });
  const objects = base.objects.map((o) => ({ ...o, props: o.props.map((x) => (o.type === 11 && x.pid === 53 ? { ...x, max: maxTunnels } : x)) })).map((o) => (o.index === 0 && !reportsApdu ? { ...o, props: o.props.filter((x) => x.pid !== 56) } : o));
  const profile = { ...base, objects, ...(deviceMask === null ? {} : { mask: deviceMask }), ipServices: { core: 2, deviceManagement: 2, tunnelling: 2 } };
  const dev = createDummy(profile, {
    ia: startIa, serial: SERIAL, fdsk: FDSK, manufacturer: product.manufacturer, maxApdu, propertyExt: true, timeFactor, ...(secure ? { secure: { users, tunnelingUsers: 4, ...(families ? { families } : {}) } } : {}),
  });
  Object.assign(dev.faults, faults);
  if (refuseIndex0) {
    const { write } = dev.ipSecure;
    dev.ipSecure.write = (pid, start, count, data, options) => (pid === 97 && start > 0 && data.some((b, i) => i % 2 === 1 && b === 0) ? { ok: false } : write(pid, start, count, data, options));
  }
  const line = createDummyLine({ devices: [dev], ia: 0x11fa });
  line.maxApdu = 254;
  const own = tunnel ? ownTunnel(line, dev, tunnel) : null;
  const slots = [1, 2, 3, 4].map((n) => ({ index: n, address: 200 + n, tunneling: true, password: `invented-${n}` }));
  const layout = ipSecureLayout({ managementPassword: 'invented-management', tunnels: slots });
  const facts = { routing: false, deviceManagement: true, authCode: true, userCount: layout.users.length, tunnelling: true, tunnelUsers: layout.tunnelUsers };
  const secrets = { facts, backbone: null, authCode: hash('authenticationCode', 'invented-auth'), hashes: layout.users.map((x) => hash('managementPassword', x)) };
  let loaded = null;
  const x = { configLoaded: true };
  const access = {
    keys: () => ({ fdsk: FDSK, toolKey: TOOL_KEY, loaded, writing: TOOL_KEY }), sequence: 0,
    onSecure: (e) => { if (e.kind === 'loaded') loaded = TOOL_KEY; if (e.kind === 'factory') loaded = null; },
  };
  const plan = (kind = 'full') => planDeviceProgram({
    kind, model, master, values: initialValues(model), tree: [], loaded: kind === 'partial' ? { application: true, parameters: !x.configLoaded, groups: true, config: x.configLoaded } : {},
    device: { id: 'd1', address: '1.1.5', name: 'Test', serialNumber: '00FAAF1E0001', links: {}, coms: {}, secureCommissioning: secure, ipEnabled: true, ipConfig: { assign: 'Auto' }, tunnels: slots },
    secureState: secure ? { certificate: true, toolKeyLoaded: loaded !== null, ip: facts } : null,
  });
  async function program(kind = 'full', { ia = false, mode = 'serial', oldIa = null, deviceSerial = SERIAL_TEXT } = {}) {
    const target = { key: 'sim', kind: 'tunnel' };
    const bus = { status: () => ({ target }), targetFor: () => target, link: () => own?.link() ?? line, acquire: async () => ({ release() {} }) };
    const service = createProgramService({ bus, telegramLog, timing: { session: TIMING, run: { factor: 0.01 }, secureSyncMs: 500, secureSyncGapMs: 10, reconnect: { everyMs: 20 }, ...timing } });
    const p = plan(kind);
    changePlan(p);
    const secureSpec = { ...access, commissioning: p.expect.secure?.commissioning, ipSecure: () => secrets, proxyKeys: () => new Map(), tables: () => ({ ...NO_TABLES, ...tables }) };
    const item = ia ? { serial: mode === 'serial' ? SERIAL_TEXT : null, oldIa, ipConfig: { steps: p.steps.filter((s) => s.origin?.what === 'ipConfig' && s.op === 'WriteProp'), expect: p.expect, issues: [] } } : { plan: p, ...(secure ? { secure: secureSpec } : {}) };
    x.reports = [];
    const onDevice = ({ result, error, cancelled }) => { x.reports.push({ result, error, cancelled }); };
    const job = service.start({ kind: ia ? 'ia' : kind, mode: ia ? mode : 'button', onDevice, items: [{ id: 'd1', deviceSerial, address: '1.1.5', ia: IA, mask: p.mask, ...item }] });
    x.cancel = () => service.cancel(job.id);
    while (service.view(job).state === 'running') await new Promise((resolve) => { setTimeout(resolve, 10); });
    return service.view(job).items[0];
  }
  const deactivate = () => deactivateOnDevice({ link: line, ia: IA, mask: 0x0012, ipSecure: true, secure: access, timing: { ...TIMING, secureSyncMs: 500, secureSyncGapMs: 10 }, maxWay: 239 });
  return Object.assign(x, { dev, opened: own?.opened, program, deactivate, secrets, plan, ip: () => dev.ipSecure.toJSON(), dataSecure: () => { const { securityMode, toolKey } = dev.secureCore.exportState(); return { securityMode, toolKey: (toolKey ?? hex(FDSK)).toLowerCase() }; }, stop: () => line.stop() });
}
// What switching security off leaves behind: the key from the sticker as authentication code and one empty password.
function assertSwitchedOff(x) {
  const ip = x.ip();
  assert.equal(ip.authCode, hex(FDSK));
  assert.deepEqual(ip.hashes, [hex(EMPTY_PASSWORD_HASH)]);
  assert.deepEqual(ip.tunnelUsers, []);
  assert.ok(Object.values(ip.families).every((v) => v === 0), JSON.stringify(ip.families));
  assert.deepEqual(x.dataSecure(), { securityMode: false, toolKey: hex(FDSK) });
}
async function withDevice(options, fn) { const x = setup(options); try { await fn(x); } finally { x.stop(); } }

describe('IP Secure on mask 0012', { concurrency: true }, () => {
test('mask 0012 with extended property services: IP Secure is loaded completely', () => withDevice({}, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.equal(item.apdu.used, 55);
  const ip = x.ip();
  assert.equal(ip.authCode, hex(x.secrets.authCode));
  assert.deepEqual(ip.hashes, x.secrets.hashes.map(hex));
  assert.deepEqual(ip.tunnelUsers, x.secrets.facts.tunnelUsers);
  assert.deepEqual(ip.families, { 3: 1, 4: 1 });
  const again = await x.program();
  assert.equal(again.state, 'done', JSON.stringify(again.error));
}));

test('mask 0012: the IP object is addressed by its type, not searched by index', () => withDevice({ maxApdu: 210, faults: { noReplyWhen: (r) => r.apci === 0x3d5 && r.apdu[2] === 1 } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.equal(x.ip().authCode, hex(x.secrets.authCode));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1 });
}));

test('mask 0012: an application with extended memory services is loaded completely', () => withDevice({ memoryExt: true, changePlan: (p) => { p.expect.memoryExt = true; } }, async (x) => {
  let classic = 0;
  x.dev.faults.noReplyWhen = (r) => { if ([0x200, 0x280].includes(r.apci & 0x3c0)) classic += 1; return false; };
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1 });
  assert.equal(classic, 0);
}));

test('mask 0012: secure commissioning can be switched off again', () => withDevice({}, async (x) => {
  assert.equal((await x.program()).state, 'done');
  assert.deepEqual(x.dataSecure(), { securityMode: true, toolKey: hex(TOOL_KEY) });
  await x.deactivate();
  assertSwitchedOff(x);
}));

test('mask 0012: a device that refuses the last step can be set back by switching security off', () => withDevice({ families: [3] }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'error');
  assert.equal(item.error.code, 'functionFailed', JSON.stringify(item.error));
  assert.equal(item.error.params.pid, 94);
  assert.equal(x.ip().families[3], 1);
  await x.deactivate();
  assert.equal(x.ip().families[3], 0);
  assert.deepEqual(x.dataSecure(), { securityMode: false, toolKey: hex(FDSK) });
}));

test('mask 0012: a device with too few places for users can be set back by switching security off', () => withDevice({ users: 3 }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'error');
  assert.equal(item.error.params.pid, 93, JSON.stringify(item.error));
  await x.deactivate();
  assertSwitchedOff(x);
}));

test('mask 0012: another manufacturer is noticed only after the key is written, switching security off sets the device back', () => withDevice({ changePlan: (p) => {
  p.expect.manufacturer = 0x55; p.expect.manufacturerCompatible = []; p.expect.memoryReads = [{ name: 'DeviceManufacturerId', address: 0x104, length: 1 }];
} }, async (x) => {
  const item = await x.program();
  assert.equal(item.error?.code, 'manufacturerMismatch', JSON.stringify(item.error));
  assert.equal(x.dataSecure().toolKey, hex(TOOL_KEY));
  await x.deactivate();
  assertSwitchedOff(x);
}));

test('mask 0012 without extended property services stays unsupported', () => withDevice({ propertyExt: false }, (x) => {
  assert.throws(() => x.plan(), { code: 'secureMaskUnsupported' });
}));

const refused = (name, options, code) => test(`mask 0012: nothing is written ${name}`, () => withDevice(options, async (x) => {
  const factory = { ip: x.ip(), data: x.dataSecure() };
  const item = await x.program();
  assert.equal(item.state, 'error');
  assert.equal(item.error.code, code, JSON.stringify(item.error));
  assert.equal(item.error.wrote, false);
  assert.deepEqual({ ip: x.ip(), data: x.dataSecure() }, factory);
}));
const expects = (mask) => (p) => { p.mask = mask; p.expect.mask = mask; };
refused('if the device allows too short telegrams', { maxApdu: 33 }, 'secureApduTooSmall');
refused('if a key does not fit into one telegram', { maxApdu: 37 }, 'secureApduTooSmall');
refused('if the device does not report its telegram length', { reportsApdu: false }, 'apduUnknown');
refused('if the device has a mask with short telegrams', { deviceMask: 0x0013 }, 'secureApduTooSmall');
refused('if the plan is for mask 0011', { changePlan: expects(0x0011) }, 'unsupportedStep');
refused('if a group key is missing', { tables: { active: false, issues: [{ code: 'keyMissing', ga: 1 }] } }, 'secureTables');

const GROUP_KEY = Uint8Array.from({ length: 16 }, (_, i) => 0xc0 + i);
test('mask 0012: group keys are loaded', () => withDevice({ tables: { active: true, groupKeys: { count: 1, bytes: Uint8Array.from([0, 1, ...GROUP_KEY]) } } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.match(JSON.stringify(x.dev.secureCore.exportState()).toLowerCase(), new RegExp(hex(GROUP_KEY)));
}));

test('mask 0012: a load can be repeated if the answer to the tool key got lost', () => withDevice({ timeFactor: 1, timing: { secureSyncMs: 6000, secureSyncGapMs: 1000 } }, async (x) => {
  let lost = 0;
  x.dev.faults.noReplyWhen = (r) => r.apci === 0x1ce && r.apdu[2] === 17 && r.apdu[5] === 56 && ++lost === 1;
  assert.equal((await x.program()).state, 'error');
  assert.equal(x.dataSecure().toolKey, hex(TOOL_KEY));
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1 });
}));

test('mask 0012: a load works again after a factory reset at the device', () => withDevice({ timeFactor: 1, timing: { secureSyncMs: 6000, secureSyncGapMs: 1000 } }, async (x) => {
  assert.equal((await x.program()).state, 'done');
  x.dev.factoryNew();
  x.dev.ia = IA;
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1 });
}));

const usersFrom0 = [[2, 0], [3, 1], [4, 2], [5, 3]];
const usersFrom1 = [[2, 1], [3, 2], [4, 3], [5, 4]];
test('mask 0012: the tunnel table alone changes with a configuration load and changes back', () => withDevice({}, async (x) => {
  assert.equal((await x.program()).state, 'done');
  const before = x.ip();
  assert.deepEqual(before.tunnelUsers, usersFrom1);
  x.configLoaded = false;
  for (const users of [usersFrom0, usersFrom1]) {
    x.secrets.facts.tunnelUsers = users;
    const plan = x.plan('partial');
    assert.equal(plan.sub, 'cfg');
    assert.ok(plan.steps.every((s) => !/Mem/.test(s.op) && (s.ObjType ?? 11) === 11), JSON.stringify(plan.steps.map((s) => s.op)));
    const item = await x.program('partial');
    assert.equal(item.state, 'done', JSON.stringify(item.error));
    assert.deepEqual(x.ip(), { ...before, tunnelUsers: users });
  }
}));

test('mask 0012: a device that refuses tunnel index 0 keeps its table and can be loaded again', () => withDevice({ refuseIndex0: true }, async (x) => {
  assert.equal((await x.program()).state, 'done');
  const before = x.ip();
  x.configLoaded = false;
  x.secrets.facts.tunnelUsers = usersFrom0;
  const item = await x.program('partial');
  assert.equal(item.state, 'error');
  assert.equal(item.error.params.pid, 97, JSON.stringify(item.error));
  assert.deepEqual(x.ip(), before);
  x.secrets.facts.tunnelUsers = usersFrom1;
  assert.equal((await x.program('partial')).state, 'done');
  assert.deepEqual(x.ip(), before);
}));

for (const [name, tunnel] of [['disconnects', {}], ['falls silent', { disconnects: false }], ['disconnects only after its answer', { answers: 3 }], ['disconnects unasked', { answers: 3, unasked: true }]]) {
  test(`mask 0012: the first load is finished although the interface moves its own tunnel and ${name}`, () => withDevice({ tunnel }, async (x) => {
    const item = await x.program();
    assert.equal(item.state, 'done', JSON.stringify(item.error));
    assert.deepEqual(x.opened, [FACTORY_TUNNEL, 0x11c9]);
    assert.deepEqual(x.ip().families, { 3: 1, 4: 1 });
    assert.deepEqual(x.ip().tunnelUsers, x.secrets.facts.tunnelUsers);
    assert.equal((await x.program()).state, 'done');
    assert.deepEqual(x.opened, [FACTORY_TUNNEL, 0x11c9]);
  }));
}

test('mask 0012: an interface that closes the plain tunnel once security is on is restarted through a new one', () => withDevice({ tunnel: { answers: 3, closesWhenSecured: true } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.opened, [FACTORY_TUNNEL, 0x11c9, 0x11c9]);
  assert.equal(x.dev.restarts, 2); // as many as when the interface keeps the plain tunnel
}));

test('mask 0012: the telegram log names the step at which the connection ended, although the load goes on', () => {
  const notes = [];
  const action = { device() {}, note: (event, fields) => notes.push([event, fields]), result() {} };
  return withDevice({ tunnel: {}, telegramLog: { run: (_, fn) => fn(action) } }, async (x) => {
    assert.equal((await x.program()).state, 'done');
    const ended = notes.filter(([event]) => event === 'connection-ended').map(([, fields]) => fields);
    assert.equal(ended.length, 1);
    assert.equal(ended[0].code, 'connectionClosed');
    assert.ok(Number.isInteger(ended[0].index), JSON.stringify(ended[0]));
    assert.equal(typeof ended[0].op, 'string');
  });
});

test('mask 0012: a new tunnel without one of the written addresses is tried once and the first error stays', () => withDevice({ tunnel: { moves: false } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'error');
  assert.equal(item.error.code, 'connectionClosed');
  assert.notEqual(item.apdu.adapted, true);
  assert.deepEqual(x.opened, [FACTORY_TUNNEL, FACTORY_TUNNEL]);
}));

test('mask 0012: on a first load the tunnel is opened again even if the known address of the interface is outdated', () => withDevice({ tunnel: { interfaceIa: 0xffff } }, async (x) => {
  assert.equal((await x.program()).state, 'done');
  assert.deepEqual(x.opened, [FACTORY_TUNNEL, 0x11c9]);
}));

test('mask 0012: the tunnel of another interface stays open', () => withDevice({ tunnel: { first: 0x11f0, interfaceIa: 0x11aa } }, async (x) => {
  const item = await x.program();
  assert.equal(item.error?.code, 'connectionClosed');
  assert.notEqual(item.apdu.adapted, true);
  assert.deepEqual(x.opened, [0x11f0]);
}));

test('mask 0012: cancelling while the tunnel is opened again is not shown as an error', () => {
  const tunnel = { onDrop: () => tunnel.cancel() };
  return withDevice({ tunnel }, async (x) => {
    tunnel.cancel = () => x.cancel();
    assert.equal((await x.program()).state, 'cancelled');
    assert.equal(x.reports[0].cancelled, true);
    assert.equal(x.reports[0].result?.wrote, true); // What the first attempt did is not lost
  });
});

// An answer that never came and more addresses than the longest telegram confirmed so far: That alone would be a reason for shorter ones.
const manyAddresses = (p) => { const s = p.steps.find((x) => x.PropId === 53); s.Count = 40; s.InlineData += 'FFFF'.repeat(36); };
for (const [name, tunnel] of [['does not get one of the addresses', { moves: false }], ['cannot be opened', { comesBack: false }]]) {
  test(`mask 0012: nothing is loaded again with shorter telegrams if the new tunnel ${name}`, () => withDevice({ maxApdu: 254, maxTunnels: 40, tunnel, changePlan: manyAddresses, timing: { reconnect: { waitMs: 200, everyMs: 20 } } }, async (x) => {
    const item = await x.program();
    assert.equal(item.error?.code, 'connectionClosed');
    assert.notEqual(item.apdu.adapted, true);
  }));
}

test('mask 0012: a replaced device is still recognised by its address although the project knows the old serial number', () => withDevice({ tunnel: { first: 0x11f0, interfaceIa: IA, serial: SERIAL_TEXT } }, async (x) => {
  assert.equal((await x.program('full', { deviceSerial: '00FAAF1E0099' })).state, 'done');
  assert.deepEqual(x.opened, [0x11f0, 0x11c9]);
}));

test('mask 0012: if no new tunnel can be opened, the first error stays and nothing is tried on the dead one', () => withDevice({ tunnel: { comesBack: false }, timing: { reconnect: { waitMs: 200, everyMs: 20 } } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'error');
  assert.equal(item.error.code, 'connectionClosed');
  assert.notEqual(item.apdu.adapted, true);
  assert.deepEqual(x.opened, [FACTORY_TUNNEL]);
}));

for (const [name, tunnel, opened] of [
  ['the serial number identifies the interface although its known address is an older one', { first: 0x11f0, interfaceIa: 0x11aa, serial: SERIAL_TEXT }, [0x11f0, 0x11c9]],
  ['another serial number keeps the tunnel open even on a factory address', { serial: '00FAAF1E0099' }, [FACTORY_TUNNEL]],
  ['a cloud tunnel stays open', { cloud: true }, [FACTORY_TUNNEL]],
]) {
  test(`mask 0012: ${name}`, () => withDevice({ tunnel }, async (x) => {
    const item = await x.program();
    assert.equal(item.state, opened.length > 1 ? 'done' : 'error', JSON.stringify(item.error));
    assert.deepEqual(x.opened, opened);
  }));
}

// Three addresses fit into one telegram: The restart is then the first thing the device ignores, and it is never answered anyway.
const threeAddresses = (p) => { const s = p.steps.find((x) => x.PropId === 53); s.Count = 3; s.InlineData = s.InlineData.slice(0, 12); };
for (const [name, options] of [['a load', {}], ['programming the address', { ia: true }]]) for (const [when, changePlan] of [['between two telegrams', () => {}], ['right before the restart', threeAddresses]]) {
  test(`mask 0012 without security: ${name} really restarts an interface that moves its own tunnel ${when}`, () => withDevice({ secure: false, tunnel: { answers: 3 }, changePlan }, async (x) => {
    const item = await x.program('full', options);
    assert.equal(item.state, 'done', JSON.stringify(item.error));
    assert.deepEqual(x.opened, [FACTORY_TUNNEL, 0x11c9]);
    assert.equal(x.dev.restarts, 1);
  }));
}

test('mask 0012 without security: an interface that gets another address through its own tunnel is restarted', () => withDevice({ secure: false, startIa: 0x1106, tunnel: { answers: 3, first: 0x11f0, interfaceIa: 0x1106 }, changePlan: threeAddresses }, async (x) => {
  const item = await x.program('full', { ia: true, mode: 'overwrite', oldIa: 0x1106, deviceSerial: null });
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.opened, [0x11f0, 0x11c9]);
  assert.equal(x.dev.restarts, 1);
}));

test('mask 0012 without security: programming the address is not reported as done if the restart cannot reach the device', () => withDevice({ secure: false, tunnel: { answers: 3, comesBack: false }, changePlan: threeAddresses, timing: { reconnect: { waitMs: 200, everyMs: 20 } } }, async (x) => {
  const item = await x.program('full', { ia: true });
  assert.equal(item.state, 'error');
  assert.equal(item.error.addressSet, true);
  assert.equal(item.error.code, 'connectionClosed');
  assert.equal(x.dev.restarts, 0);
}));

for (const ia of [false, true]) {
  test(`mask 0012 without security: the restart is not lost if the tunnels only swap their addresses (${ia ? 'address' : 'load'})`, () => withDevice({ secure: false, tunnel: { answers: 3, first: 0x11ca, interfaceIa: IA }, changePlan: threeAddresses }, async (x) => {
    const item = await x.program('full', { ia });
    assert.equal(item.state, 'done', JSON.stringify(item.error));
    assert.deepEqual(x.opened, [0x11ca, 0x11c9]);
    assert.equal(x.dev.restarts, 1);
  }));
}

test('mask 0012 without security: a master reset is not lost either', () => withDevice({ secure: false, tunnel: { answers: 3 }, changePlan: (p) => { threeAddresses(p); Object.assign(p.steps.find((s) => s.op === 'Restart'), { op: 'MasterReset', EraseCode: 1, ChannelNumber: 0 }); } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.opened, [FACTORY_TUNNEL, 0x11c9]);
}));

test('the serial number from the project reaches every kind of job', async () => {
  const input = { id: 'd1', name: 'Test', address: '1.1.5', device: {}, serialNumber: SERIAL_TEXT };
  const [target] = await buildProgramTargets({ kind: 'restart', devices: ['d1'], projects: { programInputs: () => input }, project: 'p' });
  assert.equal(target.deviceSerial, SERIAL_TEXT);
});

test('mask 0012 without secure commissioning still uses 15 octets', () => withDevice({ secure: false }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.equal(item.apdu.used, 15);
}));
});
