// Geräte anlegen über den MCP-Server: im Katalog suchen, einfügen, kopieren, Applikation aktualisieren. Alles nur im Projekt.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { produktDatei, starteProjekt } from './mcp-projekt.mjs';
import { createCatalog } from '../../src/editor/server/claude/catalog.js';
import { createActions } from '../../src/editor/server/claude/actions.js';
import { changeResult } from '../../src/editor/server/claude/live-result.js';
import { walkGa } from '../../src/shared/core/group-addresses.js';
import { StoreError } from '../../src/editor/server/store/projects.js';
import { flushDeferred } from '../../src/editor/server/store/projects/deferred.js';

const GEHEIM = '7391';
const APP = (v) => `M-00FA_A-AF10-${v}-AF10`;

// Erfundenes Gerät mit einem Feld, das nach Zugangscode aussieht. In Version 1.2 passt „Helligkeit“ (Kanal 1) nur noch bis 15, und Objekt 3 fehlt.
function produkt(v, { offen = false } = {}) {
  const zip = new AdmZip(produktDatei(`testdevice-0010-def-v${v}`));
  const e = zip.getEntries().find((y) => /_A-[^/]+\.xml$/.test(y.entryName));
  let xml = e.getData().toString('utf8');
  const ersetze = (alt, neu) => { assert.ok(xml.includes(alt), alt); xml = xml.replace(alt, neu); };
  if (!offen) { ersetze('Name="K02_counter"', 'Name="K02_feld"'); ersetze('Text="Zählerstand" Value="-201"', 'Text="Zugangscode" Value="100"'); }
  if (v === 12) {
    ersetze(`Name="K01_level" ParameterType="${APP(12)}_PT-Prozent" Text="Helligkeit" Value="24"`, `Name="K01_level" ParameterType="${APP(12)}_PT-Halbbyte" Text="Helligkeit" Value="5"`);
    // Auch das gesperrte Feld fasst weniger: Ein eigener Wert fällt weg, und die Antwort darf es nicht nennen
    if (!offen) ersetze(`ParameterType="${APP(12)}_PT-Wort.20mit.20Vorzeichen" Text="Zugangscode" Value="100"`, `ParameterType="${APP(12)}_PT-Halbbyte" Text="Zugangscode" Value="10"`);
    ersetze(`<ComObjectRefRef RefId="${APP(12)}_O-3_R-301" />`, '');
  }
  zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

let x; let raum; let haus; let kueche; let global;
const geraete = async () => (await x.gut('geraete')).eintraege;
const verlauf = async () => (await x.gut('verlauf')).eintraege.filter((e) => !e.zurueckgenommen);
const katalog = async (angaben) => (await x.gut('katalogDurchsuchen', angaben)).eintraege;
const produktVon = async (version, suche = '0010') => (await katalog({ suche })).find((p) => p.version === version);
const parameter = async (geraet, name) => (await x.gut('parameter', { geraet, suche: name })).eintraege.find((p) => p.name === name);
const setze = async (geraet, name, wert) => x.gut('parameterSetzen', { geraet, werte: [{ ref: (await parameter(geraet, name)).ref, wert }] });
const zusammen = (...schritte) => ({ schritte: schritte.map(([werkzeug, angaben]) => ({ werkzeug, angaben })) });

// Jede Datei des Projekts außer Zwischenspeicher und Sicherungen. Eine Sicherung vor dem Übernehmen bleibt auch nach einem Fehler liegen.
function dateien(prj = x.prj) {
  flushDeferred();
  const ordner = (function finde(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) { const f = path.join(dir, e.name); if (e.name === prj) return f; const r = finde(f); if (r) return r; } return null; })(x.ordner);
  return Object.fromEntries(fs.readdirSync(ordner, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !path.relative(ordner, e.parentPath).split(path.sep).some((s) => ['cache', 'checkpoints'].includes(s))).map((e) => { const f = path.join(e.parentPath, e.name); return [path.relative(ordner, f), fs.readFileSync(f).toString('base64')]; }));
}
async function unveraendert(run) {
  const [vorher, schritte] = [dateien(), JSON.stringify(await x.gut('verlauf'))];
  const r = await run();
  const nachher = dateien();
  assert.deepEqual(Object.keys(nachher).sort(), Object.keys(vorher).sort());
  for (const k of Object.keys(vorher)) assert.ok(vorher[k] === nachher[k], `${k} ist anders als vorher`);
  assert.equal(JSON.stringify(await x.gut('verlauf')), schritte);
  return r;
}
// Lässt eine Funktion der App einmal scheitern, nachdem sie gearbeitet hat
async function kaputt(name, run) {
  const ctx = x.projects.testCtx;
  const echt = ctx[name];
  let da = 0;
  ctx[name] = (...a) => { echt(...a); da += 1; throw new Error(`Probe: ${name}`); };
  try { const r = await run(); assert.ok(da > 0, `${name} lief nicht`); return r; } finally { ctx[name] = echt; }
}

before(async () => {
  x = await starteProjekt({ produkte: { alt: produkt(11) }, geraete: [{ produkt: 'alt', name: 'Taster', address: '1.1.1' }] });
  global = { neu: x.locals.catalog.addProduct(produkt(12), 'neu.knxprod').entry, anderes: x.locals.catalog.addProduct(produktDatei('testdevice-0012-def'), 'anderes.knxprod').entry };
  haus = x.projects.addSpace(x.prj, { type: 'building', name: 'Haus' }).id;
  raum = x.projects.addSpace(x.prj, { parent: haus, type: 'room', name: 'Küche' }).id;
  x.projects.addLine(x.prj, 1, { address: 2 });
  const licht = x.projects.addGroupAddress(x.prj, { parent: null, name: 'Licht', address: 1 }).id;
  const schalten = x.projects.addGroupAddress(x.prj, { parent: licht, name: 'Schalten', address: 1 }).id;
  kueche = x.projects.addGroupAddress(x.prj, { parent: schalten, name: 'Küche', address: 1 }).id;
});
after(() => x?.ende());
// Jeder Test nimmt seine Schritte wieder zurück
beforeEach(async () => { await x.gut('verlaufSpringen', { bis: 'anfang' }); assert.deepEqual((await geraete()).map((d) => d.name), ['Taster']); });

test('Katalog: Projekt und App-Katalog zusammen, jedes Produkt einmal, mit Suche und lesbarer Version', async () => {
  const alle = await katalog();
  assert.equal(alle.length, 3);
  const [alt, neu, anderes] = [await produktVon('1.1'), await produktVon('1.2'), await produktVon('1.0', '0012')];
  assert.deepEqual([alt.imProjekt, neu.imProjekt, anderes.imProjekt], [true, false, false]);
  assert.deepEqual([alt.applikation, neu.applikation], [APP(11), APP(12)]);
  for (const p of alle) assert.ok(p.produkt && p.name && p.hersteller && typeof p.bestellnummer === 'string', JSON.stringify(p));
  // Liegt dasselbe Produkt in beiden Katalogen, steht es einmal da, und das im Projekt zählt
  const doppelt = x.locals.catalog.addProduct(produkt(11), 'alt.knxprod').entry;
  assert.deepEqual([(await katalog()).length, (await produktVon('1.1')).imProjekt], [3, true]);
  x.locals.catalog.removeProduct(doppelt.id);
  assert.deepEqual(await katalog({ suche: 'gibt es nicht' }), []);
  assert.equal((await x.gut('katalogDurchsuchen', { ab: 2 })).eintraege.length, 1);
  await x.abgelehnt('ungueltigeEingabe', 'katalogDurchsuchen', { suche: 5 });
});

test('Katalog für ein Gerät: nur neuere Fassungen seiner Applikation', async () => {
  const r = await x.gut('katalogDurchsuchen', { fuerGeraet: '1.1.1' });
  assert.deepEqual([r.geraet.adresse, r.version], ['1.1.1', '1.1']);
  assert.deepEqual(r.eintraege.map(({ applikation, version, imProjekt, einstellungenBleiben }) => ({ applikation, version, imProjekt, einstellungenBleiben })), [{ applikation: APP(12), version: '1.2', imProjekt: false, einstellungenBleiben: true }]);
  await x.abgelehnt('nichtGefunden', 'katalogDurchsuchen', { fuerGeraet: '9.9.9' });
  // Eine Kennung mit anderer Prüfsumme meint dieselbe Fassung
  assert.equal((await x.gut('applikationAktualisieren', { geraet: '1.1.1', applikation: APP(12).replace(/AF10$/, 'BEEF') })).nachher.version, '1.2');
});

test('Einfügen aus dem Projektkatalog: auf eine Linie, an eine Adresse, in einen Raum', async () => {
  const { produkt: p } = await produktVon('1.1');
  const r = await x.gut('geraetEinfuegen', { produkt: p, name: 'Flur', beschreibung: 'innen', raum, linie: '1.1' });
  assert.equal(r.vorher, null);
  assert.deepEqual(r.nachher, { id: r.nachher.id, adresse: r.nachher.adresse, name: 'Flur', raum: 'Haus › Küche', beschreibung: 'vorhanden', applikation: APP(11), version: '1.1' });
  assert.match(r.nachher.adresse, /^1\.1\.\d+$/);
  assert.equal((await verlauf()).at(-1).text, 'MCP: Gerät „Flur“ eingefügt');
  assert.equal((await x.gut('geraetEinfuegen', { produkt: p, adresse: '1.2.7' })).nachher.adresse, '1.2.7');
  // Ohne Ort bleibt es ohne Adresse, und die Antwort sagt es
  const ohne = await x.gut('geraetEinfuegen', { produkt: p });
  assert.deepEqual([ohne.nachher.adresse, /keine Adresse/.test(ohne.hinweis)], ['1.1.-', true]);
  assert.ok((await parameter(r.nachher.id, 'Startverzögerung')).wert === '5');

  await x.gut('zuruecknehmen');
  assert.equal((await geraete()).length, 3);
  const zurueck = await x.gut('verlaufSpringen', { bis: 'anfang' });
  assert.deepEqual(zurueck.schritte.at(-1).nachher, null);
  assert.equal(zurueck.schritte.at(-1).vorher.name, 'Flur');
});

test('Einfügen lehnt falsche Angaben ab, legt keine Linie an und ändert dabei nichts', async () => {
  const { produkt: p } = await produktVon('1.1');
  await unveraendert(async () => {
    for (const falsch of [{ produkt: undefined }, { produkt: 7 }, { name: ' ' }, { name: 3 }, { beschreibung: 1 }, { linie: '1' }, { linie: 1.1 }, { adresse: '1.1' }, { linie: '1.1', adresse: '1.1.9' }]) await x.abgelehnt('ungueltigeEingabe', 'geraetEinfuegen', { produkt: p, ...falsch });
    for (const fehlt of [{ produkt: 'M-00FA_X' }, { linie: '3.4' }, { adresse: '3.4.5' }, { raum: 'gibt-es-nicht' }]) await x.abgelehnt('nichtGefunden', 'geraetEinfuegen', { produkt: p, ...fehlt });
    assert.match((await x.abgelehnt('abgelehnt', 'geraetEinfuegen', { produkt: p, adresse: '1.1.1' })).error, /vergeben/);
    assert.match((await x.abgelehnt('abgelehnt', 'geraetEinfuegen', { produkt: p, raum: haus })).error, /keine Geräte liegen/);
  });
});

test('Einfügen aus dem Katalog der App übernimmt das Produkt ins Projekt, zusammen ein Schritt', async () => {
  const { produkt: p } = await produktVon('1.2');
  const vorher = dateien();
  const r = await x.gut('geraetEinfuegen', { produkt: p, name: 'Neu', linie: '1.1' });
  assert.deepEqual([r.nachher.applikation, r.nachher.version, (await produktVon('1.2')).imProjekt], [APP(12), '1.2', true]);
  assert.match(r.hinweis, /Projektkatalog/);
  assert.equal((await verlauf()).length, 1);
  assert.ok((await parameter(r.nachher.id, 'Startverzögerung')).wert === '5');
  await x.gut('zuruecknehmen');
  assert.deepEqual(Object.keys(dateien()).filter((k) => k.includes('M-00FA')).sort(), Object.keys(vorher).filter((k) => k.includes('M-00FA')).sort());
  assert.equal((await produktVon('1.2')).imProjekt, false);
  // Und wieder vor
  const { schritt } = (await x.gut('verlauf')).eintraege.at(-1);
  assert.equal((await x.gut('verlaufSpringen', { bis: schritt })).schritte[0].nachher.name, 'Neu');
  assert.equal((await parameter(r.nachher.id, 'Startverzögerung')).wert, '5');
});

test('scheitert das Einfügen, sind Projekt, Produktdaten und Verlauf wie vorher', async () => {
  const { produkt: p } = await produktVon('1.2');
  // Belegte Adresse: Das Produkt war da schon übernommen
  await unveraendert(() => x.abgelehnt('abgelehnt', 'geraetEinfuegen', { produkt: p, adresse: '1.1.1' }));
  assert.equal((await produktVon('1.2')).imProjekt, false);
  // Danach geht es ohne Rest
  assert.equal((await x.gut('geraetEinfuegen', { produkt: p, adresse: '1.1.9' })).nachher.adresse, '1.1.9');
});

test('Liegt dieselbe Version mit anderem Inhalt schon im Projekt, zählt die im Projekt', async () => {
  const fremd = x.locals.catalog.addProduct(produkt(11, { offen: true }), 'fremd.knxprod').entry;
  try {
    const p = await produktVon('1.1');
    assert.equal(p.imProjekt, true);
    const r = await x.gut('geraetEinfuegen', { produkt: p.produkt });
    assert.equal(r.nachher.applikation, APP(11));
    assert.equal((await parameter(r.nachher.id, 'Zugangscode')).gesperrt, true);
  } finally { x.locals.catalog.removeProduct(fremd.id); }
});

test('Kennt das Projekt die Applikation, aber eine Bestellnummer nicht: Sie kommt dazu oder es bleibt alles, wie es war', async () => {
  const mal2 = (zip, name, tag, von, nach) => { const xml = zip.getEntry(name).getData().toString('utf8'); const [zeile] = new RegExp(`<${tag} [^>]*/>`).exec(xml); assert.ok(zeile.includes(von)); zip.updateFile(name, Buffer.from(xml.replace(zeile, `${zeile}${zeile.replaceAll(von, nach)}`), 'utf8')); };
  const datei = ({ hardware, katalogzeile, anders }) => {
    const zip = new AdmZip(produktDatei('testdevice-0013-def'));
    if (hardware) mal2(zip, 'M-00FA/Hardware.xml', 'Product', 'DEF', 'ZWO');
    if (katalogzeile) mal2(zip, 'M-00FA/Catalog.xml', 'CatalogItem', '.2DDEF', '.2DZWO');
    if (anders) { const e = zip.getEntries().find((y) => /_A-[^/]+\.xml$/.test(y.entryName)); zip.updateFile(e.entryName, Buffer.from(e.getData().toString('utf8').replace(/Text="[^"]+"/, 'Text="Anders"'), 'utf8')); }
    return zip.toBuffer();
  };
  const erstes = x;
  // Fehlt nur die Katalogzeile, ergänzt die App nur die Liste. Fehlt auch die Hardware, übernimmt sie die Datei neu.
  for (const hardware of [true, false]) {
    x = await starteProjekt({ produkte: { eins: datei({ hardware }) }, geraete: [{ produkt: 'eins', name: 'Eins', address: '1.1.1' }] });
    try {
      const stand = async () => (await katalog()).map((p) => [p.bestellnummer, p.imProjekt]);
      // Gleiche Version, anderer Inhalt: Ersetzt wird nie
      const { entry } = x.locals.catalog.addProduct(datei({ hardware: true, katalogzeile: true, anders: true }), 'anders.knxprod');
      if (!hardware) await unveraendert(async () => x.abgelehnt('nurImFenster', 'geraetEinfuegen', { produkt: (await katalog())[1].produkt, adresse: '1.1.2' }));
      x.locals.catalog.removeProduct(entry.id);

      x.locals.catalog.addProduct(datei({ hardware: true, katalogzeile: true }), 'zwei.knxprod');
      assert.deepEqual(await stand(), [['TD-0013-DEF', true], ['TD-0013-ZWO', false]]);
      const { produkt: p } = (await katalog())[1];
      await unveraendert(() => x.abgelehnt('abgelehnt', 'geraetEinfuegen', { produkt: p, adresse: '1.1.1' }));
      assert.equal((await x.gut('geraetEinfuegen', { produkt: p, adresse: '1.1.2' })).nachher.adresse, '1.1.2');
      assert.deepEqual(await stand(), [['TD-0013-DEF', true], ['TD-0013-ZWO', true]]);
      await x.gut('zuruecknehmen');
      assert.deepEqual(await stand(), [['TD-0013-DEF', true], ['TD-0013-ZWO', false]]);
    } finally { await x.ende(); x = erstes; }
  }
});

test('Kennt der Projekteintrag keine Katalogzeilen, wird bei einem Konflikt nie ein anderes Produkt eingefügt', async () => {
  // So sehen Einträge aus einer Projektdatei aus: nur Hardware, hier mit einer anderen Bestellnummer
  const { produkt: p } = await produktVon('1.2');
  const [eintrag] = x.projects.listCatalog(x.prj);
  const ohneZeilen = { ...eintrag, items: [], apps: [{ ...eintrag.apps[0], id: APP(12) }], hardwareItems: [{ appId: APP(12), productRefId: 'M-00FA_X', product: { text: 'Anderes', orderNumber: 'ANDERS' } }] };
  const store = {
    ...x.projects, globalProducts: () => x.locals.catalog.listProducts(), listCatalog: () => [ohneZeilen], getCatalogEntry: () => ohneZeilen,
    addToCatalogUnsaved: () => { throw new StoreError(409, 'Konflikt', { conflict: { entries: [{ id: eintrag.id }] } }); },
    addDevice: () => assert.fail('fügt etwas anderes ein'),
  };
  await unveraendert(() => assert.throws(() => createActions(store).write.geraetEinfuegen({ prj: x.prj, produkt: p }).run(), (e) => e.extra?.code === 'nurImFenster'));
});

test('Katalog: fremde Hersteller und Nummern sind keine neuere Fassung, Einträge ohne Katalogzeile stehen einmal da', () => {
  const app = (number, version, more) => ({ id: `M-0001_A-${number}-${version}-ABCD`, number, version, replaces: [], name: 'A', ...more });
  const item = (a, order) => ({ id: `CI-${order}`, appId: a.id, name: order, product: { orderNumber: order } });
  const alt = app(7, 1);
  const eintraege = { projekt: { id: 'p', manufacturerId: 'M-0001', apps: [alt], items: [], hardwareItems: [{ appId: alt.id, productRefId: 'P-1', product: { text: 'Eins', orderNumber: 'N1' } }] }, global: [] };
  const store = { listCatalog: () => [eintraege.projekt], globalProducts: () => eintraege.global, knownVersions: () => [alt, app(7, 2, { replaces: [1] }), app(7, 3)] };
  const { katalogDurchsuchen, newer } = createCatalog({ store, project: () => ({}), deviceIn: () => ({ appId: alt.id }) });
  const eintrag = (id, maker, a, order) => ({ id, manufacturerId: maker, apps: [a], items: [item(a, order)] });
  // Dieselbe Bestellnummer mit derselben Applikation, einmal ohne und einmal mit Katalogzeile
  eintraege.global = [eintrag('g1', 'M-0001', alt, 'N1'), eintrag('g2', 'M-0001', alt, 'N2')];
  assert.deepEqual(katalogDurchsuchen({ prj: 'x' }).eintraege.map((e) => [e.produkt, e.bestellnummer, e.imProjekt]), [[`${alt.id}|P-1`, 'N1', true], ['CI-N2', 'N2', false]]);
  eintraege.global = [eintrag('g3', 'M-0001', app(7, 2, { replaces: [1] }), 'N3'), eintrag('g4', 'M-0002', app(7, 4), 'N4'), eintrag('g5', 'M-0001', app(8, 5), 'N5'), eintrag('g6', 'M-0001', app(7, 3), 'N6')];
  assert.deepEqual(newer('x', { appId: alt.id }).list.map((e) => [e.app.version, e.keeps]), [[3, false], [2, true]]);
});

test('Kopieren: Einstellungen immer, Verknüpfungen nur auf Wunsch, mit neuem Platz und Namen', async () => {
  await setze('1.1.1', 'Startverzögerung', 9);
  await x.gut('verknuepfen', { geraet: '1.1.1', ko: 'O-1', gruppenadresse: kueche });
  const r = await x.gut('geraetKopieren', { geraet: '1.1.1', name: 'Taster 2', raum, adresse: '1.2.8' });
  assert.deepEqual([r.vorher, r.kopieVon.adresse], [null, '1.1.1']);
  assert.deepEqual(r.nachher, { id: r.nachher.id, adresse: '1.2.8', name: 'Taster 2', raum: 'Haus › Küche', beschreibung: 'leer', applikation: APP(11), version: '1.1' });
  assert.equal((await parameter('1.2.8', 'Startverzögerung')).wert, '9');
  const links = async (geraet) => (await x.gut('kommunikationsobjekte', { geraet })).eintraege.find((k) => k.ko === 'O-1').gruppenadressen.map((g) => g.adresse);
  assert.deepEqual(await links('1.2.8'), []);
  assert.equal((await verlauf()).at(-1).text, 'MCP: Gerät Taster 2 als Kopie von 1.1.1 angelegt');
  const zweite = await x.gut('geraetKopieren', { geraet: '1.1.1', linie: '1.1', mitVerknuepfungen: true });
  assert.match(zweite.nachher.adresse, /^1\.1\.\d+$/);
  assert.deepEqual([await links(zweite.nachher.id), zweite.nachher.name], [['1/1/1'], 'Taster']);
  const ohne = await x.gut('geraetKopieren', { geraet: '1.1.1' });
  assert.deepEqual([ohne.nachher.adresse, /keine Adresse/.test(ohne.hinweis)], ['1.1.-', true]);
  const zurueck = await x.gut('zuruecknehmen');
  assert.deepEqual([zurueck.geraet, zurueck.vorher.id, zurueck.nachher], [undefined, ohne.nachher.id, null]);
});

test('Kopieren nimmt die Beschreibung nicht mit: An Kopien ließe sie sich sonst durchprobieren', async () => {
  await x.gut('geraetBeschriften', { geraet: '1.1.1', beschreibung: `WLAN ${GEHEIM}` });
  const r = await x.gut('geraetKopieren', { geraet: '1.1.1', adresse: '1.1.2' });
  assert.equal(r.nachher.beschreibung, 'leer');
  assert.match(r.hinweis, /Beschreibung/);
  assert.equal((await geraete()).find((d) => d.adresse === '1.1.1').beschreibung, 'vorhanden');
  // Richtig und falsch geraten sieht gleich aus
  for (const text of ['WLAN 0000', `WLAN ${GEHEIM}`]) {
    const { nachher } = await x.gut('geraetKopieren', { geraet: '1.1.1' });
    await x.gut('geraetBeschriften', { geraet: nachher.id, beschreibung: text });
    assert.match((await verlauf()).at(-1).text, /beschriftet/);
  }
});

test('Ändern sich beim Kopieren Gruppenschlüssel, sagt es die Antwort, ohne Verknüpfungen nicht', () => {
  let neu = false;
  const sicher = {
    ...x.projects, globalProducts: () => [],
    duplicateDevice: (prj, id, o) => { neu = o.links; return x.projects.duplicateDevice(prj, id, o); },
    // Der Merker an der Gruppenadresse ist alles, was die App davon zeigt
    readProjectShared: (prj) => { const p = structuredClone(x.projects.readProjectShared(prj)); if (neu) walkGa(p.groupAddresses, (n, kind) => { if (kind === 'ga') n.keyed = true; }); return p; },
  };
  for (const mitVerknuepfungen of [false, true]) {
    const r = createActions(sicher).write.geraetKopieren({ prj: x.prj, geraet: x.dev.Taster, mitVerknuepfungen }).run();
    assert.equal(/Gruppenschlüssel/.test(r.hinweis), mitVerknuepfungen);
    neu = false;
    x.projects.removeDevice(x.prj, r.nachher.id);
  }
});

test('Kopieren ganz oder gar nicht: Scheitert der Platz, bleibt keine Kopie zurück', async () => {
  await setze('1.1.1', 'Startverzögerung', 9);
  await unveraendert(async () => {
    assert.match((await x.abgelehnt('abgelehnt', 'geraetKopieren', { geraet: '1.1.1', adresse: '1.1.1' })).error, /vergeben/);
    for (const fehlt of [{ geraet: '9.9.9' }, { linie: '3.4' }, { adresse: '3.4.5' }, { raum: 'nein' }]) await x.abgelehnt('nichtGefunden', 'geraetKopieren', { geraet: '1.1.1', ...fehlt });
    for (const falsch of [{ linie: '1.1', adresse: '1.1.9' }, { name: '' }, { mitVerknuepfungen: 'ja' }]) await x.abgelehnt('ungueltigeEingabe', 'geraetKopieren', { geraet: '1.1.1', ...falsch });
  });
  assert.equal((await geraete()).length, 1);
});

test('Applikation aktualisieren: Einstellungen bleiben, die Antwort nennt, was nicht passte, und Zurücknehmen stellt alles her', async () => {
  await setze('1.1.1', 'Startverzögerung', 9);
  await setze('1.1.1', 'Helligkeit', 70);
  await x.gut('verknuepfen', { geraet: '1.1.1', ko: 'O-1', gruppenadresse: kueche });
  const davor = dateien();
  const r = await x.gut('applikationAktualisieren', { geraet: '1.1.1' });
  const { id } = r.nachher;
  assert.deepEqual([r.vorher, r.nachher], [{ id, adresse: '1.1.1', name: 'Taster', applikation: APP(11), version: '1.1' }, { id, adresse: '1.1.1', name: 'Taster', applikation: APP(12), version: '1.2' }]);
  assert.deepEqual(r.nichtUebernommen.eintraege.map(({ name, wert }) => [name, wert]), [['Helligkeit', '70']]);
  assert.equal(r.geloest, undefined);
  assert.match(r.hinweis, /[Gg]esperrte/);
  assert.match(r.hinweis, /programmier/);
  assert.equal((await parameter('1.1.1', 'Startverzögerung')).wert, '9');
  assert.deepEqual((await x.gut('kommunikationsobjekte', { geraet: '1.1.1' })).eintraege.find((k) => k.ko === 'O-1').gruppenadressen.map((g) => g.adresse), ['1/1/1']);
  assert.equal((await verlauf()).at(-1).text, 'MCP: Applikation von 1.1.1 aktualisiert');
  assert.equal((await verlauf()).length, 4);
  // Mehr gibt es nicht
  await x.abgelehnt('nichtGefunden', 'applikationAktualisieren', { geraet: '1.1.1' });

  await x.gut('zuruecknehmen');
  const danach = dateien();
  assert.deepEqual(Object.keys(danach).filter((k) => /M-00FA/.test(k)).sort(), Object.keys(davor).filter((k) => /M-00FA/.test(k)).sort());
  assert.deepEqual([(await geraete())[0].applikation, (await parameter('1.1.1', 'Helligkeit')).wert], [APP(11), '70']);
  await x.gut('verlaufSpringen', { bis: (await x.gut('verlauf')).eintraege.at(-1).schritt });
  assert.deepEqual([(await geraete())[0].applikation, (await parameter('1.1.1', 'Startverzögerung')).wert], [APP(12), '9']);
});

test('Aktualisieren: Fallen Verknüpfungen weg, braucht es den Schalter', async () => {
  await x.gut('verknuepfen', { geraet: '1.1.1', ko: 'O-3', gruppenadresse: kueche, trotzAnderemDatentyp: true });
  const nein = await unveraendert(() => x.abgelehnt('verknuepfungenFallenWeg', 'applikationAktualisieren', { geraet: '1.1.1' }));
  assert.deepEqual(nein.betroffen.map((k) => [k.ko, k.gruppenadressen.map((g) => g.adresse)]), [['O-3', ['1/1/1']]]);
  const ja = await x.gut('applikationAktualisieren', { geraet: '1.1.1', applikation: APP(12), verknuepfungenLoesen: true });
  assert.deepEqual(ja.geloest.map((k) => k.ko), ['O-3']);
});

test('Aktualisieren verrät über ein gesperrtes Feld nichts, auch nicht, ob es vom Standard abweicht', async () => {
  const antwort = async (wert) => {
    const { id } = (await geraete())[0];
    const st = x.projects.getDeviceState(x.prj, id);
    if (wert !== null) x.projects.putDeviceState(x.prj, id, { ...st, values: { ...st?.values, [`${APP(11)}_P-22_R-2201`]: wert } }, { appId: APP(11), base: st?.changedAt ?? 'none' });
    const r = JSON.stringify(await x.gut('applikationAktualisieren', { geraet: '1.1.1' }));
    await x.gut('zuruecknehmen');
    return r;
  };
  const standard = await antwort(null);
  const eigen = await antwort(GEHEIM);
  assert.equal(eigen, standard);
  assert.ok(!eigen.includes('Zugangscode') && !eigen.includes(GEHEIM));
  // Zurück auf den Stand der anderen Tests
  await antwort('100');
});

test('Wäre ein gesperrtes Feld in der neuen Fassung offen, geht es nur im Fenster', async () => {
  x.locals.catalog.removeProduct(global.neu.id);
  const offen = x.locals.catalog.addProduct(produkt(12, { offen: true }), 'offen.knxprod').entry;
  try {
    await unveraendert(() => x.abgelehnt('nurImFenster', 'applikationAktualisieren', { geraet: '1.1.1' }));
    assert.equal((await produktVon('1.2')).imProjekt, false);
  } finally {
    x.locals.catalog.removeProduct(offen.id);
    global.neu = x.locals.catalog.addProduct(produkt(12), 'neu.knxprod').entry;
  }
});

test('Aktualisieren geht nur vorwärts und nur mit einem Weg für die Einstellungen', async () => {
  const uralt = x.locals.catalog.addProduct(produktDatei('testdevice-0010-def'), 'uralt.knxprod').entry;
  try {
    await unveraendert(async () => {
      await x.abgelehnt('nichtGefunden', 'applikationAktualisieren', { geraet: '1.1.1', applikation: APP(10) });
      await x.abgelehnt('nichtGefunden', 'applikationAktualisieren', { geraet: '1.1.1', applikation: APP(11) });
      await x.abgelehnt('ungueltigeEingabe', 'applikationAktualisieren', { geraet: '1.1.1', applikation: 5 });
      await x.abgelehnt('ungueltigeEingabe', 'applikationAktualisieren', { geraet: '1.1.1', verknuepfungenLoesen: 'ja' });
    });
    // Von 1.0 führt kein Weg nach 1.1 oder 1.2
    const p = await produktVon('1.0');
    await x.gut('geraetEinfuegen', { produkt: p.produkt, adresse: '1.1.20' });
    assert.ok((await katalog({ fuerGeraet: '1.1.20' })).every((f) => f.einstellungenBleiben === false));
    await unveraendert(() => x.abgelehnt('nurImFenster', 'applikationAktualisieren', { geraet: '1.1.20' }));
  } finally { x.locals.catalog.removeProduct(uralt.id); }
});

test('Aktualisieren wartet auf die Prüfung: Recht weg, Projekt geändert, andere Anfrage dazwischen', async () => {
  const { checkApplication } = x.projects;
  const waehrend = (fn) => { x.projects.checkApplication = async (...a) => { const r = await checkApplication(...a); await x.projects.historyExit(fn); return r; }; };
  try {
    waehrend(() => x.fenster('PUT', `claude-access/${x.prj}`, { right: 'lesen' }));
    await unveraendert(async () => { await x.abgelehnt('nurLesen', 'applikationAktualisieren', { geraet: '1.1.1' }); await x.fenster('PUT', `claude-access/${x.prj}`, { right: 'aendern' }); });
    // Ändert sich das Gerät trotz allem dazwischen, gilt die Prüfung nicht mehr
    waehrend(() => { const st = x.projects.getDeviceState(x.prj, x.dev.Taster); x.projects.putDeviceState(x.prj, x.dev.Taster, { ...st, values: { ...st?.values, [`${APP(11)}_P-1_R-101`]: '33' } }, { appId: APP(11), base: st?.changedAt ?? 'none' }); });
    await x.abgelehnt('projektGeaendert', 'applikationAktualisieren', { geraet: '1.1.1' });
    assert.equal((await geraete())[0].applikation, APP(11));
    const st = x.projects.getDeviceState(x.prj, x.dev.Taster);
    x.projects.putDeviceState(x.prj, x.dev.Taster, { ...st, values: {} }, { appId: APP(11), base: st.changedAt });
  } finally { x.projects.checkApplication = checkApplication; await x.fenster('PUT', `claude-access/${x.prj}`, { right: 'aendern' }); }
  // Zwei Anfragen zugleich: Die zweite wartet, bis die erste ganz fertig ist
  let zweite;
  try {
    waehrend(() => { zweite = x.gut('geraetBeschriften', { geraet: '1.1.1', name: 'Später' }); return new Promise((r) => { setTimeout(r, 50); }); });
    const erste = await x.gut('applikationAktualisieren', { geraet: '1.1.1' });
    assert.deepEqual([erste.nachher.version, erste.nachher.name], ['1.2', 'Taster']);
    assert.equal((await zweite).nachher.name, 'Später');
  } finally { x.projects.checkApplication = checkApplication; }
  assert.deepEqual((await verlauf()).map((s) => s.text), ['MCP: Applikation von 1.1.1 aktualisiert', 'MCP: Gerät 1.1.1 beschriftet']);

  // Warten zwei hinter derselben Anfrage, übernimmt die erste das Produkt. Die Prüfung der zweiten darf nicht älter sein.
  await x.gut('verlaufSpringen', { bis: 'anfang' });
  const { nachher: zwei } = await x.gut('geraetKopieren', { geraet: '1.1.1', adresse: '1.1.2' });
  const beide = await Promise.all(['1.1.1', zwei.id].map((geraet) => x.gut('applikationAktualisieren', { geraet })));
  assert.deepEqual(beide.map((r) => r.nachher.version), ['1.2', '1.2']);
});

test('Kommt beim Übernehmen etwas anderes heraus als geprüft, gilt die Prüfung nicht', async () => {
  const { ticket } = await x.projects.checkApplication(x.prj, x.dev.Taster, { pid: global.neu.id, appId: APP(12), global: true });
  const { id } = x.projects.listCatalog(x.prj)[0];
  assert.throws(() => x.projects.retargetTicket(x.prj, x.dev.Taster, ticket, () => ({ id })), (e) => e.extra.code === 'nurImFenster' && /ändert sich das Produkt/.test(e.text));
});

test('scheitert der Wechsel mittendrin, sind auch die Produktdaten wieder wie vorher', async () => {
  await setze('1.1.1', 'Startverzögerung', 9);
  await unveraendert(() => kaputt('writeView', () => x.abgelehnt('intern', 'applikationAktualisieren', { geraet: '1.1.1' })));
  assert.equal((await produktVon('1.2')).imProjekt, false);
  assert.equal((await x.gut('applikationAktualisieren', { geraet: '1.1.1' })).nachher.version, '1.2');
});

test('zusammen: einfügen, kopieren und gleich einrichten, ein Schritt, ganz oder gar nicht', async () => {
  const { produkt: p } = await produktVon('1.2');
  const ref = `${APP(12)}_P-1_R-101`;
  const schritte = [
    ['geraet_einfuegen', { produkt: p, name: 'Neu', linie: '1.1' }],
    ['parameter_setzen', { geraet: '#1', werte: [{ ref, wert: 20 }] }],
    ['geraet_kopieren', { geraet: '#1', name: 'Neu 2', linie: '1.2' }],
    ['verknuepfen', { geraet: '#3', ko: 'O-1', gruppenadresse: kueche }],
    ['geraet_beschriften', { geraet: '#1', raum }],
  ];
  const r = await x.gut('aenderungenZusammen', zusammen(...schritte));
  const [neu, , kopie] = r.schritte.map((s) => s.nachher);
  assert.deepEqual(r.schritte.map((s) => s.geraet?.name), [undefined, 'Neu', undefined, 'Neu 2', 'Neu']);
  assert.equal(r.schritte[1].geraet.id, neu.id);
  assert.deepEqual([(await parameter(kopie.id, 'Startverzögerung')).wert, (await geraete()).length, (await verlauf()).length], ['20', 3, 1]);
  const zurueck = await x.gut('zuruecknehmen');
  assert.equal(zurueck.schritte.at(-1).vorher.name, 'Neu');
  assert.deepEqual([(await geraete()).length, (await produktVon('1.2')).imProjekt], [1, false]);

  // Der letzte Schritt scheitert: Auch Produkt und beide Geräte sind wieder weg
  const nein = await unveraendert(() => x.abgelehnt('abgelehnt', 'aenderungenZusammen', zusammen(...schritte, ['geraet_einfuegen', { produkt: p, adresse: '1.1.1' }])));
  assert.equal(nein.schritt, 6);
  const falsch = async (...s) => (await x.abgelehnt('ungueltigeEingabe', 'aenderungenZusammen', zusammen(...s))).error;
  assert.match(await falsch(['geraet_beschriften', { geraet: '#1', name: 'a' }]), /früheren Schritt/);
  assert.match(await falsch(['gruppe_anlegen', { name: 'a' }], ['geraet_beschriften', { geraet: '#1', name: 'a' }]), /geraet_einfuegen/);
  await falsch(['applikation_aktualisieren', { geraet: '1.1.1' }]);
});

test('kommt ein Produkt neu ins Projekt, gibt es vorher genau eine Sicherung', async () => {
  const dazu = async (run) => { const n = x.projects.listSnapshots(x.prj).checkpoints.length; await run(); return x.projects.listSnapshots(x.prj).checkpoints.length - n; };
  // Jedes Mal ein anderer Stand davor: Denselben sichert die App nicht zweimal
  const anders = (name) => x.gut('ortUmbenennen', { ort: haus, name });
  const [alt, neu, anderes] = [await produktVon('1.1'), await produktVon('1.2'), await produktVon('1.0', '0012')].map((p) => p.produkt);
  await anders('A');
  assert.equal(await dazu(() => x.gut('geraetEinfuegen', { produkt: alt })), 0);
  assert.equal(await dazu(() => x.gut('geraetEinfuegen', { produkt: anderes })), 1);
  await x.gut('verlaufSpringen', { bis: 'anfang' });
  await anders('B');
  assert.equal(await dazu(() => x.gut('applikationAktualisieren', { geraet: '1.1.1' })), 1);
  await x.gut('verlaufSpringen', { bis: 'anfang' });
  await anders('C');
  assert.equal(await dazu(() => x.gut('aenderungenZusammen', zusammen(['ort_umbenennen', { ort: haus, name: 'D' }], ['geraet_einfuegen', { produkt: neu }], ['geraet_einfuegen', { produkt: anderes }]))), 1);
});

test('Anlegen zählt nicht gegen die kurze Zeitgrenze, aber gegen die lange', async () => {
  const { produkt: p } = await produktVon('1.1');
  const langsam = { ...x.projects, globalProducts: () => [], addDevice: (...a) => { const bis = Date.now() + 1500; while (Date.now() < bis); return x.projects.addDevice(...a); } };
  const mach = (grenzen) => createActions(langsam, grenzen).write.aenderungenZusammen({ prj: x.prj, ...zusammen(['geraet_einfuegen', { produkt: p }], ['ort_umbenennen', { ort: raum, name: 'Bad' }]) }).run();
  await unveraendert(() => assert.throws(() => mach({ togetherAllMs: 1000 }), (e) => e.extra.code === 'zuLange'));
  // Außerhalb einer Anfrage schreibt die App keinen Schritt, also von Hand zurück
  const { schritte } = mach({ togetherMs: 1000 });
  assert.equal(schritte.length, 2);
  x.projects.removeDevice(x.prj, schritte[0].nachher.id);
  await x.gut('ortUmbenennen', { ort: raum, name: 'Küche' });
});

test('Kopieren auf eine volle Linie lehnt ab, statt die Kopie still ohne Adresse abzulegen', async () => {
  // So antwortet die App bei voller Linie: Die Kopie bekommt keine Adresse
  const voll = { ...x.projects, globalProducts: () => [], duplicateDevice: (prj, id, o) => x.projects.duplicateDevice(prj, id, { ...o, line: undefined }) };
  await unveraendert(() => assert.throws(() => createActions(voll).write.geraetKopieren({ prj: x.prj, geraet: x.dev.Taster, linie: '1.2' }).run(), (e) => e.status === 409 && /keine freie/.test(e.text)));
  // Auch wenn schon das Original keine Adresse hat. Hat das Produkt nie eine, genügt der Hinweis.
  const { id: pid } = x.projects.listCatalog(x.prj)[0];
  const nachher = x.projects.addDevice(x.prj, { pid, appId: APP(11) });
  await unveraendert(() => assert.throws(() => createActions(voll).write.geraetKopieren({ prj: x.prj, geraet: nachher.id, linie: '1.2' }).run(), /keine freie/));
  const r = createActions({ ...voll, hasNoAddress: () => true }).write.geraetKopieren({ prj: x.prj, geraet: nachher.id, linie: '1.2' }).run();
  assert.match(r.hinweis, /keine Adresse/);
  for (const { id } of [r.nachher, nachher]) x.projects.removeDevice(x.prj, id);
});

test('der MCP-Tab schreibt Einfügen und Kopieren keinem vorhandenen Gerät zu', async () => {
  const { produkt: p } = await produktVon('1.1');
  await x.gut('geraetKopieren', { geraet: '1.1.1', adresse: '1.1.40' });
  await x.gut('geraetEinfuegen', { produkt: p, adresse: '1.1.41' });
  await x.gut('geraetBeschriften', { geraet: '1.1.1', name: 'Taster!' });
  const { entries } = await x.fenster('GET', 'claude-live');
  assert.deepEqual(entries.slice(-3).map((e) => [e.action, e.device?.address]), [['geraetKopieren', undefined], ['geraetEinfuegen', undefined], ['geraetBeschriften', '1.1.1']]);
});

test('der MCP-Tab zeigt Einfügen als neu und beim Aktualisieren die Applikation', () => {
  const d = (version) => ({ id: 'g', adresse: '1.1.1', name: 'Taster', applikation: `A-${version}`, version });
  assert.deepEqual(changeResult({ vorher: null, nachher: d('1.1') }).rows, [{ label: '1.1.1', field: 'added', before: null, after: 'Taster' }]);
  assert.deepEqual(changeResult({ vorher: d('1.1'), nachher: d('1.2') }).rows, [{ label: '1.1.1', field: 'application', before: '1.1', after: '1.2' }]);
});
