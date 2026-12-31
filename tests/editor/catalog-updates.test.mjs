// Abgleich im Katalog: Vergleich mit der gespeicherten Online-Liste, Teilauffrischung, Zuordnung zum Projekt, Kontingent. Erfundene Produkte, kein Netz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineCatalog, createOnlineCatalogRoutes, OC_PATHS } from '../../src/editor/core/online-catalog.js';
import { assignDevices, bestOffer, catalogDevices, devicesBehind, freeDownloads, knxOffer, openknxOffer, productSearchOffer, quotaAt, splitByQuota, stateOf } from '../../src/shared/core/catalog-updates.js';

const MARKT = '4dd6bb84-0eb7-4121-8c5c-40b5a0570fb6';
const eintrag = (maker, nr, version, order) => ({
  Id: `M-${maker.toString(16).toUpperCase().padStart(4, '0')}_H-${(order || "x").replace(" ", "-")}-${version}`, ProductName: `Produkt ${order}`, OrderNumber: order, ApplicationProgramName: 'App',
  ApplicationIdentifier: [maker >> 8, maker & 255, nr >> 8, nr & 255, version], ProductDefaultLanguage: 'de-DE',
});
function dienst(listen) {
  const abrufe = [];
  const daten = new Map();
  const fetch = async (url) => {
    const pfad = new URL(url).pathname;
    abrufe.push(pfad);
    if (pfad === OC_PATHS.markets) return new Response(JSON.stringify({ Version: 1, Markets: [{ Id: MARKT, DefaultName: 'Deutschland' }] }));
    if (pfad === OC_PATHS.manufacturers) return new Response(`<ArrayOfunsignedShort>${Object.keys(listen).map((m) => `<unsignedShort>${m}</unsignedShort>`).join('')}</ArrayOfunsignedShort>`);
    const m = Number(pfad.split('/').pop());
    return new Response(JSON.stringify({ ManufacturerId: m, ManufacturerName: `Hersteller ${m}`, Version: 1, Entries: listen[m] }));
  };
  const oc = createOnlineCatalog({ fetch, store: { get: async (k) => daten.get(k) ?? null, put: async (k, v) => { daten.set(k, structuredClone(v)); } }, unzip: () => new Map(), now: () => '2026-01-01T00:00:00Z' });
  const routes = createOnlineCatalogRoutes(oc, { newId: () => 'auftrag' });
  const compare = async (items, makers = []) => (await routes.handle({ method: 'POST', path: 'online-catalog/compare', body: { items, makers }, t: (s) => s })).json;
  const indexe = () => abrufe.filter((p) => p.includes('IndexForMarket')).map((p) => Number(p.split('/').pop())).sort((a, b) => a - b);
  return { oc, routes, compare, abrufe, indexe, leeren: () => { abrufe.length = 0; } };
}

test('Vergleich: höchste Version derselben Applikation, eigene Bestellnummer zuerst, leere Bestellnummern zählen nicht, kein Netz', async () => {
  const d = dienst({ 1: [eintrag(1, 0x10, 0x12, 'SA-8'), eintrag(1, 0x10, 0x14, 'SA 8'), eintrag(1, 0x10, 0x20, 'ANDERE'), eintrag(1, 0x99, 0x10, '')] });
  await d.oc.refresh();
  d.leeren();
  const { items, uncovered } = await d.compare([
    { base: 'M-0001_0010', order: 'SA8', maker: 1 }, { base: 'M-0001_0010', order: 'UNBEKANNT', maker: 1 },
    { base: 'M-0001_0011', order: 'SA8', maker: 1 }, { base: 'M-0001_0012', order: '', maker: 1 }, {},
  ], [1, 77]);
  assert.deepEqual(items.map((x) => [x.state, x.item?.versionNum ?? null]), [['found', 0x14], ['found', 0x20], ['unclear', null], ['none', null], ['none', null]]);
  assert.deepEqual(uncovered, [], 'eine vollständige Liste deckt alle Hersteller ab');
  assert.deepEqual(d.abrufe, []);
});

test('Auffrischen holt nur die genannten Hersteller und lässt die anderen und das Datum stehen', async () => {
  const listen = { 1: [eintrag(1, 0x10, 0x10, 'A')], 2: [eintrag(2, 0x20, 0x10, 'B')], 3: [eintrag(3, 0x30, 0x10, 'C')] };
  const d = dienst(listen);
  await d.oc.refresh();
  d.leeren();
  listen[1] = [eintrag(1, 0x10, 0x11, 'A')];
  listen[2] = [eintrag(2, 0x20, 0x11, 'B')];
  delete listen[3];
  const st = await d.oc.refresh(undefined, { manufacturers: [1, 3] });
  assert.deepEqual(d.indexe(), [1]);
  assert.equal(st.fetchedAt, '2026-01-01T00:00:00Z');
  const { items } = await d.compare([{ base: 'M-0001_0010' }, { base: 'M-0002_0020' }, { base: 'M-0003_0030' }]);
  assert.deepEqual(items.map((x) => x.item?.versionNum ?? null), [0x11, 0x10, null], 'Hersteller 3 führt KNX nicht mehr');
});

test('Ohne vollständige Liste entsteht eine Teilliste, die für den Online-Katalog als fehlend gilt', async () => {
  const d = dienst({ 1: [eintrag(1, 0x10, 0x10, 'A')], 2: [eintrag(2, 0x20, 0x10, 'B')] });
  assert.deepEqual((await d.compare([], [1, 2])).uncovered, [1, 2]);
  await Promise.all([d.oc.refresh(undefined, { manufacturers: [1] }), d.oc.refresh(undefined, { manufacturers: [9] })]);
  assert.deepEqual((await d.compare([], [1, 2, 9])).uncovered, [2]);
  assert.equal((await d.oc.status()).fetchedAt, null);
  assert.equal((await d.oc.search(undefined, 'Produkt')).missing, true);
  d.leeren();
  await d.oc.refresh(undefined, { manufacturers: [] });
  assert.deepEqual(d.indexe(), [], 'eine leere Auswahl ist nicht „alle“');
  assert.equal((await d.oc.refresh()).fetchedAt, '2026-01-01T00:00:00Z');
});

const app = (nr, v, maker = '0001') => `M-${maker}_A-${nr}-${v}-ABCD`;

test('Geräte gehören zur eigenen Version, sonst zur neueren; gibt es nur Älteres, fehlt das Produkt und zählt nur einmal', () => {
  const rows = [{ key: 'alt', appId: app('0010', '10'), order: 'A' }, { key: 'neu', appId: app('0010', '12'), order: 'A' }, { key: 'neuB', appId: app('0010', '12'), order: 'B' }];
  const g = (address, appId, order = 'A') => ({ id: `g${address}`, address, appId, order });
  const r = assignDevices(rows, [g('1.1.10', app('0010', '10')), g('1.1.9', app('0010', '10')), g('1.1.3', app('0010', '11'), 'B'), g('1.1.4', app('0010', '13')), g('1.1.5', app('0077', '10')), g('1.1.6', null)]);
  assert.deepEqual(Object.fromEntries(r.addresses), { alt: ['1.1.9', '1.1.10'], neuB: ['1.1.3'] });
  assert.deepEqual(r.missing.map((m) => [m.base, m.v, m.addresses]), [['M-0001_0010', 0x13, ['1.1.4']], ['M-0001_0077', 0x10, ['1.1.5']]]);
  assert.deepEqual(r.missing.map((m) => m.devices.map((d) => [d.id, d.address])), [[['g1.1.4', '1.1.4']], [['g1.1.5', '1.1.5']]]);
  assert.deepEqual(r.devicesByRow.get('alt').map((d) => d.id), ['g1.1.9', 'g1.1.10']);
});

test('Geräte mit älterer Version als im Katalog bleiben sichtbar, auch wenn die neue schon geladen ist', () => {
  const g = (address, v) => ({ id: `g${address}`, address, appId: app('0010', v), order: 'A' });
  const zeile = (v) => ({ key: v, appId: app('0010', v), order: 'A' });
  const nurNeu = assignDevices([zeile('14')], [g('1.1.10', '12'), g('1.1.9', '10'), g('1.1.3', '14')]).devicesByRow;
  const b = devicesBehind(nurNeu.get('14'), 0x14);
  assert.deepEqual([b.devices.map((d) => d.address), b.versions, b.top], [['1.1.9', '1.1.10'], [0x10, 0x12], 0x14]);
  const beide = assignDevices([zeile('10'), zeile('14')], [g('1.1.9', '10'), g('1.1.3', '14')]).devicesByRow;
  assert.deepEqual(devicesBehind(beide.get('10'), 0x14).devices, [{ id: 'g1.1.9', address: '1.1.9', v: 0x10 }]);
  assert.equal(devicesBehind(beide.get('14'), 0x14), null);
  assert.equal(devicesBehind(undefined, 0x14), null);
});

test('Projektgeräte: Angaben aus Gerät und Produktdatei', () => {
  const entries = new Map([['p', { id: 'p', manufacturerId: 'M-0001', manufacturer: 'Muster', apps: [{ id: app('0010', '10'), name: 'Schalten', number: '16' }], items: [{ appId: app('0010', '10'), name: 'Aktor', medium: ['TP'], product: { orderNumber: 'A' } }] }]]);
  const [d, ...rest] = catalogDevices([{ id: 'a', pid: 'p', appId: app('0010', '10'), address: '1.1.1', name: 'Flur', product: { orderNumber: 'A' } }, { address: '1.1.2' }], entries);
  assert.deepEqual([d.id, d.label], ['a', '1.1.1 Flur']);
  assert.deepEqual([d.manufacturer, d.maker, d.name, d.medium, d.appName, d.address, rest.length], ['Muster', 'M-0001', 'Aktor', 'TP', 'Schalten', '1.1.1', 0]);
});

test('Zustände im Katalog und bei fehlenden Produkten', () => {
  const online = (v) => ({ v });
  const s = (v, top, on, more) => stateOf({ v, top, online: on && online(on), ...more });
  assert.deepEqual([s(16, 16, 18), s(16, 18, 18), s(18, 18, 18), s(18, 18, 17), s(16, 16, 0), s(16, 16, 0, { unclear: true }), s(16, 16, 0, { searched: true })],
    ['newer', 'superseded', 'current', 'current', 'notFound', 'unclear', 'notFoundAnywhere']);
  assert.deepEqual([s(16, null, 16), s(16, null, 18), s(16, null, 15), s(16, null, 0)], ['missing', 'newer', 'notFound', 'notFound']);
  assert.equal(stateOf({ v: 16, top: 16, online: { v: null } }), 'unclear');
  // Ohne gespeicherte Liste des Herstellers (etwa nach einem Projektwechsel) nicht „nicht gefunden“ behaupten
  assert.deepEqual([s(16, 16, 0, { unlisted: true }), s(16, null, 0, { unlisted: true }), s(16, 16, 0, { unlisted: true, searched: true }), s(16, 16, 18, { unlisted: true })],
    ['notChecked', 'notChecked', 'notFoundAnywhere', 'newer']);
});

test('OpenKNX: Version aus Haupt- und Nebenzahl, Vorabversionen nur zur Vorabfassung', () => {
  const it = (version, more) => ({ id: version, appId: '$A011', appType: 'release', version, prerelease: false, ...more });
  const best = (items, base = 'M-00FA_A011') => openknxOffer(items, base);
  assert.deepEqual([best([it('3.4.9'), it('3.5.1'), it('3.10'), it('4.0', { prerelease: true })]).v], [0x3A]);
  assert.equal(best([it('2.1', { appType: 'beta', prerelease: true })]).v, 0x21);
  assert.equal(best([it('16.0')]).v, null);
  assert.deepEqual([best([]), best([it('1.0')], 'M-0001_A011')], [null, null]);
});

test('Product Search Database: nur Dateien mit derselben Applikation, die neueste zählt', () => {
  const o = productSearchOffer([{ id: 'a', apps: ['M-0001_0010_12'] }, { id: 'b', apps: ['M-0001_0099_30', 'M-0001_0010_14'] }], 'M-0001_0010');
  assert.deepEqual([o.item.id, o.v, o.version], ['b', 0x14, '1.4']);
  assert.equal(productSearchOffer([{ id: 'a', apps: ['M-0001_0099_12'] }], 'M-0001_0010'), null);
});

test('Knappes Kontingent: Freie Quellen immer, aus der Datenbank nur was passt, schon Geholtes kostet nichts', () => {
  const db = (id) => ({ id, source: 'productSearch' });
  const alle = [db('a'), db('b'), knxOffer({ id: 'k', versionNum: 1 }), db('c')];
  const teile = (quota, da) => { const r = splitByQuota(alle, quota, da); return [r.now.map((o) => o.id), r.later.map((o) => o.id)]; };
  assert.deepEqual(teile({ used: 9, limit: 10, remaining: 1 }), [['a', 'knx:k'], ['b', 'c']]);
  assert.deepEqual(teile({ used: 10, limit: 10, remaining: 0 }, (o) => o.id === 'c'), [['knx:k', 'c'], ['a', 'b']]);
  assert.deepEqual(teile({ used: 50, limit: 0, remaining: null })[1], [], '0 heißt unbegrenzt');
  assert.deepEqual(teile(null)[1], [], 'ohne Auskunft entscheidet der Dienst');
});

test('Mehrere Quellen: die höchste Version zählt, ein älterer Fund verdeckt sie nicht', () => {
  const knx = { source: 'knx', v: 0x12 }, db = { source: 'productSearch', v: 0x14 }, offen = { source: 'openknx', v: null };
  assert.equal(bestOffer([null, knx, db]), db);
  assert.equal(stateOf({ v: 0x14, top: null, online: bestOffer([null, knx, db]), searched: true }), 'missing');
  assert.equal(bestOffer([null, knx, { ...db, v: 0x12 }]), knx);
  assert.deepEqual([bestOffer([offen, null, db]), bestOffer([offen, null, undefined]), bestOffer([null, undefined])], [db, offen, null]);
});

test('Nach dem Zurücksetzen um Mitternacht ist das Kontingent wieder frei', () => {
  const q = { used: 10, limit: 10, remaining: 0, resetAt: '2026-01-02T00:00:00.000Z' };
  assert.equal(freeDownloads(quotaAt(q, Date.parse('2026-01-01T23:59:00Z'))), 0);
  assert.equal(freeDownloads(quotaAt(q, Date.parse('2026-01-02T00:00:01Z'))), 10);
  assert.equal(quotaAt(null), null);
});
