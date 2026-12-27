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
import { stepsUnsupported } from '../../src/editor/core/load-run.js';
import { createProgramService } from '../../src/editor/server/knxip/program.js';
import { deactivateOnDevice } from '../../src/editor/server/knxip/secure-off.js';
import { initialValues } from '../../src/shared/core/logic.js';
import { ipSecureHash } from '../../src/shared/core/device-security.js';

const master = parseMaster(`<KNX xmlns="http://knx.org/xml/project/23"><MasterData Version="1"><MaskVersions>
<MaskVersion Id="MV-0012" MaskVersion="18" Name="1.2" ManagementModel="Bcu1" MediumTypeRefId="MT-0"><HawkConfigurationData><Features /><Resources /><Procedures>
<Procedure ProcedureType="Load" ProcedureSubType="all" Access="remote local1 local2"><LdCtrlConnect />
<LdCtrlWriteMem Address="269" Size="1" Verify="true" InlineData="00" /><LdCtrlWriteMem Address="281" Size="230" Verify="true" /><LdCtrlWriteMem Address="269" Size="1" Verify="true" InlineData="FF" />
<LdCtrlRestart /></Procedure></Procedures></HawkConfigurationData></MaskVersion></MaskVersions></MasterData></KNX>`);
const products = createProducts({ manifest: fileURLToPath(new URL('../../src/virtual/products/manifest.json', import.meta.url)) });

const IA = 0x1105;
const SERIAL = [0x00, 0xfa, 0xaf, 0x1e, 0x00, 0x01];
const FDSK = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const TOOL_KEY = Uint8Array.from({ length: 16 }, (_, i) => 0xa0 + i);
const TIMING = { conMs: 200, ackMs: 300, replyMs: 300, restartMs: 50 };
const hex = (b) => Buffer.from(b).toString('hex');
const hash = (kind, text) => Uint8Array.from(Buffer.from(ipSecureHash(kind, text), 'base64'));

function setup({ secure = true, propertyExt = true, maxApdu = 55, reportsApdu = true, tunnelling = true, deviceMask = null, faults = {}, ipFacts = true, memoryExt = false, users = 5, tunnelingUsers = 4, timing = {}, timeFactor = 0.01, changePlan = () => {}, tables = { issues: [] } } = {}) {
  const product = products.get('af1e');
  const model = structuredClone(product.model());
  model.secure = secure;
  if (!propertyExt) delete model.options.SupportsExtendedPropertyServices;
  const base = profileOf(product.mask, { extObjects: true });
  const objects = base.objects.map((o) => (o.index === 0 && !reportsApdu ? { ...o, props: o.props.filter((x) => x.pid !== 56) } : o));
  const profile = { ...base, objects, features: { ...base.features, memoryExtended: memoryExt }, ...(deviceMask === null ? {} : { mask: deviceMask }), ...(tunnelling ? { ipServices: { core: 2, deviceManagement: 2, tunnelling: 2 } } : {}) };
  const dev = createDummy(profile, {
    ia: IA, serial: SERIAL, fdsk: FDSK, manufacturer: product.manufacturer, maxApdu, propertyExt: true, timeFactor, ...(secure ? { secure: { users, tunnelingUsers } } : {}),
  });
  Object.assign(dev.faults, faults);
  const line = createDummyLine({ devices: [dev], ia: 0x11fa });
  line.maxApdu = 254;
  const slots = [1, 2, 3, 4].map((n) => ({ index: n, address: 200 + n, tunneling: true, password: `invented-${n}` }));
  const layout = ipSecureLayout({ managementPassword: 'invented-management', tunnels: slots });
  const facts = { routing: false, deviceManagement: true, authCode: true, userCount: layout.users.length, tunnelling: true, tunnelUsers: layout.tunnelUsers };
  const secrets = { facts, backbone: null, authCode: hash('authenticationCode', 'invented-auth'), hashes: layout.users.map((x) => hash('managementPassword', x)) };
  let loaded = null;
  const access = {
    keys: () => ({ fdsk: FDSK, toolKey: TOOL_KEY, loaded, writing: TOOL_KEY }), sequence: 0,
    onSecure: (e) => { if (e.kind === 'loaded') loaded = TOOL_KEY; if (e.kind === 'factory') loaded = null; },
  };
  const plan = (kind = 'full') => planDeviceProgram({
    kind, model, master, values: initialValues(model), tree: [], loaded: kind === 'partial' ? { application: true, parameters: false, groups: true, config: true } : {},
    device: { id: 'd1', address: '1.1.5', name: 'Test', serialNumber: '00FAAF1E0001', links: {}, coms: {}, secureCommissioning: secure, ipEnabled: true, ipConfig: { assign: 'Auto' }, tunnels: slots },
    secureState: secure ? { certificate: true, toolKeyLoaded: loaded !== null, ip: ipFacts ? facts : null } : null,
  });
  async function program(kind = 'full') {
    const target = { key: 'sim', kind: 'tunnel' };
    const bus = { status: () => ({ target }), targetFor: () => target, link: () => line, acquire: async () => ({ release() {} }) };
    const service = createProgramService({ bus, timing: { session: TIMING, run: { factor: 0.01 }, secureSyncMs: 500, secureSyncGapMs: 10, ...timing } });
    const p = plan(kind);
    changePlan(p);
    const secureSpec = { ...access, commissioning: p.expect.secure?.commissioning, ipSecure: () => secrets, proxyKeys: () => new Map(), tables: () => tables };
    const job = service.start({ kind, items: [{ id: 'd1', address: '1.1.5', ia: IA, mask: p.mask, plan: p, ...(secure ? { secure: secureSpec } : {}) }] });
    while (service.view(job).state === 'running') await new Promise((resolve) => { setTimeout(resolve, 10); });
    return service.view(job).items[0];
  }
  const deactivate = () => deactivateOnDevice({ link: line, ia: IA, mask: 0x0012, secure: access, timing: { ...TIMING, secureSyncMs: 500, secureSyncGapMs: 10 }, maxWay: 239 });
  return { dev, program, deactivate, secrets, plan, ip: () => dev.ipSecure.toJSON(), dataSecure: () => { const { securityMode, toolKey } = dev.secureCore.exportState(); return { securityMode, toolKey: (toolKey ?? hex(FDSK)).toLowerCase() }; }, stop: () => line.stop() };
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
  assert.deepEqual(ip.families, { 3: 1, 4: 1, 5: 0 });
  const again = await x.program();
  assert.equal(again.state, 'done', JSON.stringify(again.error));
}));

test('mask 0012: the IP object is addressed by its type, not searched by index', () => withDevice({ maxApdu: 210, faults: { noReplyWhen: (r) => r.apci === 0x3d5 && r.apdu[2] === 1 } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.equal(x.ip().authCode, hex(x.secrets.authCode));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1, 5: 0 });
}));

test('mask 0012: an application with extended memory services is loaded completely', () => withDevice({ memoryExt: true, changePlan: (p) => { p.expect.memoryExt = true; } }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1, 5: 0 });
}));

test('mask 0012: secure commissioning can be switched off again', () => withDevice({}, async (x) => {
  const factory = { ip: x.ip(), data: x.dataSecure() };
  assert.equal((await x.program()).state, 'done');
  assert.notDeepEqual(x.ip(), factory.ip);
  assert.equal(factory.data.securityMode, false);
  assert.deepEqual(x.dataSecure(), { securityMode: true, toolKey: hex(TOOL_KEY) });
  await x.deactivate();
  assert.deepEqual({ ip: x.ip(), data: x.dataSecure() }, factory);
}));

test('mask 0012: a device that refuses the last step can be set back by switching security off', () => withDevice({ tunnelling: false }, async (x) => {
  const factory = x.ip();
  const item = await x.program();
  assert.equal(item.state, 'error');
  assert.equal(item.error.code, 'functionFailed');
  assert.equal(item.error.params.pid, 94);
  assert.equal(x.ip().families[3], 1);
  assert.equal(x.ip().families[4] ?? 0, 0);
  await x.deactivate();
  assert.deepEqual(x.ip(), factory);
}));

test('mask 0012 without extended property services stays unsupported', () => withDevice({ propertyExt: false }, async (x) => {
  const factory = x.ip();
  const item = await x.program();
  assert.equal(item.error.code, 'unsupportedStep');
  assert.equal(item.error.params.reason, 'family');
  assert.equal(item.error.wrote, false);
  assert.deepEqual(x.ip(), factory);
}));

const refused = (name, options, code) => test(`mask 0012: nothing is written ${name}`, () => withDevice(options, async (x) => {
  const factory = { ip: x.ip(), data: x.dataSecure() };
  const item = await x.program();
  assert.equal(item.state, 'error');
  assert.equal(item.error.code, code, JSON.stringify(item.error));
  assert.equal(item.error.wrote, false);
  assert.deepEqual({ ip: x.ip(), data: x.dataSecure() }, factory);
}));
const fillImage = (p) => {
  for (const table of [p.tables.address, p.tables.association]) table.max = table.count;
  p.runValues = { ...p.runValues, patches: [...(p.runValues.patches ?? []), { address: 0x190, bytes: new Uint8Array(80).fill(0x55) }] };
};
const expects = (mask) => (p) => { p.mask = mask; p.expect.mask = mask; };
refused('if the device allows too short telegrams', { maxApdu: 33 }, 'secureApduTooSmall');
refused('if a key does not fit into one telegram', { maxApdu: 37 }, 'secureApduTooSmall');
refused('if the device does not report its telegram length', { reportsApdu: false }, 'apduUnknown');
refused('if the IP object does not answer', { faults: { noReplyWhen: (r) => r.apci === 0x1cc && r.apdu[2] === 11 && r.apdu[5] === 1 } }, 'connectionClosed');
refused('if the device lacks the extended memory services of the application', { changePlan: (p) => { p.expect.memoryExt = true; } }, 'connectionClosed');
refused('if the device has too few places for users', { users: 3 }, 'resourceNotFound');
refused('if the device has too few places for tunnel users', { tunnelingUsers: 2 }, 'resourceNotFound');
refused('if the device has another mask', { deviceMask: 0x0013 }, 'maskMismatch');
refused('if the plan is for mask 0011', { changePlan: expects(0x0011) }, 'unsupportedStep');
refused('if the device is from another manufacturer', { changePlan: (p) => {
  p.expect.manufacturer = 0x55; p.expect.manufacturerCompatible = []; p.expect.memoryReads = [{ name: 'DeviceManufacturerId', address: 0x104, length: 1 }];
} }, 'manufacturerMismatch');
refused('if group keys would be needed', { tables: { active: true, issues: [] } }, 'secureTables');
refused('if a group key is missing', { tables: { active: false, issues: [{ code: 'keyMissing', ga: 1 }] } }, 'secureTables');
refused('if the plan has no IP Secure steps', { ipFacts: false }, 'secureApduTooSmall');

test('only the IP Secure step of a secure plan for mask 0012 is allowed', () => withDevice({}, (x) => {
  const { steps, expect } = x.plan();
  const step = steps.find((s) => s.op === 'InvokeFunctionProp');
  assert.equal(stepsUnsupported([step], 0x0012, expect), null);
  assert.ok(stepsUnsupported([step], 0x0012, { ...expect, secure: undefined }));
  assert.ok(stepsUnsupported([step], 0x0012, { ...expect, propertyExt: false }));
  assert.ok(stepsUnsupported([step], 0x0013, expect));
  assert.ok(stepsUnsupported([{ ...step, origin: undefined }], 0x0012, expect));
}));

test('mask 0012: a load can be repeated if the answer to the tool key got lost', () => withDevice({ timeFactor: 1, timing: { secureSyncMs: 6000, secureSyncGapMs: 1000 } }, async (x) => {
  let lost = 0;
  x.dev.faults.noReplyWhen = (r) => r.apci === 0x1ce && r.apdu[2] === 17 && r.apdu[5] === 56 && ++lost === 1;
  assert.equal((await x.program()).state, 'error');
  assert.equal(x.dataSecure().toolKey, hex(TOOL_KEY));
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1, 5: 0 });
}));

test('mask 0012: a load works again after a factory reset at the device', () => withDevice({ timeFactor: 1, timing: { secureSyncMs: 6000, secureSyncGapMs: 1000 } }, async (x) => {
  assert.equal((await x.program()).state, 'done');
  x.dev.factoryNew();
  x.dev.ia = IA;
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.deepEqual(x.ip().families, { 3: 1, 4: 1, 5: 0 });
}));

test('mask 0012: a second load is refused before writing if a key no longer fits', () => withDevice({}, async (x) => {
  assert.equal((await x.program()).state, 'done');
  const loaded = x.ip();
  x.dev.setMaxApdu(37);
  const item = await x.program();
  assert.equal(item.error?.code, 'secureApduTooSmall', JSON.stringify(item.error));
  assert.equal(item.error.wrote, false);
  assert.deepEqual(x.ip(), loaded);
}));

test('mask 0012: classic memory services stay at 12 octets', () => withDevice({ changePlan: fillImage }, async (x) => {
  const sizes = new Set();
  x.dev.faults.noReplyWhen = (r) => {
    const service = r.apci & 0x3c0;
    if (service === 0x200 || service === 0x280) sizes.add(r.apci & 0x3f);
    return false;
  };
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.ok(sizes.size > 0);
  assert.equal(Math.max(...sizes), 12);
}));

test('mask 0012: a partial load without IP Secure steps is refused before writing', () => withDevice({}, async (x) => {
  assert.equal((await x.program()).state, 'done');
  const item = await x.program('partial');
  assert.equal(item.error?.code, 'secureApduTooSmall', JSON.stringify([item.sub, item.fallback, item.error]));
  assert.equal(item.error.wrote, false);
}));

test('mask 0012 without secure commissioning still uses 15 octets', () => withDevice({ secure: false }, async (x) => {
  const item = await x.program();
  assert.equal(item.state, 'done', JSON.stringify(item.error));
  assert.equal(item.apdu.used, 15);
}));
});
