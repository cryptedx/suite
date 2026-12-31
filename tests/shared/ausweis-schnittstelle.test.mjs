// Der Authentifizierungscode ist der Ausweis der Schnittstelle. Ist er bekannt, wird er immer geprüft; ist er es nicht, sagt die App das.
// Alle Zugänge sind erfunden, nichts geht ins Netz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSecureAccess } from '../../src/shared/server/knxip/secure-access.js';
import { createSecureAccessSessionApi } from '../../src/shared/server/knxip/secure-access-session-api.js';
import { createConnectionTester, accessCandidatesFor } from '../../src/shared/server/knxip/connection-test.js';
import { createKeyringRoutes } from '../../src/devices/server/keyring.mjs';
import { accessList } from '../../src/shared/server/knx-secure/secure-attempts.js';
import { createSecureAccessDialog } from '../../src/shared/ui/secure-access-dialog.js';
import { testText } from '../../src/shared/ui/connections-section.js';

const TG = { key: 'tunnel:192.0.2.1:3671', serial: '00FAAF1E0001', hostIa: '1.1.5' };
const VERWALTUNG = { ...TG, purpose: 'management' };
/** Quelle mit eigenen Antworten für Tunnel und Verwaltung. */
const quelle = (tunnel, verwaltung = null) => (tg) => structuredClone(tg.purpose === 'management' ? verwaltung : tunnel);
const app = ({ projekt = [null], bund = [null] } = {}) => {
  const lies = quelle(...bund);
  return createSecureAccess({ projectSource: quelle(...projekt), keyring: { state: () => ({ interfaces: [] }), findInterface: lies } });
};
const codes = (a) => (Array.isArray(a) ? a : accessList(a)).map((x) => x.authCode ?? null);

test('fehlt der Code bei einem Zugang, gilt der bekannte derselben Schnittstelle', async () => {
  const t2 = { user: 2, password: 'a', authCode: null };
  assert.deepEqual(codes(await app({ projekt: [t2], bund: [null, { user: 1, password: 'm', authCode: 'code' }] }).resolve(TG)), ['code']);
  assert.deepEqual(codes(await app({ projekt: [null, { user: 1, password: '', authCode: 'code', loaded: true }], bund: [t2] }).resolve(TG)), ['code']);
  assert.deepEqual(codes(await app({ projekt: [t2], bund: [{ user: 3, password: 'b', authCode: 'code' }] }).candidates(TG)), ['code', 'code']);
  const s = app({ projekt: [{ ...t2, authCode: 'code', loaded: true }] });
  s.ram.set(VERWALTUNG, { user: 1, password: 'getippt' });
  assert.equal((await s.resolve(VERWALTUNG)).authCode, 'code');
  s.ram.set(TG, { user: 5, password: 'getippt' });
  assert.deepEqual(codes(await s.resolve(TG)), ['code', 'code']);
});

test('ein eigener Code bleibt, und bei widersprüchlichen Codes rät die App nicht', async () => {
  const projekt = [{ user: 2, password: 'a', authCode: 'eins', alternatives: [{ user: 3, password: 'b', authCode: 'zwei' }, { user: 4, password: 'c', authCode: null }] }];
  assert.deepEqual(codes(await app({ projekt }).resolve(TG)), ['eins', 'zwei', null]);
  assert.equal(await app({ projekt }).authCodeOf(TG), null);
});

test('ein Code aus dem Projekt gilt für andere Zugänge erst, wenn er geladen ist', async () => {
  const code = { user: 2, password: 'a', authCode: 'neu' };
  const s = app({ projekt: [code, { ...code, user: 1 }] });
  assert.equal(await s.authCodeOf(TG), null);
  assert.deepEqual(codes(await s.resolve(TG)), ['neu'], 'beim eigenen Zugang bleibt er');
  assert.equal(await app({ projekt: [code, { ...code, user: 1 }], bund: [{ user: 3, password: 'b', authCode: 'alt' }] }).authCodeOf(TG), 'alt');
});

test('die Rückfrage weiß, ob ein Code bekannt ist, verrät ihn aber nicht', async () => {
  for (const [bund, bekannt] of [[[null, { user: 1, password: 'm', authCode: 'geheim' }], true], [[null], false]]) {
    const s = app({ bund });
    s.ram.miss({ ...TG, name: 'Test' });
    const p = await createSecureAccessSessionApi({ ram: s.ram, authCodeOf: s.authCodeOf }).pending();
    assert.equal(p.authCodeKnown, bekannt);
    assert.ok(!JSON.stringify(p).includes('geheim'));
  }
  assert.equal(await createSecureAccessSessionApi({ ram: app().ram }).pending(), null);
  // Der Gerätemanager fragt über seine eigene Route
  const s = app({ bund: [null, { user: 1, password: 'm', authCode: 'geheim' }] });
  s.ram.miss(TG);
  const antwort = await new Promise((fertig, fehler) => {
    const res = { headersSent: false, setHeader() {}, writeHead() {}, end: (x) => fertig(JSON.parse(String(x))) };
    createKeyringRoutes({ secureAccess: s }).route({ method: 'GET' }, res, new URL('http://x/api/diagnostics/secure-access/session/pending'), (_r, e) => fehler(e));
  });
  assert.equal(antwort.authCodeKnown, true);
});

test('der Verbindungstest prüft den Code auch bei Handeingabe und sagt, wenn er fehlt', async () => {
  const benutzt = [];
  const sperre = () => { throw new Error('gesperrt'); };
  const lauf = (secureAccess) => {
    const accessCandidates = accessCandidatesFor({ secureAccess, getResult: () => ({ devices: [{ control: { ip: '192.0.2.1', port: 3671 }, serial: TG.serial, individualAddress: '1.1.5' }] }) });
    const openSecure = async (o) => {
      benutzt.push(o.authCode);
      const hoerer = [];
      const sage = (b) => { for (const fn of hoerer) fn(Buffer.from(b)); };
      return { on: (e, fn) => { if (e === 'message') hoerer.push(fn); }, close() {}, send(b, _p, _i, cb) { cb(null); const connect = b[3] === 0x05; setImmediate(() => sage(connect ? [6, 0x10, 2, 6, 0, 20, 7, 0, 8, 2, 0, 0, 0, 0, 0, 0, 4, 4, 0x11, 21] : [6, 0x10, 2, 0x0a, 0, 8, 7, 0])); } };
    };
    return createConnectionTester({ accessCandidates, openSecure, openTcp: sperre, createUdp: sperre, timing: { describeMs: 20, connectMs: 300, disconnectMs: 50 } }).test({ ip: '192.0.2.1', port: 3671, protocol: 'tcp', password: 'getippt' });
  };
  const mit = await lauf(app({ bund: [null, { user: 1, password: 'm', authCode: 'code' }] }));
  const ohne = await lauf(app());
  assert.deepEqual(benutzt, ['code', null]);
  assert.deepEqual([mit.ok, mit.verified, ohne.ok, ohne.verified], [true, true, true, false]);
  assert.doesNotMatch(testText(mit), /nicht geprüft/);
  assert.match(testText(ohne), /nicht geprüft/);
});

// Gerade genug von einer Seite für diesen Dialog: Der Testlauf hat keinen Browser
class Knoten {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.attrs = {}; this.kids = []; this.on = {}; this.own = ''; this.style = {}; this.dataset = {}; this.value = ''; this.className = ''; this.hidden = false; this.disabled = false; }
  get classList() {
    const lies = () => this.className.split(' ').filter(Boolean);
    const setze = (l) => { this.className = [...new Set(l)].join(' '); };
    return { add: (...c) => setze([...lies(), ...c]), remove: (...c) => setze(lies().filter((x) => !c.includes(x))), contains: (c) => lies().includes(c), toggle: (c, an) => setze(an ? [...lies(), c] : lies().filter((x) => x !== c)) };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'value') this.value = String(v); if (k === 'hidden') this.hidden = true; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  get ownerDocument() { return { ...document, defaultView: { addEventListener() {}, removeEventListener() {} } }; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  append(...k) { this.kids.push(...k.map((x) => (typeof x === 'object' ? x : Object.assign(new Knoten('#text'), { own: String(x) })))); }
  appendChild(k) { this.append(k); return k; }
  replaceChildren(...k) { this.kids = []; this.append(...k); }
  insertBefore(k) { this.append(k); }
  before() {} remove() {} focus() { document.activeElement = this; } close() { this.open = false; } showModal() { this.open = true; }
  contains(x) { return this.alle().includes(x); }
  get firstChild() { return this.kids[0] ?? null; }
  get textContent() { return this.own + this.kids.map((k) => k.textContent).join(''); }
  set textContent(v) { this.kids = []; this.own = String(v); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0 }; }
  getClientRects() { return []; }
  querySelector() { return null; }
  querySelectorAll(s) { return this.alle().filter((k) => k.tagName === s.toUpperCase()); }
  addEventListener(e, fn) { (this.on[e] ??= []).push(fn); }
  removeEventListener() {}
  klick() { for (const fn of this.on.click ?? []) fn({ preventDefault() {} }); }
  alle() { return [this, ...this.kids.flatMap((k) => k.alle())]; }
}
function dialog(t, opts) {
  globalThis.HTMLInputElement = class { get value() { return this.wert ?? this.attrs.value ?? ''; } set value(v) { this.wert = v; } };
  t.after(() => { delete globalThis.HTMLInputElement; });
  const alt = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const body = new Knoten('body');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { createElement: (x) => new Knoten(x), body, documentElement: new Knoten('html'), activeElement: null, addEventListener() {}, removeEventListener() {} } });
  t.after(() => { if (alt) Object.defineProperty(globalThis, 'document', alt); else delete globalThis.document; });
  const d = createSecureAccessDialog(body, { interfaceText: 'Test', ...opts });
  const mit = (c) => d.element.alle().find((k) => k.classList.contains(c));
  let ergebnis;
  d.result.then((r) => { ergebnis = r; });
  return { ok: mit('is-primary'), code: mit('secure-access-code'), hinweis: mit('secure-access-unverified'), ergebnis: async () => { await new Promise((r) => { setImmediate(r); }); return ergebnis; } };
}

test('Dialog: ohne bekannten Code erst ein Hinweis, der zweite Klick verbindet', async (t) => {
  const d = dialog(t, {});
  assert.equal(d.hinweis.hidden, true);
  d.ok.klick();
  assert.equal(await d.ergebnis(), undefined);
  assert.equal(d.hinweis.hidden, false);
  assert.match(d.ok.textContent, /Ohne Prüfung/);
  d.ok.klick();
  assert.equal((await d.ergebnis()).authCode, '');
});

test('Dialog: mit eingegebenem oder schon bekanntem Code kein Hinweis', async (t) => {
  const a = dialog(t, {});
  a.code.value = 'code';
  a.ok.klick();
  assert.equal((await a.ergebnis()).authCode, 'code');
  const b = dialog(t, { authCodeKnown: true });
  b.ok.klick();
  assert.equal((await b.ergebnis()).authCode, '');
});
