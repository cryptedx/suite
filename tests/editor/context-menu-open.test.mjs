// Run with: node --test tests/editor/context-menu-open.test.mjs
// Only one entry per menu is highlighted, by pointer and by keyboard, and no submenu outlives its menu.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createContextMenu } from '../../src/shared/ui/context-menu.js';

// Just enough of a page for the menu: the runner has no browser
class FakeNode {
  constructor() { this.classes = new Set(); this.attrs = {}; this.kids = []; this.on = {}; this.style = {}; this.parent = null; }
  set className(v) { this.classes = new Set(v.split(' ').filter(Boolean)); }
  get classList() {
    const c = this.classes;
    return { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, on) => { if (on) c.add(x); else c.delete(x); } };
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  hasAttribute(k) { return k in this.attrs; }
  append(...kids) { for (const k of kids) { k.parent = this; this.kids.push(k); } }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((k) => k !== this); }
  contains(n) { return n === this || this.kids.some((k) => k.contains(n)); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 10, width: 10, height: 10 }; }
  addEventListener(type, fn, { signal } = {}) { (this.on[type] ??= []).push((e) => { if (!signal?.aborted) fn(e); }); }
  fire(type, more = {}) { for (const fn of this.on[type] ?? []) fn({ type, target: this, preventDefault() {}, stopPropagation() {}, ...more }); }
}

const saved = {};
let page;
before(() => {
  page = Object.assign(new FakeNode(), { documentElement: new FakeNode(), body: new FakeNode(), createElement: () => new FakeNode() });
  for (const [k, value] of Object.entries({ document: page, window: new FakeNode(), innerWidth: 1000, innerHeight: 1000 })) {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { configurable: true, value });
  }
});
after(() => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } });

function openMenu(t, extra = []) {
  const sub = (label, more) => ({ label, icon: 'x', items: [{ label: `${label} 1`, icon: 'x', action: label }], ...more });
  const menu = createContextMenu();
  t.after(() => menu.destroy());
  const root = menu.open([sub('program'), sub('unload'), sub('info'), sub('off', { disabled: true }), { label: 'restart', icon: 'x', action: 'restart' }, ...extra], 0, 0, () => {}, { extras: false });
  const [program, unload, info, off, restart] = root.kids;
  const names = new Map([[program, 'program'], [unload, 'unload'], [info, 'info'], [off, 'off'], [restart, 'restart']]);
  return { program, unload, info, off, restart, open: () => root.kids.filter((r) => r.classList.contains('is-open')).map((r) => names.get(r)), active: () => root.kids.filter((r) => r.classList.contains('is-active')).map((r) => names.get(r)), keyed: () => root.classList.contains('is-keyed'), root, menus: () => page.body.kids.length };
}

test('moving from submenu to submenu highlights only the current one', (t) => {
  const m = openMenu(t);
  for (const name of ['info', 'unload', 'program', 'unload']) {
    m[name].fire('pointerenter');
    assert.deepEqual(m.open(), [name]);
    assert.equal(m.menus(), 2, 'the menu and one submenu');
  }
});

test('an entry without a usable submenu clears the highlight', (t) => {
  const m = openMenu(t);
  for (const name of ['off', 'restart']) {
    m.info.fire('pointerenter');
    m[name].fire('pointerenter');
    assert.deepEqual(m.open(), [], name);
    assert.equal(m.menus(), 1);
  }
});

test('clicking the open entry keeps it highlighted, the left arrow clears it', (t) => {
  const m = openMenu(t);
  m.info.fire('pointerenter');
  m.info.fire('click');
  assert.deepEqual(m.open(), ['info']);
  page.fire('keydown', { key: 'ArrowLeft' });
  assert.deepEqual(m.open(), []);
});

test('the pointer takes the highlight over from the arrow keys', (t) => {
  const m = openMenu(t);
  page.fire('keydown', { key: 'ArrowDown' });
  assert.deepEqual([m.active(), m.keyed()], [['program'], true], 'while the keys lead, the resting pointer highlights nothing');
  m.info.fire('pointerenter');
  m.info.fire('pointermove');
  assert.deepEqual([m.active(), m.open(), m.keyed()], [[], ['info'], false]);
});

test('a resting pointer that moves again closes the submenu the keys opened elsewhere', (t) => {
  const m = openMenu(t);
  m.restart.fire('pointerenter');
  page.fire('keydown', { key: 'ArrowDown' });
  page.fire('keydown', { key: 'ArrowRight' });
  assert.deepEqual([m.open(), m.menus()], [['program'], 2]);
  m.restart.fire('pointermove');
  assert.deepEqual([m.active(), m.open(), m.menus()], [[], [], 1]);
});

test('a tap without any movement clears the highlight of the arrow keys', (t) => {
  const m = openMenu(t);
  page.fire('keydown', { key: 'ArrowDown' });
  m.info.fire('click');
  assert.deepEqual([m.active(), m.open()], [[], ['info']]);
});

test('Enter and Space never reach the page behind the menu, even while an entry is held', (t) => {
  const m = openMenu(t, [{ label: 'hold', icon: 'x', items: [{ label: 'push', icon: 'x', hold: true }] }]);
  const stopped = (key, repeat = false) => { let n = 0; page.fire('keydown', { key, repeat, preventDefault: () => { n++; }, stopPropagation: () => { n++; } }); return n === 2; };
  assert.deepEqual([stopped('Enter'), stopped(' ')], [true, true], 'nothing marked');
  m.root.kids.at(-1).fire('pointerenter');
  page.fire('keydown', { key: 'ArrowDown' });
  assert.ok(stopped('Enter'));
  page.body.kids.at(-1).kids[0].fire('pointermove');
  assert.ok(stopped('Enter', true), 'key repeat after the pointer moved');
  assert.equal(m.menus(), 2, 'still held');
});

test('leaving a held entry for another submenu closes everything and releases once', (t) => {
  const calls = [];
  const m = openMenu(t, [{ label: 'hold', icon: 'x', items: [{ label: 'push', icon: 'x', hold: true, onPress: () => calls.push('press'), onRelease: () => calls.push('release') }] }]);
  m.root.kids.at(-1).fire('pointerenter');
  page.fire('keydown', { key: 'ArrowDown' });
  page.fire('keydown', { key: 'Enter' });
  assert.deepEqual(calls, ['press']);
  m.info.fire('pointerenter');
  assert.deepEqual(calls, ['press', 'release']);
  assert.equal(m.menus(), 0);
});
