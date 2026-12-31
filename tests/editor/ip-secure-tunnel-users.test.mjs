// Run with: node --test tests/editor/ip-secure-tunnel-users.test.mjs
// PID_TUNNELLING_USERS (97) holds pairs [user, index]. The index counts from 1: KNX 3/8/9, 2.3.1.8.3, as cited in
// tmbo/bussard (crates/bussard-mgmt/src/ip_secure.rs), a capture of ETS there and Calimero agree. Some interfaces hand
// every user the next tunnel instead. For them there is a trial switch per device (tunnelTableFrom0), off by default.
// Invented project and passwords only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSecurity } from '../../src/editor/server/store/projects/security.js';
import { ipSecureSteps } from '../../src/editor/core/ip-secure-steps.js';

function factsOf(extra = {}) {
  const tunnels = [1, 2, 3, 4].map((n) => ({ address: 200 + n, bus: `bus-${n}`, busType: 'Tunneling', hasPassword: true }));
  const device = { id: 'd1', pid: 'p1', appId: 'a1', address: '1.1.5', secureCommissioning: true, ipConfig: {}, ets: { id: 'e1' }, tunnels, ...extra };
  const project = { id: 'x', devices: [device] };
  const security = createSecurity({
    retiredAccess: new Map(), readIndexShared: () => [{ id: 'p1', apps: [{ id: 'a1', secure: true }] }],
    readProject: () => project, readProjectShared: () => project,
    rawTree: () => ({ name: 'KNX', attrs: {}, children: [] }),
    rawInfo: () => ({ devices: new Map([['e1', { ipSecurity: { managementPassword: 'invented-management', authenticationCode: 'invented-code' } }]]) }),
    rawExtras: () => new Map([['e1', { busInterfaces: tunnels.map((t) => ({ refId: t.bus, password: `invented-${t.bus}` })) }]]),
  });
  return security.ipSecureFacts('x', project, device);
}
const written = (facts) => ipSecureSteps(facts).filter((s) => s.PropId === 97).map((s) => [s.StartElement, s.InlineData]);

test('tunnel users: the tunnel index is written counting from 1', () => {
  const facts = factsOf();
  assert.deepEqual(facts.tunnelUsers, [[2, 1], [3, 2], [4, 3], [5, 4]]);
  assert.deepEqual(written(facts), [[0, '0004'], [1, '0201030204030504']]);
});

test('tunnel users: the trial switch counts from 0 and changes nothing else', () => {
  const product = { orderNumber: 'SCN-IP000.03' };
  const { tunnelUsers, ...rest } = factsOf({ product, description: '[Tunnel ab 0]' });
  const { tunnelUsers: usual, ...usualRest } = factsOf({ product });
  assert.deepEqual(usual, [[2, 1], [3, 2], [4, 3], [5, 4]]);
  assert.deepEqual(tunnelUsers, [[2, 0], [3, 1], [4, 2], [5, 3]]);
  assert.deepEqual(rest, usualRest);
  assert.deepEqual(written({ ...rest, tunnelUsers }), [[0, '0004'], [1, '0200030104020503']]);
});
