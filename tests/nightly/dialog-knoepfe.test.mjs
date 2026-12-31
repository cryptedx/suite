// Der Dialog hinter dem Fenster von macOS: erst ohne Knöpfe, später mit. Gerade so viel DOM, wie er braucht; das Aussehen zählt hier nicht.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

class Node extends EventTarget {
  constructor(tag = '') { super(); Object.assign(this, { tagName: tag.toUpperCase(), kinder: [], style: {}, dataset: {}, attr: {}, hidden: false, isConnected: true }); this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; }
  append(...n) { for (const k of n) { k.remove?.(); k.eltern = this; this.kinder.push(k); } }
  replaceChildren(...n) { this.kinder = []; this.append(...n); }
  remove() { if (this.eltern) this.eltern.kinder = this.eltern.kinder.filter((k) => k !== this); this.eltern = null; }
  contains(n) { return n === this || this.kinder.some((k) => k.contains?.(n)); }
  querySelectorAll() { return this.alle((k) => k.tagName === 'BUTTON'); }
  querySelector() { return null; }
  setAttribute(k, v) { this.attr[k] = v; }
  removeAttribute(k) { delete this.attr[k]; }
  getAttribute(k) { return this.attr[k] ?? null; }
  getBoundingClientRect() { return { left: 0, top: 0 }; }
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  alle(f) { return this.kinder.flatMap((k) => [...(f(k) ? [k] : []), ...(k.alle?.(f) ?? [])]); }
}
const vorher = {};
for (const [name, value] of Object.entries({ Node, ResizeObserver: undefined, document: { createElement: (t) => new Node(t), createTextNode: (x) => new Node(x), addEventListener() {}, body: new Node('body') } })) {
  vorher[name] = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
after(() => { for (const [name, alt] of Object.entries(vorher)) if (alt) Object.defineProperty(globalThis, name, alt); else delete globalThis[name]; });
const { createFormDialog } = await import('../../src/shared/ui/form-dialog.js');

const sichtbar = (dlg) => dlg.alle((k) => k.tagName === 'BUTTON' && !k.hidden).length;
const escape = (dlg) => dlg.dispatchEvent(new Event('cancel', { cancelable: true }));

test('still: keine Knöpfe, kein X, und Escape schließt nicht; danach geht alles wie sonst', async () => {
  let zeig;
  const { element, result } = createFormDialog(document.body, { title: 'x', okLabel: 'Passwort eingeben', quietUntil: new Promise((r) => { zeig = r; }) });
  let ende = 'offen';
  result.then((v) => { ende = v; });
  escape(element);
  await new Promise(setImmediate);
  assert.deepEqual([sichtbar(element), ende, element.open], [0, 'offen', true]);
  zeig();
  await new Promise(setImmediate);
  assert.equal(sichtbar(element), 3); // X, Passwort eingeben, Abbrechen
  escape(element);
  assert.equal(await result, null);
});

test('andere Dialoge haben ihre Knöpfe sofort', async () => {
  const { element, result } = createFormDialog(document.body, { title: 'x' });
  assert.equal(sichtbar(element), 3);
  escape(element);
  assert.equal(await result, null);
});
