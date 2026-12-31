// Run with: node --test tests/editor/list-highlight.test.mjs
// Lists used by pointer and arrow keys highlight one entry at a time.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createToolMenu } from '../../src/shared/ui/tool-menu.js';
import { createTagField } from '../../src/shared/ui/project-tags.js';

// The runner has no browser, so this only checks that every hover rule steps back once an entry is marked
for (const [file, menu] of [['project-bar', 'tool-menu'], ['column-table', 'col-menu'], ['topology-tree', 'topology-menu'], ['project-home', 'home-menu'], ['project-tags', 'tag-suggest']]) {
  // Rules with a colour are the highlight; `transparent` for disabled entries is not
  test(`${menu}: a resting pointer highlights nothing while another entry is marked`, () => {
    const css = fs.readFileSync(new URL(`../../src/shared/design/components/${file}.css`, import.meta.url), 'utf8');
    const rules = css.split('}').filter((rule) => /var\(--color-|color: inherit/.test(rule)).flatMap((rule) => rule.split('{')[0].split(/,\s*(?=[.:])/)).map((s) => s.trim());
    assert.ok(rules.some((s) => s.includes(`.${menu}-item.is-active`)), 'the marked entry has a rule');
    const hover = rules.filter((x) => x.includes(`.${menu}-item:hover`));
    assert.equal(hover.length > 0, menu !== 'tag-suggest', 'only the tag suggestions do without a hover rule');
    for (const s of hover) assert.ok(s.includes(':not(:has(.is-active))'), s);
  });
}

// Just enough of a page for the tag field
class FakeNode {
  constructor() { this.classes = new Set(); this.attrs = {}; this.children = []; this.on = {}; this.style = { setProperty() {} }; this.dataset = {}; this.value = ''; this.parent = null; }
  set className(v) { this.classes = new Set(v.split(' ').filter(Boolean)); }
  get classList() { const c = this.classes; return { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, on) => { if (on) c.add(x); else c.delete(x); } }; }
  get isConnected() { return this === document.body || !!this.parent?.isConnected; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...kids) { for (const k of kids) { if (typeof k !== 'object') continue; k.parent = this; this.children.push(k); } }
  replaceChildren(...kids) { this.children = []; this.append(...kids); }
  replaceWith(k) { k.parent = this.parent; if (this.parent) this.parent.children = this.parent.children.map((x) => (x === this ? k : x)); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((k) => k !== this); this.parent = null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }; }
  addEventListener(type, fn) { (this.on[type] ??= []).push(fn); }
  fire(type, more = {}) { for (const fn of this.on[type] ?? []) fn({ type, target: this, preventDefault() {}, stopPropagation() {}, ...more }); }
  focus() { document.activeElement = this; this.fire('focus'); }
  all(cls) { return [...(this.classes.has(cls) ? [this] : []), ...this.children.flatMap((k) => k.all(cls))]; }
}
const saved = {};
before(() => {
  const page = { body: new FakeNode(), documentElement: new FakeNode(), activeElement: null, createElement: () => new FakeNode(), on: {}, addEventListener: FakeNode.prototype.addEventListener, fire: FakeNode.prototype.fire, removeEventListener() {} };
  for (const [k, value] of Object.entries({ document: page, window: new FakeNode(), innerWidth: 1000, innerHeight: 1000 })) {
    saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { configurable: true, value });
  }
});
after(() => { for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } });

function tagField(t, typed) {
  const added = [];
  const field = createTagField(document.body, { offer: () => ['Aa', 'Ab', 'Ac'].map((text) => ({ text, color: '#112233' })), onChange: (tags) => added.push(tags.at(-1).text) });
  t.after(() => field.destroy());
  const [text] = field.element.all('tag-text');
  text.focus();
  text.value = typed;
  text.fire('input');
  const rows = () => document.body.all('tag-suggest-item');
  return { added, rows, list: () => document.body.all('tag-suggest')[0], key: (key) => text.fire('keydown', { key }), marked: () => rows().flatMap((r, i) => (r.classList.contains('is-active') ? [i] : [])) };
}

test('tag suggestions: pointer and arrow keys move the same highlight, Enter takes it', (t) => {
  const f = tagField(t, 'a');
  f.key('ArrowDown');
  assert.deepEqual(f.marked(), [0]);
  f.rows()[2].fire('pointermove');
  assert.deepEqual([f.marked(), f.rows().map((r) => r.attrs['aria-selected'])], [[2], ['false', 'false', 'true', 'false']]);
  f.key('ArrowUp');
  f.list().fire('pointerleave');
  assert.deepEqual(f.marked(), [1], 'the arrow keys keep their entry when the pointer leaves');
  f.key('Enter');
  assert.deepEqual(f.added, ['Ab']);
});

test('tag suggestions: Enter takes the one under the pointer', (t) => {
  const f = tagField(t, 'a');
  f.key('ArrowDown');
  f.rows()[2].fire('pointermove');
  f.key('Enter');
  assert.deepEqual(f.added, ['Ac']);
});

test('tag suggestions: a pointer that only passed by does not change what Enter adds', (t) => {
  const f = tagField(t, 'a');
  f.rows()[1].fire('pointermove');
  f.list().fire('pointerleave');
  assert.deepEqual(f.marked(), []);
  f.key('Enter');
  assert.deepEqual(f.added, ['a']);
});

test('tag suggestions: when the pointer leaves, the choice of the arrow keys is back', (t) => {
  const f = tagField(t, 'a');
  f.key('ArrowDown');
  f.rows()[2].fire('pointermove');
  f.rows()[1].fire('pointermove');
  f.list().fire('pointerleave');
  assert.deepEqual(f.marked(), [0]);
  f.key('Enter');
  assert.deepEqual(f.added, ['Aa']);
});

test('tag suggestions: after Escape, Enter adds the typed text, not the tag under the pointer', (t) => {
  const f = tagField(t, 'a');
  f.rows()[1].fire('pointermove');
  f.key('Escape');
  f.key('Enter');
  assert.deepEqual(f.added, ['a']);
});

test('tool menu: Enter and Space without a marked entry stay in the menu, but a text field keeps them', (t) => {
  const picked = [];
  const menu = createToolMenu();
  t.after(() => menu.destroy());
  menu.open({ items: [{ kind: 'a', label: 'A', icon: 'x' }], anchor: new FakeNode(), onPick: (kind) => picked.push(kind) });
  const stopped = (key, tagName) => { let n = 0; document.fire('keydown', { key, target: { closest: () => (tagName === 'TEXTAREA' ? { tagName } : null) }, preventDefault: () => { n++; }, stopPropagation: () => { n++; } }); return n === 2; };
  assert.deepEqual([stopped('Enter', 'BUTTON'), stopped(' ', 'BUTTON'), stopped('Enter', 'TEXTAREA')], [true, true, false]);
  assert.deepEqual(picked, []);
  document.fire('keydown', { key: 'ArrowDown' });
  assert.ok(stopped('Enter', 'BUTTON'));
  assert.deepEqual(picked, ['a']);
});
