// Run with: node --test tests/editor/secret-fields.test.mjs
// Passwords, codes and keys stay hidden until the eye of that one field is clicked. Invented values only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSecretText, SECRET_MASK } from '../../src/shared/ui/secret-field.js';
import { targetText } from '../../src/shared/ui/app-context-menu.js';
import { renderSettings } from '../../src/shared/ui/project-props.js';
import { createProjectDeviceProps } from '../../src/shared/ui/project-device-props.js';

// Just enough of a page for these fields: the runner has no browser
class FakeNode {
  constructor(tag, text = '') { this.tagName = tag.toUpperCase(); this.attrs = {}; this.kids = []; this.on = {}; this.own = text; this.style = { setProperty() {} }; this.dataset = {}; this.value = ''; this.className = ''; }
  get classList() {
    const all = () => new Set(this.className.split(' ').filter(Boolean));
    const save = (s) => { this.className = [...s].join(' '); };
    return { add: (...c) => save(new Set([...all(), ...c])), remove: (...c) => save(new Set([...all()].filter((x) => !c.includes(x)))), contains: (c) => all().has(c), toggle: (c, on) => { const s = all(); if (on) s.add(c); else s.delete(c); save(s); } };
  }
  setAttribute(k, v) { if (k === 'type') this.type = v; this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  set title(v) { this.attrs.title = String(v); }
  set id(v) { this.attrs.id = String(v); }
  get id() { return this.attrs.id ?? ''; }
  get title() { return this.attrs.title ?? ''; }
  append(...kids) { for (const k of kids) this.kids.push(typeof k === 'object' ? k : new FakeNode('#text', String(k))); }
  appendChild(k) { this.append(k); return k; }
  get firstChild() { return this.kids[0] ?? null; }
  get lastElementChild() { return this.kids.at(-1) ?? null; }
  get textContent() { return this.own + this.kids.map((k) => k.textContent).join(''); }
  set textContent(v) { this.kids = []; this.own = String(v); }
  addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
  async fire(type) { for (const fn of this.on[type] ?? []) await fn({ type, target: this, preventDefault() {} }); }
  all(test = () => true) { return [...(test(this) ? [this] : []), ...this.kids.flatMap((k) => k.all(test))]; }
  action(name) { return this.all((n) => n.attrs['data-action'] === name); }
}
const saved = {};
const copied = [];
before(() => {
  for (const k of ['document', 'navigator']) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: (tag) => new FakeNode(tag), documentElement: new FakeNode('html'), addEventListener() {} } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform: '', userAgent: '', clipboard: { writeText: async (x) => { copied.push(x); } } } });
});
after(() => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } });

// Everything a person, a tooltip or a screen reader gets: browsers never read out the value of a password input
const readable = (root) => root.all().flatMap((n) => [n.own, ...Object.values(n.attrs), ...(n.tagName === 'INPUT' && n.type !== 'password' ? [n.value] : [])]).join('\n');
const secrets = (root) => root.all((n) => n.classList.contains('is-secret'));

const MANAGEMENT = 'Invented-Management';
const CODE = 'Invented-Code';
const TUNNEL = (i) => `Invented-Tunnel-${i}`;
function deviceProps() {
  const device = { id: 'd1', name: 'Router', appId: 'a', address: '1.1.5', secureCommissioning: true, secureTunneling: true,
    tunnels: [1, 2].map((n) => ({ address: n, bus: `bus-${n}`, busType: 'Tunneling', hasPassword: true })) };
  const d = { id: 'p', project: { id: 'p', devices: [device], topology: { areas: [] } } };
  const status = [];
  const writes = [];
  const none = () => {};
  const devices = {
    passwords: async () => ({ managementPassword: MANAGEMENT, authenticationCode: CODE }), tunnelPassword: async (_p, _d, i) => ({ password: TUNNEL(i) }),
    updateTunnel: async (_p, _d, i, body) => { writes.push([i, body]); return { tunnels: device.tunnels }; },
  };
  const props = createProjectDeviceProps({
    ctx: { config: { api: {} }, renderProps: none, tabs: [] }, api: { projects: { devices } }, P: { data: new Map() }, RO: false, setStatus: (m) => status.push(m), fieldRefusal: none, routeHint: none, tabKey: none, G: {},
    entryOf: () => ({ apps: [{ id: 'a', secure: true }] }), itemOf: () => null, makerOfDevice: none, act: none, renderWindow: none, undoLabel: none, undoWrap: none, patchDevice: async () => {}, pwCache: {}, pwKey: () => 'k',
    head: none, optionLabel: none, options: none, deviceBusy: () => null,
    renderSettings: (fields, onCommit) => renderSettings(fields.filter((f) => f.kind === 'text'), onCommit), // the page above has no lists
  });
  const settled = async (draw) => { draw(); await new Promise((r) => { setTimeout(r, 5); }); return draw(); };
  return { status, writes, reloadProject: () => { d.project = { ...d.project }; }, ip: () => settled(() => props.deviceIp(d, device)), tunnel: (index) => settled(() => props.tunnelSettings({ d, dv: device, index })) };
}

test('IP tab: password and code are hidden, the eye shows only its own field', async () => {
  const form = await deviceProps().ip();
  assert.deepEqual(secrets(form).map((x) => [x.type, x.value]), [['password', MANAGEMENT], ['password', CODE]]);
  assert.doesNotMatch(readable(form), /Invented/);
  const [eye] = form.action('secret-eye');
  assert.deepEqual([...form.action('secret-eye'), ...form.action('secret-copy')].map((b) => b.id), ['managementPassword-eye', 'authenticationCode-eye', 'managementPassword-copy', 'authenticationCode-copy'].map((x) => `project-setting-${x}`), 'the redraw after saving finds the focused button by its id');
  await eye.fire('click');
  assert.match(readable(form), new RegExp(MANAGEMENT));
  assert.doesNotMatch(readable(form), new RegExp(CODE));
  await eye.fire('click');
  assert.doesNotMatch(readable(form), /Invented/);
});

test('tunnel: hidden again after another selection, copying and editing work while hidden', async () => {
  const p = deviceProps();
  const first = await p.tunnel(0);
  assert.doesNotMatch(readable(first), /Invented/);
  await first.action('secret-eye')[0].fire('click');
  assert.match(readable(first), new RegExp(TUNNEL(0)));
  assert.doesNotMatch(readable(await p.tunnel(1)), /Invented/);
  const again = await p.tunnel(0);
  assert.doesNotMatch(readable(again), /Invented/);

  await again.action('secret-copy')[0].fire('click');
  assert.equal(copied.at(-1), TUNNEL(0));
  assert.doesNotMatch(readable(again) + p.status.join(), /Invented/);

  const [input] = secrets(again);
  input.value = 'Invented-New';
  await input.fire('change');
  assert.deepEqual(p.writes, [[0, { password: 'Invented-New' }]]);
  p.reloadProject();
  assert.equal(secrets(await p.tunnel(0))[0].value, TUNNEL(0), 'after undo the hidden field must not keep the old value');
  assert.doesNotMatch(readable(again) + p.status.join(), /Invented/);
});

test('a disabled secret has neither text nor buttons', () => {
  const form = renderSettings([{ key: 'password', label: 'Passwort', kind: 'text', secret: true, disabled: true, value: 'Invented' }], () => {});
  assert.doesNotMatch(readable(form), /Invented/);
  assert.equal(form.action('secret-eye').length + form.action('secret-copy').length, 0);
});

test('text such as the FDSK: a mask of fixed length until shown', async () => {
  const s = createSecretText('INVENTEDKEY', { label: 'FDSK' });
  assert.doesNotMatch(readable(s.element), /INVENTEDKEY/);
  assert.match(readable(s.element), new RegExp(SECRET_MASK));
  await s.element.action('secret-eye')[0].fire('click');
  assert.match(readable(s.element), /INVENTEDKEY/);
  s.hide();
  assert.doesNotMatch(readable(s.element), /INVENTEDKEY/);
  await s.element.action('secret-copy')[0].fire('click');
  assert.equal(copied.at(-1), 'INVENTEDKEY');
});

// Table and dialogs need a real browser. This only guards the wiring, for example after a merge from OpenKNX
test('context menu: a hidden text is never copied as dots', () => {
  const cell = { querySelector: (s) => (s === '.secret-text' ? {} : null) };
  assert.equal(targetText({ closest: (s) => (s === 'td' ? cell : null) }), '');
});

test('FDSK table, certificate and Backbone Key inputs use the hidden fields', () => {
  const source = (name) => fs.readFileSync(new URL(`../../src/shared/ui/${name}`, import.meta.url), 'utf8');
  assert.match(source('project-advanced-security.js'), /fdsk: c\.fdsk \? fdskCell\(c\)/);
  assert.match(source('certificate-dialog.js'), /createSecretEye\(\(on\) => \{ for \(const x of inputs\) x\.type/);
  assert.match(source('backbone-key-dialog.js'), /createSecretField\(key,/);
  assert.match(source('keyring-section.js'), /hex: 16, secret: true/);
  assert.match(source('form-dialog.js'), /f\.secret \? createSecretField\(inp,/);
});
