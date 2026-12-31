// Sprung aus dem Katalog: Jede Adresse in „Im Projekt“ öffnet genau ihr Gerät; „Eigenschaften“ zeigt im Katalog kein Projektgerät. Erfundene Geräte, kein Fenster.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogUpdates } from '../../src/shared/ui/catalog-updates.js';
import { createProjectPropsTabs } from '../../src/shared/ui/project-props-tabs.js';
import { createCatalogJump } from '../../src/shared/ui/catalog-jump.js';

// Gerade genug Seite für Zellen und Knöpfe
class Knoten {
  constructor(tag) { this.tag = tag; this.kids = []; this.on = {}; this.attrs = {}; }
  setAttribute(k, v) { this.attrs[k] = v; }
  append(...kids) { this.kids.push(...kids); }
  addEventListener(type, fn) { this.on[type] = fn; }
  set textContent(v) { this.kids = [String(v)]; }
  get textContent() { return this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(''); }
}
let vorher;
before(() => { vorher = globalThis.document; globalThis.document = { createElement: (tag) => new Knoten(tag), createTextNode: (text) => String(text) }; });
after(() => { globalThis.document = vorher; });

const app = (nr, v) => `M-0001_A-${nr}-${v}-0000`;
const zeile = { key: 'z', p: { manufacturerId: 'M-0001' }, app: { id: app('0010', '14') }, order: 'A', manufacturer: 'Muster' };
const leer = { ...zeile, key: 'leer', app: { id: app('0099', '14') } };
const geraet = (id, address, nr = '0010', more = {}) => ({ id, address, appId: app(nr, '12'), order: 'A', maker: 'M-0001', manufacturer: 'Muster', name: 'Aktor', label: `${address} ${id}`, ...more });

function katalog(devices, more = {}) {
  const ziele = [];
  const u = createCatalogUpdates({ host: { querySelector: () => null }, api: {}, rows: () => [zeile, leer], project: () => ({ id: 'haus', name: 'Haus', devices }), redraw: () => {}, onDevice: (prj, dev) => ziele.push([prj, dev]), ...more });
  u.syncProject();
  const knoepfe = (r) => u.addressCell(r).kids.filter((k) => k.tag === 'button');
  return { u, ziele, knoepfe };
}
const klick = (b) => { let hielt = false; b.on.click({ stopPropagation: () => { hielt = true; } }); return hielt; };

test('Jede Adresse ist ein eigener Knopf und führt zu ihrem Gerät, die Zeile merkt davon nichts', () => {
  const { u, ziele, knoepfe } = katalog([geraet('b', '1.1.10'), geraet('a', '1.1.9')]);
  assert.equal(u.addressCell(zeile).textContent, '1.1.9, 1.1.10');
  const [a, b] = knoepfe(zeile);
  assert.deepEqual([klick(b), klick(a)], [true, true]);
  assert.deepEqual(ziele, [['haus', 'b'], ['haus', 'a']]);
});

test('Geräte ohne Adresse bleiben unterscheidbar', () => {
  const { ziele, knoepfe } = katalog([geraet('x', '1.1.-'), geraet('y', '1.1.-')]);
  const [x, y] = knoepfe(zeile);
  assert.match(x.attrs.title, /x/);
  assert.match(y.attrs.title, /y/);
  klick(y);
  assert.deepEqual(ziele, [['haus', 'y']]);
});

test('Auch Geräte, deren Produkt im Katalog fehlt, lassen sich öffnen', async () => {
  const pruefen = new Knoten('button');
  let fertig;
  const geprueft = new Promise((r) => { fertig = r; });
  const { u, ziele, knoepfe } = katalog([geraet('f', '1.1.5', '0077')], {
    host: { querySelector: (s) => (s === '#catalog-check' ? pruefen : null) },
    api: { onlineCatalog: { compare: async ({ items }) => ({ items: items.map(() => ({ state: 'none' })), uncovered: [] }) } },
    redraw: () => { if (u?.extraRows().length) fertig(); },
  });
  pruefen.on.click({});
  await geprueft;
  klick(knoepfe(u.extraRows()[0])[0]);
  assert.deepEqual(ziele, [['haus', 'f']]);
});

test('Ohne Gerät im Projekt steht ein Strich', () => {
  const { u, knoepfe } = katalog([geraet('a', '1.1.9')]);
  assert.equal(u.addressCell(leer).textContent, '–');
  assert.equal(knoepfe(leer).length, 0);
});

test('Bei mehreren Geräten nennt der Hinweis alle Adressen, auch wenn die Spalte sie abschneidet', () => {
  const { knoepfe } = katalog([geraet('b', '1.1.10'), geraet('a', '1.1.9')]);
  for (const k of knoepfe(zeile)) assert.match(k.attrs.title, /1\.1\.9, 1\.1\.10$/);
  assert.doesNotMatch(katalog([geraet('a', '1.1.9')]).knoepfe(zeile)[0].attrs.title, /\n/);
});

function sprung({ lowerOpen = true, focus = 'lower', active = 'haus' } = {}) {
  const d = { id: 'haus', lowerOpen, focus, project: { devices: [{ id: 'a' }] } };
  const orte = [];
  const jump = createCatalogJump({ P: { active, data: new Map([['haus', d]]) }, clearFocus: (prj, dev) => orte.push(`ohne Auswahl ${prj} ${dev}`), go: (h) => orte.push(h) });
  return { d, orte, jump };
}

test('Der Sprung öffnet Info und Applikation des Geräts in der oberen Hälfte', () => {
  const { d, orte, jump } = sprung();
  assert.equal(jump('haus', 'a'), true);
  assert.deepEqual(orte, ['ohne Auswahl haus a', '#/prj/haus/dev/a/app'], 'ein zuvor gewähltes Kommunikationsobjekt verdeckte sonst „Applikation“');
  assert.equal(d.focus, 'upper', 'sonst zeigt „Eigenschaften“ weiter das Gerät der unteren Hälfte');
});

test('Ist das Gerät oder das Projekt nicht mehr da, passiert nichts', () => {
  for (const [opts, prj, dev] of [[{}, 'haus', 'weg'], [{ active: 'anderes' }, 'haus', 'a'], [{}, 'fort', 'a']]) {
    const { d, orte, jump } = sprung(opts);
    assert.equal(jump(prj, dev), false);
    assert.deepEqual([orte, d.focus], [[], 'lower']);
  }
});

test('Im Katalog zeigt „Eigenschaften“ kein Gerät aus der unteren Hälfte des Projekts', () => {
  const lower = { panel: 'buildings', sel: { kind: 'dev', dev: 'a' } };
  const root = { id: 'haus', panel: 'groups', sel: { kind: 'root' }, lowerOpen: true, focus: 'lower', lower, project: { devices: [{ id: 'a' }] } };
  const ctx = { view: 'project', S: {} };
  const teile = { ctx, P: { active: 'haus', data: new Map([['haus', root]]) }, RO: false, api: {}, act: (d) => (d.focus === 'lower' ? d.lower : d), lowerDevOf: () => 'a',
    entryOf: () => null, itemOf: () => null };
  const sh = new Proxy(teile, { get: (o, k) => (k in o ? o[k] : () => null) });
  const { projectPropsTabs } = createProjectPropsTabs(sh);
  const reiter = () => projectPropsTabs()?.map(([k]) => k) ?? null;
  assert.deepEqual(reiter(), ['settings', 'comment', 'info'], 'im Projekt wie bisher');
  ctx.view = 'catalog';
  assert.equal(reiter(), null, 'im Katalog die Angaben zum Produkt');
  ctx.view = 'device';
  assert.equal(reiter(), null, 'auch bei einem aus dem Katalog geöffneten Produkt');
  ctx.S = { prj: 'haus', dev: 'a' };
  assert.deepEqual(reiter(), ['settings', 'comment', 'info'], 'beim Gerät im Projekt wie bisher');
});
