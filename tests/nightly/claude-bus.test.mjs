// Bus-Zugang für Claude Code. Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1; die Gerätesuche ist ein Platzhalter und sendet nichts.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as warte } from 'node:timers/promises';
import { dataLayout } from '../../src/shared/repo/data-layout.mjs';
import { persist } from '../../src/virtual/index.mjs';
import { ADRESSE, PASSWORT, starteAnlage } from './claude-anlage.mjs';

let x; let L; let projects; let prj; let dev; let geraet; let verbindung; let gut; let abgelehnt; let claude; let recht; let suche;
before(async () => { x = await starteAnlage(); ({ L, projects, prj, dev, geraet, verbindung, gut, abgelehnt, claude, recht, suche } = x); });
after(() => x?.ende());

const lesen = () => gut('geraetAuslesen', { adresse: ADRESSE });

test('ohne Busrecht geht nichts, auch nicht mit „Lesen und ändern“', async () => {
  await recht({ right: 'aendern' });
  for (const [a, args] of [['verbindungen'], ['verbindungWaehlen', { verbindung }], ['geraetAuslesen', { adresse: ADRESSE }], ['auftrag', { auftrag: 'x' }], ['auftragAbbrechen', { auftrag: 'x' }]]) await abgelehnt('keinBusrecht', a, args);
  assert.equal(L.projectConnections.get(prj), null);
  assert.equal(L.device.latestInfo(), null);
});

test('Busrecht: eigene Vorgabe, ohne Projektrecht wirkungslos, eine Kopie erbt es nicht, ältere Fassungen lesen die Datei', async () => {
  const datei = path.join(x.ordner, 'editor', 'claude-access.json');
  const access = L.claudeAccess;
  await recht({ bus: 'auslesen' });
  assert.deepEqual(JSON.parse(fs.readFileSync(datei, 'utf8')), { [prj]: 'aendern', bus: { [prj]: 'auslesen' } });
  await recht({ right: 'lesen' });
  assert.equal(access.bus(prj), 'auslesen');
  await recht({ right: 'aus' });
  assert.equal(access.bus(prj), 'aus');
  await abgelehnt('keinRecht', 'verbindungen');
  access.copied(prj, 'kopie-des-projekts', [prj]);
  await recht({ right: 'lesen' });
  assert.equal(access.bus(prj), 'aus', '„Kein Zugriff“ hat das Busrecht zurückgenommen');
  await recht({ bus: 'auslesen' });
  assert.deepEqual([access.bus(prj), access.right('kopie-des-projekts'), access.bus('kopie-des-projekts'), access.bus('neues-projekt')], ['auslesen', 'aus', 'aus', 'aus']);
  const gut2 = fs.readFileSync(datei, 'utf8');
  for (const inhalt of ['{', '[]', JSON.stringify({ [prj]: 'lesen', bus: 'auslesen' }), JSON.stringify({ [prj]: 'lesen', bus: { [prj]: 'alles' } }), JSON.stringify({ [prj]: 'lesen' })]) {
    fs.writeFileSync(datei, inhalt);
    assert.equal(access.bus(prj), 'aus', inhalt);
  }
  fs.writeFileSync(datei, gut2);
  const falsch = await fetch(`http://127.0.0.1:${x.port}/editor/api/claude-access/${prj}`, { method: 'PUT', headers: { Authorization: `Bearer ${PASSWORT}`, 'Content-Type': 'application/json' }, body: '{"bus":"alles"}' });
  assert.equal(falsch.status, 400);
});

test('auslesen erst mit fest gewählter Verbindung, und nur mit einer aus der Liste', async () => {
  const { gewaehlt, verbindungen } = await gut('verbindungen');
  assert.equal(gewaehlt, 'Automatisch');
  assert.deepEqual(verbindungen, [{ verbindung, name: 'Testrouter', art: 'Tunnel', gesichert: false, erreichbar: true }]);
  await abgelehnt('keineVerbindungGewaehlt', 'geraetAuslesen', { adresse: ADRESSE });
  for (const v of ['tunnel:10.0.0.1:3671', 'auto', undefined, 7]) await abgelehnt('nichtGefunden', 'verbindungWaehlen', { verbindung: v });
  assert.deepEqual((await gut('verbindungWaehlen', { verbindung })).vorher, 'Automatisch');
  assert.equal((await gut('verbindungen')).gewaehlt, verbindung);
});

test('auslesen: Zustand und jede Verknüpfung im Vergleich, nichts geschrieben', async () => {
  const vorher = JSON.stringify(persist(geraet));
  const leer = await lesen();
  assert.deepEqual([leer.zustand, leer.geraet.adresse, leer.verbindung.verbindung], ['fertig', ADRESSE, verbindung]);
  assert.deepEqual([leer.ergebnis.erreichbar, leer.ergebnis.applikation.zustand, leer.ergebnis.applikation.gleich], [true, 'Geladen', true]);
  assert.deepEqual(leer.ergebnis.verknuepfungen, { imGeraet: 0, objekteImGeraet: 0, gleich: 0, fehlenImGeraet: [], nurImGeraet: [] });
  assert.match(leer.ergebnis.parameter, /^nicht verglichen/);
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  const middle = projects.addGroupAddress(prj, { parent: main.id, name: 'Schalten' });
  const ga = projects.addGroupAddress(prj, { parent: middle.id, name: 'Küche' });
  const [ko] = (await gut('kommunikationsobjekte', { geraet: dev })).eintraege;
  projects.linkDevice(prj, dev, { com: ko.ko, ga: ga.id });
  const { verknuepfungen } = (await lesen()).ergebnis;
  assert.deepEqual(verknuepfungen.fehlenImGeraet.map((x) => [x.name, x.ko, x.objekt.startsWith(ko.name)]), [['Küche', ko.nummer, true]]);
  assert.equal(JSON.stringify(persist(geraet)), vorher);
  assert.equal(geraet.restarts, 0);
});

test('eine Adresse, die es nicht oder mehrfach gibt, wird nicht angesprochen', async () => {
  const vorher = L.device.latestInfo();
  for (const adresse of [undefined, 7, '', '14.1', dev, '14.1.x']) await abgelehnt('ungueltigeEingabe', 'geraetAuslesen', { adresse });
  await abgelehnt('nichtGefunden', 'geraetAuslesen', { adresse: '14.1.77' });
  const lies = projects.readProjectShared;
  const p = structuredClone(lies(prj));
  p.devices.push({ ...p.devices[0], id: 'doppelt' });
  const { createBusActions } = await import('../../src/editor/server/claude/bus.js');
  const bus = createBusActions({ store: { readProjectShared: () => p }, ...L });
  await assert.rejects(bus.geraetAuslesen({ prj, adresse: ADRESSE }, () => {}), (e) => e.extra.code === 'mehrdeutig');
  assert.equal(L.device.latestInfo(), vorher);
});

test('die gewählte Verbindung fällt weg: Fehler, kein Ausweichen auf eine andere', async () => {
  const alt = x.gefunden;
  const andere = { ...alt[0], control: { ip: '127.0.0.2', port: 3671 }, name: 'Andere' };
  await suche([andere]);
  await abgelehnt('verbindungNichtErreichbar', 'geraetAuslesen', { adresse: ADRESSE });
  // Nach einer Minute nähme die App von selbst die andere
  const m = L.monitor;
  const state = m.state;
  m.state = (p) => { const s = state(p); return { ...s, projects: { [prj]: { chosen: verbindung, active: 'tunnel:127.0.0.2:3671', auto: true } } }; };
  await abgelehnt('verbindungNichtErreichbar', 'geraetAuslesen', { adresse: ADRESSE });
  m.state = state;
  await suche(alt);
  await lesen();
});

test('müsste die App zum Lesen einen Koppler umstellen, bleibt es beim Fenster', async () => {
  const alt = projects.blockingProxies;
  projects.blockingProxies = () => [{ ia: 0xe100 }];
  const vorher = L.device.latestInfo();
  await abgelehnt('nurImFenster', 'geraetAuslesen', { adresse: ADRESSE });
  projects.blockingProxies = alt;
  assert.equal(L.device.latestInfo(), vorher);
});

test('„gesichert“ ist unbekannt, solange die Schnittstelle es nicht sagt', async () => {
  const alt = x.gefunden;
  for (const [felder, soll] of [[{ families: [{ id: 2, version: 2 }, { id: 4, version: 2 }] }, null], [{ families: [{ id: 2, version: 2 }, { id: 4, version: 2 }], extended: true }, false], [{ secured: [{ id: 4, version: 1 }] }, true]]) {
    await suche([{ ...alt[0], ...felder }]);
    assert.equal((await gut('verbindungen')).verbindungen[0].gesichert, soll, JSON.stringify(felder));
  }
  await suche(alt);
});

test('fest gewählter Tunnel gilt auch hier: ohne Zugang eine Meldung, kein anderer Tunnel', async () => {
  const [ip, port] = verbindung.split(':').slice(1);
  const datei = dataLayout(x.ordner).shared.connections;
  const alt = fs.existsSync(datei) ? fs.readFileSync(datei) : null;
  const stand = alt ? JSON.parse(alt) : {};
  // Von Hand geschrieben: Eintippen lässt sich 127.0.0.1 in der App nicht
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  fs.writeFileSync(datei, JSON.stringify({ ...stand, connections: [{ id: 'v1', name: 'Test', ip, port: Number(port), nat: false, protocol: 'auto', tunnel: 3 }] }));
  try {
    const r = await claude('geraetAuslesen', { adresse: ADRESSE });
    assert.match(JSON.stringify(r), /Benutzer 3 fest gewählt/);
    assert.equal(x.router.channels().length, 0);
  } finally { if (alt) fs.writeFileSync(datei, alt); else fs.rmSync(datei); }
});

test('nicht neben einem anderen Busauftrag', async () => {
  for (const [wer, was] of [['program', 'busy'], ['programQueue', 'busy'], ['online', 'busy'], ['device', 'busy'], ['lineScan', 'busy'], ['progModeSearch', 'busy'], ['testRuns', 'runningProjects']]) {
    const alt = L[wer][was];
    L[wer][was] = () => (wer === 'testRuns' ? ['x'] : true);
    await abgelehnt('busBelegt', 'geraetAuslesen', { adresse: ADRESSE });
    await abgelehnt('busBelegt', 'verbindungWaehlen', { verbindung });
    L[wer][was] = alt;
  }
});

test('Recht oder Schlüssel während des Auslesens entzogen: Das Ergebnis geht nicht mehr hinaus', async () => {
  const start = L.device.startInfo;
  const waehrend = async (tu) => {
    L.device.startInfo = (...a) => { const job = start(...a); job.settled = job.settled.then(tu); return job; };
    try { return await claude('geraetAuslesen', { adresse: ADRESSE }); } finally { L.device.startInfo = start; }
  };
  const r = await waehrend(() => recht({ bus: 'aus' }));
  assert.deepEqual([r.ok, r.code, r.ergebnis], [false, 'keinBusrecht', undefined]);
  await recht({ bus: 'auslesen' });
  const alt = x.key;
  const r2 = await waehrend(() => { x.key = null; });
  x.key = alt;
  assert.deepEqual([r2.ok, r2.code, r2.ergebnis], [false, 'ausgeschaltet', undefined]);
});

test('Recht während des Lesens entzogen: Der Auftrag hört selbst auf', async () => {
  const { BUS_STORE, createBusActions } = await import('../../src/editor/server/claude/bus.js');
  let erlaubt = true;
  const bus = createBusActions({ store: Object.fromEntries(BUS_STORE.map((k) => [k, projects[k]])), writesCoupler: () => false, ...L, waitMs: 1, watchMs: 5 });
  await bus.geraetAuslesen({ prj, adresse: ADRESSE }, () => { if (!erlaubt) throw new Error('entzogen'); });
  const job = L.device.latestInfo();
  erlaubt = false;
  await job.settled;
  assert.equal(job.state, 'cancelled');
});

test('dauert es länger, kommt „läuft“ mit der Auftragsnummer, und der Auftrag liefert das Ergebnis nach', async () => {
  const { BUS_STORE, createBusActions } = await import('../../src/editor/server/claude/bus.js');
  const bus = createBusActions({ store: Object.fromEntries(BUS_STORE.map((k) => [k, projects[k]])), writesCoupler: () => false, ...L, waitMs: 1 });
  let r = await bus.geraetAuslesen({ prj, adresse: ADRESSE }, () => {});
  assert.deepEqual([r.zustand, r.ergebnis], ['läuft', undefined]);
  for (let i = 0; i < 2000 && r.zustand === 'läuft'; i++) r = await bus.auftrag({ prj, auftrag: r.auftrag }, () => {});
  assert.deepEqual([r.zustand, r.ergebnis?.erreichbar], ['fertig', true]);
});

test('Aufträge: nur eigene, abbrechen, Gerät antwortet nicht', async () => {
  const fremd = L.device.startInfo(ADRESSE, { project: prj, key: verbindung });
  for (const a of ['auftrag', 'auftragAbbrechen']) for (const auftrag of [fremd.id, 'x', undefined]) await abgelehnt('nichtGefunden', a, { auftrag });
  await fremd.settled;
  assert.equal(fremd.state, 'done');
  const offline = projects.addDevice(prj, { pid: projects.readProjectShared(prj).devices[0].pid, appId: projects.readProjectShared(prj).devices[0].appId, name: 'Fehlt', address: '14.1.9' }).id;
  assert.ok(offline);
  const laeuft = gut('geraetAuslesen', { adresse: '14.1.9' });
  let job;
  for (let i = 0; i < 100 && job?.meta.address !== '14.1.9'; i++) { await warte(5); job = L.device.latestInfo(); }
  L.device.cancel(job.id);
  const r = await laeuft;
  assert.equal(r.zustand, 'abgebrochen');
  assert.equal((await gut('auftrag', { auftrag: r.auftrag })).zustand, 'abgebrochen');
  assert.equal((await gut('geraetAuslesen', { adresse: '14.1.9' })).ergebnis.erreichbar, false);
});
