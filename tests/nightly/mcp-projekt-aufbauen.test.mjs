// Projekt aufbauen über den MCP-Server: Orte, Bereiche und Linien, Geräte löschen und umadressieren, Flags. Alles nur im Projekt.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { produktDatei, starteProjekt } from './mcp-projekt.mjs';
import { changeResult } from '../../src/editor/server/claude/live-result.js';
import { flushDeferred } from '../../src/editor/server/store/projects/deferred.js';
import { laterNote } from '../../src/editor/server/claude/build.js';
import { createActions } from '../../src/editor/server/claude/actions.js';
import { WERKZEUGE } from '../../nightly/claude-zugang.mjs';

const GEHEIM = 'Tresor 7391';
const APP = 'M-00FA_A-AF10-11-AF10';

// Ein Feld heißt „Zugangscode“ und ist damit gesperrt.
function produkt() {
  const zip = new AdmZip(produktDatei('testdevice-0010-def-v11'));
  const e = zip.getEntries().find((y) => /_A-[^/]+\.xml$/.test(y.entryName));
  let xml = e.getData().toString('utf8');
  const ersetze = (alt, neu) => { assert.ok(xml.includes(alt), alt); xml = xml.replace(alt, neu); };
  ersetze('Name="K02_counter"', 'Name="K02_feld"');
  ersetze('Text="Zählerstand" Value="-201"', 'Text="Zugangscode" Value="100"');
  zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

let x; let haus; let raum; let ga;
const zusammen = (...schritte) => ({ schritte: schritte.map(([werkzeug, angaben]) => ({ werkzeug, angaben })) });
const eintraege = async (aktion, args) => (await x.gut(aktion, args)).eintraege;
const geraet = async (name) => (await eintraege('geraete')).find((d) => d.name === name);
const ort = async (name) => (await eintraege('orte')).find((o) => o.name === name);
const linie = async (adresse) => (await eintraege('linien')).find((l) => l.adresse === adresse);
const projekt = () => structuredClone(x.projects.readProjectShared(x.prj));
const imProjekt = (name) => projekt().devices.find((d) => d.name === name);
const letzter = async () => (await eintraege('verlauf')).filter((e) => !e.zurueckgenommen).at(-1);
const kos = (g) => eintraege('kommunikationsobjekte', { geraet: g });
// Direkt im Projekt, für das, was es nur im Fenster oder aus der ETS gibt
function imFenster(aendern) {
  const { readProject, saveProject } = x.projects.testCtx;
  const p = readProject(x.prj);
  aendern(p, (name) => p.devices.find((d) => d.name === name));
  saveProject(p);
}

// Jede Datei des Projekts außer Zwischenspeicher und Sicherungen
const projektOrdner = () => (function finde(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) { const f = path.join(dir, e.name); if (e.name === x.prj) return f; const r = finde(f); if (r) return r; } return null; })(x.ordner);
function dateien() {
  flushDeferred();
  const ordner = projektOrdner();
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
const sicherungen = () => fs.readdirSync(x.ordner, { recursive: true, withFileTypes: true }).filter((e) => path.basename(e.parentPath) === 'checkpoints').length;
const nein = (code, ...a) => unveraendert(() => x.abgelehnt(code, ...a));
const ohneZeit = (p) => JSON.parse(JSON.stringify(p, (k, v) => (['modified', 'changedAt', 'savedAt', 'version', 'stamp'].includes(k) ? undefined : v)));

before(async () => {
  x = await starteProjekt({ produkte: { alt: produkt() }, geraete: [] });
});
after(() => x?.ende());
// Jeder Test baut sich sein Projekt neu
beforeEach(async () => {
  await x.ende();
  x = await starteProjekt({ produkte: { alt: produkt() }, geraete: [{ produkt: 'alt', name: 'Taster', address: '1.1.1' }, { produkt: 'alt', name: 'Aktor', address: '1.1.2' }] });
  const P = x.projects;
  haus = P.addSpace(x.prj, { type: 'building', name: 'Haus' }).id;
  raum = P.addSpace(x.prj, { parent: haus, type: 'room', name: 'Küche' }).id;
  P.addLine(x.prj, 1, { address: 2, name: 'Garten' });
  const licht = P.addGroupAddress(x.prj, { parent: null, name: 'Licht', address: 1 }).id;
  const schalten = P.addGroupAddress(x.prj, { parent: licht, name: 'Schalten', address: 1 }).id;
  ga = P.addGroupAddress(x.prj, { parent: schalten, name: 'Küche', address: 1 }).id;
  for (const name of ['Taster', 'Aktor']) P.linkDevice(x.prj, x.dev[name], { com: (await kos(x.dev[name]))[0].ko, ga, adoptDpt: true, mixedDpt: true });
  P.updateDevice(x.prj, x.dev.Taster, { space: raum });
});

test('Orte: anlegen, verschachtelt, mit Linie und Beschreibung', async () => {
  const etage = await x.gut('ortAnlegen', { art: 'Etage', name: 'Obergeschoss', in: haus });
  assert.equal(etage.vorher, null);
  assert.deepEqual(etage.nachher, { id: etage.nachher.id, name: 'Obergeschoss', art: 'Etage', pfad: 'Haus › Obergeschoss' });
  assert.equal((await letzter()).text, 'MCP: Ort „Obergeschoss“ angelegt');
  const bad = await x.gut('ortAnlegen', { art: 'raum', name: 'Bad', in: etage.nachher.id, beschreibung: GEHEIM, linie: '1.1' });
  assert.deepEqual(await ort('Bad'), { id: bad.nachher.id, name: 'Bad', art: 'Raum', pfad: 'Haus › Obergeschoss › Bad', linie: '1.1', beschreibung: 'vorhanden' });
  assert.equal(JSON.stringify(await x.gut('orte')).includes(GEHEIM), false);
  assert.equal((await x.gut('ortAnlegen', { art: 'Stockwerk', name: 'Keller', in: haus })).nachher.art, 'Etage');
  assert.equal((await x.gut('ortAnlegen', { art: 'Gebäude', name: 'Garage' })).nachher.pfad, 'Garage');
  await x.gut('zuruecknehmen');
  assert.equal(await ort('Garage'), undefined);

  await nein('ungueltigeEingabe', 'ortAnlegen', { art: 'Raum', in: haus });
  await nein('ungueltigeEingabe', 'ortAnlegen', { art: 'Höhle', name: 'A' });
  await nein('nichtGefunden', 'ortAnlegen', { art: 'Raum', name: 'A', in: 'gibtesnicht' });
  await nein('abgelehnt', 'ortAnlegen', { art: 'Gebäude', name: 'A', in: raum });
  await nein('nichtGefunden', 'ortAnlegen', { art: 'Raum', name: 'A', in: haus, linie: '3.3' });
});

test('Orte: nur leere löschen, und Angaben nur mit Bestätigung', async () => {
  assert.match((await nein('nichtLeer', 'ortLoeschen', { ort: haus, trotzVerlust: true })).error, /Orte/);
  assert.match((await nein('nichtLeer', 'ortLoeschen', { ort: raum, trotzVerlust: true })).error, /Geräte/);
  const flur = x.projects.addSpace(x.prj, { parent: haus, type: 'corridor', name: 'Flur', status: 'Undefined' }).id;
  const r = await x.gut('ortLoeschen', { ort: flur });
  assert.deepEqual([r.vorher.name, r.nachher], ['Flur', null]);
  assert.equal((await letzter()).text, 'MCP: Ort „Flur“ gelöscht');
  assert.equal(await ort('Flur'), undefined);
  await x.gut('zuruecknehmen');
  assert.ok(await ort('Flur'));

  x.projects.updateSpace(x.prj, flur, { description: GEHEIM, number: '7', comment: GEHEIM, line: '1.2', status: 'Editing' });
  const n = await nein('gehtVerloren', 'ortLoeschen', { ort: flur });
  assert.deepEqual(n.betroffen.map((b) => b.was), ['Beschreibung', 'Kommentar', 'Nummer', 'Status', 'zugeordnete Linie']);
  assert.equal(JSON.stringify(n).includes(GEHEIM), false);
  const vorher = ohneZeit(projekt());
  const weg = await x.gut('ortLoeschen', { ort: flur, trotzVerlust: true });
  assert.deepEqual(weg.verloren.map((b) => b.was), n.betroffen.map((b) => b.was));
  const zurueck = await x.gut('zuruecknehmen');
  assert.equal(JSON.stringify([weg, zurueck]).includes(GEHEIM), false);
  assert.deepEqual(ohneZeit(projekt()).buildings, vorher.buildings);

  const f = x.projects.addFunction(x.prj, flur, { type: 'FT-1', name: 'Licht' });
  assert.ok(f);
  assert.match((await nein('nichtLeer', 'ortLoeschen', { ort: flur, trotzVerlust: true })).error, /Funktionen/);
});

test('Linien: Bereich, Hauptlinie und Linie stehen getrennt da', async () => {
  const alle = await eintraege('linien');
  assert.deepEqual(alle.map((l) => [l.adresse, l.art]), [['0.0', 'Backbone-Linie'], ['1', 'Bereich'], ['1.0', 'Hauptlinie'], ['1.1', 'Linie'], ['1.2', 'Linie']]);
  assert.deepEqual(await linie('1.1'), { adresse: '1.1', art: 'Linie', name: '', medium: 'TP', geraete: 2, beschreibung: 'leer' });
  assert.deepEqual([(await linie('1')).geraete, (await linie('1.0')).geraete, (await linie('1.2')).name], [2, 0, 'Garten']);
  assert.deepEqual((await eintraege('linien', { suche: 'garten' })).map((l) => l.adresse), ['1.2']);
});

test('Bereiche und Linien: anlegen und umbenennen', async () => {
  const b = await x.gut('bereichAnlegen', { name: 'Nebengebäude', beschreibung: GEHEIM });
  assert.deepEqual([b.vorher, b.nachher.adresse, b.nachher.name], [null, '2', 'Nebengebäude']);
  assert.equal((await letzter()).text, 'MCP: Bereich 2 angelegt');
  assert.deepEqual([(await linie('2')).name, (await linie('2.0')).name, (await linie('2.0')).beschreibung], ['Nebengebäude', '', 'vorhanden']);
  const l = await x.gut('linieAnlegen', { bereich: '2', name: 'Werkstatt' });
  assert.deepEqual([l.vorher, l.nachher.adresse, l.nachher.name, l.nachher.medium], [null, '2.1', 'Werkstatt', 'TP']);
  assert.equal((await letzter()).text, 'MCP: Linie 2.1 angelegt');
  assert.equal((await x.gut('linieAnlegen', { adresse: '2.7' })).nachher.adresse, '2.7');
  assert.equal((await x.gut('bereichAnlegen', { adresse: '5' })).nachher.adresse, '5');
  assert.equal(JSON.stringify(await x.gut('linien')).includes(GEHEIM), false);

  for (const [adresse, name] of [['2', 'Scheune'], ['2.0', 'Rückgrat'], ['2.1', 'Lager']]) {
    const r = await x.gut('linieUmbenennen', { linie: adresse, name });
    assert.deepEqual([r.vorher.adresse, r.nachher.adresse, r.nachher.name], [adresse, adresse, name]);
    assert.equal(r.nachher.beschreibung, undefined);
    assert.equal((await linie(adresse)).name, name);
  }
  await x.gut('zuruecknehmen');
  assert.deepEqual([(await linie('2.1')).name, (await linie('2')).name], ['Werkstatt', 'Scheune']);
  const schon = await x.gut('linieUmbenennen', { linie: '2.1', name: 'Werkstatt' });
  assert.match(schon.hinweis, /schon so/);

  await nein('abgelehnt', 'linieAnlegen', { adresse: '1.1' });
  await nein('nichtGefunden', 'linieAnlegen', { adresse: '9.1' });
  await nein('ungueltigeEingabe', 'linieAnlegen', {});
  await nein('ungueltigeEingabe', 'linieAnlegen', { bereich: '1', adresse: '2.3' });
  await nein('ungueltigeEingabe', 'linieAnlegen', { bereich: '1', medium: 'XX' });
  await nein('ungueltigeEingabe', 'linieAnlegen', { adresse: '1.0' });
  await nein('abgelehnt', 'bereichAnlegen', { adresse: '1' });
  await nein('ungueltigeEingabe', 'bereichAnlegen', { adresse: '0' });
  await nein('ungueltigeEingabe', 'bereichAnlegen', { adresse: '16' });
  await nein('nichtGefunden', 'linieUmbenennen', { linie: '1.9', name: 'A' });
  await nein('ungueltigeEingabe', 'linieUmbenennen', { linie: '1.1', name: ' ' });
  await nein('ungueltigeEingabe', 'linieUmbenennen', { linie: '0', name: 'A' });
});

test('Linien: nur leere löschen, Angaben und Raumzuordnung nur mit Bestätigung', async () => {
  await nein('nichtLeer', 'linieLoeschen', { linie: '1.1', trotzVerlust: true });
  await nein('nichtLeer', 'linieLoeschen', { linie: '1', trotzVerlust: true });
  for (const fest of ['0', '0.0', '1.0']) await nein('ungueltigeEingabe', 'linieLoeschen', { linie: fest, trotzVerlust: true });
  const r = await x.gut('linieLoeschen', { linie: '1.2' });
  assert.deepEqual([r.vorher.name, r.nachher], ['Garten', null]);
  assert.equal((await letzter()).text, 'MCP: Linie 1.2 gelöscht');
  await x.gut('zuruecknehmen');
  assert.equal((await linie('1.2')).name, 'Garten');

  // Ein Gerät ohne Adresse, das auf der Linie wartet, zählt auch
  x.projects.updateDevice(x.prj, x.dev.Aktor, { address: null, line: '1.2' });
  await nein('nichtLeer', 'linieLoeschen', { linie: '1.2', trotzVerlust: true });
  x.projects.updateDevice(x.prj, x.dev.Aktor, { address: '1.1.2' });

  x.projects.updateLine(x.prj, '1.2', { description: GEHEIM });
  x.projects.updateSpace(x.prj, raum, { line: '1.2' });
  const n = await nein('gehtVerloren', 'linieLoeschen', { linie: '1.2' });
  assert.deepEqual(n.betroffen, [{ was: 'Beschreibung' }, { was: 'Zuordnung zu Räumen', anzahl: 1 }]);
  const vorher = ohneZeit(projekt());
  assert.equal(JSON.stringify([n, await x.gut('linieLoeschen', { linie: '1.2', trotzVerlust: true })]).includes(GEHEIM), false);
  assert.equal((await ort('Küche')).linie, undefined);
  await x.gut('zuruecknehmen');
  assert.deepEqual([ohneZeit(projekt()).topology, ohneZeit(projekt()).buildings], [vorher.topology, vorher.buildings]);

  // Auch eine Angabe, die hier keinen eigenen Namen hat
  const mit = (angaben) => createActions({ ...x.projects, readProjectShared: (prj) => { const p = structuredClone(x.projects.readProjectShared(prj)); const l = p.topology.areas.find((a) => a.address === 1).lines.find((y) => y.address === 2); delete l.description; Object.assign(l, angaben); for (const s of p.buildings.spaces[0].spaces) delete s.line; return p; } }).write;
  assert.throws(() => mit({ neuVonOpenKNX: 5 }).linieLoeschen({ prj: x.prj, linie: '1.2' }), (e) => { assert.deepEqual(e.extra.betroffen, [{ was: 'weitere Angaben' }]); return true; });
  assert.ok(mit({ status: 'Undefined', comment: '', segments: [] }).linieLoeschen({ prj: x.prj, linie: '1.2' }), 'Leeres ist kein Verlust');

  // Ein Bereich erst ohne Linien, und auch ohne Geräte auf der Hauptlinie
  await x.gut('bereichAnlegen', { adresse: '3', name: 'Alt' });
  await x.gut('linieAnlegen', { adresse: '3.1' });
  assert.match((await nein('nichtLeer', 'linieLoeschen', { linie: '3', trotzVerlust: true })).error, /Linien/);
  await x.gut('linieLoeschen', { linie: '3.1' });
  await x.gut('linieUmbenennen', { linie: '3.0', name: 'Rückgrat' });
  assert.deepEqual((await nein('gehtVerloren', 'linieLoeschen', { linie: '3' })).betroffen, [{ was: 'Name der Hauptlinie' }]);
  await x.gut('linieLoeschen', { linie: '3', trotzVerlust: true });
  assert.equal((await letzter()).text, 'MCP: Bereich 3 gelöscht');
  assert.equal(await linie('3'), undefined);
});

test('Gerät löschen: erst nennen, was verloren geht, dann mit Bestätigung, und zurück ist alles wieder da', async () => {
  const alle = await eintraege('parameter', { geraet: '1.1.1' });
  const offen = alle.find((p) => p.aenderbar && p.typ === 'number' && p.standard === undefined);
  await x.gut('parameterSetzen', { geraet: '1.1.1', werte: [{ ref: offen.ref, wert: Number(offen.wert) + 1 }] });
  await x.gut('flagsSetzen', { geraet: '1.1.1', ko: (await kos('1.1.1'))[0].ko, flags: { lesen: !(await kos('1.1.1'))[0].flags.includes('R') } });
  imFenster((p, d) => Object.assign(d('Taster'), { description: GEHEIM, comment: GEHEIM, installationHints: GEHEIM, serialNumber: '00FA12345678', loaded: { address: true, application: true, config: true, groups: true } }));
  const n = await nein('gehtVerloren', 'geraetLoeschen', { geraet: '1.1.1' });
  const was = Object.fromEntries(n.betroffen.map((b) => [b.was, b.anzahl ?? true]));
  assert.deepEqual(was, { Verknüpfungen: 1, 'geänderte Parameter': 1, 'Einstellungen von Kommunikationsobjekten': 1, Beschreibung: true, Kommentar: true, Installationshinweise: true, Seriennummer: true, 'Stand der Programmierung': true });
  assert.deepEqual(n.betroffen[0].objekte.map((o) => o.gruppenadressen.map((g) => g.adresse)), [['1/1/1']]);
  assert.match(n.error, /trotzVerlust/);
  assert.match(n.hinweis, /Gesperrte und ausgeblendete Felder/);
  for (const t of [GEHEIM, '12345678']) assert.equal(JSON.stringify(n).includes(t), false);

  const [vorher, state] = [ohneZeit(projekt()), x.projects.getDeviceState(x.prj, x.dev.Taster)];
  const davor = sicherungen();
  const r = await x.gut('geraetLoeschen', { geraet: '1.1.1', trotzVerlust: true });
  assert.equal(sicherungen() - davor, 1);
  assert.deepEqual([r.vorher.adresse, r.vorher.name, r.vorher.raum, r.nachher], ['1.1.1', 'Taster', 'Haus › Küche', null]);
  assert.deepEqual(r.verloren, n.betroffen);
  assert.match(r.hinweis, /echte Gerät/);
  assert.equal((await letzter()).text, 'MCP: Gerät 1.1.1 gelöscht');
  assert.equal(await geraet('Taster'), undefined);
  const zurueck = await x.gut('zuruecknehmen');
  assert.deepEqual([zurueck.vorher, zurueck.nachher.name, zurueck.geraet.name], [null, 'Taster', 'Taster']);
  assert.deepEqual(ohneZeit(projekt()), vorher);
  assert.deepEqual(ohneZeit(x.projects.getDeviceState(x.prj, x.dev.Taster)), ohneZeit(state));
  assert.equal(JSON.stringify([r, zurueck]).includes(GEHEIM), false);
  const wieder = await x.gut('verlaufSpringen', { bis: (await eintraege('verlauf')).at(-1).schritt });
  assert.deepEqual([wieder.schritte[0].geraet.name, wieder.schritte[0].nachher], ['Taster', null]);
  assert.equal(await geraet('Taster'), undefined);
});

test('Gerät löschen: gezählt werden nur Verknüpfungen, die auch zu sehen sind', () => {
  const zahl = (extra) => {
    const { write } = createActions({ ...x.projects, readProjectShared: (prj) => { const p = structuredClone(x.projects.readProjectShared(prj)); Object.assign(p.devices.find((d) => d.name === 'Taster').links, extra); return p; } });
    let r;
    assert.throws(() => write.geraetLoeschen({ prj: x.prj, geraet: '1.1.1' }), (e) => { r = e.extra.betroffen.find((b) => b.was === 'Verknüpfungen'); return true; });
    return r;
  };
  assert.equal(zahl({}).anzahl, 1);
  assert.deepEqual(zahl({ 'O-9999_R-9999': [ga] }), zahl({}));
});

test('Gerät löschen: ob im gesperrten Feld etwas steht, ist nicht zu merken', async () => {
  const feld = (await eintraege('parameter', { geraet: '1.1.1' })).find((p) => p.name === 'Zugangscode');
  assert.equal(feld.gesperrt, true);
  const frage = async () => JSON.stringify((await nein('gehtVerloren', 'geraetLoeschen', { geraet: '1.1.1' })));
  const leer = await frage();
  const { putDeviceState, getDeviceState } = x.projects;
  putDeviceState(x.prj, x.dev.Taster, { ...getDeviceState(x.prj, x.dev.Taster), values: { [feld.ref]: '7391' } }, { appId: APP, base: getDeviceState(x.prj, x.dev.Taster)?.changedAt ?? 'none' });
  assert.match(JSON.stringify(getDeviceState(x.prj, x.dev.Taster).values), /7391/);
  assert.equal(await frage(), leer);
  await x.gut('geraetLoeschen', { geraet: '1.1.1', trotzVerlust: true });
  await x.gut('zuruecknehmen');
  assert.match(JSON.stringify(getDeviceState(x.prj, x.dev.Taster).values), /7391/);
});

test('Gerät löschen: mit Schlüsseln nur im Fenster, auch bei einem Gruppenschlüssel', async () => {
  const arten = {
    'IP-Passwort': { ipSecurity: { managementPasswordHash: 'x' } }, 'sicher in Betrieb': { secureCommissioning: true }, 'sicher geladen': { secureLoaded: true },
    'Tunnel mit Passwort': { tunnels: [{ bus: 'B', hasPassword: true }] },
  };
  for (const [name, art] of Object.entries(arten)) {
    const ctx = x.projects.testCtx;
    const echt = ctx.readProjectShared;
    ctx.readProjectShared = (prj) => { const p = structuredClone(echt(prj)); Object.assign(p.devices.find((d) => d.name === 'Taster'), art); return p; };
    try {
      // Nicht einmal die Liste der Verluste
      for (const trotzVerlust of [undefined, true]) assert.equal((await x.abgelehnt('nurImFenster', 'geraetLoeschen', { geraet: x.dev.Taster, trotzVerlust })).betroffen, undefined, name);
    } finally { ctx.readProjectShared = echt; }
    assert.ok(await geraet('Taster'), name);
  }
  const ctx = x.projects.testCtx;
  const echt = ctx.deviceSecrets;
  ctx.deviceSecrets = () => ({ keys: { toolKey: 'x' } });
  try {
    await nein('nurImFenster', 'geraetLoeschen', { geraet: '1.1.1', trotzVerlust: true });
    // Nicht lesbar heißt nicht „keine“
    ctx.deviceSecrets = () => { throw new Error('Probe'); };
    await nein('nurImFenster', 'geraetLoeschen', { geraet: '1.1.1', trotzVerlust: true });
  } finally { ctx.deviceSecrets = echt; }

  // Aus der ETS kann auch nur der Hash da sein, und den kennt die App selbst nicht
  const { rawTree, readProjectShared } = ctx;
  const teil = (name, attrs, children = []) => ({ name, attrs, children });
  ctx.readProjectShared = (prj) => { const p = structuredClone(readProjectShared(prj)); p.devices.find((d) => d.name === 'Taster').ets = { id: 'DI-7' }; return p; };
  ctx.deviceSecrets = () => null;
  const mit = (id, ...children) => { ctx.rawTree = () => teil('KNX', {}, [teil('DeviceInstance', { Id: id }, children)]); };
  try {
    for (const [name, attr] of [['Security', 'DeviceManagementPasswordHash'], ['Security', 'DeviceAuthenticationCodeHash'], ['Security', 'LoadedMasterSalt'], ['Security', 'ToolKey'], ['BusInterface', 'PasswordHash']]) {
      mit('DI-7', teil('BusInterfaces', {}, [teil(name, { [attr]: 'x' })]));
      assert.equal(x.projects.isProtected(x.prj, x.dev.Taster), true, attr);
    }
    mit('DI-7', teil('Security', { SequenceNumber: '5', ToolKey: '' }), teil('BusInterface', { Name: 'Password' }));
    assert.equal(x.projects.isProtected(x.prj, x.dev.Taster), false);
    mit('DI-8', teil('Security', { ToolKey: 'x' }));
    assert.equal(x.projects.isProtected(x.prj, x.dev.Taster), false, 'der Schlüssel eines anderen Geräts');
  } finally { Object.assign(ctx, { rawTree, readProjectShared, deviceSecrets: echt }); }

  // Fiele mit dem Gerät der Schlüssel einer Gruppenadresse weg. Hier fällt er weg, weil keines der beiden Geräte sicher ist.
  imFenster((p) => { x.projects.testCtx.xmlStageSecure(p, { groupKeys: { [ga]: Buffer.alloc(16, 7).toString('base64') } }); findeGa(p.groupAddresses).keyed = true; });
  assert.equal(findeGa(projekt().groupAddresses).keyed, true);
  assert.match((await nein('nurImFenster', 'geraetLoeschen', { geraet: '1.1.1', trotzVerlust: true })).error, /Gruppenschlüssel/);
  assert.match((await nein('nurImFenster', 'geraetUmadressieren', { geraet: '1.1.1', adresse: '1.2.9' })).error, /Gruppenschlüssel/);
  assert.equal(findeGa(projekt().groupAddresses).keyed, true);
});
test('Käme ein Gruppenschlüssel neu dazu, geht es nur im Fenster', () => {
  // Nach dem Zurücknehmen wäre er fort, auch wenn ihn ein Gerät schon hat
  for (const [name, aktion, args] of [['removeDeviceUnsaved', 'geraetLoeschen', { trotzVerlust: true }], ['updateDevice', 'geraetUmadressieren', { adresse: '1.2.9' }]]) {
    const schluessel = () => imFenster((p) => { x.projects.testCtx.xmlStageSecure(p, { groupKeys: { [ga]: Buffer.alloc(16, 7).toString('base64') } }); findeGa(p.groupAddresses).keyed = true; });
    const { write } = createActions({ ...x.projects, [name]: (...a) => { const r = x.projects[name](...a); schluessel(); return r; } });
    assert.throws(() => write[aktion]({ prj: x.prj, geraet: '1.1.1', ...args }).run(), (e) => e.extra.code === 'nurImFenster' && /Gruppenschlüssel/.test(e.message), aktion);
    assert.equal(imProjekt('Taster')?.address, '1.1.1');
    assert.ok(!findeGa(projekt().groupAddresses).keyed);
  }
});
function findeGa(baum) { let hit = null; (function suche(v) { if (!v || typeof v !== 'object' || hit) return; if (v.id === ga) { hit = v; return; } Object.values(v).forEach(suche); })(baum); return hit; }

test('Gerät ohne Applikation lässt sich löschen', async () => {
  const { write } = createActions({ ...x.projects, readProjectShared: (prj) => { const p = structuredClone(x.projects.readProjectShared(prj)); for (const d of p.devices) delete d.appId; return p; } });
  const frage = { prj: x.prj, geraet: '1.1.2' };
  assert.throws(() => write.geraetLoeschen(frage), (e) => e.extra.code === 'gehtVerloren' && !e.extra.betroffen.some((b) => b.was === 'geänderte Parameter' || b.objekte));
  assert.throws(() => write.geraetLoeschen(frage), (e) => !e.extra.betroffen.some((b) => /Applikation/.test(b.was)));
  // Fehlt die Applikation nur im Projekt, sagt die Antwort, dass sie nicht alles nennen kann
  const fehlt = createActions({ ...x.projects, localizedTemplate: () => null }).write;
  assert.throws(() => fehlt.geraetLoeschen(frage), (e) => e.extra.code === 'gehtVerloren' && e.extra.betroffen.some((b) => /Applikation fehlt/.test(b.was)));
  assert.equal(write.geraetLoeschen({ ...frage, trotzVerlust: true }).run().nachher, null);
  assert.equal(await geraet('Aktor'), undefined);
});

test('Gerät löschen: Funktionen, Gewerke, Aufgaben und Tunnel stehen in der Liste', () => {
  const { write } = createActions({ ...x.projects, readProjectShared: (prj) => {
    const p = structuredClone(x.projects.readProjectShared(prj));
    const d = p.devices.find((y) => y.name === 'Taster');
    Object.assign(d, { ets: { id: 'DI-7' }, tunnels: [{ address: 40, groups: [ga] }] });
    p.buildings.spaces[0].spaces[0].functions = [{ id: 'f', type: 'FT-1', name: '', groupAddresses: [], channels: [{ device: d.id, channel: 'CH-1' }] }];
    p.trades = { trades: [{ id: 't', name: 'Elektro', trades: [], devices: [d.id] }] };
    p.todos = [{ description: GEHEIM, objectPath: 'Project/Installation/Topology/Area/DI-7' }, { description: 'andere', objectPath: 'Project/Installation/Topology/Area/DI-77' }];
    return p;
  } });
  assert.throws(() => write.geraetLoeschen({ prj: x.prj, geraet: '1.1.1' }), (e) => {
    const da = Object.fromEntries(e.extra.betroffen.map((b) => [b.was, b.anzahl]));
    for (const was of ['Verbindungen mit Funktionen', 'Zuordnung zu Gewerken', 'Aufgaben', 'Verknüpfungen von Tunneln', 'Zusatzadressen (Tunnel)']) assert.equal(da[was], 1, was);
    return !JSON.stringify(e.extra).includes(GEHEIM);
  });
});

test('Andere Geräte, die danach neu programmiert werden müssen, stehen in der Antwort', async () => {
  imFenster((p, d) => { for (const name of ['Taster', 'Aktor']) d(name).loaded = { address: true, groups: true }; });
  assert.equal((await x.gut('geraetUmadressieren', { geraet: '1.1.1', adresse: '1.1.9' })).betroffeneGeraete, undefined);
  const ctx = x.projects.testCtx;
  for (const [name, aktion, args] of [['updateDevice', 'geraetUmadressieren', { geraet: '1.1.9', adresse: '1.1.8' }], ['removeDevice', 'geraetLoeschen', { geraet: '1.1.8', trotzVerlust: true }]]) {
    imFenster((p, d) => { d('Aktor').loaded = { address: true, groups: true }; });
    const echt = ctx[name];
    ctx[name] = (...a) => { const r = echt(...a); imFenster((p, d) => { d('Aktor').loaded = { address: true }; }); return r; };
    const store = Object.fromEntries(Object.entries(x.projects));
    try {
      const { write } = createActions({ ...store, updateDevice: (...a) => ctx.updateDevice(...a) });
      const r = write[aktion]({ prj: x.prj, ...args }).run();
      assert.deepEqual([r.betroffeneGeraete.gesamt, r.betroffeneGeraete.eintraege[0].name, /betroffeneGeraete/.test(r.hinweis)], [1, 'Aktor', true], name);
    } finally { ctx[name] = echt; }
  }
});

test('Zurücknehmen und Wiederholen: betroffene Geräte und Hinweis nach dem Stand danach', async () => {
  imFenster((p, d) => { for (const name of ['Taster', 'Aktor']) d(name).loaded = { address: true, groups: true }; });
  const ctx = x.projects.testCtx;
  for (const [name, aktion, args] of [['updateDevice', 'geraetUmadressieren', { geraet: '1.1.1', adresse: '1.1.9' }], ['removeDevice', 'geraetLoeschen', { geraet: '1.1.9', trotzVerlust: true }]]) {
    const echt = ctx[name];
    ctx[name] = (...a) => { const r = echt(...a); ctx[name] = echt; const { readProject, saveProject } = ctx; const p = readProject(x.prj); p.devices.find((d) => d.name === 'Aktor').loaded = { address: true }; saveProject(p); return r; };
    try {
      const { write } = createActions({ ...x.projects, updateDevice: (...a) => ctx.updateDevice(...a), removeDeviceUnsaved: (...a) => ctx.removeDevice(...a) });
      const r = write[aktion]({ prj: x.prj, ...args }).run();
      assert.equal(r.betroffeneGeraete.gesamt, 1);
      const jetzt = projekt().devices;
      const da = laterNote(r, jetzt);
      assert.deepEqual([da.betroffeneGeraete.eintraege.map((d) => d.name), /betroffeneGeraete/.test(da.hinweis)], [['Aktor'], true], name);
      assert.equal(/neu adressier/.test(da.hinweis), aktion === 'geraetUmadressieren');
      // Stimmt danach alles wieder, steht nichts da
      for (const d of jetzt) d.loaded = { address: true, groups: true };
      assert.deepEqual(laterNote(r, jetzt), { hinweis: undefined }, name);
      imFenster((p, d) => { for (const y of ['Taster', 'Aktor']) if (d(y)) d(y).loaded = { address: true, groups: true }; });
    } finally { ctx[name] = echt; }
  }
});

test('Umadressieren: auf eine Adresse, auf eine Linie, und deutlich, was am echten Gerät fehlt', async () => {
  const laden = (loaded) => imFenster((p, d) => { d('Taster').loaded = loaded; });
  laden({ address: true, application: true, config: true, groups: true });
  const r = await x.gut('geraetUmadressieren', { geraet: '1.1.1', adresse: '1.1.9' });
  assert.deepEqual([r.vorher, r.nachher], [{ id: x.dev.Taster, adresse: '1.1.1', name: 'Taster' }, { id: x.dev.Taster, adresse: '1.1.9', name: 'Taster' }]);
  assert.match(r.hinweis, /echte Gerät hat noch die Adresse 1\.1\.1/);
  assert.match(r.hinweis, /neu adressier/);
  assert.equal((await letzter()).text, 'MCP: 1.1.1 nach 1.1.9 umadressiert');
  assert.deepEqual([imProjekt('Taster').loaded.address, imProjekt('Taster').loaded.application], [undefined, true]);
  // Danach ist die alte Adresse wieder die richtige, ein Hinweis wäre falsch
  const zurueck = await x.gut('zuruecknehmen');
  assert.deepEqual([zurueck.nachher.adresse, zurueck.hinweis, imProjekt('Taster').loaded.address], ['1.1.1', undefined, true]);
  const wieder = await x.gut('verlaufSpringen', { bis: (await eintraege('verlauf')).at(-1).schritt });
  assert.match(wieder.schritte[0].hinweis, /neu adressier/);
  await x.gut('zuruecknehmen');

  const l = await x.gut('geraetUmadressieren', { geraet: '1.1.1', linie: '1.2' });
  assert.equal(l.nachher.adresse, '1.2.1');
  assert.equal((await geraet('Taster')).raum, 'Haus › Küche');
  assert.equal(imProjekt('Taster').links && Object.values(imProjekt('Taster').links).flat()[0], ga);
  // Schon dort: kein Schritt, und das Projekt bleibt unberührt
  for (const angabe of [{ linie: '1.2' }, { adresse: '1.2.1' }]) assert.match((await unveraendert(() => x.gut('geraetUmadressieren', { geraet: '1.2.1', ...angabe }))).hinweis, /schon so/);

  laden(undefined);
  assert.match((await x.gut('geraetUmadressieren', { geraet: '1.2.1', adresse: '1.2.5' })).hinweis, /weiß die App nicht/);
  x.projects.updateDevice(x.prj, x.dev.Aktor, { address: null, line: '1.1' });
  assert.match((await x.gut('geraetUmadressieren', { geraet: x.dev.Aktor, adresse: '1.1.4' })).hinweis, /noch keine Adresse/);
});

test('Umadressieren: was nicht geht', async () => {
  const wohin = (code, angaben) => nein(code, 'geraetUmadressieren', { geraet: '1.1.1', ...angaben });
  assert.match((await wohin('abgelehnt', { adresse: '1.1.2' })).error, /vergeben/);
  // Ist der Platz des Kopplers auf der Linie belegt, legte die App das Gerät sonst ohne Adresse ab
  x.projects.updateDevice(x.prj, x.dev.Taster, { address: '1.1.0' });
  x.projects.updateDevice(x.prj, x.dev.Aktor, { address: '1.2.0' });
  assert.match((await nein('abgelehnt', 'geraetUmadressieren', { geraet: '1.1.0', linie: '1.2' })).error, /keine passende Adresse/);
  x.projects.updateDevice(x.prj, x.dev.Taster, { address: '1.1.1' });
  x.projects.updateDevice(x.prj, x.dev.Aktor, { address: '1.1.2' });
  await wohin('nichtGefunden', { adresse: '7.1.1' });
  await wohin('nichtGefunden', { linie: '7.1' });
  for (const falsch of [{}, { adresse: '' }, { linie: '' }, { adresse: null }, { adresse: '1.1' }, { linie: '1' }, { adresse: '1.1.5', linie: '1.1' }]) await wohin('ungueltigeEingabe', falsch);
  // Teilnehmer 0 gehört Kopplern, sonst hielte die App das Gerät für einen
  assert.match((await wohin('abgelehnt', { adresse: '1.2.0' })).error, /Koppler/);
  const ctx = x.projects.testCtx;
  const { isCoupler, isCouplerProduct, hasNoAddress } = ctx;
  ctx.isCoupler = ctx.isCouplerProduct = () => true;
  x.projects.updateDevice(x.prj, x.dev.Taster, { address: '1.1.0' });
  try {
    assert.match((await nein('abgelehnt', 'geraetUmadressieren', { geraet: '1.1.0', adresse: '1.2.5' })).error, /Koppler/);
    // Ein Segmentkoppler hat eine gewöhnliche Adresse. Auf „linie“ hin machte die App ihn zum Linienkoppler.
    x.projects.updateDevice(x.prj, x.dev.Taster, { address: '1.1.1' });
    assert.match((await wohin('abgelehnt', { linie: '1.2' })).error, /„adresse“/);
    assert.equal((await x.gut('geraetUmadressieren', { geraet: '1.1.1', adresse: '1.2.5' })).nachher.adresse, '1.2.5');
    await x.gut('zuruecknehmen');
  } finally { Object.assign(ctx, { isCoupler, isCouplerProduct }); }
  // Ein gewöhnliches Gerät, das versehentlich auf Teilnehmer 0 liegt, kommt dort weg
  x.projects.updateDevice(x.prj, x.dev.Taster, { address: '1.1.0' });
  assert.equal((await x.gut('geraetUmadressieren', { geraet: '1.1.0', adresse: '1.1.1' })).nachher.adresse, '1.1.1');
  ctx.hasNoAddress = () => true;
  try { for (const a of [{ adresse: '1.2.5' }, { linie: '1.2' }]) await wohin('abgelehnt', a); } finally { ctx.hasNoAddress = hasNoAddress; }
});

test('Führende Nullen umgehen keine Prüfung', async () => {
  for (const adresse of ['1.2.00', '1.2.000', '01.02.0']) assert.match((await nein('abgelehnt', 'geraetUmadressieren', { geraet: '1.1.1', adresse })).error, /Kopplern vorbehalten/, adresse);
  for (const angabe of [{ adresse: '01.01.001' }, { linie: '01.01' }]) assert.match((await unveraendert(() => x.gut('geraetUmadressieren', { geraet: '1.1.1', ...angabe }))).hinweis, /schon so/);
  assert.equal((await x.gut('linieAnlegen', { adresse: '01.7' })).nachher.adresse, '1.7');
  assert.equal((await letzter()).text, 'MCP: Linie 1.7 angelegt');
});

test('Linien: keine im Backbone, keine über 15, und ein Standardname ist kein neuer Name', async () => {
  for (const angabe of [{ bereich: '0' }, { adresse: '0.1' }, { bereich: '16' }, { adresse: '99.1' }]) await nein('ungueltigeEingabe', 'linieAnlegen', angabe);
  for (const linie of ['0', '00', '16', '1.16']) await nein('ungueltigeEingabe', 'linieLoeschen', { linie });
  await x.gut('linieAnlegen', { adresse: '1.7' });
  assert.match((await unveraendert(() => x.gut('linieUmbenennen', { linie: '1.7', name: 'Linie' }))).hinweis, /schon so/);
  const weg = await x.gut('linieUmbenennen', { linie: '1.2', name: 'Linie' });
  assert.deepEqual([weg.vorher.name, weg.nachher.name], ['Garten', '']);
});

test('Umadressieren: Zusatzadressen und Segment nur mit Bestätigung', async () => {
  imFenster((p, d) => { d('Taster').tunnels = [{ address: 40 }, { address: 41 }]; d('Taster').additionalAddresses = [40, 41]; d('Taster').additionalAddressCount = 2; });
  const n = await nein('gehtVerloren', 'geraetUmadressieren', { geraet: '1.1.1', linie: '1.2' });
  assert.deepEqual(n.betroffen, [{ was: 'Zusatzadressen (Tunnel)', anzahl: 2 }]);
  const innen = await x.gut('geraetUmadressieren', { geraet: '1.1.1', adresse: '1.1.8' });
  assert.deepEqual(innen.nachher.zusatzadressen, ['1.1.40', '1.1.41']);
  const r = await x.gut('geraetUmadressieren', { geraet: '1.1.8', linie: '1.2', trotzVerlust: true });
  assert.deepEqual([r.verloren, r.vorher.zusatzadressen, r.nachher.zusatzadressen], [n.betroffen, ['1.1.40', '1.1.41'], undefined]);
  await x.gut('zuruecknehmen');
  assert.deepEqual(imProjekt('Taster').additionalAddresses, [40, 41]);

  imFenster((p, d) => { p.topology.areas.find((a) => a.address === 1).lines[0].segments = [{ number: 1, name: 'S', description: '', medium: 'TP' }]; d('Aktor').segment = 1; });
  assert.deepEqual((await nein('gehtVerloren', 'geraetUmadressieren', { geraet: '1.1.2', linie: '1.2' })).betroffen, [{ was: 'Segment' }]);
});

test('Umadressieren: eine Meldung der App über Tunnel verrät keine Beschreibung', async () => {
  imFenster((p, d) => { d('Taster').description = GEHEIM; });
  const ctx = x.projects.testCtx;
  const echt = ctx.resolveModelKey;
  assert.equal(echt, undefined);
  const { plain } = await import('../../src/editor/server/claude/devices.js');
  const { StoreError } = await import('../../src/editor/server/store/projects.js');
  assert.throws(() => plain(() => { throw new StoreError(409, 'Tunnel von „{name}“ passen nicht.', { code: 'tunnelLineFull' }, { name: `1.1.1 ${GEHEIM}`, nameDeviceLabel: 'g' }); }), (e) => e.extra.code === 'abgelehnt' && !JSON.stringify([e.message, e.text, e.params]).includes(GEHEIM));
});

test('Flags: ändern, nennen, nichts sonst anfassen', async () => {
  const [ko, zweites] = await kos('1.1.1');
  assert.equal(ko.flags.includes('R'), false);
  const r = await x.gut('flagsSetzen', { geraet: '1.1.1', ko: ko.ko, flags: { lesen: true } });
  assert.deepEqual([r.vorher.flags, [...r.nachher.flags].sort().join('')], [ko.flags, [...ko.flags, 'R'].sort().join('')]);
  assert.equal(r.nachher.gruppenadressen[0].adresse, '1/1/1');
  assert.match(r.hinweis, /Programmieren/);
  assert.equal((await letzter()).text, `MCP: Flags von KO ${ko.nummer} geändert`);
  const jetzt = await kos('1.1.1');
  assert.deepEqual([jetzt[0].flags, jetzt[1]], [r.nachher.flags, zweites]);
  assert.match((await unveraendert(() => x.gut('flagsSetzen', { geraet: '1.1.1', ko: ko.nummer, flags: { lesen: true } }))).hinweis, /schon so/);
  await x.gut('zuruecknehmen');
  assert.equal((await kos('1.1.1'))[0].flags, ko.flags);
  const namen = { kommunikation: 'C', lesen: 'R', schreiben: 'W', uebertragen: 'T', aktualisieren: 'U', lesenBeiInit: 'I' };
  for (const [name, buchstabe] of Object.entries(namen)) {
    if (name === 'lesenBeiInit') { assert.match((await nein('abgelehnt', 'flagsSetzen', { geraet: '1.1.1', ko: ko.ko, flags: { [name]: true } })).error, /gesperrt/); continue; }
    const an = ko.flags.includes(buchstabe);
    const { nachher } = await x.gut('flagsSetzen', { geraet: '1.1.1', ko: ko.ko, flags: { [name]: !an } });
    assert.equal(nachher.flags.includes(buchstabe), !an, name);
  }

  for (const flags of [undefined, {}, [], { Lesen: true }, { lesen: 1 }, { lesen: null }]) await nein('ungueltigeEingabe', 'flagsSetzen', { geraet: '1.1.1', ko: ko.ko, flags });
  await nein('nichtGefunden', 'flagsSetzen', { geraet: '1.1.1', ko: 9999, flags: { lesen: true } });
});

test('Zusammen: Gebäude, Etage, Raum, Bereich, Linie und Gerät in einem Schritt', async () => {
  const { produkt: p } = (await eintraege('katalogDurchsuchen'))[0];
  const alles = zusammen(
    ['ort_anlegen', { art: 'Gebäude', name: 'Neubau' }], ['ort_anlegen', { art: 'Etage', name: 'EG', in: '#1' }], ['ort_anlegen', { art: 'Raum', name: 'Büro', in: '#2' }],
    ['bereich_anlegen', { name: 'Neu' }], ['linie_anlegen', { bereich: '#4', name: 'Büros' }],
    ['geraet_einfuegen', { produkt: p, name: 'Sensor', raum: '#3', linie: '#5' }],
    ['geraet_umadressieren', { geraet: '1.1.1', linie: '#5' }], ['geraet_beschriften', { geraet: '1.1.1', name: 'Umgezogen', raum: '#3' }],
    ['linie_umbenennen', { linie: '#4', name: 'Neubau' }], ['ort_umbenennen', { ort: '#3', name: 'Arbeit' }],
  );
  const vorher = ohneZeit(projekt());
  const r = await x.gut('aenderungenZusammen', alles);
  assert.deepEqual([r.schritte[5].nachher.adresse, r.schritte[5].nachher.raum, r.schritte[6].nachher.adresse], ['2.1.1', 'Neubau › EG › Büro', '2.1.2']);
  assert.match(r.schritte[6].hinweis, /adressier/);
  assert.deepEqual([(await geraet('Umgezogen')).adresse, (await geraet('Umgezogen')).raum, (await linie('2')).name], ['2.1.2', 'Neubau › EG › Arbeit', 'Neubau']);
  await x.gut('zuruecknehmen');
  assert.deepEqual(ohneZeit(projekt()), vorher);

  // Scheitert der letzte Schritt, bleibt keiner
  alles.schritte.push({ werkzeug: 'linie_loeschen', angaben: { linie: '1.1' } });
  assert.match((await nein('nichtLeer', 'aenderungenZusammen', alles)).error, /Schritt 11 \(linie_loeschen\)/);
  // Ein Verweis muss zum Feld passen
  await nein('ungueltigeEingabe', 'aenderungenZusammen', zusammen(['bereich_anlegen', {}], ['geraet_umadressieren', { geraet: '1.1.1', linie: '#1' }]));
  await nein('ungueltigeEingabe', 'aenderungenZusammen', zusammen(['linie_anlegen', { bereich: '1' }], ['ort_anlegen', { art: 'Raum', name: 'A', in: '#1' }]));
  // Ohne neue Linie davor fällt eine falsche schon vorab auf
  await nein('nichtGefunden', 'aenderungenZusammen', zusammen(['geraet_einfuegen', { produkt: p, linie: '9.9' }]));
});

test('Zusammen: Löschen wirkt nur ganz, mit einer Sicherung, und die Antwort nennt das gelöschte Gerät', async () => {
  const [ko] = await kos('1.1.2');
  const davor = sicherungen();
  const r = await x.gut('aenderungenZusammen', zusammen(['flags_setzen', { geraet: '1.1.2', ko: ko.ko, flags: { lesen: true } }], ['geraet_loeschen', { geraet: '1.1.1', trotzVerlust: true }], ['geraet_umadressieren', { geraet: '1.1.2', adresse: '1.1.1' }], ['geraet_beschriften', { geraet: '1.1.2', name: 'Erster' }], ['ort_loeschen', { ort: raum }]));
  assert.deepEqual(r.schritte.map((s) => s.geraet?.name), ['Erster', 'Taster', 'Erster', 'Erster', undefined]);
  assert.deepEqual((await eintraege('geraete')).map((d) => [d.adresse, d.name]), [['1.1.1', 'Erster']]);
  assert.equal(sicherungen() - davor, 1);
  const zurueck = await x.gut('zuruecknehmen');
  assert.deepEqual(zurueck.schritte.find((s) => s.werkzeug === 'geraet_loeschen').nachher.name, 'Taster');
  assert.deepEqual((await eintraege('geraete')).map((d) => d.name).sort(), ['Aktor', 'Taster']);
  // Nach dem Löschen scheitert ein Schritt: Auch die Dateien des gelöschten Geräts sind wieder da
  await x.gut('parameterSetzen', { geraet: '1.1.1', werte: [(await eintraege('parameter', { geraet: '1.1.1' })).filter((p) => p.aenderbar && p.typ === 'number').map((p) => ({ ref: p.ref, wert: Number(p.wert) + 1 }))[0]] });
  flushDeferred();
  for (const f of Object.keys(dateien()).filter((k) => k.includes(x.dev.Taster) && k.endsWith('.json'))) { const voll = path.join(projektOrdner(), f); fs.copyFileSync(voll, voll.replace(/\.json$/, '.bak.json')); }
  assert.ok(Object.keys(dateien()).some((k) => k.endsWith('.bak.json')));
  await nein('gehtVerloren', 'aenderungenZusammen', zusammen(['geraet_loeschen', { geraet: '1.1.1', trotzVerlust: true }], ['geraet_loeschen', { geraet: '1.1.2' }]));
});

test('Zusammen: Die Sicherung nennt, was wirklich gelöscht wird', () => {
  const gruende = [];
  const { write } = createActions({ ...x.projects, checkpoint: (prj, grund) => { gruende.push(grund); } });
  x.projects.addArea(x.prj, { address: 5 });
  for (const linie of ['5', '1.2']) write.aenderungenZusammen({ prj: x.prj, ...zusammen(['linie_loeschen', { linie, trotzVerlust: true }]) }).run();
  assert.deepEqual(gruende, ['removeArea', 'removeLine']);
});

test('Ein Gerät, das gerade programmiert wird, bleibt, wie es ist', async () => {
  const { programQueue } = x.locals;
  const { deviceBusy } = programQueue;
  programQueue.deviceBusy = (prj, dev) => [dev].flat().includes(x.dev.Taster);
  try {
    await nein('deviceBusy', 'geraetLoeschen', { geraet: '1.1.1', trotzVerlust: true });
    await nein('deviceBusy', 'geraetUmadressieren', { geraet: '1.1.1', adresse: '1.1.9' });
    await nein('deviceBusy', 'flagsSetzen', { geraet: '1.1.1', ko: (await kos('1.1.1'))[0].ko, flags: { lesen: true } });
    await nein('deviceBusy', 'aenderungenZusammen', zusammen(['geraet_loeschen', { geraet: '1.1.1', trotzVerlust: true }]));
  } finally { programQueue.deviceBusy = deviceBusy; }
});

test('Tab „MCP“: Zeilen für Linien, Orte, Adresse und Flags', async () => {
  const zeilen = (r) => changeResult(r).rows;
  assert.deepEqual(zeilen(await x.gut('linieUmbenennen', { linie: '1.2', name: 'Hof' })), [{ label: '1.2', field: 'name', before: 'Garten', after: 'Hof' }]);
  assert.deepEqual(zeilen(await x.gut('linieAnlegen', { bereich: '1', name: 'Neu' })), [{ label: '1.3', field: 'added', before: null, after: 'Neu' }]);
  assert.deepEqual(zeilen(await x.gut('geraetUmadressieren', { geraet: '1.1.1', adresse: '1.1.9' })), [{ label: '1.1.1', field: 'address', before: '1.1.1', after: '1.1.9' }]);
  const flags = zeilen(await x.gut('flagsSetzen', { geraet: '1.1.9', ko: (await kos('1.1.9'))[0].ko, flags: { lesen: true } }));
  assert.deepEqual([flags.length, flags[0].field, flags[0].after.includes('R')], [1, 'flags', true]);
  // Das Gerät eines Eintrags steht auch da, wenn es danach fehlt oder anders heißt
  await x.gut('geraetLoeschen', { geraet: '1.1.9', trotzVerlust: true });
  await new Promise((r) => setTimeout(r, 200));
  const live = await x.fenster('GET', 'claude-live');
  const nach = (aktion) => live.entries.filter((e) => e.action === aktion).at(0);
  assert.equal(nach('geraetLoeschen').device?.name, 'Taster');
  assert.equal(nach('geraetUmadressieren').device?.name, 'Taster');
});

test('MCP-Skript: jedes neue Werkzeug kennt nur, was die App kennt', () => {
  const von = (name) => WERKZEUGE.find((w) => w.name === name);
  assert.equal(von('linien').annotations.readOnlyHint, true);
  for (const name of ['ort_anlegen', 'ort_loeschen', 'bereich_anlegen', 'linie_anlegen', 'linie_umbenennen', 'linie_loeschen', 'geraet_loeschen', 'geraet_umadressieren', 'flags_setzen']) {
    assert.equal(von(name).annotations.readOnlyHint, false, name);
    assert.match(von(name).description, /Ändert nur das Projekt/, name);
  }
});
