// Entladen, Neustart, Scannen und Senden über den MCP-Server: einzeln freizugeben. Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { persist } from '../../src/virtual/index.mjs';
import { dataLayout } from '../../src/shared/repo/data-layout.mjs';
import { createAccessStore } from '../../src/editor/server/claude/access.js';
import { parseCemi } from '../../src/shared/core/cemi.js';
import { ADRESSE, starteAnlage } from './claude-anlage.mjs';

let x; let L; let projects; let prj; let dev; let geraet; let gut; let abgelehnt; let recht; let gas; let gesendet = [];
const FREMDE = ['14.1.1', '14.1.128', '14.1.255'];
const AKTIONEN = { entladen: ['geraetEntladen', { adresse: ADRESSE }], neustart: ['geraetNeustarten', { adresse: ADRESSE }], scannen: ['linieScannen', { linie: '14.1' }], senden: ['telegrammSenden', { gruppenadresse: '1/0/1', wert: true }] };
const schalte = (name, on) => recht({ extra: { name, on } });
const rechteVon = async () => (await x.claude('projekte')).projekte.find((p) => p.id === prj);
// Erst vorbereiten, dann mit derselben Angabe ausführen und auf das Ende warten
const fertig = async (r) => { while (r.zustand === 'läuft') r = await gut('auftrag', { auftrag: r.auftrag }); return r; };
const beides = async (aktion, args) => { const v = await gut(aktion, args); assert.ok(v.freigabe, JSON.stringify(v)); return fertig(await gut(aktion, { ...args, freigabe: v.freigabe })); };
const laden = async () => { const v = await gut('programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' }); return fertig(await gut('programmierenStarten', { adresse: ADRESSE, freigabe: v.freigabe })); };

before(async () => {
  // Der Scan geht hier schneller durch die 256 Adressen und wartet am Ende kürzer als am echten Bus
  x = await starteAnlage({ produkt: 'afc9v11', datei: 'testdevice-07b0-prd-v11', timing: { scan: { pauseMs: 0, ddGapMs: 5, collectMs: 2000 } }, fremde: FREMDE });
  ({ L, projects, prj, dev, geraet, gut, abgelehnt, recht } = x);
  await recht({ right: 'aendern', bus: 'programmieren' });
  await gut('verbindungWaehlen', { verbindung: x.verbindung });
  projects.setLoaded(prj, dev, { set: ['address'] });
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  const middle = projects.addGroupAddress(prj, { parent: main.id, name: 'Schalten' });
  gas = ['DPST-1-1', 'DPST-5-1', 'DPST-3-7', null, 'DPST-28-1', 'DPST-17-1', 'DPST-18-1', 'DPST-26-1', 'DPST-1-8', 'DPST-10-1', 'DPT-5'].map((dpt, i) => { const { id } = projects.addGroupAddress(prj, { parent: middle.id, name: `Ziel ${i}` }); if (dpt) projects.updateGroupAddress(prj, id, { dpt }); return id; });
  AKTIONEN.senden[1].gruppenadresse = gas[0];
  // Was wirklich an die Schnittstelle geht
  const pick = L.groupSendLane.pick;
  L.groupSendLane.pick = (...a) => { const bus = pick(...a); return { ...bus, link: () => { const link = bus.link(); return { ...link, send: (c) => { gesendet.push(parseCemi(c)); return link.send(c); } }; } }; };
});
after(() => x?.ende());

test('anfangs ist alles aus, auch mit „Auslesen und programmieren“, und jeder Schalter öffnet nur seine Aktion', async () => {
  assert.deepEqual((await rechteVon()).busZusaetzlich, []);
  for (const [aktion, args] of Object.values(AKTIONEN)) await abgelehnt('nichtFreigegeben', aktion, args);
  for (const name of Object.keys(AKTIONEN)) {
    await schalte(name, true);
    assert.deepEqual((await rechteVon()).busZusaetzlich, [name]);
    for (const [n, [aktion, args]] of Object.entries(AKTIONEN)) if (n !== name) await abgelehnt('nichtFreigegeben', aktion, args);
    assert.ok((await gut(...AKTIONEN[name])).freigabe);
    await schalte(name, false);
  }
  assert.deepEqual([gesendet, L.program.latest(), L.lineScan.latest(), L.device.latestInfo()], [[], null, null, null], 'Vorbereiten sendet nichts');
});

test('„Kein KNX-Bus“ und „Kein Zugriff“ löschen die Freigaben, Kopien und kaputte Angaben bekommen keine', async () => {
  const datei = dataLayout(x.ordner).editor.claudeAccess;
  const store = createAccessStore({ dataDir: x.ordner });
  for (const zu of [{ bus: 'aus' }, { right: 'aus' }]) {
    await schalte('senden', true);
    await recht(zu);
    await recht({ right: 'aendern' });
    await recht({ bus: 'programmieren' });
    assert.deepEqual(store.extra(prj), [], JSON.stringify(zu));
  }
  await schalte('scannen', true);
  store.copied(prj, 'kopie-kopie', [prj]);
  assert.deepEqual(store.extra('kopie-kopie'), []);
  const gespeichert = fs.readFileSync(datei, 'utf8');
  for (const extra of ['scannen', { [prj]: 'scannen' }, { [prj]: ['alles', 'fremd'] }, [prj]]) { fs.writeFileSync(datei, JSON.stringify({ ...JSON.parse(gespeichert), extra })); assert.deepEqual(store.extra(prj), []); }
  fs.writeFileSync(datei, gespeichert);
  await schalte('scannen', false);
  await recht({ bus: 'aus' });
  for (const body of [{ extra: { name: 'senden', on: true } }, { extra: { name: 'alles', on: true } }, { extra: { name: 'senden', on: 1 } }, { extra: { name: 'senden', on: true }, bus: 'auslesen' }]) await assert.rejects(recht(body));
  await recht({ bus: 'programmieren' });
  assert.deepEqual(store.extra(prj), []);
});

test('eine Freigabe gilt einmal, nur für ihre Aktion, ihr Ziel und ihren Wert', async () => {
  for (const name of Object.keys(AKTIONEN)) await schalte(name, true);
  const { freigabe } = await gut('geraetNeustarten', { adresse: ADRESSE });
  await abgelehnt('freigabeUngueltig', 'geraetEntladen', { adresse: ADRESSE, freigabe });
  await abgelehnt('freigabeUngueltig', 'programmierenStarten', { adresse: ADRESSE, freigabe });
  await abgelehnt('freigabeUngueltig', 'linieScannen', { linie: '14.1', freigabe });
  await abgelehnt('freigabeUngueltig', 'geraetNeustarten', { adresse: '14.1.6', freigabe });
  for (const falsch of [null, '', 7, 'x']) await abgelehnt('freigabeUngueltig', 'geraetNeustarten', { adresse: ADRESSE, freigabe: falsch });
  const s = await gut('telegrammSenden', { gruppenadresse: gas[0], wert: true });
  await abgelehnt('freigabeUngueltig', 'telegrammSenden', { gruppenadresse: gas[0], wert: false, freigabe: s.freigabe });
  await abgelehnt('freigabeUngueltig', 'telegrammSenden', { gruppenadresse: gas[1], wert: 10, freigabe: s.freigabe });
  projects.updateGroupAddress(prj, gas[0], { dpt: 'DPST-1-8' });
  await abgelehnt('freigabeUngueltig', 'telegrammSenden', { gruppenadresse: gas[0], wert: true, freigabe: s.freigabe });
  projects.updateGroupAddress(prj, gas[0], { dpt: 'DPST-1-1' });
  assert.deepEqual([gesendet, L.program.latest()], [[], null]);
});

test('senden: genau ein Telegramm, richtig kodiert', async () => {
  const faelle = [[gas[0], true, [1], true], [gas[1], 10, [26], false], [gas[2], { control: 1, step: 3 }, [11], true],
    [gas[5], 5, [4], false], [gas[6], { learn: 1, scene: 5 }, [0x84], false], [gas[7], { inactive: 0, scene: 64 }, [63], false], [gas[9], { day: 3, hour: 8, minute: 0, second: 0 }, [0x68, 0, 0], false]];
  for (const [gruppenadresse, wert, data, small] of faelle) {
    gesendet = [];
    const r = await beides('telegrammSenden', { gruppenadresse, wert });
    assert.deepEqual([r.zustand, r.ergebnis.gesendet, r.geraet], ['fertig', true, undefined], JSON.stringify(r));
    assert.deepEqual(gesendet.map((t) => [t.group, t.service, [...t.data], !!t.small]), [[true, 'write', data, small]]);
  }
  gesendet = [];
  await abgelehnt('ungueltigeEingabe', 'telegrammSenden', { gruppenadresse: gas[0], wert: 'an' });
  await abgelehnt('ungueltigeEingabe', 'telegrammSenden', { gruppenadresse: gas[1], wert: 101 });
  await abgelehnt('ungueltigeEingabe', 'telegrammSenden', { gruppenadresse: gas[0] });
  for (const wert of [0, 65, '5', { scene: 5 }]) await abgelehnt('ungueltigeEingabe', 'telegrammSenden', { gruppenadresse: gas[5], wert });
  for (const wert of [5, { learn: 0, scene: 0 }, { scene: 5 }, null]) await abgelehnt('ungueltigeEingabe', 'telegrammSenden', { gruppenadresse: gas[6], wert });
  await abgelehnt('ungueltigeEingabe', 'telegrammSenden', { gruppenadresse: gas[4], wert: 'x'.repeat(40) });
  for (const i of [3, 10]) await abgelehnt('keinDatentyp', 'telegrammSenden', { gruppenadresse: gas[i], wert: 1 });
  await abgelehnt('nichtGefunden', 'telegrammSenden', { gruppenadresse: '9/7/9', wert: true });
  const ziele = projects.groupSendTargets;
  projects.groupSendTargets = (p, ga) => { assert.ok(Number.isInteger(ga)); return { secure: true, targets: [] }; };
  try { await abgelehnt('nurImFenster', 'telegrammSenden', { gruppenadresse: gas[0], wert: true }); } finally { projects.groupSendTargets = ziele; }
  assert.deepEqual(gesendet, []);
});

test('senden: Die Vorschau sagt, was der Wert heißt', async () => {
  const zeige = async (i, wert) => { const { bedeutung, eingabe, bytes } = (await gut('telegrammSenden', { gruppenadresse: gas[i], wert })).gruppenadresse; return [bedeutung, eingabe, bytes]; };
  assert.deepEqual(await zeige(8, true), ['Down', true, '01']);
  assert.deepEqual(await zeige(8, false), ['Up', false, '00']);
  assert.deepEqual(await zeige(6, { learn: 1, scene: 5 }), ['Szene 5 speichern', { learn: 1, scene: 5 }, '84']);
  assert.deepEqual(await zeige(6, { learn: 0, scene: 5 }), ['Szene 5 abrufen', { learn: 0, scene: 5 }, '04']);
  // Bei Zusammengesetztem die Erklärung des Datentyps, damit der Wochentag erkennbar ist
  const zeit = await zeige(9, { day: 3, hour: 8, minute: 0, second: 0 });
  assert.match(zeit[0], /1=Monday/);
  assert.deepEqual(zeit.slice(1), [{ day: 3, hour: 8, minute: 0, second: 0 }, '680000']);
});

test('senden: „gesendet“ erst mit der Bestätigung der Schnittstelle', async () => {
  const pick = L.groupSendLane.pick;
  const mit = async (aendern, erwartet) => {
    L.groupSendLane.pick = (...a) => { const bus = pick(...a); return { ...bus, link: () => { const link = bus.link(); return { ...link, ...aendern(link) }; } }; };
    try { const r = await beides('telegrammSenden', { gruppenadresse: gas[0], wert: true }); assert.deepEqual([r.zustand, r.ergebnis.gesendet, r.fehler?.code], erwartet, JSON.stringify(r)); return r; } finally { L.groupSendLane.pick = pick; }
  };
  const con = (fn, f) => (c) => { const p = parseCemi(c); if (p?.kind !== 'con') return fn(c); return f && fn(Uint8Array.from(c, (b, i) => (i === 2 + c[1] ? b | 1 : b))); };
  await mit((l) => ({ listen: (fn, e) => l.listen(con(fn, false), e) }), ['fehlgeschlagen', null, 'nichtBestaetigt']);
  await mit((l) => ({ listen: (fn, e) => l.listen(con(fn, true), e) }), ['fehlgeschlagen', null, 'nichtBestaetigt']);
  assert.match((await mit(() => ({ confirms: false }), ['fertig', true, undefined])).ergebnis.hinweis, /keine Bestätigung/);
});

test('eine Freigabe überlebt weder das Aus- und Einschalten der Aktion noch des ganzen Zugangs', async () => {
  const args = { gruppenadresse: gas[0], wert: true };
  gesendet = [];
  const v = await gut('telegrammSenden', args);
  await schalte('senden', false);
  await schalte('senden', true);
  await abgelehnt('freigabeUngueltig', 'telegrammSenden', { ...args, freigabe: v.freigabe });
  const w = await gut('telegrammSenden', args);
  for (const on of [false, true]) await x.app('PUT', 'claude-access', { on });
  await abgelehnt('freigabeUngueltig', 'telegrammSenden', { ...args, freigabe: w.freigabe });
  assert.deepEqual(gesendet, []);
});

test('senden: Schalter beim Verbinden entzogen heißt nichts gesendet, ein Fehler danach „unbekannt“', async () => {
  const pick = L.groupSendLane.pick;
  const mit = async (wie, tu) => { L.groupSendLane.pick = (...a) => ({ ...pick(...a), ...wie(pick(...a)) }); try { return await tu(); } finally { L.groupSendLane.pick = pick; } };
  gesendet = [];
  const args = { gruppenadresse: gas[0], wert: true };
  const wege = [];
  L.groupSendLane.pick = (key, forIa) => { wege.push([key, forIa.group, forIa.project]); return pick(key, forIa); };
  try { await beides('telegrammSenden', args); } finally { L.groupSendLane.pick = pick; }
  assert.deepEqual(wege, [[x.verbindung, '224.0.23.12', prj]]);
  gesendet = [];
  const v = await gut('telegrammSenden', args);
  await mit((bus) => ({ acquire: async (o) => { const l = await bus.acquire(o); await schalte('senden', false); return l; } }), () => abgelehnt('nichtFreigegeben', 'telegrammSenden', { ...args, freigabe: v.freigabe }));
  assert.deepEqual(gesendet, []);
  await schalte('senden', true);
  const r = await mit((bus) => ({ link: () => ({ ...bus.link(), send: async () => { throw Object.assign(new Error('weg'), { code: 'timeout' }); } }) }), () => beides('telegrammSenden', args));
  assert.deepEqual([r.zustand, r.ergebnis.gesendet], ['fehlgeschlagen', null], JSON.stringify(r));
  const s = await mit(() => ({ acquire: async () => { throw Object.assign(new Error('weg'), { code: 'timeout' }); } }), () => beides('telegrammSenden', args));
  assert.deepEqual([s.zustand, s.ergebnis.gesendet], ['fehlgeschlagen', false], JSON.stringify(s));
});

test('entladen: nur die Applikation, die Adresse bleibt, „ganz“ holt das Gerät zurück', async () => {
  await laden();
  assert.equal(geraet.snapshot().loaded, true);
  // Geht auch ohne „programmieren“, der eigene Schalter zählt
  await recht({ bus: 'auslesen' });
  const v = await gut('geraetEntladen', { adresse: ADRESSE });
  assert.match(v.wirkung, /arbeitet es nicht mehr/);
  assert.equal(geraet.snapshot().loaded, true);
  const r = await fertig(await gut('geraetEntladen', { adresse: ADRESSE, freigabe: v.freigabe }));
  assert.deepEqual([r.zustand, r.art, r.ergebnis.entladen], ['fertig', 'entladen', true], JSON.stringify(r));
  assert.equal(geraet.snapshot().loaded, false);
  const geladen = projects.readProjectShared(prj).devices.find((d) => d.id === dev).loaded;
  assert.deepEqual([geladen.address, !!geladen.application, !!geladen.groups], [true, false, false]);
  await abgelehnt('freigabeUngueltig', 'geraetEntladen', { adresse: ADRESSE, freigabe: v.freigabe });
  const vorher = L.program.latest();
  const noch = await beides('geraetEntladen', { adresse: ADRESSE });
  assert.deepEqual([noch.zustand, noch.ergebnis.schonEntladen, noch.ergebnis.geschrieben], ['fertig', true, false], JSON.stringify(noch));
  assert.equal(L.program.latest(), vorher);
  await gut('auftragAbbrechen', { auftrag: r.auftrag }); // auch das hängt am eigenen Schalter
  await recht({ bus: 'programmieren' });
  assert.equal((await laden()).zustand, 'fertig');
});

test('entladen und neu starten: anderes Gerät an der Adresse, Koppler, IP-Geräte und Master Reset sind tabu', async () => {
  const start = L.device.startInfo;
  L.device.startInfo = (...a) => { const job = start(...a); job.settled = job.settled.then(() => { job.result = { ...job.result, conflict: true }; }); return job; };
  const stand = JSON.stringify(persist(geraet));
  const melde = (teil) => { L.device.startInfo = (...a) => { const job = start(...a); job.settled = job.settled.then(() => { job.result = { ...job.result, ...teil }; }); return job; }; };
  try { for (const aktion of ['geraetEntladen', 'geraetNeustarten']) assert.equal((await beides(aktion, { adresse: ADRESSE })).fehler.code, 'addressConflict'); } finally { L.device.startInfo = start; }
  for (const mask of [0x0912, 0x2920, 0x091a, 0x57b0]) { melde({ mask }); try { assert.equal((await beides('geraetNeustarten', { adresse: ADRESSE })).fehler.code, 'nurImFenster', mask.toString(16)); } finally { L.device.startInfo = start; } }
  assert.equal(JSON.stringify(persist(geraet)), stand);
  const { createProgramActions } = await import('../../src/editor/server/claude/program.js');
  const d = projects.readProjectShared(prj).devices.find((y) => y.id === dev);
  const mit = (aktion, item, base = {}) => createProgramActions({ store: projects, plan: async (o) => ({ ...await L.programHooks.plan(o), ...item }), approvals: { give: () => ({ freigabe: 'x' }) }, base: { guardNote: () => ({}), deviceAt: () => d, fixedConnection: () => ({ verbindung: 'v' }), onlyThisDevice: () => {}, isInterface: () => false, ...base } }).actions[aktion]({ prj, adresse: ADRESSE }, () => {});
  for (const aktion of ['geraetEntladen', 'geraetNeustarten']) {
    assert.ok((await mit(aktion, {})).freigabe);
    for (const [item, base] of [[{ mask: 0x091a }], [{ mask: 0x57b0 }], [{ ipEnabled: true }], [{ segmentCoupler: true }], [{}, { isInterface: () => true }]]) await assert.rejects(mit(aktion, item, base), (e) => e.extra?.code === 'nurImFenster', JSON.stringify(item));
  }
  await assert.rejects(mit('geraetEntladen', { plan: null, unloadAppViaReset: true }), (e) => e.extra?.code === 'nurImFenster');
});

test('neu starten ändert nichts am Gerät und meldet, ob es wieder da ist', async () => {
  const r = await beides('geraetNeustarten', { adresse: ADRESSE });
  assert.deepEqual([r.zustand, r.ergebnis.neustart, r.ergebnis.antwortetWieder], ['fertig', true, true], JSON.stringify(r));
  assert.equal(geraet.snapshot().loaded, true);
  // Entzogen, während die App verbindet
  const start = L.program.start;
  const v = await gut('geraetNeustarten', { adresse: ADRESSE });
  let gerufen = false;
  L.program.start = (o) => start({ ...o, beforeRun: () => { gerufen = true; createAccessStore({ dataDir: x.ordner }).set(prj, { extra: { name: 'neustart', on: false } }, []); o.beforeRun(); } });
  try { await abgelehnt('nichtFreigegeben', 'geraetNeustarten', { adresse: ADRESSE, freigabe: v.freigabe }); } finally { L.program.start = start; }
  await L.program.latest().settled.catch(() => {});
  assert.deepEqual([gerufen, L.program.view(L.program.latest()).items[0].state], [true, 'cancelled']);
  await schalte('neustart', true);
  // Nicht bestätigt ist nicht „neu gestartet“
  const view = L.program.view;
  L.program.view = (job) => { const y = view(job); if (y.items[0].result) y.items[0].result = { ...y.items[0].result, confirmed: false }; return y; };
  try { const u = await beides('geraetNeustarten', { adresse: ADRESSE }); assert.deepEqual([u.zustand, u.ergebnis.neustart, u.ergebnis.bestaetigt], ['fertig', null, false], JSON.stringify(u)); } finally { L.program.view = view; }
  // Nach dem Beginn entzogen: Die Antwort nennt den Auftrag, und sein Ausgang bleibt abfragbar
  const n = await gut('geraetNeustarten', { adresse: ADRESSE });
  L.program.start = (o) => start({ ...o, beforeRun: () => { o.beforeRun(); createAccessStore({ dataDir: x.ordner }).set(prj, { extra: { name: 'neustart', on: false } }, []); } });
  let e;
  try { e = await abgelehnt('nichtFreigegeben', 'geraetNeustarten', { adresse: ADRESSE, freigabe: n.freigabe }); } finally { L.program.start = start; }
  assert.match(e.error, /hatte schon begonnen/);
  assert.equal((await fertig(await gut('auftrag', { auftrag: e.auftrag }))).ergebnis.neustart, true);
  await schalte('neustart', true);
});

test('scannen: genau eine Linie des Projekts, über die gewählte Verbindung, ohne Seriennummern', async () => {
  for (const linie of [undefined, '14', '14.1.5', 'x', 14]) await abgelehnt('ungueltigeEingabe', 'linieScannen', { linie });
  await abgelehnt('nichtGefunden', 'linieScannen', { linie: '3.3' });
  projects.addDevice(prj, { ...(({ pid, appId }) => ({ pid, appId }))(projects.readProjectShared(prj).devices[0]), name: 'Stummes Gerät', address: '14.1.77' });
  const start = L.lineScan.start;
  let mit = null;
  L.lineScan.start = (o) => { mit = o; return start(o); };
  let r;
  try { r = await beides('linieScannen', { linie: '14.1' }); } finally { L.lineScan.start = start; }
  assert.deepEqual([mit.key, mit.status, mit.apdu, mit.line], [x.verbindung, false, false, '14.1']);
  assert.deepEqual([r.zustand, r.linie], ['fertig', '14.1'], JSON.stringify(r));
  const g = r.ergebnis.gefunden.find((d) => d.adresse === ADRESSE);
  assert.deepEqual([g.antwortet, g.maske, g.imProjekt], ['ja', '07B0', ['Testgerät']]);
  // Stehen nicht im Projekt: Die findet nur, wer die Linie von der ersten bis zur letzten Adresse durchgeht
  const fremde = r.ergebnis.gefunden.filter((d) => FREMDE.includes(d.adresse)).map((d) => [d.adresse, d.antwortet, d.imProjekt]);
  assert.deepEqual(fremde, FREMDE.map((adresse) => [adresse, 'ja', []]), JSON.stringify(r));
  assert.deepEqual(r.ergebnis.antwortenNicht, [{ adresse: '14.1.77', name: 'Stummes Gerät' }]);
  assert.doesNotMatch(JSON.stringify(r), /00FA07B00001|serial/i);
  // Ein leeres Gerät hat keine Applikation
  L.lineScan.start = (o) => { const job = start(o); job.settled = job.settled.then(() => { for (const d of job.result.found) d.application = { manufacturer: 0, number: 0, version: 0, empty: true }; }); return job; };
  try { const leer = await beides('linieScannen', { linie: '14.1' }); assert.ok(leer.ergebnis.gefunden.every((d) => d.applikation === null)); } finally { L.lineScan.start = start; }
  // Das Gelesene gibt es nur, solange der Schalter an ist
  await schalte('scannen', false);
  await abgelehnt('nichtFreigegeben', 'auftrag', { auftrag: r.auftrag });
  await schalte('scannen', true);
});

test('während ein Scan läuft, geht nichts anderes; ein Entzug bricht ihn ab', async () => {
  const v = await gut('linieScannen', { linie: '14.1' });
  const laeuft = x.claude('linieScannen', { linie: '14.1', freigabe: v.freigabe });
  while (!L.lineScan.busy()) await new Promise((r) => { setTimeout(r, 5); });
  const n = await gut('geraetNeustarten', { adresse: ADRESSE });
  await abgelehnt('busBelegt', 'geraetNeustarten', { adresse: ADRESSE, freigabe: n.freigabe });
  await schalte('scannen', false);
  assert.equal((await laeuft).code, 'nichtFreigegeben');
  assert.equal(L.lineScan.latest().state, 'cancelled');
});

test('scannen: beim Verbinden entzogen, dann geht kein Telegramm hinaus', async () => {
  await schalte('scannen', true);
  const start = L.lineScan.start;
  const v = await gut('linieScannen', { linie: '14.1' });
  let geprueft = false;
  L.lineScan.start = (o) => start({ ...o, beforeRun: () => { createAccessStore({ dataDir: x.ordner }).set(prj, { extra: { name: 'scannen', on: false } }, []); geprueft = true; o.beforeRun(); assert.fail('darf nicht weitergehen'); } });
  try { await abgelehnt('nichtFreigegeben', 'linieScannen', { linie: '14.1', freigabe: v.freigabe }); } finally { L.lineScan.start = start; }
  await L.lineScan.latest().settled.catch(() => {});
  assert.deepEqual([geprueft, L.lineScan.latest().state], [true, 'cancelled']);
});
