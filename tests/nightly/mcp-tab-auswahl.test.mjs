// Die Auswahl im MCP-Tab, wenn das gewählte Projekt gelöscht wird. Das Fenster ist eine Attrappe: Hier zählen Adresse und Nachladen, nicht das Aussehen.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as warte } from 'node:timers/promises';

// Nimmt jeden Aufruf und jede Zuweisung hin
const attrappe = () => new Proxy(() => {}, {
  get(ziel, name) {
    if (name === Symbol.toPrimitive) return () => '';
    if (name === Symbol.iterator) return function* leer() {};
    if (!Object.hasOwn(ziel, name) || name === 'name' || name === 'length') Object.defineProperty(ziel, name, { value: attrappe(), configurable: true, writable: true });
    return ziel[name];
  },
  set(ziel, name, wert) { Object.defineProperty(ziel, name, { value: wert, configurable: true, writable: true }); return true; },
  apply: () => attrappe(),
});
class Beobachter { observe() {} }
const vorher = {};
const setze = (name, value) => { vorher[name] = Object.getOwnPropertyDescriptor(globalThis, name); Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); };
const adresse = { hash: '' };
setze('document', { hidden: true, createElement: attrappe, createElementNS: attrappe, createTextNode: attrappe, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, documentElement: attrappe() });
setze('window', { matchMedia: attrappe, addEventListener() {} });
setze('location', adresse);
setze('history', { state: null, replaceState: (_, __, hash) => { adresse.hash = hash; } });
setze('navigation', undefined);
setze('ResizeObserver', Beobachter);
setze('MutationObserver', Beobachter);
after(() => { for (const [name, alt] of Object.entries(vorher)) if (alt) Object.defineProperty(globalThis, name, alt); else delete globalThis[name]; });
const { createMcp } = await import('../../src/editor/ui/mcp/index.js');

const NACHLADEN_MS = 200; // länger, als der Tab mit dem Nachladen wartet
const bis = async (fertig) => { for (let i = 0; i < 200 && !fertig(); i++) await warte(20); await warte(20); };
const projekt = (id) => ({ id, name: id, locked: false, open: true, devices: [] });
async function aufbau({ view = 'mcp', param } = {}) {
  let geholt = 0;
  const stand = { on: true, seq: 1, entries: [], projects: [projekt('a'), projekt('b')] };
  const mcp = createMcp({ view, config: { api: { claudeLive: { get: async () => { geholt += 1; return structuredClone(stand); } } } }, renderTabs() {} });
  adresse.hash = view !== 'mcp' ? '#/start' : param ? `#/mcp/b/${param}` : '#/mcp/b';
  mcp.render(attrappe(), 'b', param);
  await bis(() => geholt > 0);
  const loesche = async (dabei = () => {}) => { const bisher = geholt; stand.projects.pop(); mcp.onEvent('mcp', { seq: 2, entries: [], stale: true }); dabei(); await bis(() => geholt > bisher); };
  return { mcp, loesche, geholt: () => geholt };
}

test('Wird das gewählte Projekt gelöscht, zeigt der Tab wieder alle, ohne Neustart', async () => {
  const { loesche } = await aufbau({ param: 'b~d' });
  assert.equal(adresse.hash, '#/mcp/b/b~d', 'solange es da ist, bleibt es gewählt');
  await loesche();
  assert.equal(adresse.hash, '#/mcp');
});

test('Liegt ein anderer Reiter vorn, springt nichts; der MCP-Reiter führt danach zu allen Projekten', async () => {
  const { mcp, loesche } = await aufbau({ view: 'device' });
  await loesche();
  assert.equal(adresse.hash, '#/start');
  mcp.tab((x) => x).onClick();
  assert.equal(adresse.hash, '#/mcp');
});

test('Wer während des Nachladens schon woanders hinklickt, bleibt dort', async () => {
  const { loesche } = await aufbau();
  // Die Ansicht wechselt erst, wenn das Projekt geladen ist, die Adresse sofort
  await loesche(() => { adresse.hash = '#/prj/a'; });
  assert.equal(adresse.hash, '#/prj/a');
});

test('Eine Meldung zu einem unbekannten Projekt holt den Stand neu', async () => {
  const { mcp, geholt } = await aufbau();
  const melde = async (seq, project) => {
    const bisher = geholt();
    mcp.onEvent('mcp', { seq, entries: [{ id: seq, rev: 1, kind: 'read', action: 'geraete', project, device: null, start: 1, end: 1, state: 'done', hidden: false }] });
    await warte(NACHLADEN_MS);
    return geholt() - bisher;
  };
  assert.deepEqual([await melde(2, 'a'), await melde(3, 'neu')], [0, 1]);
});
