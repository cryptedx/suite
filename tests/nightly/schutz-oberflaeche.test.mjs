// Der Schutz im Fenster: was dort steht, welche Knöpfe es gibt, und die Frage vor dem Programmieren. Ohne Server, ohne Bus, mit gerade so viel DOM, wie nötig.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

class Node extends EventTarget {
  constructor(tag = '') { super(); Object.assign(this, { tagName: tag.toUpperCase(), kinder: [], style: { setProperty() {} }, dataset: {}, attr: {}, hidden: false, isConnected: true, className: '', text: '' }); }
  append(...n) { for (const k of n) this.kinder.push(typeof k === 'string' ? Object.assign(new Node(), { text: k }) : k); }
  replaceChildren(...n) { this.kinder = []; this.append(...n); }
  set textContent(x) { this.kinder = []; this.text = String(x); }
  get textContent() { return this.text + this.kinder.map((k) => k.textContent).join(' '); }
  setAttribute(k, v) { this.attr[k] = String(v); if (k.startsWith('data-')) this.dataset[k.slice(5).replace(/-(.)/g, (_, c) => c.toUpperCase())] = String(v); if (k === 'hidden') this.hidden = true; if (k === 'disabled') this.disabled = true; }
  contains(n) { return n === this || this.kinder.some((k) => k.contains(n)); }
  getBoundingClientRect() { return { left: 0, right: 0, bottom: 0 }; }
  focus() { document.activeElement = this; }
  hidePopover() { this.zu = true; }
  alle(f) { return this.kinder.flatMap((k) => [...(f(k) ? [k] : []), ...k.alle(f)]); }
}
const vorher = {};
for (const [name, value] of Object.entries({ Node, innerWidth: 1000, document: { createElement: (t) => new Node(t), documentElement: { lang: 'de', hasAttribute: () => true }, body: new Node('body'), visibilityState: 'visible' } })) {
  vorher[name] = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
after(() => { for (const [name, alt] of Object.entries(vorher)) if (alt) Object.defineProperty(globalThis, name, alt); else delete globalThis[name]; });
const { createI18n } = await import('../../src/shared/core/i18n.js');
const { createGuard } = await import('../../src/shared/ui/guard.js');
const { createGuardOffer, createGuardShield, guardPanel } = await import('../../src/shared/ui/guard-panel.js');

const FREI = { on: null, off: null, status: null };
const STAND = { module: { dev: 'd', name: 'Wächter', address: '1.1.5' }, state: 'on', reason: null, busy: null, connected: true, blocked: FREI };
const ruhe = () => new Promise((r) => { setImmediate(r); });

// Der Server des Tests: `server.stand` ist, was er antwortet; `modul` spielt mit, wenn geschaltet oder gelesen wird
function aufbau({ stand = {}, bruecke = true, antworten = [], lesen = {} } = {}) {
  const x = { rufe: [], fragen: [], stand: { ...STAND, ...stand }, takt: null };
  const schalten = (action) => async (prj, lang) => {
    x.rufe.push([action, prj, lang]);
    const r = await (x.ergebnis?.[action] ?? { ok: true });
    if (r.ok) x.stand = { ...x.stand, state: action, reason: null };
    return r;
  };
  x.guard = createGuard({
    api: {
      get: async (prj) => { x.rufe.push(['get', prj]); if (x.kaputt) throw new Error('weg'); return x.stand; },
      read: async (prj) => { x.rufe.push(['read', prj]); x.stand = { ...x.stand, ...lesen }; return { ...x.stand, result: x.leseErgebnis ?? { ok: true } }; },
    },
    bridge: bruecke ? { on: schalten('on'), off: schalten('off') } : undefined,
    ask: async (text, opts) => { x.fragen.push({ text, ...opts }); return antworten.shift() ?? false; },
    say: () => {}, every: (fn) => { x.takt = fn; return () => { x.takt = null; }; }, visible: () => x.sichtbar !== false,
  });
  x.nur = (...was) => x.rufe.filter(([k]) => was.includes(k)).map(([k]) => k);
  return x;
}
const zeige = async (x, prj = 'p') => { x.guard.show('test', [prj]); await ruhe(); await ruhe(); return x.guard.facts(prj); };
const knoepfe = (f) => f.buttons.map((b) => b.action);

test('an, aus, unklar: Wort, Farbe und Knöpfe; ohne Modul nichts', async () => {
  const f = async (o) => { const { word, tone, buttons } = await zeige(aufbau(o)); return [word, tone, buttons.map((b) => b.action)]; };
  assert.deepEqual(await f({}), ['Schutz an', 'on', ['off']]);
  assert.deepEqual(await f({ stand: { state: 'off' } }), ['Schutz aus', 'off', ['on']]);
  assert.deepEqual(await f({ stand: { state: 'unclear', reason: 'noAnswer' } }), ['Schutz unklar', 'unclear', ['read', 'on', 'off']]);
  assert.equal(await zeige(aufbau({ stand: { module: null } })), null);
});

test('im Browser gibt es den Stand, aber keinen Schalter', async () => {
  const f = await zeige(aufbau({ bruecke: false }));
  assert.deepEqual([f.word, knoepfe(f)], ['Schutz an', []]);
  assert.match(f.text, /App auf dem Mac/);
  assert.deepEqual(knoepfe(await zeige(aufbau({ bruecke: false, stand: { state: 'unclear', reason: 'noAnswer' } }))), ['read']);
});

test('was nicht geht, hat keinen Knopf, sondern den Grund', async () => {
  const mit = (blocked, more) => zeige(aufbau({ stand: { blocked: { ...FREI, ...blocked }, ...more } }));
  const f = await mit({ off: 'notProgrammed' });
  assert.deepEqual(knoepfe(f), []);
  assert.match(f.text, /noch nicht/);
  const alles = await mit({ on: 'several', off: 'several', status: 'several' }, { state: 'unclear', reason: 'notRead' });
  assert.deepEqual(knoepfe(alles), []);
  assert.match(alles.text, /mehrere/);
  const los = await mit({}, { state: 'unclear', reason: 'notRead', connected: false });
  assert.deepEqual(knoepfe(los), []);
  assert.match(los.text, /Verbindung/);
  // Jeder Grund, den der Server nennen kann, hat einen eigenen Text
  const texte = [];
  for (const reason of ['several', 'noAddress', 'unknownApp', 'disabled', 'notLinked', 'secure', 'notProgrammed', 'password']) texte.push((await mit({ off: reason })).text);
  assert.equal(new Set(texte).size, 8);
});

test('beim Öffnen fragt das Fenster das Modul einmal, aber nur mit Verbindung und nicht endlos', async () => {
  const x = aufbau({ stand: { state: 'unclear', reason: 'notRead', connected: false }, lesen: { state: 'unclear', reason: 'noAnswer' } });
  await zeige(x);
  assert.deepEqual(x.nur('read'), []);
  x.stand = { ...x.stand, connected: true };
  await x.takt(); await ruhe();
  assert.deepEqual(x.nur('read'), ['read']);
  await x.takt(); await ruhe(); await x.takt(); await ruhe();
  assert.deepEqual(x.nur('read'), ['read'], 'nach „keine Antwort“ fragt nur noch der Nutzer');
});

test('öffnet sich ein weiterer Platz, wird neu gefragt: Der alte Stand kann überholt sein', async () => {
  const x = aufbau({ stand: { state: 'off' }, lesen: { state: 'on' } });
  await zeige(x);
  assert.deepEqual([x.nur('read'), x.guard.facts('p').word], [['read'], 'Schutz an']);
  x.guard.show('mcp', ['p']);
  await ruhe(); await ruhe();
  assert.deepEqual(x.nur('read'), ['read', 'read']);
  x.guard.show('mcp', ['p']);
  await x.takt(); await ruhe();
  assert.deepEqual(x.nur('read'), ['read', 'read'], 'nur beim Öffnen');
});

test('ein Status, den das Modul nie meldet, wird nicht abgefragt', async () => {
  const x = aufbau({ stand: { state: 'unclear', reason: 'notRead', blocked: { ...FREI, status: 'disabled' } } });
  await zeige(x);
  assert.deepEqual(x.nur('read'), []);
});

test('nachgesehen wird nur, solange ein Projekt zu sehen und das Fenster sichtbar ist', async () => {
  const x = aufbau();
  await zeige(x);
  assert.deepEqual(x.nur('get'), ['get']);
  x.sichtbar = false;
  await x.takt();
  assert.deepEqual(x.nur('get'), ['get']);
  x.guard.show('test', []);
  assert.equal(x.takt, null);
});

test('eine Meldung des Servers holt den neuen Stand, ein Fehler dabei heißt unklar', async () => {
  const x = aufbau();
  await zeige(x);
  let mal = 0;
  x.guard.subscribe(() => { mal += 1; });
  x.stand = { ...x.stand, state: 'off' };
  x.guard.onEvent({ prj: 'fremd' });
  x.guard.onEvent({ prj: 'p' });
  await ruhe();
  assert.equal(x.guard.facts('p').word, 'Schutz aus');
  assert.deepEqual([mal, x.nur('get').length], [1, 2]);
  x.kaputt = true;
  x.guard.onEvent({ prj: 'p' });
  await ruhe();
  assert.deepEqual([x.guard.facts('p').word, x.guard.facts('p').tone], ['Schutz unklar', 'unclear']);
});

test('eine alte Antwort überschreibt keine neuere', async () => {
  let los;
  const antworten = [new Promise((r) => { los = r; }), Promise.resolve({ ...STAND, state: 'off' })];
  const guard = createGuard({ api: { get: () => antworten.shift(), read: () => new Promise(() => {}) }, every: () => () => {}, visible: () => true });
  guard.show('test', ['p']);
  guard.onEvent({ prj: 'p' });
  await ruhe();
  los(STAND);
  await ruhe();
  assert.equal(guard.facts('p').word, 'Schutz aus');
});

test('schalten: ein Auftrag zugleich, dabei keine Knöpfe, danach der Stand des Moduls', async () => {
  const x = aufbau();
  await zeige(x);
  let los;
  x.ergebnis = { off: new Promise((r) => { los = r; }) };
  const laeuft = x.guard.act('p', 'off');
  x.guard.act('p', 'off');
  assert.deepEqual([x.guard.facts('p').word, knoepfe(x.guard.facts('p')), x.nur('off')], ['Schutz an', [], ['off']]);
  assert.match(x.guard.facts('p').wait, /Finger/);
  x.stand = { ...x.stand, busy: 'off' };
  x.guard.onEvent({ prj: 'p' });
  await ruhe();
  assert.match(x.guard.facts('p').wait, /Modul/);
  x.stand = { ...x.stand, busy: null };
  los({ ok: true });
  assert.deepEqual(await laeuft, { ok: true });
  assert.deepEqual([x.guard.facts('p').word, x.guard.facts('p').wait, x.rufe.find(([k]) => k === 'off')], ['Schutz aus', '', ['off', 'p', 'de']]);
});

test('ein Klick während der Abfrage schaltet genau einmal', async () => {
  const x = aufbau();
  await zeige(x);
  const lesen = x.guard.read('p');
  const aus = x.guard.act('p', 'off');
  x.guard.act('p', 'off');
  await Promise.all([lesen, aus]);
  assert.deepEqual([x.nur('read', 'off'), x.guard.facts('p').word, x.guard.facts('p').wait], [['read', 'read', 'off'], 'Schutz aus', '']);
});

test('die Abfrage läuft erst zu Ende, und solange bleibt der Auftrag vorgemerkt', async () => {
  let los; let fertig;
  const rufe = [];
  const guard = createGuard({ api: { get: async () => STAND, read: () => new Promise((r) => { los = () => r({ ...STAND, result: { ok: true } }); }) }, every: () => () => {}, visible: () => true,
    bridge: { off: () => { rufe.push('off'); return new Promise((r) => { fertig = () => r({ ok: true }); }); } } });
  guard.show('test', ['p']);
  await ruhe(); await ruhe();
  const aus = guard.act('p', 'off');
  await ruhe();
  assert.deepEqual(rufe, []);
  los();
  await ruhe();
  assert.deepEqual(await guard.act('p', 'off'), { ok: false, reason: 'busy' });
  fertig();
  await aus;
  assert.deepEqual(rufe, ['off']);
});

test('eine Meldung zum alten Stand verschwindet mit ihm', async () => {
  const x = aufbau();
  await zeige(x);
  x.ergebnis = { off: { ok: false, reason: 'busy' } };
  await x.guard.act('p', 'off');
  assert.notEqual(x.guard.facts('p').note, '');
  x.stand = { ...x.stand, state: 'off' };
  x.guard.onEvent({ prj: 'p' });
  await ruhe();
  assert.equal(x.guard.facts('p').note, '');
});

test('scheitert es, steht der Grund dort, bis etwas anderes geschieht; ein Abbruch ist kein Fehler', async () => {
  const x = aufbau();
  await zeige(x);
  for (const [reason, muster] of [['noFinger', /Finger/], ['busy', /läuft/], ['fingerBusy', /Touch ID/], ['refused', /abgelehnt/], ['irgendwas', /nicht geklappt/]]) {
    x.ergebnis = { off: { ok: false, reason } };
    await x.guard.act('p', 'off');
    assert.match(x.guard.facts('p').note, muster);
    assert.deepEqual(knoepfe(x.guard.facts('p')), ['off']);
  }
  x.ergebnis = { off: { ok: false, reason: 'cancelled' } };
  await x.guard.act('p', 'off');
  assert.equal(x.guard.facts('p').note, '');
  x.ergebnis = { off: Promise.reject(new Error('geheim')) };
  assert.equal((await x.guard.act('p', 'off')).ok, false);
  assert.doesNotMatch(x.guard.facts('p').note, /geheim/);
});

test('vor dem Programmieren: aus geht sofort los, an fragt erst und schaltet dann aus', async () => {
  const aus = aufbau({ stand: { state: 'off' } });
  assert.equal(await aus.guard.beforeProgram('p'), true);
  assert.deepEqual([aus.nur('read'), aus.fragen], [['read'], []]);
  const ohne = aufbau({ stand: { module: null } });
  assert.equal(await ohne.guard.beforeProgram('p'), true);
  assert.deepEqual(ohne.nur('read', 'off'), []);
  const an = aufbau({ antworten: ['off'] });
  assert.equal(await an.guard.beforeProgram('p'), true);
  assert.deepEqual([an.nur('read', 'off'), an.fragen.length, an.fragen[0].buttons.map((b) => b.value)], [['read', 'off'], 1, ['off', false]]);
  const nein = aufbau({ antworten: [false] });
  assert.equal(await nein.guard.beforeProgram('p'), false);
  assert.deepEqual(nein.nur('off'), []);
});

test('klappt das Ausschalten nicht, wird nicht programmiert, sondern mit dem Grund noch einmal gefragt', async () => {
  const x = aufbau({ antworten: ['off', false] });
  x.ergebnis = { off: { ok: false, reason: 'refused' } };
  assert.equal(await x.guard.beforeProgram('p'), false);
  assert.equal(x.fragen.length, 2);
  assert.match(x.fragen[1].text, /abgelehnt/);
  const abbruch = aufbau({ antworten: ['off'] });
  abbruch.ergebnis = { off: { ok: false, reason: 'cancelled' } };
  assert.equal(await abbruch.guard.beforeProgram('p'), false);
  assert.equal(abbruch.fragen.length, 1, 'wer den Finger abbricht, wird nicht noch einmal gefragt');
});

test('unklar oder nicht schaltbar: warnen, aber weitermachen lassen', async () => {
  for (const o of [{ lesen: { state: 'unclear', reason: 'noAnswer' } }, { bruecke: false }, { stand: { blocked: { ...FREI, off: 'notProgrammed' } } }]) {
    const x = aufbau({ ...o, antworten: ['go'] });
    assert.equal(await x.guard.beforeProgram('p'), true);
    assert.deepEqual([x.fragen.length, x.fragen[0].buttons.map((b) => b.value), x.nur('off')], [1, ['go', false], []]);
    assert.equal(await x.guard.beforeProgram('p'), false);
  }
  const nie = aufbau({ stand: { state: 'unclear', reason: 'notRead', blocked: { ...FREI, status: 'disabled' } } });
  assert.deepEqual([await nie.guard.beforeProgram('p'), nie.fragen.length], [true, 0], 'was die App nie wissen kann, fragt sie nicht jedes Mal');
  const weg = aufbau();
  weg.kaputt = true;
  assert.equal(await weg.guard.beforeProgram('p'), true, 'ein Fehler hier hält das Programmieren nicht auf');
});

test('ist das Modul beschäftigt, zählt der letzte bekannte Stand', async () => {
  const x = aufbau({ stand: { state: 'off' } });
  x.leseErgebnis = { ok: false, reason: 'busy' };
  assert.equal(await x.guard.beforeProgram('p'), true);
  assert.equal(x.fragen.length, 0);
});

test('nach dem Programmieren bietet eine Zeile das Einschalten an, aber nichts schaltet von selbst', async () => {
  const x = aufbau({ stand: { state: 'off' } });
  await x.guard.afterProgram('p', { running: () => true });
  assert.equal(x.guard.offered(), null, 'es läuft noch etwas');
  await x.guard.afterProgram('p', { running: () => false });
  assert.deepEqual([x.guard.offered(), x.nur('on')], ['p', []]);
  const zeile = createGuardOffer(x.guard, { nameOf: () => 'Musterhaus' });
  assert.equal(zeile.node.hidden, false);
  assert.match(zeile.node.textContent, /Musterhaus/);
  zeile.node.alle((k) => k.dataset.guard === 'on')[0].dispatchEvent(new Event('click'));
  await ruhe(); await ruhe();
  assert.deepEqual([x.nur('on'), x.guard.offered(), zeile.node.hidden], [['on'], null, true]);
  x.stand = { ...x.stand, state: 'off' };
  await x.guard.afterProgram('p', { running: () => false });
  zeile.node.alle((k) => k.dataset.guard === 'dismiss')[0].dispatchEvent(new Event('click'));
  assert.deepEqual([x.guard.offered(), zeile.node.hidden], [null, true]);
  await x.guard.afterProgram('p', { running: () => false });
  await x.guard.beforeProgram('p');
  assert.equal(x.guard.offered(), null, 'beim nächsten Programmieren verschwindet sie');
  const an = aufbau();
  await an.guard.afterProgram('p', { running: () => false });
  assert.equal(an.guard.offered(), null);
  an.stand = { ...an.stand, state: 'off' };
  an.guard.onEvent({ prj: 'p' });
  await ruhe();
  assert.equal(an.guard.offered(), null, 'ein späteres Ausschalten hat nichts mit dem Programmieren zu tun');
  const browser = aufbau({ bruecke: false, stand: { state: 'off' } });
  await browser.guard.afterProgram('p', { running: () => false });
  assert.equal(browser.guard.offered(), null);
});

test('die Tafel: ein Klick schaltet, und gleicher Stand baut sie nicht neu', async () => {
  const x = aufbau();
  await zeige(x);
  const tafel = guardPanel(x.guard, 'p').node;
  assert.match(tafel.textContent, /Sicherheitsmodus ist an/);
  const [knopf] = tafel.alle((k) => k.tagName === 'BUTTON');
  x.guard.show('anderes', ['q']);
  x.guard.onEvent({ prj: 'p' });
  await ruhe();
  assert.equal(tafel.alle((k) => k.tagName === 'BUTTON')[0], knopf);
  knopf.dispatchEvent(new Event('click'));
  await ruhe(); await ruhe();
  assert.deepEqual(x.nur('off'), ['off']);
  assert.match(tafel.textContent, /Sicherheitsmodus ist aus/);
});

test('auf der Seite eines Geräts erscheint die Tafel, sobald feststeht, dass es das Modul ist', async () => {
  const x = aufbau();
  const [modul, anderes] = ['d', 'e'].map((dev) => guardPanel(x.guard, 'p', { dev }).node);
  assert.deepEqual([modul.hidden, anderes.hidden], [true, true]);
  await zeige(x);
  assert.deepEqual([modul.hidden, anderes.hidden], [false, true]);
});

test('das Schild in der Leiste: nur mit Modul, und es zeigt denselben Stand', async () => {
  const x = aufbau();
  let mal = 0;
  const schild = createGuardShield(x.guard, { onChange: () => { mal += 1; } });
  const [knopf, klappe] = schild.nodes;
  assert.equal(knopf.hidden, true);
  schild.show('p');
  await ruhe(); await ruhe();
  assert.deepEqual([knopf.hidden, knopf.textContent.trim(), knopf.popoverTargetElement === klappe, mal > 0], [false, 'Schutz an', true, true]);
  x.stand = { ...x.stand, state: 'off' };
  x.guard.onEvent({ prj: 'p' });
  await ruhe();
  assert.equal(knopf.textContent.trim(), 'Schutz aus');
  schild.show(null);
  assert.deepEqual([knopf.hidden, x.takt], [true, null]);
});

// Nach einem Merge von OpenKNX: Fehlt einer dieser Anschlüsse, ginge der Schutz im Fenster still verloren.
test('die Anschlüsse in den Dateien von OpenKNX sind noch da', () => {
  for (const [datei, ...stellen] of [
    ['shared/platform/api-client.js', "call('GET', `guard/${enc(prj)}`", "call('POST', `guard/${enc(prj)}/read`"],
    ['editor/server/app.js', 'createLastValues({ hide: hidden.telegram })'],
    ['shared/ui/server-watch.js', 'ctx.guard?.onEvent(data)'],
    ['shared/ui/project-shell.js', 'ctx.guard = createGuard(', 'ctx.guard?.afterProgram('],
    ['shared/ui/project-bar.js', 'createGuardShield(p.guard', 'shield?.show('],
    ['shared/ui/project-render.js', 'guard: ctx.guard', 'guardProject:'],
    ['shared/ui/project-menu.js', 'ctx.guard?.beforeProgram(root.id)'],
    ['shared/ui/extensions-context.js', 'ctx.guard?.beforeProgram(st.prj)'],
    ['shared/ui/project-device-props.js', 'guardPanel(ctx.guard'],
    ['editor/extensions/shared/symbols/ui/controller.js', 'context.serverTask.ready?.()'],
    ['editor/ui/mcp/index.js', 'guard: ctx.guard'], ['editor/ui/mcp/log.js', 'guardPanel(guard'],
    ['shared/design/openknx.css', 'components/guard.css'],
  ]) {
    const quelle = fs.readFileSync(new URL(`../../src/${datei}`, import.meta.url), 'utf8');
    assert.deepEqual(stellen.filter((s) => !quelle.includes(s)), [], datei);
  }
});

test('jeder Text hat eine englische Fassung', () => {
  const { has } = createI18n('en');
  for (const datei of ['guard.js', 'guard-panel.js']) {
    const texte = [...fs.readFileSync(new URL(`../../src/shared/ui/${datei}`, import.meta.url), 'utf8').matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]);
    assert.ok(texte.length, datei); assert.deepEqual(texte.filter((s) => !has(s)), [], datei);
  }
});

test('wird das Projekt während der Abfrage gesperrt, fragt das Programmieren nicht nach dem Schutz', async () => {
  const x = aufbau({ lesen: { module: null, state: undefined, blocked: undefined, connected: undefined } });
  assert.equal(await x.guard.beforeProgram('p'), true);
  assert.deepEqual(x.fragen, []);
});
