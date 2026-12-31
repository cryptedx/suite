// Aufräumen über den MCP-Server: Gruppen anlegen, verschieben und umnummerieren, zwei Geräte vergleichen, das Projekt prüfen, im Verlauf springen.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { starteProjekt } from './mcp-projekt.mjs';
import { createActions } from '../../src/editor/server/claude/actions.js';
import { compareParams } from '../../src/editor/server/claude/twins.js';
import { changeResult } from '../../src/editor/server/claude/live-result.js';
import { StoreError } from '../../src/editor/server/store/projects.js';
import { flushDeferred } from '../../src/editor/server/store/projects/deferred.js';

const [A, B, C] = ['1.1.1', '1.1.2', '1.1.3'];
const GEHEIM = '7391';
let x; let licht; let schalten; let kueche;

// Mit einem Feld, das nach Zugangscode aussieht, und einem Objekt (O-3), das es nur bei „Dimmen“ gibt
function produkt() {
  const zip = new AdmZip('src/virtual/products/testdevice-0010-def.knxprod');
  const e = zip.getEntries().find((y) => /_A-[^/]+\.xml$/.test(y.entryName));
  const objekt = '<ComObjectRefRef RefId="M-00FA_A-AF10-10-AF10_O-3_R-1" />';
  const xml = e.getData().toString('utf8').replace(objekt, `<choose ParamRefId="M-00FA_A-AF10-10-AF10_P-4_R-1"><when test="2">${objekt}</when></choose>`).replace('Name="K01_counter"', 'Name="K01_feld"').replace('Text="Zählerstand" Value="-101"', `Text="Zugangscode" Value="${GEHEIM}"`);
  assert.ok(xml.includes(GEHEIM) && xml.includes(`<when test="2">${objekt}`));
  zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

const anlegen = (parent, name, address) => x.projects.addGroupAddress(x.prj, { parent, name, address }).id;
const adresse = async (id) => [...(await x.gut('gruppenadressen')).eintraege, ...(await x.gut('gruppen')).eintraege].find((g) => g.id === id)?.adresse;
const verlauf = async () => (await x.gut('verlauf')).eintraege.filter((e) => !e.zurueckgenommen);
const verschieben = (gruppenadresse, ziel) => x.gut('gruppenadresseVerschieben', { gruppenadresse, ...ziel });
const kos = async (geraet) => new Map((await x.gut('kommunikationsobjekte', { geraet })).eintraege.map((k) => [k.ko, k]));
const parameter = async (geraet, name, seite) => (await x.gut('parameter', { geraet, suche: name })).eintraege.find((p) => p.name === name && (!seite || p.seite.startsWith(seite)));
const setze = async (geraet, name, wert, seite) => x.gut('parameterSetzen', { geraet, werte: [{ ref: (await parameter(geraet, name, seite)).ref, wert }] });
const verknuepfe = (geraet, ko, gruppenadresse, mehr) => x.gut('verknuepfen', { geraet, ko, gruppenadresse, ...mehr });

// Jede Datei des Projekts außer dem Zwischenspeicher, der sich aus den anderen ergibt
function dateien(prj = x.prj) {
  flushDeferred();
  const ordner = (function finde(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) { const f = path.join(dir, e.name); if (e.name === prj) return f; const r = finde(f); if (r) return r; } return null; })(x.ordner);
  return Object.fromEntries(fs.readdirSync(ordner, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !path.relative(ordner, e.parentPath).split(path.sep).includes('cache')).map((e) => { const f = path.join(e.parentPath, e.name); return [path.relative(ordner, f), fs.readFileSync(f).toString('base64')]; }));
}

before(async () => { x = await starteProjekt({ produkte: { t: produkt() }, geraete: [A, B, C].map((address, i) => ({ produkt: 't', name: `Taster ${i + 1}`, address })) }); });
after(() => x?.ende());
let n = 0;
// Jeder Test bekommt seine eigene, noch freie Hauptgruppe
beforeEach(() => { const belegt = new Set(x.projects.readProjectShared(x.prj).groupAddresses.mains.map((m) => m.address)); do n += 1; while (belegt.has(n)); licht = anlegen(null, `Licht ${n}`, n); schalten = anlegen(licht, 'Schalten', 1); kueche = anlegen(schalten, `Küche ${n}`, 1); });

test('Haupt- und Mittelgruppe anlegen, mit und ohne Nummer, und gleich darin weiterarbeiten', async () => {
  const haupt = await x.gut('gruppeAnlegen', { name: 'Heizung' });
  assert.deepEqual([haupt.vorher, haupt.nachher], [null, { id: haupt.nachher.id, adresse: '0', name: 'Heizung', art: 'Hauptgruppe', beschreibung: 'leer' }]);
  assert.deepEqual((await x.gut('gruppeAnlegen', { name: 'Jalousie', adresse: '20', beschreibung: 'Süd' })).nachher, { id: (await x.gut('gruppen', { suche: 'Jalousie' })).eintraege[0].id, adresse: '20', name: 'Jalousie', art: 'Hauptgruppe', beschreibung: 'vorhanden' });
  const mitte = async (angaben) => { const { adresse: a, art } = (await x.gut('gruppeAnlegen', { name: 'Mitte', ...angaben })).nachher; return [a, art]; };
  assert.deepEqual(await mitte({ gruppe: '20' }), ['20/0', 'Mittelgruppe']);
  // Aus der Adresse ergibt sich die Hauptgruppe
  assert.deepEqual(await mitte({ adresse: '20/4' }), ['20/4', 'Mittelgruppe']);
  assert.deepEqual(await mitte({ gruppe: haupt.nachher.id, adresse: '0/7' }), ['0/7', 'Mittelgruppe']);
  assert.equal((await verlauf()).at(-1).text, 'MCP: Gruppe „Mitte“ angelegt');

  for (const falsch of [{ gruppe: '20', adresse: '0/3' }, { gruppe: '20/4' }, { adresse: '20/4/1' }, { adresse: 'x' }, { adresse: 5 }, { adresse: '' }, { name: ' ' }]) await x.abgelehnt('ungueltigeEingabe', 'gruppeAnlegen', { name: 'Neu', ...falsch });
  for (const [code, angaben] of [['ungueltigeEingabe', { name: undefined }], ['nichtGefunden', { gruppe: '31' }], ['nichtGefunden', { adresse: '31/1' }]]) await x.abgelehnt(code, 'gruppeAnlegen', { name: 'Neu', ...angaben });
  assert.match((await x.abgelehnt('abgelehnt', 'gruppeAnlegen', { name: 'Neu', adresse: '20/4' })).error, /schon vergeben/);
  assert.equal((await x.claude('gruppeAnlegen', { name: 'Neu', adresse: '32' })).ok, false);

  // Neue Gruppen lassen sich im selben Zug füllen
  const alt = await adresse(kueche);
  const r = await x.gut('aenderungenZusammen', { schritte: [
    { werkzeug: 'gruppe_anlegen', angaben: { name: 'Neubau', adresse: '25' } },
    { werkzeug: 'gruppe_anlegen', angaben: { name: 'Keller', gruppe: '#1' } },
    { werkzeug: 'gruppenadresse_anlegen', angaben: { name: 'Lampe', gruppe: '#2' } },
    { werkzeug: 'gruppenadresse_verschieben', angaben: { gruppenadresse: kueche, gruppe: '#2' } },
    { werkzeug: 'gruppenadresse_verschieben', angaben: { gruppenadresse: '#1', adresse: '26' } },
    { werkzeug: 'verknuepfen', angaben: { geraet: C, ko: 'O-10', gruppenadresse: '#3' } },
  ] });
  assert.deepEqual(r.schritte.map((s) => s.nachher.adresse), ['25', '25/0', '25/0/0', '25/0/1', '26', undefined]);
  assert.deepEqual([await adresse(kueche), await adresse(r.schritte[2].nachher.id)], ['26/0/1', '26/0/0']);
  await x.gut('zuruecknehmen');
  assert.equal(await adresse(kueche), alt);
  const kaputt = (...schritte) => x.abgelehnt('ungueltigeEingabe', 'aenderungenZusammen', { schritte: schritte.map(([werkzeug, angaben]) => ({ werkzeug, angaben })) });
  // Als Gruppe zählt nur eine angelegte Gruppe
  assert.match((await kaputt(['gruppenadresse_anlegen', { name: 'a', gruppe: schalten }], ['gruppenadresse_anlegen', { name: 'b', gruppe: '#1' }])).error, /Schritt 2.*früheren Schritt mit „gruppe_anlegen“ zeigen/);
  assert.equal((await kaputt(['gruppe_anlegen', { name: 'a', gruppe: '#1' }])).schritt, 1);
});

test('Gruppenadresse umnummerieren und verschieben: Verknüpfungen bleiben, die Antwort nennt die betroffenen Geräte', async () => {
  await verknuepfe(A, 'O-10', kueche);
  const flur = anlegen(schalten, 'Flur', 7);
  const dimmen = anlegen(licht, 'Dimmen', 3);
  const r = await verschieben(kueche, { adresse: `${n}/1/9` });
  const gleich = { id: kueche, name: `Küche ${n}` };
  assert.deepEqual([r.vorher, r.nachher], [{ ...gleich, adresse: `${n}/1/1`, gruppe: `${n}/1` }, { ...gleich, adresse: `${n}/1/9`, gruppe: `${n}/1` }]);
  assert.deepEqual([r.betroffeneGeraete.gesamt, r.betroffeneGeraete.eintraege.map((d) => d.adresse), r.enthalten], [1, [A], undefined]);
  assert.match(r.hinweis, /programmier/);
  assert.deepEqual((await kos(A)).get('O-10').gruppenadressen.map((g) => g.adresse), [`${n}/1/9`]);
  assert.equal((await verlauf()).at(-1).text, `MCP: ${n}/1/1 nach ${n}/1/9 verschoben`);

  // In eine andere Gruppe: Nummer bleibt, wenn sie frei ist, sonst die nächste freie
  assert.equal((await verschieben(kueche, { gruppe: `${n}/3` })).nachher.adresse, `${n}/3/9`);
  anlegen(dimmen, 'Belegt', 7);
  const f = await verschieben(flur, { gruppe: dimmen });
  assert.deepEqual([f.nachher.adresse, f.betroffeneGeraete, f.hinweis], [`${n}/3/0`, undefined, undefined]);
  // Ganze Adresse in einer anderen Gruppe, mit und ohne „gruppe“
  assert.equal((await verschieben(flur, { adresse: `${n}/1/200` })).nachher.adresse, `${n}/1/200`);
  assert.equal((await verschieben(flur, { gruppe: dimmen, adresse: `${n}/3/20` })).nachher.adresse, `${n}/3/20`);
  assert.deepEqual((await kos(A)).get('O-10').gruppenadressen.map((g) => g.id), [kueche]);

  const v = (await verlauf()).length;
  assert.match((await verschieben(flur, { adresse: `${n}/3/20` })).hinweis, /schon so/);
  assert.match((await verschieben(flur, { gruppe: dimmen })).hinweis, /schon so/);
  assert.equal((await verlauf()).length, v);
  for (const falsch of [{}, { gruppe: licht }, { gruppe: flur }, { adresse: `${n}/3` }, { adresse: '7' }, { gruppe: schalten, adresse: `${n}/3/4` }, { adresse: 4 }, { adresse: `${n}/3/999999` }, { gruppe: '' }]) await x.abgelehnt('ungueltigeEingabe', 'gruppenadresseVerschieben', { gruppenadresse: flur, ...falsch });
  await x.abgelehnt('nichtGefunden', 'gruppenadresseVerschieben', { gruppenadresse: flur, adresse: '30/1/1' });
  await x.abgelehnt('nichtGefunden', 'gruppenadresseVerschieben', { gruppenadresse: '30/1/1', adresse: `${n}/1/1` });
});

test('Mittel- und Hauptgruppe ziehen mit allem um, was darin liegt', async () => {
  await verknuepfe(A, 'O-10', kueche);
  await verknuepfe(B, 'O-10', kueche);
  const ziel = anlegen(null, 'Ziel', 28);
  const r = await verschieben(schalten, { adresse: '28/5' });
  assert.deepEqual([r.vorher.adresse, r.nachher.adresse, r.nachher.gruppe, r.enthalten], [`${n}/1`, '28/5', '28', 1]);
  assert.deepEqual(r.betroffeneGeraete.eintraege.map((d) => d.adresse), [A, B]);
  assert.equal(await adresse(kueche), '28/5/1');
  const h = await verschieben(ziel, { adresse: '29' });
  assert.deepEqual([h.nachher.adresse, h.nachher.gruppe, h.enthalten, await adresse(kueche)], ['29', null, 1, '29/5/1']);
  await x.abgelehnt('ungueltigeEingabe', 'gruppenadresseVerschieben', { gruppenadresse: ziel, gruppe: licht });
  await x.abgelehnt('ungueltigeEingabe', 'gruppenadresseVerschieben', { gruppenadresse: ziel, adresse: '29/1' });
  assert.match((await x.claude('gruppenadresseVerschieben', { gruppenadresse: ziel, adresse: String(n) })).error, /schon vergeben/);
  // Und wieder zurück, samt den Verknüpfungen
  await x.gut('zuruecknehmen');
  await x.gut('zuruecknehmen');
  assert.equal(await adresse(kueche), `${n}/1/1`);
  assert.deepEqual((await kos(B)).get('O-10').gruppenadressen.map((g) => g.adresse), [`${n}/1/1`]);
});

test('Geht die gewünschte Nummer nicht, bleibt die Gruppenadresse, wo sie war, Datei für Datei', async () => {
  await verknuepfe(A, 'O-10', kueche);
  anlegen(anlegen(licht, 'Dimmen', 3), 'Belegt', 4);
  const vorher = dateien();
  const r = await x.claude('gruppenadresseVerschieben', { gruppenadresse: kueche, adresse: `${n}/3/4` });
  assert.deepEqual([r.ok, /schon vergeben/.test(r.error)], [false, true]);
  assert.deepEqual(dateien(), vorher);
  const z = await x.claude('aenderungenZusammen', { schritte: [{ werkzeug: 'gruppenadresse_verschieben', angaben: { gruppenadresse: kueche, adresse: `${n}/3/5` } }, { werkzeug: 'gruppenadresse_verschieben', angaben: { gruppenadresse: kueche, adresse: `${n}/3/4` } }] });
  assert.deepEqual([z.ok, z.schritt], [false, 2]);
  assert.deepEqual(dateien(), vorher);
});

test('Wird ein verknüpftes Gerät gerade programmiert, bleiben seine Gruppenadressen, wo sie sind', async () => {
  await verknuepfe(B, 'O-10', kueche);
  const flur = anlegen(schalten, 'Flur', 7);
  const { programQueue } = x.locals;
  const { deviceBusy } = programQueue;
  try {
    programQueue.deviceBusy = (prj, dev) => [dev].flat().includes(x.dev['Taster 2']);
    for (const ga of [kueche, schalten, licht]) await x.abgelehnt('deviceBusy', 'gruppenadresseVerschieben', { gruppenadresse: ga, adresse: ga === kueche ? `${n}/1/50` : ga === schalten ? `${n}/6` : '27' });
    await verschieben(flur, { adresse: `${n}/1/8` });
    const vorher = dateien();
    // Beim zweiten Schritt heißt die Adresse schon anders. Geprüft wird, was dann wirklich gemeint ist.
    const e = await x.abgelehnt('deviceBusy', 'aenderungenZusammen', { schritte: [{ werkzeug: 'gruppenadresse_verschieben', angaben: { gruppenadresse: flur, adresse: `${n}/1/9` } }, { werkzeug: 'gruppenadresse_verschieben', angaben: { gruppenadresse: `${n}/1/1`, adresse: `${n}/1/8` } }] });
    assert.equal(e.schritt, 2);
    assert.deepEqual(dateien(), vorher);
  } finally { programQueue.deviceBusy = deviceBusy; }
  assert.equal(await adresse(kueche), `${n}/1/1`);
});

test('Hätte die Gruppenadresse danach eine andere Einstellung für KNX Secure, geht es nur im Fenster', async () => {
  const offen = anlegen(licht, 'Offen', 5);
  x.projects.updateGroupAddress(x.prj, offen, { security: 'off' });
  await x.abgelehnt('nurImFenster', 'gruppenadresseVerschieben', { gruppenadresse: kueche, gruppe: offen });
  await x.abgelehnt('nurImFenster', 'gruppenadresseVerschieben', { gruppenadresse: kueche, adresse: `${n}/5/1` });
  // Eine Gruppe nimmt ihre eigene Einstellung mit
  const ziel = anlegen(null, 'Woanders', 10 + n);
  const drin = anlegen(offen, 'Drin', 1);
  await verschieben(offen, { gruppe: ziel });
  assert.equal(await adresse(drin), `${10 + n}/5/1`);
});

test('Zweistufig und frei: dieselben Werkzeuge, andere Ebenen', () => {
  const { write, read } = createActions(x.projects);
  const zwei = x.projects.createProject({ name: 'Zweistufig' }).id;
  x.projects.setGroupAddressStyle(zwei, 'TwoLevel');
  const mach = (prj) => (aktion, angaben) => write[aktion]({ prj, ...angaben }).run();
  const z = mach(zwei);
  z('gruppeAnlegen', { name: 'Licht', adresse: '1' });
  z('gruppeAnlegen', { name: 'Heizung', adresse: '2' });
  for (const falsch of [{ gruppe: '1' }, { adresse: '1/2' }]) assert.throws(() => z('gruppeAnlegen', { name: 'x', ...falsch }), (e) => e.extra.code === 'ungueltigeEingabe');
  const ga = z('gruppenadresseAnlegen', { gruppe: '1', name: 'Flur', adresse: '1/5' }).nachher.id;
  assert.equal(z('gruppenadresseVerschieben', { gruppenadresse: ga, adresse: '2/2000' }).nachher.adresse, '2/2000');
  assert.throws(() => z('gruppenadresseVerschieben', { gruppenadresse: ga, adresse: '1/2/3' }), (e) => e.extra.code === 'ungueltigeEingabe');

  // Die freie Ansicht entsteht sonst nur beim Import aus der ETS
  const frei = x.projects.createProject({ name: 'Frei' }).id;
  const datei = fs.readdirSync(x.ordner, { recursive: true }).map(String).filter((y) => y.includes(frei) && y.endsWith('.xml')).map((y) => path.join(x.ordner, y)).find((y) => fs.readFileSync(y, 'utf8').includes('GroupAddressStyle="ThreeLevel"'));
  fs.writeFileSync(datei, fs.readFileSync(datei, 'utf8').replace('GroupAddressStyle="ThreeLevel"', 'GroupAddressStyle="Free"'));
  const f = mach(frei);
  const oben = f('gruppeAnlegen', { name: 'Alles', adresse: '1000-1999' }).nachher;
  assert.deepEqual([oben.adresse, oben.art], ['1000–1999', 'Gruppenbereich']);
  const unten = f('gruppeAnlegen', { name: 'Licht', gruppe: oben.id, adresse: '1100–1199' }).nachher;
  const lampe = f('gruppenadresseAnlegen', { gruppe: unten.id, name: 'Lampe', adresse: '1150' }).nachher.id;
  assert.deepEqual(f('gruppenadresseVerschieben', { gruppenadresse: lampe, adresse: '1160' }).nachher, { id: lampe, adresse: '1160', name: 'Lampe', gruppe: '1100–1199' });
  // Gleiche Adresse, andere Gruppe: Das ist eine Änderung
  const zweiter = f('gruppeAnlegen', { name: 'Zweiter', adresse: '3000-3999' }).nachher;
  assert.deepEqual([f('gruppenadresseVerschieben', { gruppenadresse: lampe, gruppe: zweiter.id, adresse: '3500' }).nachher.adresse, f('gruppenadresseVerschieben', { gruppenadresse: unten.id, gruppe: '' }).nachher.gruppe], ['3500', null]);
  assert.equal(f('gruppenadresseVerschieben', { gruppenadresse: zweiter.id, adresse: '3400-3600' }).nachher.adresse, '3400–3600');
  assert.throws(() => f('gruppenadresseVerschieben', { gruppenadresse: zweiter.id, adresse: '3400-3450' }), /außerhalb des neuen Bereichs/);
  assert.throws(() => f('gruppeAnlegen', { name: 'Drüber', adresse: '3500-3700' }), /überlappt/);
  for (const falsch of ['1/2', '3500', '9-3']) assert.throws(() => f('gruppeAnlegen', { name: 'x', adresse: falsch }));
  assert.equal(read.gruppenadressen({ prj: frei }).eintraege[0].adresse, '3500');
  // Ohne „gruppe“ kommt sie in den innersten Bereich, in dem die Nummer liegt
  const innen = f('gruppeAnlegen', { name: 'Innen', gruppe: zweiter.id, adresse: '3550-3560' }).nachher;
  assert.deepEqual([f('gruppenadresseVerschieben', { gruppenadresse: lampe, adresse: '3555' }).nachher.gruppe, f('gruppenadresseVerschieben', { gruppenadresse: lampe, adresse: '3500' }).nachher.gruppe], [innen.adresse, '3400–3600']);
  assert.throws(() => f('gruppenadresseVerschieben', { gruppenadresse: lampe, adresse: '9000' }), (e) => e.extra.code === 'platzPasstNicht');
  // „gruppe“ nimmt den Inhalt mit, „adresse“ ändert nur die Grenzen. Beides zugleich wäre mal das eine, mal das andere.
  for (const ziel of [oben.id, '']) assert.throws(() => f('gruppenadresseVerschieben', { gruppenadresse: zweiter.id, gruppe: ziel, adresse: '1500-1700' }), (e) => e.extra.code === 'ungueltigeEingabe');
  const mit = f('gruppenadresseVerschieben', { gruppenadresse: '3400-3600', gruppe: ' 1000 - 1999' });
  assert.deepEqual([mit.enthalten, mit.nachher.gruppe, Number(read.gruppenadressen({ prj: frei }).eintraege[0].adresse) - Number(mit.nachher.adresse.split('–')[0])], [1, '1000–1999', 100]);
});

test('Zwei baugleiche Geräte vergleichen: Parameter und Verknüpfungen, je Gerät der eigene Stand', async () => {
  const vergleiche = (mehr) => x.gut('geraeteVergleichen', { geraet: A, mit: B, ...mehr });
  for (const g of [A, B]) for (const [ko, k] of await kos(g)) for (const ga of k.gruppenadressen) await x.gut('verknuepfungLoesen', { geraet: g, ko, gruppenadresse: ga.id });
  assert.deepEqual((await vergleiche()).gesamt, 0);
  await verknuepfe(A, 'O-10', kueche);
  await verknuepfe(B, 'O-10', kueche);
  const flur = anlegen(schalten, 'Flur', 7);
  await verknuepfe(B, 'O-10', flur);
  await setze(B, 'Startverzögerung', 77);
  const r = await vergleiche();
  assert.deepEqual([r.geraet.adresse, r.mit.adresse, r.gesamt], [A, B, 2]);
  const [p, v] = r.eintraege;
  assert.deepEqual([p.art, p.name, p.erstes, p.zweites], ['parameter', 'Startverzögerung', { wert: (await parameter(A, 'Startverzögerung')).wert }, { wert: '77' }]);
  assert.deepEqual([v.art, v.ko, v.erstes.map((g) => g.id), v.zweites.map((g) => g.id)], ['verknuepfung', 'O-10', [kueche], [kueche, flur]]);
  assert.match(r.hinweis, /[Gg]esperrte.*ausgeblendet/);
  assert.deepEqual([(await vergleiche({ nur: 'parameter' })).gesamt, (await vergleiche({ nur: 'verknuepfungen' })).eintraege[0].ko], [1, 'O-10']);
  assert.deepEqual([(await vergleiche({ suche: 'verzög' })).gesamt, (await vergleiche({ ab: 1 })).eintraege.length], [1, 1]);
  // Die erste Gruppenadresse ist die sendende, die Reihenfolge zählt also
  await verknuepfe(A, 'O-10', flur, { sendend: true });
  assert.deepEqual((await vergleiche({ nur: 'verknuepfungen' })).eintraege.map((e) => [e.erstes[0].id, e.zweites[0].id]), [[flur, kueche]]);
  await x.gut('verknuepfungLoesen', { geraet: A, ko: 'O-10', gruppenadresse: flur });
  // Was es nur in einem Gerät gibt
  await setze(B, 'Betriebsart', 'Schalten', 'Kanal 1');
  const helligkeit = anlegen(schalten, 'Helligkeit', 8);
  await verknuepfe(A, 'O-3', helligkeit);
  const e = (await vergleiche()).eintraege;
  assert.ok(e.some((y) => y.name === 'Betriebsart' && y.zweites.anzeige === 'Schalten' && y.erstes.anzeige === 'Dimmen'));
  assert.ok(e.some((y) => y.art === 'parameter' && y.zweites.ausgeblendet === true && y.erstes.wert !== undefined));
  assert.deepEqual(e.find((y) => y.ko === 'O-3').zweites, { ausgeblendet: true });
  await x.gut('verknuepfungLoesen', { geraet: A, ko: 'O-3', gruppenadresse: helligkeit });
  for (const falsch of [{ mit: undefined }, { mit: A }, { nur: 'alles' }]) await x.abgelehnt('ungueltigeEingabe', 'geraeteVergleichen', { geraet: A, mit: B, ...falsch });
  await x.abgelehnt('nichtGefunden', 'geraeteVergleichen', { geraet: A, mit: '9.9.9' });
});

test('Der Vergleich verrät nicht, ob gesperrte Felder gleich sind', async () => {
  for (const g of [A, B]) await setze(g, 'Betriebsart', 'Jalousie', 'Kanal 1');
  const feld = await parameter(A, 'Zugangscode');
  assert.deepEqual([feld.gesperrt, feld.wert], [true, undefined]);
  const { projects, prj, dev } = x;
  const code = (wert) => { const s = projects.getDeviceState(prj, dev['Taster 2']); projects.putDeviceState(prj, dev['Taster 2'], { ...s, values: { ...s?.values, [feld.ref]: wert } }); };
  const antworten = [];
  for (const wert of [GEHEIM, '1234', '']) { code(wert); antworten.push(JSON.stringify(await x.gut('geraeteVergleichen', { geraet: A, mit: B }))); }
  assert.deepEqual([antworten[1], antworten[2]], [antworten[0], antworten[0]]);
  assert.ok(!antworten[0].includes(feld.ref) && !antworten[0].includes(GEHEIM));
  assert.equal(JSON.parse(antworten[0]).gesperrteFelder, 1);
});

test('Heißt dieselbe Stelle nur bei einem Gerät nach Geheimnis, bleibt sie auch beim anderen ungenannt', () => {
  const offen = [{ ref: 'r', name: 'Text', seite: 'Kanal A', wert: 'abc' }, { ref: 's', name: 'Zahl', seite: 'Kanal A', wert: '1' }];
  const gesperrt = [{ ref: 'r', name: 'Text', seite: 'WLAN', gesperrt: true }, { ref: 's', name: 'Zahl', seite: 'Kanal A', wert: '1' }];
  for (const paar of [[offen, gesperrt], [gesperrt, offen]]) assert.deepEqual(compareParams(...paar), { eintraege: [], gesperrteFelder: 1 });
});

test('Nur Geräte mit derselben Applikation', () => {
  const p = x.projects.readProjectShared(x.prj);
  const { read } = createActions({ ...x.projects, readProjectShared: () => ({ ...p, devices: p.devices.map((d, i) => (i === 1 ? { ...d, appId: 'andere' } : d)) }) });
  return assert.rejects(read.geraeteVergleichen({ prj: x.prj, geraet: A, mit: B }, { ahead: async () => {}, check() {} }), (e) => e.extra.code === 'andereApplikation');
});

test('Das Projekt prüfen: was ohne Applikation auffällt', async () => {
  const pruefe = async (...arten) => (await x.gut('projektPruefen', { arten })).eintraege;
  await verknuepfe(A, 'O-10', kueche);
  const frei = anlegen(schalten, 'Unbenutzt', 30);
  const ohne = await pruefe('ohneVerknuepfung');
  assert.deepEqual(ohne.find((e) => e.gruppenadresse.id === frei).gruppenadresse, { id: frei, adresse: `${n}/1/30`, name: 'Unbenutzt', dpt: '' });
  assert.ok(!ohne.some((e) => e.gruppenadresse.id === kueche));

  x.projects.updateGroupAddress(x.prj, kueche, { dpt: '' });
  assert.ok((await pruefe('ohneDatentyp')).some((e) => e.gruppenadresse.id === kueche));
  assert.ok(!(await pruefe('ohneDatentyp')).some((e) => e.gruppenadresse.id === frei), 'ohne Verknüpfung zählt sie nur dort');

  // Groß- und Kleinschreibung und Leerzeichen zählen nicht. In einer anderen Gruppe ist derselbe Name Absicht.
  const zwilling = anlegen(schalten, ' unbenutzt', 31);
  anlegen(anlegen(licht, 'Status', 2), 'Unbenutzt', 1);
  const haus = x.projects.addSpace(x.prj, { parent: null, type: 'building', name: `Haus ${n}` }).id;
  for (const name of ['Bad', 'Bad', 'Flur']) x.projects.addSpace(x.prj, { parent: haus, type: 'room', name });
  await x.gut('geraetBeschriften', { geraet: B, name: 'Taster 1' });
  const doppelt = await pruefe('doppelterName');
  assert.deepEqual(doppelt.filter((e) => e.was === 'Gruppenadresse' && e.name === 'Unbenutzt').map((e) => e.eintraege.map((g) => g.id)), [[frei, zwilling]]);
  assert.deepEqual(doppelt.filter((e) => e.was === 'Ort').map((e) => [e.name, e.anzahl]), [['Bad', 2]]);
  // Ein Bad in einem anderen Haus ist ein anderes Bad
  const nebenan = x.projects.addSpace(x.prj, { parent: null, type: 'building', name: `Nebenan ${n}` }).id;
  const bad = x.projects.addSpace(x.prj, { parent: nebenan, type: 'room', name: 'Bad' }).id;
  assert.deepEqual((await pruefe('doppelterName')).filter((e) => e.was === 'Ort').map((e) => e.anzahl), [2]);
  assert.deepEqual(doppelt.filter((e) => e.was === 'Gerät').map((e) => e.eintraege.map((d) => d.adresse)), [[A, B]]);
  await x.gut('geraetBeschriften', { geraet: B, raum: bad });
  assert.deepEqual((await pruefe('doppelterName')).filter((e) => e.was === 'Gerät'), [], 'in einem anderen Raum');
  await x.gut('geraetBeschriften', { geraet: B, raum: '', name: 'Taster 2' });
  assert.deepEqual((await pruefe('doppelterName')).filter((e) => e.was === 'Gerät'), []);
  assert.deepEqual(await pruefe('doppelteAdresse'), []);
  for (const arten of [[], ['alles'], 'ohneDatentyp']) await x.abgelehnt('ungueltigeEingabe', 'projektPruefen', { arten });
});

test('Das Projekt prüfen: Datentypen, Größen und Verknüpfungen an ausgeblendeten Objekten', async () => {
  const pruefe = async (...arten) => (await x.gut('projektPruefen', { arten })).eintraege.filter((e) => e.gruppenadresse?.adresse.startsWith(`${n}/`));
  await verknuepfe(C, 'O-10', kueche);
  assert.deepEqual(await pruefe('groesse', 'datentyp', 'ausgeblendet'), []);
  // Derselbe Haupttyp passt, bei gleicher Größe ein anderer nicht
  x.projects.updateGroupAddress(x.prj, kueche, { dpt: 'DPST-1-5' });
  const wert = anlegen(schalten, 'Wert', 40);
  x.projects.updateGroupAddress(x.prj, wert, { dpt: 'DPST-17-1' });
  await verknuepfe(C, 'O-12', wert, { trotzAnderemDatentyp: true });
  x.projects.updateGroupAddress(x.prj, wert, { dpt: 'DPST-17-1', mixedDpt: true });
  const [d] = await pruefe('datentyp');
  assert.deepEqual([d.art, d.geraet.adresse, d.ko, d.gruppenadresse.dpt, d.dpt], ['datentyp', C, 'O-12', '17.001', '5.001']);
  assert.deepEqual(await pruefe('groesse'), []);

  // Eine falsche Größe lässt die App beim Verknüpfen nicht zu, aus der ETS kann sie kommen
  const p = structuredClone(x.projects.readProjectShared(x.prj));
  p.groupAddresses.mains.flatMap((m) => m.middles).flatMap((m) => m.addresses).find((g) => g.id === wert).dpt = 'DPST-9-1';
  const { read } = createActions({ ...x.projects, readProjectShared: () => p });
  const g = await read.projektPruefen({ prj: x.prj, arten: ['groesse', 'datentyp'] }, { ahead: async () => {}, check() {} });
  assert.deepEqual(g.eintraege.filter((e) => e.gruppenadresse.id === wert).map((e) => [e.art, e.groesse]), [['groesse', '1 Byte']]);
  // Wer nur nach Datentypen fragt, soll es auch erfahren
  const nur = await read.projektPruefen({ prj: x.prj, arten: ['datentyp'] }, { ahead: async () => {}, check() {} });
  assert.deepEqual(nur.eintraege.filter((e) => e.gruppenadresse.id === wert).map((e) => e.art), ['datentyp']);

  await setze(C, 'Betriebsart', 'Dimmen', 'Kanal 1');
  await verknuepfe(C, 'O-3', wert, { trotzAnderemDatentyp: true });
  const { projects, prj, dev } = x;
  const s = projects.getDeviceState(prj, dev['Taster 3']);
  projects.putDeviceState(prj, dev['Taster 3'], { ...s, values: { ...s.values, [(await parameter(C, 'Betriebsart', 'Kanal 1')).ref]: '1' } });
  assert.deepEqual((await pruefe('ausgeblendet')).map((e) => [e.geraet.adresse, e.ko, e.gruppenadresse.id]), [[C, 'O-3', wert]]);
});

test('Große Projekte prüft es in Teilen, ohne etwas zweimal oder gar nicht zu nennen', async () => {
  const viele = Array.from({ length: 450 }, (_, i) => ({ id: `ga${i}`, address: i, name: `Reserve ${i}`, dpt: '' }));
  const p = { devices: [], buildings: [], groupAddresses: { style: 'TwoLevel', mains: [{ id: 'm', address: 1, name: 'M', middles: [], addresses: viele }] } };
  const { read } = createActions({ readProjectShared: () => p });
  const ids = [];
  let ab; let teile = 0;
  do {
    const r = await read.projektPruefen({ prj: 'p', ...(ab !== undefined && { ab }) }, { ahead: async () => {}, check() {} });
    assert.ok(r.eintraege.length <= 200 && JSON.stringify(r).length < 45_000);
    ids.push(...r.eintraege.map((e) => e.gruppenadresse.id));
    ab = r.weiterAb; teile += 1;
  } while (ab !== undefined);
  assert.deepEqual([ids, teile >= 3], [viele.map((g) => g.id), true]);

  // Nach der Zeit ist Schluss, mindestens ein Gerät kommt aber je Aufruf dran
  const { read: kurz } = createActions(x.projects, { maxMs: -1 });
  const geladen = [];
  const teil = await kurz.projektPruefen({ prj: x.prj, arten: ['ausgeblendet'] }, { ahead: async (d) => { geladen.push(d); }, check() {} });
  assert.equal(geladen.length, 1);
  assert.ok(Number.isInteger(teil.weiterAb));

  // Zu viel für eine Antwort: Der Rest kommt mit der nächsten, und hat ein einzelnes Gerät zu viel, steht es dabei
  const objekte = Array.from({ length: 6 }, (_, i) => `O-${900 + i}`);
  const q = structuredClone(x.projects.readProjectShared(x.prj));
  q.devices = q.devices.filter((d) => d.address !== C);
  for (const d of q.devices) d.links = Object.fromEntries(objekte.map((ko) => [ko, [kueche]]));
  const pruefe = (mehr, grenzen) => createActions({ ...x.projects, readProjectShared: () => q, ...mehr }, grenzen).read.projektPruefen;
  const ruf = (fn, angaben) => fn({ prj: x.prj, arten: ['ausgeblendet'], ...angaben }, { ahead: async () => {}, check() {} });
  const eins = JSON.stringify((await ruf(pruefe())).eintraege.slice(0, 6)).length;
  const knapp = pruefe({}, { maxChars: Math.round(eins * 1.5) });
  const [t1, t2] = [await ruf(knapp), await ruf(knapp, { ab: 1 })];
  assert.deepEqual([t1.eintraege.length, t1.weiterAb, t2.eintraege.length, t2.weiterAb], [6, 1, 6, undefined]);
  q.devices[0].links = Object.fromEntries(Array.from({ length: 230 }, (_, i) => [`O-${900 + i}`, [kueche]]));
  const voll = await ruf(pruefe());
  assert.deepEqual([voll.eintraege.length, voll.gekuerzt[0].weitere, voll.weiterAb], [200, 30, 1]);
  assert.match(voll.hinweis, /gekuerzt/);
  // Eine kaputte Applikation hält die anderen Geräte nicht auf
  const kaputt = pruefe({ getDeviceState: (prj, id) => { if (id === q.devices[1].id) throw new StoreError(422, 'kaputt'); return x.projects.getDeviceState(prj, id); } });
  const r = await ruf(kaputt, { ab: 1 });
  assert.deepEqual([r.nichtLesbar.map((d) => d.adresse), r.eintraege.length], [[q.devices[1].address], 0]);

  // Was nur eine Funktion benutzt, ist gekennzeichnet
  const { read: nurF } = createActions({ readProjectShared: () => ({ ...p, buildings: { spaces: [{ id: 's', name: 'Bad', functions: [{ id: 'f', name: 'ga4', groupAddresses: [{ id: 'v', ga: 'ga3' }] }] }] } }) });
  const f = await nurF.projektPruefen({ prj: 'p', arten: ['ohneVerknuepfung'] }, { ahead: async () => {}, check() {} });
  assert.deepEqual(f.eintraege.filter((e) => e.nurInFunktion).map((e) => e.gruppenadresse.id), ['ga3']);
});

test('Im Verlauf springen: mehrere eigene Schritte zurück und wieder vor, Vorher und Nachher passend', async () => {
  const start = (await verlauf()).at(-1);
  await x.gut('geraetBeschriften', { geraet: A, name: 'Eins' });
  await x.gut('gruppenadressenAendern', { aenderungen: [{ gruppenadresse: kueche, name: 'Zwei' }] });
  await x.gut('aenderungenZusammen', { schritte: [{ werkzeug: 'geraet_beschriften', angaben: { geraet: A, name: 'Drei' } }, { werkzeug: 'gruppenadresse_verschieben', angaben: { gruppenadresse: kueche, adresse: `${n}/1/60` } }] });
  const [eins, zwei, drei] = (await verlauf()).slice(-3);
  assert.ok([eins, zwei, drei].every((s) => typeof s.schritt === 'string' && s.schritt) && new Set([eins.schritt, zwei.schritt, drei.schritt]).size === 3);
  const name = async () => (await x.gut('geraete')).eintraege.find((d) => d.adresse === A).name;

  const z = await x.gut('verlaufSpringen', { bis: eins.schritt });
  assert.deepEqual([z.richtung, z.schritte.map((s) => s.schritt), await name(), await adresse(kueche)], ['zurück', [drei.schritt, zwei.schritt], 'Eins', `${n}/1/1`]);
  assert.deepEqual(z.schritte[0].schritte.map((s) => [s.vorher.name, s.nachher.name]), [['Zwei', 'Zwei'], ['Drei', 'Eins']]);
  assert.equal(z.schritte[0].schritte[1].geraet.name, 'Eins');
  assert.deepEqual([z.schritte[1].vorher[0].name, z.schritte[1].nachher[0].name], ['Zwei', `Küche ${n}`]);
  assert.equal((await verlauf()).at(-1).schritt, eins.schritt);

  const v = await x.gut('verlaufSpringen', { bis: drei.schritt });
  assert.deepEqual([v.richtung, v.schritte.map((s) => s.schritt), await name(), await adresse(kueche)], ['vor', [zwei.schritt, drei.schritt], 'Drei', `${n}/1/60`]);
  assert.deepEqual([v.schritte[0].vorher[0].name, v.schritte[0].nachher[0].name, v.schritte[1].schritte[0].geraet.name], [`Küche ${n}`, 'Zwei', 'Drei']);
  assert.match((await x.gut('verlaufSpringen', { bis: drei.schritt })).hinweis, /schon so/);
  // Stehen bleiben darf es auf einem fremden Schritt, dessen Name aber nicht herauskommen
  assert.deepEqual((await x.gut('verlaufSpringen', { bis: start.schritt })).schritte.length, 3);
  await x.abgelehnt('nichtGefunden', 'verlaufSpringen', { bis: 'gibtesnicht' });
  for (const bis of [undefined, '', 3, null]) await x.abgelehnt('ungueltigeEingabe', 'verlaufSpringen', { bis });
});

test('Beim Springen steht dabei, welches Gerät es war und was neu programmiert werden muss', async () => {
  await verknuepfe(A, 'O-10', kueche);
  const start = (await verlauf()).at(-1).schritt;
  for (const [g, wert] of [[A, 21], [B, 22]]) await setze(g, 'Startverzögerung', wert);
  await verschieben(kueche, { adresse: `${n}/1/90` });
  const z = await x.gut('verlaufSpringen', { bis: start });
  assert.deepEqual(z.schritte.map((s) => s.geraet?.adresse), [undefined, B, A]);
  assert.deepEqual(z.schritte[0].betroffeneGeraete.eintraege.map((d) => d.adresse), [A]);
  assert.match(z.schritte[0].hinweis, /neu programmiert/);
  // Ohne Wirkung lädt auch das Fenster nicht nach
  const gemeldet = [];
  const { events } = x.locals;
  x.locals.events = { ...events, projectChanged: (p) => { gemeldet.push(p); } };
  try {
    await x.gut('verlaufSpringen', { bis: start });
    assert.deepEqual(gemeldet, []);
  } finally { x.locals.events = events; }
});

test('Eine Kennung aus einem früheren Verlauf trifft keinen neuen Schritt', async () => {
  await x.gut('geraetBeschriften', { geraet: C, name: 'Früher' });
  const { schritt } = (await verlauf()).at(-1);
  const steps = [{ id: schritt.split('-')[0], at: '2026-01-01T00:00:00.000Z', op: 'claude:a', label: { key: 'Neu' } }, { id: 'z', at: '2026-01-01T00:00:01.000Z', op: 'claude:b', label: { key: 'Neu' } }];
  const { jump } = createActions({ historyState: () => ({ steps, cursor: 1 }), historyGoto() { assert.fail('gesprungen'); }, readProjectShared: () => ({ devices: [] }) });
  assert.throws(() => jump({ prj: 'p', win: 'w', bis: schritt }), (e) => e.extra.code === 'nichtGefunden');
});

test('Fremde Schritte und ersetzte Beschreibungen überspringt es nicht, weder zurück noch vor', async () => {
  await x.gut('geraetBeschriften', { geraet: A, name: 'Vorher' });
  const erster = (await verlauf()).at(-1).schritt;
  await x.fenster('PATCH', `projects/${x.prj}/devices/${x.dev['Taster 1']}`, { name: 'Vom Nutzer' });
  await x.gut('geraetBeschriften', { geraet: A, name: 'Danach' });
  const letzter = (await verlauf()).at(-1).schritt;
  const vorher = dateien();
  await x.abgelehnt('nichtUeberMcp', 'verlaufSpringen', { bis: erster });
  await x.abgelehnt('nichtUeberMcp', 'verlaufSpringen', { bis: 'anfang' });
  assert.deepEqual(dateien(), vorher);
  await x.fenster('POST', `projects/${x.prj}/history/goto`, { step: erster.split('-')[0] });
  await x.abgelehnt('nichtUeberMcp', 'verlaufSpringen', { bis: letzter });

  await x.gut('geraetBeschriften', { geraet: B, beschreibung: 'Alt' });
  const alt = (await verlauf()).at(-1).schritt;
  await x.gut('geraetBeschriften', { geraet: B, beschreibung: 'Neu', beschreibungErsetzen: true });
  const neu = (await verlauf()).at(-1).schritt;
  await x.abgelehnt('nurImFenster', 'verlaufSpringen', { bis: alt });
  await x.fenster('POST', `projects/${x.prj}/history/goto`, { step: alt.split('-')[0] });
  await x.abgelehnt('nurImFenster', 'verlaufSpringen', { bis: neu });
});

test('Springen braucht das Recht zum Ändern, und klappt nur ein Teil, erfährt es auch das Fenster', async () => {
  await x.gut('geraetBeschriften', { geraet: C, name: 'Eins' });
  const ziel = (await verlauf()).at(-1).schritt;
  await x.gut('geraetBeschriften', { geraet: C, name: 'Zwei' });
  await x.gut('geraetBeschriften', { geraet: C, name: 'Drei' });
  await x.fenster('PUT', `claude-access/${x.prj}`, { right: 'lesen' });
  await x.abgelehnt('nurLesen', 'verlaufSpringen', { bis: ziel });
  await x.fenster('PUT', `claude-access/${x.prj}`, { right: 'aendern' });
  const gemeldet = [];
  const { events } = x.locals;
  x.locals.events = { ...events, projectChanged: (p) => { gemeldet.push(p); } };
  try {
    await x.gut('verlaufSpringen', { bis: ziel });
    assert.deepEqual(gemeldet, [x.prj]);
  } finally { x.locals.events = events; }
  // Die Schritte sind geschrieben, danach lässt sich das Projekt nicht lesen
  await x.gut('geraetBeschriften', { geraet: C, name: 'Vier' });
  await x.gut('geraetBeschriften', { geraet: C, name: 'Fünf' });
  const { renameSync, readFileSync, openSync } = fs;
  const stand = x.projects.historyState(x.prj).cursor;
  const sperre = (fn) => (f, ...a) => { if (x.projects.historyState(x.prj).cursor !== stand && String(f).startsWith(x.ordner) && !String(f).includes('claude-access')) throw Object.assign(new Error('zu'), { code: 'EBUSY' }); return fn(f, ...a); };
  x.locals.events = { ...events, projectChanged: (p) => { gemeldet.push(p); } };
  try {
    Object.assign(fs, { renameSync: sperre(renameSync), readFileSync: sperre(readFileSync), openSync: sperre(openSync) });
    const r = await x.abgelehnt('nichtLesbar', 'verlaufSpringen', { bis: ziel });
    assert.deepEqual([Object.keys(r).sort(), gemeldet], [['code', 'error', 'ok'], [x.prj, x.prj]]);
  } finally { Object.assign(fs, { renameSync, readFileSync, openSync }); x.locals.events = events; }

  // Dasselbe, wenn erst das Nachlesen für die Antwort scheitert
  let gelesen = false;
  const L = { steps: [{ id: 'a', at: '1970-01-01T00:00:00.000Z', op: 'claude:a', label: { key: 'a' } }], cursor: 0 };
  const nachlesen = createActions({ historyState: () => L, historyGoto() { L.cursor = -1; gelesen = true; }, historyUndo() { L.cursor = -1; gelesen = true; }, readProjectShared() { if (gelesen) throw new StoreError(500, 'zu'); return { devices: [] }; } });
  nachlesen.remember('claude:a', { schritte: [] });
  for (const wie of [() => nachlesen.jump({ prj: 'p', win: 'w', bis: 'anfang' }), () => nachlesen.undo({ prj: 'p', win: 'w' })]) {
    L.cursor = 0; gelesen = false;
    assert.throws(wie, (e) => e.extra.code === 'nichtLesbar');
  }

  // Der Projektspeicher führt einen Schritt aus und scheitert am nächsten
  const H = { steps: ['a', 'b', 'c'].map((id) => ({ id, at: '1970-01-01T00:00:00.000Z', op: `claude:${id}`, label: { key: id } })), cursor: 2 };
  const { jump } = createActions({ historyState: () => H, historyGoto() { H.cursor = 1; throw Object.assign(new Error('gesperrt'), { status: 409 }); }, readProjectShared: () => ({ devices: [] }) });
  assert.throws(() => jump({ prj: 'p', win: 'w', bis: 'a-0' }), (e) => e.extra.code === 'sprungUnvollstaendig');
  H.cursor = 2;
  const { jump: fertig } = createActions({ historyState: () => H, historyGoto() { H.cursor = 0; throw Object.assign(new Error('zu'), { extra: { changed: {} } }); }, readProjectShared: () => ({ devices: [] }) });
  assert.throws(() => fertig({ prj: 'p', win: 'w', bis: 'a-0' }), (e) => { assert.deepEqual(e.extra, { code: 'nichtLesbar' }); return true; });
  const G = { ...H, cursor: 2 };
  const { jump: gleich } = createActions({ historyState: () => G, historyGoto() { throw new TypeError('kaputt'); }, readProjectShared: () => ({ devices: [] }) });
  assert.throws(() => gleich({ prj: 'p', win: 'w', bis: 'a-0' }), TypeError);
});

test('Für lange Sprünge reicht der Platz nicht: Alle Schritte stehen da, Vorher und Nachher nur bei den ersten', () => {
  const steps = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, at: '1970-01-01T00:00:00.000Z', op: `claude:${i}`, label: { key: 'Text' } }));
  const H = { steps, cursor: 29 };
  const { jump, remember } = createActions({ historyState: () => H, historyGoto() { H.cursor = -1; }, readProjectShared: () => ({ devices: [] }) });
  for (const s of steps) remember(s.op, { vorher: { name: 'a'.repeat(1500) }, nachher: { name: 'b'.repeat(1500) } });
  const r = jump({ prj: 'p', win: 'w', bis: 'anfang' });
  assert.ok(JSON.stringify(r).length < 45_000);
  assert.deepEqual([r.schritte.length, !!r.schritte[0].vorher, r.schritte.at(-1)], [30, true, { schritt: 's0-0', text: 'Text' }]);
  assert.match(r.hinweis, /zu lang/);
  // Auch die Zeilen ohne Vorher und Nachher brauchen Platz
  for (const s of steps) s.label.key = 'T'.repeat(700);
  H.cursor = 29;
  assert.ok(JSON.stringify(jump({ prj: 'p', win: 'w', bis: 'anfang' })).length < 41_000);
});

test('Zu den betroffenen Geräten zählen auch Koppler und Schnittstellen: Ihre Tabellen hängen an den Adressen', () => {
  const p = { devices: [{ id: 'k', name: 'Koppler', address: '1.1.0', links: {}, loaded: { groups: true } }, { id: 't', name: 'Taster', address: '1.1.1', links: {}, loaded: { groups: true } }, { id: 's', name: 'Schnittstelle', address: '1.1.2', links: {}, tunnels: [{ groups: ['g'] }] }], groupAddresses: { mains: [{ id: 'm', address: 1, middles: [{ id: 'mi', address: 1, addresses: [{ id: 'g', address: 1, name: 'G' }] }] }] } };
  let jetzt = p;
  const { write } = createActions({ readProjectShared: () => jetzt, updateGroupAddress() { jetzt = structuredClone(p); jetzt.groupAddresses.mains[0].middles[0].addresses[0].address = 9; delete jetzt.devices[0].loaded; } });
  const r = write.gruppenadresseVerschieben({ prj: 'p', gruppenadresse: 'g', adresse: '1/1/9' }).run();
  assert.deepEqual([r.betroffeneGeraete.gesamt, r.betroffeneGeraete.eintraege.map((d) => d.adresse)], [2, ['1.1.0', '1.1.2']]);
});

test('Nimmt „zuruecknehmen“ ein Umbenennen zurück, heißt das Gerät in der Antwort, wie es jetzt heißt', async () => {
  await x.gut('geraetBeschriften', { geraet: C, name: 'Alter Name' });
  await x.gut('aenderungenZusammen', { schritte: [{ werkzeug: 'geraet_beschriften', angaben: { geraet: C, name: 'Neuer Name' } }] });
  const [s] = (await x.gut('zuruecknehmen')).schritte;
  assert.deepEqual([s.vorher.name, s.nachher.name, s.geraet.name], ['Neuer Name', 'Alter Name', 'Alter Name']);
});

test('Der Tab zeigt neue Adressen, und beim Springen auch die Zeilen zusammengefasster Schritte', () => {
  const g = (adresse, name = 'Küche') => ({ id: 'g', adresse, name, gruppe: '1/1' });
  assert.deepEqual(changeResult({ vorher: g('1/1/1'), nachher: g('1/1/9') }).rows, [{ label: '1/1/1', field: 'address', before: '1/1/1', after: '1/1/9' }]);
  assert.deepEqual(changeResult({ vorher: { ...g('1–9'), gruppe: null }, nachher: { ...g('1–9'), gruppe: '1–99' } }).rows, [{ label: '1–9', field: 'group', before: null, after: '1–99' }]);
  assert.deepEqual(changeResult({ vorher: g('1/1/1'), nachher: { ...g('1/2/1'), gruppe: '1/2' } }).rows.map((y) => y.field), ['address'], 'die Adresse sagt es schon');
  const r = changeResult({ schritte: [{ schritt: 'a', schritte: [{ vorher: g('1/1/1'), nachher: g('1/1/2') }, { vorher: g('1/1/2', 'Alt'), nachher: g('1/1/2', 'Neu') }] }, { schritt: 'b', vorher: g('1/1/3'), nachher: g('1/1/4') }] });
  assert.deepEqual([r.count, r.rows.map((y) => [y.field, y.after])], [3, [['address', '1/1/2'], ['name', 'Neu'], ['address', '1/1/4']]]);
});
