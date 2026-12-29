// Run with: node --test tests/editor/ip-secure-tunnel-table-from-0.test.mjs
// Trial switch: "[Tunnel ab 0]" in the description writes the tunnel users counting from 0. Invented project, no bus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { createProjects } from '../../src/editor/server/store/projects.js';
import { createCatalog } from '../../src/editor/server/store/catalog.js';
import { changesProgram } from '../../src/editor/server/routes/projects-guard.js';
import { tunnelTableFrom0 } from '../../src/editor/core/ip-secure-steps.js';

const device = (orderNumber, description) => ({ product: { orderNumber }, description });

test('table from 0: only with the mark and only for the affected interfaces', () => {
  for (const d of [device('SCN-IP000.03', 'Keller [Tunnel ab 0]'), device('scn-ip100.03', '[tunnel ab 0]')]) assert.equal(tunnelTableFrom0(d), true, JSON.stringify(d));
  for (const d of [device('SCN-IP000.03', ''), device('SCN-IP000.03', 'Tunnel ab 0'), device('SCN-IP000.03'), device('SCN-IP000.031', '[Tunnel ab 0]'), device('OTHER', '[Tunnel ab 0]'), {}, undefined]) assert.equal(tunnelTableFrom0(d), false, JSON.stringify(d));
});

const all = { address: true, application: true, parameters: true, groups: true, config: true };
function projectWithInterface(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tunnel-table-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const projects = createProjects({ dataDir: dir, catalog: createCatalog({ dataDir: dir }) });
  const zip = new AdmZip('src/virtual/products/testdevice-0012-ipx-v12.knxprod');
  const hardware = zip.getEntry('M-00FA/Hardware.xml');
  zip.updateFile(hardware.entryName, Buffer.from(hardware.getData().toString('utf8').replace('OrderNumber="TD-0012-IPX"', 'OrderNumber="SCN-IP000.03"'), 'utf8'));
  const prj = projects.createProject({ name: 'Invented' }).id;
  const { entry } = projects.addToCatalog(prj, { buffer: zip.toBuffer(), fileName: 'test.knxprod' });
  const dev = projects.addDevice(prj, { pid: entry.id, appId: entry.apps?.[0]?.id ?? entry.appId, name: 'Interface', address: '1.1.5' }).id;
  return {
    projects, prj, dev,
    markLoaded: () => projects.setLoaded(prj, dev, { set: Object.keys(all) }),
    describe: (description) => projects.updateDevice(prj, dev, { description }),
    device: () => projects.getDevice(prj, dev),
    loaded: () => { const { loaded } = projects.getDevice(prj, dev); return Object.fromEntries(Object.keys(all).map((k) => [k, loaded?.[k] === true])); },
  };
}

test('table from 0: setting or removing the mark makes only the configuration due, other texts do not', (t) => {
  const x = projectWithInterface(t);
  const loadedAfter = (description) => { x.markLoaded(); x.describe(description); return x.loaded(); };
  assert.deepEqual(loadedAfter('Cellar'), all);
  assert.deepEqual(loadedAfter('Cellar [Tunnel ab 0]'), { ...all, config: false });
  assert.deepEqual(loadedAfter('Basement [Tunnel ab 0]'), all);
  assert.deepEqual(loadedAfter('Basement'), { ...all, config: false });
});

test('table from 0: undo after loading makes the configuration due again', (t) => {
  const x = projectWithInterface(t);
  const { projects, prj, dev } = x;
  projects.acquireEdit(prj, 'win-1');
  const change = (description) => {
    const res = Object.assign(new EventEmitter(), { statusCode: 200, headersSent: false, setHeader() {}, writeHead() { return this; }, json() { return this; } });
    projects.historyScope({ prj, win: 'win-1', op: description, method: 'PATCH', sub: `/devices/${dev}` }, res, () => x.describe(description));
    res.writeHead(200);
  };
  const undo = () => { const H = projects.historyState(prj); projects.historyUndo(prj, 'win-1', H.steps[H.cursor].id, {}); };
  x.markLoaded();
  change('Cellar');
  change('Cellar [Tunnel ab 0]');
  x.markLoaded();
  undo();
  assert.equal(x.device().description, 'Cellar');
  assert.deepEqual(x.loaded(), { ...all, config: false });
  x.markLoaded();
  undo();
  assert.deepEqual(x.loaded(), all);
});

test('table from 0: the mark is locked while the device is being programmed, other texts are not', () => {
  const before = () => 'Cellar';
  assert.equal(changesProgram({ description: 'Cellar [Tunnel ab 0]' }, before), true);
  assert.equal(changesProgram({ description: '' }, () => '[Tunnel ab 0]'), true);
  assert.equal(changesProgram({ description: 'Basement' }, before), false);
  assert.equal(changesProgram({ comment: 'x' }, before), false);
  assert.equal(changesProgram({ address: '1.1.6' }, before), true);
});
