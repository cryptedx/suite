// Run with: node --test tests/editor/secret-fields.test.mjs
// Passwords, codes and keys stay hidden until the eye of that one field is clicked. Invented values only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSecretField, createSecretText, SECRET_MASK } from '../../src/shared/ui/secret-field.js';
import { isHiddenField, targetText } from '../../src/shared/ui/app-context-menu.js';
import { renderSettings } from '../../src/shared/ui/project-props.js';
import { createProjectDeviceProps } from '../../src/shared/ui/project-device-props.js';
import { createParamPage } from '../../src/shared/ui/param-page.js';
import { createPropsPanel } from '../../src/shared/ui/props-panel.js';
import { keyringPasswordField } from '../../src/shared/ui/keyring-dialog.js';
import { displayHex, displayRaw, statusTitle } from '../../src/shared/ui/memory-view.js';
import { migrateValues, valueText as oldValueText } from '../../src/shared/core/upgrade.js';
import { textWarning } from '../../src/shared/core/charset.js';
import { importDeviceValues } from '../../src/shared/core/knxproj-values.js';
import { invalidView } from '../../src/shared/core/reconstruct-memory.js';
import { changedView } from '../../src/shared/device/hidden-switches.js';

// Just enough of a page for these fields: the runner has no browser
class FakeNode {
  constructor(tag, text = '') { this.tagName = tag.toUpperCase(); this.attrs = {}; this.kids = []; this.on = {}; this.own = text; this.style = { setProperty() {} }; this.dataset = {}; this.value = ''; this.className = ''; }
  get classList() {
    const all = () => new Set(this.className.split(' ').filter(Boolean));
    const save = (s) => { this.className = [...s].join(' '); };
    return { add: (...c) => save(new Set([...all(), ...c])), remove: (...c) => save(new Set([...all()].filter((x) => !c.includes(x)))), contains: (c) => all().has(c), toggle: (c, on) => { const s = all(); if (on) s.add(c); else s.delete(c); save(s); } };
  }
  setAttribute(k, v) { if (k === 'type' || k === 'value') this[k] = String(v); if (k !== 'value') this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  set title(v) { this.attrs.title = String(v); }
  set id(v) { this.attrs.id = String(v); }
  get id() { return this.attrs.id ?? ''; }
  get title() { return this.attrs.title ?? ''; }
  append(...kids) { for (const k of kids) this.place(k, this.kids.length); }
  prepend(k) { this.place(k, 0); }
  after(k) { this.parentElement.place(k, this.parentElement.kids.indexOf(this) + 1); }
  remove() { const all = this.parentElement?.kids; if (all) all.splice(all.indexOf(this), 1); this.parentElement = null; }
  place(k, at) {
    const n = k instanceof FakeNode ? k : new FakeNode('#text', String(k));
    if (n.parentElement) { if (n.parentElement === this && this.kids.indexOf(n) < at) at -= 1; n.remove(); }
    this.kids.splice(at, 0, n);
    n.parentElement = this;
  }
  get children() { return this.kids.filter((k) => k.tagName !== '#TEXT'); }
  // Only what the parameter page asks for: ':scope > .a, :scope > .b > .c', '.a, tag'
  matches(sel) { return sel.split(',').some((x) => { const [, tag, cls] = /^([a-z]*)((?:\.[\w-]+)*)$/.exec(x.trim()) ?? []; return cls !== undefined && (!tag || tag === this.tagName.toLowerCase()) && cls.split('.').filter(Boolean).every((c) => this.classList.contains(c)); }); }
  closest(sel) { return this.matches(sel) ? this : this.parentElement?.closest(sel) ?? null; }
  querySelector(sel) {
    for (const one of sel.replace(/:is\(([^)]*)\)/, (_, list) => list.split(',').map((x) => x.trim()).join(', :scope > ')).split(',')) {
      const steps = one.trim().split(/\s*>\s*/);
      const hit = steps[0] === ':scope' ? steps.slice(1).reduce((at, x) => at.flatMap((n) => n.children.filter((k) => k.matches(x))), [this])[0] : this.kids.flatMap((k) => k.all((n) => n.matches(one)))[0];
      if (hit) return hit;
    }
    return null;
  }
  setCustomValidity() {}
  querySelectorAll(sel) { return this.kids.flatMap((k) => k.all((n) => n.matches(sel.replace(/\[.*/, '-')))); }
  replaceWith(n) { const host = this.parentElement; host.place(n, host.kids.indexOf(this)); this.remove(); }
  get ownerDocument() { return globalThis.document; }
  appendChild(k) { this.append(k); return k; }
  get firstChild() { return this.kids[0] ?? null; }
  get lastElementChild() { return this.kids.at(-1) ?? null; }
  get textContent() { return this.own + this.kids.map((k) => k.textContent).join(''); }
  set textContent(v) { this.kids = []; this.own = String(v); }
  addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
  // Bubbles like a real click
  async fire(type) {
    let stopped = false;
    const e = { type, target: this, preventDefault() {}, stopPropagation() { stopped = true; } };
    for (let n = this; n && !stopped; n = n.parentElement) for (const fn of n.on[type] ?? []) await fn(e);
  }
  all(test = () => true) { return [...(test(this) ? [this] : []), ...this.kids.flatMap((k) => k.all(test))]; }
  action(name) { return this.all((n) => n.attrs['data-action'] === name); }
}
const saved = {};
const copied = [];
before(() => {
  for (const k of ['document', 'navigator', 'Node']) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: (tag) => new FakeNode(tag), createTextNode: (x) => new FakeNode('#text', x), documentElement: new FakeNode('html'), addEventListener() {}, defaultView: globalThis } });
  Object.defineProperty(globalThis, 'Node', { configurable: true, value: FakeNode });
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
  assert.equal(s.element.action('secret-copy')[0].title, 'Kopiert.', 'dialogs have no status line');
});

// Table and dialogs need a real browser. This only guards the wiring, for example after a merge from OpenKNX
test('context menu: a hidden text is never copied as dots', () => {
  const cell = { querySelector: (s) => (s === '.secret-text' ? {} : null) };
  assert.equal(targetText({ closest: (s) => (s === 'td' ? cell : null) }), '');
  // Outside a table too: read-only parameter, details panel, certificate dialog
  for (const own of ['.secret-text', '.secret-btn', '.secret-btns']) {
    const target = { closest: (s) => (s.split(', ').includes(own) ? {} : null), matches: () => false, querySelector: () => null, childNodes: [], dataset: {}, textContent: SECRET_MASK, innerText: SECRET_MASK };
    assert.equal(targetText(target), '', own);
  }
});

test('FDSK table, certificate and Backbone Key inputs use the hidden fields', () => {
  const source = (name) => fs.readFileSync(new URL(`../../src/shared/ui/${name}`, import.meta.url), 'utf8');
  assert.match(source('project-advanced-security.js'), /fdsk: c\.fdsk \? fdskCell\(c\)/);
  assert.match(source('certificate-dialog.js'), /createSecretEye\(\(on\) => \{ for \(const x of inputs\) x\.type/);
  assert.match(source('app-change-dialog.js'), /display === SECRET_MASK \? createSecretText\(/);
  assert.match(source('certificate-dialog.js'), /createSecretCopy\(\(\) => inputs/);
  assert.match(source('backbone-key-dialog.js'), /createSecretField\(key,/);
  assert.match(source('keyring-section.js'), /hex: 16, secret: true/);
});

// A device like many: its password is an ordinary text parameter of the application
const PARAM = 'Invented-Param';
function paramPage({ value = PARAM, access = 'ReadWrite', type = { kind: 'text', size: 112 }, text = '        Befehl / Passwort', readonly = false } = {}) {
  const status = [];
  const S = { readonly, values: { P: value, N: 'Invented-Name' }, defaults: { P: 'Invented-Standard' }, tab: 'params', selected: {}, split: { selected: {} },
    model: { params: { P: { name: 'cmd', text, type: 'T', access, value: 'Invented-Standard' }, N: { name: 'name', text: 'Name', type: 'T', access: 'ReadWrite', value: '' } }, types: { T: type }, coms: {}, validations: [] } };
  const ctx = { S, iconEl: () => null, visible: (n) => n, setStatus: (m) => status.push(m), activeArea: () => 'main' };
  return { S, ctx, status, row: (ref = 'P') => createParamPage(ctx).paramEl({ t: 'p', ref }, false) };
}

test('device parameter: a password is hidden and has eye and copy button, other texts stay readable', async () => {
  const p = paramPage();
  const row = p.row();
  assert.deepEqual(secrets(row).map((x) => [x.type, x.value]), [['password', PARAM]]);
  assert.doesNotMatch(readable(row), /Invented/);
  await row.action('secret-eye')[0].fire('click');
  assert.match(readable(row), new RegExp(PARAM));
  await row.action('secret-copy')[0].fire('click');
  assert.equal(copied.at(-1), PARAM);
  assert.deepEqual(p.status, ['Kopiert.']);
  const plain = p.row('N');
  assert.match(readable(plain), /Invented-Name/);
  assert.equal(plain.action('secret-eye').length, 0);
});

test('device parameter: numbers, several lines, locked and read-only passwords are hidden too', () => {
  const pin = paramPage({ value: '4711', text: 'PIN-Code', type: { kind: 'number', min: 0, max: 9999 } }).row();
  assert.deepEqual(secrets(pin).map((x) => [x.type, x.value]), [['password', '4711']]);
  assert.equal(pin.querySelector('.ui-updown').kids[0].classList.contains('secret-field'), true, 'eye before the arrows');
  const lines = secrets(paramPage({ value: 'Invented\nParam' }).row());
  assert.equal(lines[0].tagName, 'TEXTAREA');
  assert.equal(lines[0].classList.contains('is-masked'), true, 'a text area has no password type');
  assert.equal(secrets(paramPage({ readonly: true }).row())[0].type, 'password');
  const fixed = paramPage({ access: 'Read' }).row();
  assert.doesNotMatch(readable(fixed), /Invented/);
  assert.equal(fixed.action('secret-eye').length, 1);
  assert.equal(paramPage({ access: 'Read', value: '' }).row().action('secret-eye').length, 0, 'nothing to hide');
});

test('device parameter: a warning stands next to the hidden field, not inside it', () => {
  const row = paramPage({ value: 'Invented-far-too-long' }).row();
  const box = row.querySelector(':scope > .param-value');
  assert.deepEqual(box.children.map((x) => x.className.split(' ')[0]), ['secret-field', 'ui-icon']);
});

test('device parameter: typing, validation and new values reach the hidden field', async () => {
  const p = paramPage();
  assert.deepEqual(Object.keys(p.row().on).sort(), Object.keys(p.row('N').on).sort(), 'typed text is kept as in any other field');
  p.S.model.validations = [{ id: 'v', refs: [{ ref: 'P' }] }];
  p.S.validity = { get: () => 'Invalid' };
  const [input] = secrets(p.row());
  assert.equal(input.classList.contains('is-invalid'), true);

  for (const value of [PARAM, '']) {
    const fixed = paramPage({ access: 'Read', value });
    fixed.ctx.patchDevice = () => {};
    const page = createParamPage(fixed.ctx);
    const host = new FakeNode('article');
    host.append(page.paramEl({ t: 'p', ref: 'P' }, false));
    host.all().forEach((n) => { n.isConnected = true; });
    fixed.S.values.P = 'Invented-Later';
    page.showValues([{ st: fixed.S, rs: ['P'] }], new Set(), { props: false });
    assert.doesNotMatch(readable(host), /Invented/);
    await host.action('secret-copy')[0].fire('click');
    assert.equal(copied.at(-1), 'Invented-Later');
  }
});

test('details of a password parameter show dots for the current and the default value', async () => {
  const { ctx } = paramPage();
  Object.assign(ctx, { charsetOf: () => ({ charset: 'iso-8859-1' }) });
  const node = createPropsPanel(ctx).paramDetails('P');
  assert.doesNotMatch(readable(node), /Invented/);
  assert.equal(node.action('secret-eye').length, 2);
  await node.action('secret-eye')[0].fire('click');
  assert.match(readable(node), new RegExp(PARAM));
  assert.match(readable(createPropsPanel(ctx).paramDetails('N')), /Invented-Name/);
});

test('changing the application: the old value of a password is masked', () => {
  const { S } = paramPage();
  assert.equal(oldValueText(S.model, 'P', PARAM), SECRET_MASK);
  assert.equal(oldValueText(S.model, 'P', ''), '');
  assert.equal(oldValueText(S.model, 'N', 'Invented-Name'), 'Invented-Name');
});

test('context menu: a hidden field offers no copy in plain text, also with several lines', async () => {
  for (const tag of ['input', 'textarea']) {
    const f = new FakeNode(tag);
    const box = createSecretField(f, { label: 'x' });
    assert.equal(isHiddenField(f), true, tag);
    await box.action('secret-eye')[0].fire('click');
    assert.equal(isHiddenField(f), false, tag);
  }
});

test('a refused copy is visible at the button, dialogs have no status line', async () => {
  const { clipboard } = navigator;
  navigator.clipboard = { writeText: async () => { throw new Error('denied'); } };
  document.body = new FakeNode('body');
  document.execCommand = () => false;
  try {
    const box = createSecretField(new FakeNode('input'), {});
    box.kids[0].value = 'Invented';
    await box.action('secret-copy')[0].fire('click');
    assert.match(box.action('secret-copy')[0].title, /^Kopieren nicht möglich/);
  } finally { navigator.clipboard = clipboard; delete document.body; delete document.execCommand; }
});

test('eye and copy button in a table row do not select the row, which would redraw and hide it again', async () => {
  const row = new FakeNode('tr');
  const clicks = [];
  row.addEventListener('click', () => clicks.push('row'));
  row.append(createSecretText('INVENTEDKEY', {}).element);
  await row.action('secret-eye')[0].fire('click');
  await row.action('secret-copy')[0].fire('click');
  assert.match(readable(row), /INVENTEDKEY/);
  assert.deepEqual(clicks, []);
});

test('messages never quote a password: charset, import, memory, hidden switches, new application', () => {
  assert.match(textWarning('a☃', 14, 'iso-8859-1'), /☃/);
  assert.doesNotMatch(textWarning('a☃', 14, 'iso-8859-1', { secret: true }), /☃/);
  assert.match(textWarning('a☃', 14, 'iso-8859-1', { secret: true }), /nicht darstellbar/);

  const p = paramPage({ value: 'a☃' });
  Object.assign(p.ctx, { charsetOf: () => ({ charset: 'iso-8859-1' }) });
  const row = p.row();
  assert.match(readable(row), /nicht darstellbar/);
  assert.doesNotMatch(readable(row), /☃/);
  p.S.prj = 'p';
  Object.assign(p.ctx, { projectCharset: () => 'iso-8859-1' });
  const details = readable(createPropsPanel(p.ctx).paramDetails('P'));
  assert.match(details, /nicht darstellbar/);
  assert.doesNotMatch(details, /☃/);
  const status = (text) => statusTitle({ raw: 'a☃', size: 112, text, type: { kind: 'text' } }, 'warning', { charset: 'iso-8859-1' }, p.S.model);
  assert.match(status('Name'), /☃/);
  assert.doesNotMatch(status('Passwort'), /☃/);

  const text = (id) => ({ id, params: { [`${id}_P-1_R-1`]: { text: 'Passwort', type: 'T', value: '' } }, types: { T: { kind: 'text', size: 112 } } });
  const moved = migrateValues(text('A'), text('B'), { 'A_P-1_R-1': 'a☃' }, { charset: 'iso-8859-1' });
  assert.equal(moved.warnings.length, 1);
  assert.doesNotMatch(moved.warnings[0].reason, /☃/);
  const renamed = text('A');
  renamed.params['A_P-1_R-1'].text = 'Befehl';
  assert.doesNotMatch(migrateValues(renamed, text('B'), { 'A_P-1_R-1': 'a☃' }, { charset: 'iso-8859-1' }).warnings[0].reason, /☃/, 'only the new name tells');
  const plain = (old) => migrateValues(old, text('B'), { 'A_P-1_R-1': 'a☃' }, { charset: 'iso-8859-1' }).warnings[0].display;
  assert.equal(plain(renamed), SECRET_MASK);

  const pin = { id: 'A', params: { P: { text: 'PIN-Code', type: 'T', value: '1' }, N: { text: 'Zahl', type: 'T', value: '1' } }, types: { T: { kind: 'number', min: 0, max: 99 } } };
  const read = (ref, value) => importDeviceValues(pin, { parameters: [{ ref, refId: ref, value }] }, { defaults: { P: '1', N: '1' } });
  assert.deepEqual([read('P', 'x47').invalid[0].value, read('N', 'x47').invalid[0].value], [SECRET_MASK, 'x47']);
  assert.deepEqual([read('P', '4711').outside[0].value, read('N', '4711').outside[0].value], [SECRET_MASK, '4711']);

  pin.dynamic = [{ t: 'as', target: 'P', value: '12' }];
  const set = read('P', '4711').outside[0];
  assert.deepEqual([set.value, set.effective], [SECRET_MASK, SECRET_MASK], 'nor the value the application puts there');

  assert.deepEqual(['P', 'N'].map((ref) => invalidView(pin, { ref, raw: '4711' }).value), [SECRET_MASK, '4711']);
  assert.deepEqual(['P', 'N'].map((ref) => changedView(pin, ref, { name: 'x', before: '4711', after: '4712' })), [{ name: 'x', before: SECRET_MASK, after: SECRET_MASK }, { name: 'x', before: '4711', after: '4712' }]);
});

test('memory view: dots instead of a password, also for its search and sorting', () => {
  const entry = (text, raw) => ({ name: 'x', text, type: { kind: 'text', size: 112 }, raw });
  assert.equal(displayRaw(entry('Befehl / Passwort', PARAM)), SECRET_MASK);
  const hex = (text) => displayHex({ ...entry(text, PARAM), hex: '49 6E' });
  assert.deepEqual([hex('Befehl / Passwort'), hex('Name')], [SECRET_MASK, '49 6E']);
  assert.equal(displayRaw(entry('Befehl / Passwort', '')), '');
  assert.equal(displayRaw(entry('Name', 'Invented-Name')), 'Invented-Name');
});

test('keyring password: eye and copy button', async () => {
  const { inp, box } = keyringPasswordField('k', 'password', 'Invented-Keyring');
  assert.doesNotMatch(readable(box), /Invented/);
  await box.action('secret-copy')[0].fire('click');
  assert.equal(copied.at(-1), 'Invented-Keyring');
  await box.action('secret-eye')[0].fire('click');
  assert.equal(inp.type, 'text');
});

// Also after a merge from OpenKNX: whoever adds a password field has to wrap it
test('every password input in the app gets eye and copy button', () => {
  const root = new URL('../../src/', import.meta.url);
  const files = fs.readdirSync(root, { recursive: true }).filter((f) => /(^|\/)ui\/.*\.js$/.test(f));
  assert.ok(files.length > 100);
  const bare = [];
  for (const f of files) {
    const src = fs.readFileSync(new URL(f, root), 'utf8');
    if (/\.type = 'password'/.test(src) && !/createSecretField\(/.test(src)) bare.push(f);
    for (const [hit, name] of src.matchAll(/(?:(?:const|let) (\w+) = (?:\w+ \? )?)?el\('input',[^{]*\{(?:[^{}]|\$\{[^}]*\})*?type: (?:[^,}]*\? )?'password'/g)) {
      if (f.endsWith('form-dialog.js')) continue; // checked below
      if (!name) bare.push(`${f}: ${hit}`);
      else if (!new RegExp(`create(?:Secret|Keyring)Field\\(${name}\\b`).test(src)) bare.push(`${f}: ${name}`);
    }
  }
  assert.deepEqual(bare, []);
  assert.match(fs.readFileSync(new URL('shared/ui/form-dialog.js', root), 'utf8'), /f\.secret \|\| f\.type === 'password'\) \? createSecretField\(inp,/);
});
