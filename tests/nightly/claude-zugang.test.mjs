// Zugang für Claude Code. Erfundenes Testprojekt, kein Bus: Der Editor wird gebaut, aber nicht gestartet, und die Gerätesuche ist ein Platzhalter.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import AdmZip from 'adm-zip';
import express from 'express';
import { createEditorHandler } from '../../src/editor/server/handler.js';
import { newGatewaySecret, startGateway } from '../../src/shared/server/suite/gateway.js';
import { answerValid, createVerifier, isClaudeCall, newKey, SIGN_HEADER, signRequest, VALID_MS } from '../../src/editor/server/claude/signature.js';
import { lockedRefs, textValues } from '../../src/editor/server/claude/secrets.js';
import { applyParams } from '../../src/editor/server/claude/device.js';
import { createAccessStore } from '../../src/editor/server/claude/access.js';
import { claudeAccessRoutes } from '../../src/editor/server/routes/claude-access.js';
import { claudeLiveRoute } from '../../src/editor/server/routes/claude-live.js';
import { NETWORK_HEADER } from '../../src/shared/server/access/gateway.js';
import { createActions, STORE } from '../../src/editor/server/claude/actions.js';
import { settleJournal } from '../../src/editor/server/store/projects/journal.js';
import { ORPHAN_MS } from '../../src/editor/server/store/projects/edit-lock.js';
import { createProjectChanged } from '../../src/shared/ui/project-changed.js';
import { mcpSetups } from '../../src/shared/ui/mcp-setup.js';
import { readStart } from '../../src/suite/desktop/claude-key.mjs';
import { createI18n } from '../../src/shared/core/i18n.js';
import { initialValues } from '../../src/shared/core/logic.js';
import { anfrage, mcp, WERKZEUGE } from '../../nightly/claude-zugang.mjs';

const PASSWORT = 'app-passwort';
const FENSTER = 'fenster-1';
const GEHEIM = '7391';
let key = newKey();
const schluessel = { read: async () => key, readNow: () => key, create: async () => { key = newKey(); }, remove: async () => { key = null; return true; } };
let t; let editor; let front; let port; let prj; let dev; let ga; let ga2; let projects;

// Kleines Testprodukt der Suite, mit einem Feld, das nach Zugangscode aussieht (Betriebsart „Jalousie“), und einem Objekt, das es nur bei „Dimmen“ gibt
function produkt() {
  const zip = new AdmZip('src/virtual/products/testdevice-0010-def.knxprod');
  const e = zip.getEntries().find((x) => /_A-[^/]+\.xml$/.test(x.entryName));
  const objekt = '<ComObjectRefRef RefId="M-00FA_A-AF10-10-AF10_O-3_R-1" />';
  const xml = e.getData().toString('utf8').replace(objekt, `<choose ParamRefId="M-00FA_A-AF10-10-AF10_P-4_R-1"><when test="2">${objekt}</when></choose>`).replace('Name="K01_counter"', 'Name="K01_feld"').replace('Text="Zählerstand" Value="-101"', `Text="Zugangscode" Value="${GEHEIM}"`);
  assert.ok(xml.includes(GEHEIM) && xml.includes(`<when test="2">${objekt}`));
  zip.updateFile(e.entryName, Buffer.from(xml, 'utf8'));
  return zip.toBuffer();
}

function roh({ method = 'POST', pfad = '/editor/api/claude', headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pfad, method, agent: false, headers: { 'Content-Type': 'application/json', ...headers, ...(body && { 'Content-Length': Buffer.byteLength(body) }) } }, (res) => {
      const teile = [];
      res.on('data', (x) => teile.push(x));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(teile).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
const claude = async (aktion, args = {}) => { const { ok, inhalt } = await anfrage(key, port, { aktion, projekt: prj, ...args }); return { ok, ...inhalt }; };
const gut = async (...a) => { const r = await claude(...a); assert.equal(r.ok, true, JSON.stringify(r)); return r; };
const abgelehnt = async (code, ...a) => { const r = await claude(...a); assert.deepEqual([r.ok, r.code], [false, code], JSON.stringify(r)); return r; };
async function fenster(method, pfad, body) {
  const r = await roh({ method, pfad: `/editor/api/projects/${prj}${pfad}`, body: body === undefined ? '' : JSON.stringify(body), headers: { Authorization: `Bearer ${PASSWORT}`, 'X-OpenKNX-Window': FENSTER } });
  assert.ok(r.status < 300, `${method} ${pfad}: ${r.status} ${r.text}`);
  return r.text ? JSON.parse(r.text) : null;
}
const param = async (name) => (await gut('parameter', { geraet: dev, suche: name })).eintraege;
async function einstellung(method, pfad = '', body = undefined, headers = { Authorization: `Bearer ${PASSWORT}` }) {
  const r = await roh({ method, pfad: `/editor/api/claude-access${pfad}`, body: body === undefined ? '' : JSON.stringify(body), headers });
  return { status: r.status, ...(r.text.startsWith('{') && JSON.parse(r.text)) };
}
const recht = async (right, id = prj) => { const r = await einstellung('PUT', `/${id}`, { right }); assert.equal(r.status, 200, JSON.stringify(r)); return r; };
const rechteDatei = () => path.join(t, 'editor', 'claude-access.json');
const oeffnen = () => fenster('POST', '/edit-session', {});

before(async () => {
  t = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-zugang-test-'));
  const secret = newGatewaySecret();
  const keinBus = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => { throw new Error(`Bus: ${String(k)}`); }) });
  editor = createEditorHandler({ dataDir: t, gatewaySecret: secret, claudeKey: schluessel, masterFetch: null, log: () => {}, extra: { discovery: keinBus, onlineFetch: async () => { throw new Error('kein Netz'); } } });
  front = await startGateway({ host: '127.0.0.1', port: 0, password: PASSWORT, throttle: false, loginFirst: true, startDir: t, apps: [{ name: 'editor', prefix: '/editor', secret, handler: editor.handler, ready: () => true, ownAuth: editor.ownAuth }] });
  port = front.port;
  projects = editor.app.locals.projects;
  prj = projects.createProject({ name: 'Testprojekt' }).id;
  const { entry } = projects.addToCatalog(prj, { buffer: produkt(), fileName: 'test.knxprod' });
  const appId = entry.apps?.[0]?.id ?? entry.appId;
  dev = projects.addDevice(prj, { pid: entry.id, appId, name: 'Testgerät', address: '1.1.5', description: 'Beschreibung-bleibt-drin' }).id;
  const main = projects.addGroupAddress(prj, { parent: null, name: 'Licht' });
  const middle = projects.addGroupAddress(prj, { parent: main.id, name: 'Schalten' });
  ga = projects.addGroupAddress(prj, { parent: middle.id, name: 'Küche' }).id;
  ga2 = projects.addGroupAddress(prj, { parent: middle.id, name: 'Bad' }).id;
  await recht('aendern');
  await oeffnen();
});
after(async () => { front?.server.closeAllConnections?.(); await front?.close(); await editor?.close(); fs.rmSync(t, { recursive: true, force: true }); });

test('Unterschrift: falsch, veraltet, wiederholt, verändert, aus dem Browser, ohne Schlüssel', async () => {
  const body = Buffer.from('{"aktion":"projekte"}');
  const sende = (headers, b = body, extra = {}) => roh({ headers: { ...headers, ...extra }, body: b });
  const { nonce, headers } = signRequest(key, body);
  const erste = await sende(headers);
  assert.equal(erste.status, 200);
  assert.ok(answerValid(key, nonce, 200, erste.text, erste.headers[SIGN_HEADER]));
  assert.ok(!answerValid(key, nonce, 200, `${erste.text} `, erste.headers[SIGN_HEADER]));
  assert.ok(!answerValid(key, 'x'.repeat(22), 200, erste.text, erste.headers[SIGN_HEADER]));
  assert.equal((await sende(headers)).status, 401); // wiederholt
  assert.equal((await sende(signRequest(newKey(), body).headers)).status, 401);
  assert.equal((await sende(signRequest(key, body, { now: Date.now() - VALID_MS - 1000 }).headers)).status, 401);
  assert.equal((await sende(signRequest(key, body, { now: Date.now() + VALID_MS + 5000 }).headers)).status, 401);
  assert.equal((await sende(signRequest(key, body).headers, '{"aktion":"geraete"}  ')).status, 401);
  for (const extra of [{ Origin: 'null' }, { Origin: `http://127.0.0.1:${port}` }, { 'Sec-Fetch-Site': 'same-origin' }, { Cookie: 'a=b' }, { Host: 'boese.example:80' }]) {
    assert.ok((await sende(signRequest(key, body).headers, body, extra)).status >= 400, JSON.stringify(extra));
  }
  assert.equal((await roh({ body: '{}' })).status, 401);
  const alt = key;
  key = null; // Eintrag im Schlüsselbund gelöscht: sofort aus
  assert.equal((await sende(signRequest(alt, body).headers)).status, 401);
  key = alt;
  assert.equal((await sende(signRequest(alt, body).headers)).status, 200);
});

test('Einmalwerte: erst nach gültiger Unterschrift gemerkt', async () => {
  const verify = createVerifier({ readKey: async () => key });
  const body = Buffer.from('{}');
  const { headers } = signRequest(key, body);
  const req = (h) => ({ method: 'POST', originalUrl: '/api/claude', headers: { host: '127.0.0.1:6570', ...h } });
  assert.equal(await verify(req({ ...headers, [SIGN_HEADER]: 'a'.repeat(43) }), body), null);
  assert.ok(await verify(req(headers), body));
  assert.equal(await verify(req(headers), body), null);
});

test('der Schlüssel öffnet nur die eine Adresse, und die App-Anmeldung bleibt, wie sie ist', async () => {
  for (const [method, pfad] of [['GET', '/editor/api/projects'], ['POST', '/editor/api/claude?x=1'], ['POST', '/editor/api/claude/'], ['POST', '/editor/api/Claude'], ['GET', '/editor/api/claude'],
    ['GET', `/editor/api/projects/${prj}/claude/lesen`], ['POST', `/editor/api/projects/${prj}/claude/aendern`], ['GET', '/editor/api/diagnostics/interfaces'], ['POST', '/viewer/api/claude']]) {
    const body = method === 'POST' ? '{"aktion":"projekte"}' : '';
    const r = await roh({ method, pfad, headers: signRequest(key, Buffer.from(body)).headers, body });
    assert.ok([401, 404].includes(r.status), `${method} ${pfad}: ${r.status}`);
  }
  // Auch mit dem App-Passwort sind die inneren Adressen zu
  for (const [method, pfad] of [['GET', 'claude/lesen'], ['GET', 'claude/bus'], ['POST', 'claude/aendern'], ['POST', 'history/claude']]) {
    assert.equal((await roh({ method, pfad: `/editor/api/projects/${prj}/${pfad}`, headers: { Authorization: `Bearer ${PASSWORT}`, 'X-OpenKNX-Window': FENSTER } })).status, 404);
  }
});

test('ohne Schalter der Desktop-App gibt es den Zugang nicht', async () => {
  const dir = path.join(t, 'ohne');
  const ohne = createEditorHandler({ dataDir: dir, gatewaySecret: newGatewaySecret(), masterFetch: null, log: () => {} });
  const req = { method: 'POST', originalUrl: '/api/claude', headers: { host: '127.0.0.1:6570', ...signRequest(key, '{}').headers } };
  assert.equal(isClaudeCall(req), true);
  assert.equal(ohne.ownAuth(req), false);
  await ohne.close();
});

test('nur die festen Aktionen, keine Schlüssel', async () => {
  for (const a of ['programmieren', 'auslesen', 'telegramm', 'scannen', 'keyring', 'unlock', 'constructor', '__proto__', '', null, 7]) await abgelehnt('unbekannteAktion', a);
  assert.ok(!STORE.some((k) => /key|secret|secure|password|bus|unlock|cert|monitor|program/i.test(k)), STORE.join());
  await abgelehnt('nichtGefunden', 'geraete', { projekt: 'gibt-es-nicht' });
  await abgelehnt('nichtGefunden', 'geraete', { projekt: '../x' });
  assert.equal(WERKZEUGE.length, 59);
});

test('lesen: Geräte, Parameter, Kommunikationsobjekte, Gruppenadressen', async () => {
  const { projekte } = await gut('projekte');
  assert.deepEqual(projekte, [{ id: prj, name: 'Testprojekt', gesperrt: false, geoeffnet: true, recht: 'aendern', bus: 'aus', busZusaetzlich: [], versteckteEinstellungen: false }]);
  assert.deepEqual((await gut('geraete')).eintraege, [{ id: dev, adresse: '1.1.5', name: 'Testgerät', beschreibung: 'vorhanden', applikation: 'M-00FA_A-AF10-10-AF10' }]);
  const [modus] = await param('Betriebsart');
  assert.deepEqual([modus.wert, modus.anzeige, modus.aenderbar, modus.auswahl.length], ['2', 'Dimmen', true, 5]);
  const { eintraege } = await gut('kommunikationsobjekte', { geraet: '1.1.5' });
  assert.ok(eintraege.length > 3 && eintraege.every((c) => c.ko && Number.isInteger(c.nummer) && Array.isArray(c.gruppenadressen)));
  assert.deepEqual((await gut('gruppenadressen', { suche: 'küche' })).eintraege.map(({ id, name, gruppe }) => ({ id, name, gruppe })), [{ id: ga, name: 'Küche', gruppe: 'Licht › Schalten' }]);
});

test('Geheimnisse und Beschreibungen stehen in keiner Antwort', async () => {
  const [modus] = await param('Betriebsart');
  const antworten = [await gut('parameterSetzen', { geraet: dev, werte: [{ ref: modus.ref, wert: 'Jalousie' }] })];
  for (const a of ['projekte', 'geraete', 'gruppenadressen', 'gruppen', 'orte', 'verlauf']) antworten.push(await gut(a));
  for (const a of ['parameter', 'kommunikationsobjekte']) antworten.push(await gut(a, { geraet: dev }));
  const [feld] = await param('Zugangscode');
  assert.deepEqual(Object.keys(feld).sort(), ['gesperrt', 'name', 'ref', 'seite']);
  antworten.push(await abgelehnt('gesperrterParameter', 'parameterSetzen', { geraet: dev, werte: [{ ref: feld.ref, wert: 1234 }] }));
  const alles = JSON.stringify(antworten);
  await gut('zuruecknehmen');
  for (const x of [GEHEIM, 'Beschreibung-bleibt-drin', PASSWORT, key]) assert.ok(!alles.includes(x), x);
});

test('Geheimnis-Filter: Seitentitel, Umbenennung, Übertragung, eingesetzter Text', () => {
  const types = { T: { kind: 'text' }, Z: { kind: 'number' }, E: { kind: 'enum', enums: [] }, I: { kind: 'ip' } };
  const p = (text, type = 'T', name = 'x') => ({ text, type, name });
  const model = {
    types, calcs: [{ L: [{ ref: 'quelle' }], R: [{ ref: 'gerechnet' }] }],
    params: { a: p('Wert'), b: p('Wert'), c: p('Kopie'), frei: p('Helligkeit', 'Z'), herkunft: p('Eingabe'), ziel: p('UserPwd'), wahl: p('WLAN', 'E'), ip: p('Ziel', 'I'), quelle: p('Geräte-PIN', 'Z'), gerechnet: p('Zahl', 'Z'), kamel: p('', 'T', 'mqttUser') },
    dynamic: [
      { t: 'ch', id: 'ch', text: 'WLAN-Zugang', children: [{ t: 'choose', ref: 'wahl', whens: [{ children: [{ t: 'p', ref: 'a' }, { t: 'p', ref: 'wahl' }] }] }] },
      { t: 'pb', id: 'pb', text: 'Seite', children: [{ t: 'p', ref: 'b' }, { t: 'p', ref: 'frei' }] }, { t: 'rn', id: 'rn', ref: 'pb', text: 'Login' },
      { t: 'as', target: 'c', source: 'a' }, { t: 'as', target: 'ziel', source: 'herkunft' },
    ],
  };
  assert.deepEqual([...lockedRefs(model)].sort(), ['a', 'b', 'c', 'frei', 'gerechnet', 'herkunft', 'ip', 'kamel', 'quelle', 'ziel']);
  assert.deepEqual(textValues(model, { a: 'geheim', wahl: '1' }).a, '');
  for (const [text, soll] of [['Tiefpass', 0], ['Anpassung', 0], ['Benutzerdefiniert', 0], ['Decoder', 0], ['Pinnwand', 0], ['Netzwerkschlüssel', 1], ['PIN', 1], ['Türcode', 1], ['FDSK', 1], ['Benutzername', 1], ['Kennwort', 1]]) {
    assert.equal(lockedRefs({ types, params: { x: p(text) }, dynamic: [] }).has('x'), !!soll, text);
  }
});

test('Parameter setzen: Vorher, Nachher, Verlauf, Ansicht bleibt', async () => {
  await fenster('PUT', `/devices/${dev}/state`, { ...(await fenster('GET', `/devices/${dev}/state`)), tab: 'coms', page: 'seite-7', expanded: ['x'] });
  const [stufe] = await param('Stufe');
  const r = await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 9 }] });
  assert.deepEqual([r.vorher[0].wert, r.nachher[0].wert], [stufe.wert, '9']);
  const schritte = (await gut('verlauf')).gesamt;
  assert.match((await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 9 }] })).hinweis, /schon so/);
  assert.equal((await gut('verlauf')).gesamt, schritte);
  const state = await fenster('GET', `/devices/${dev}/state`);
  assert.deepEqual([state.values[stufe.ref], state.tab, state.page, state.expanded], ['9', 'coms', 'seite-7', ['x']]);
  const v = await fenster('GET', '/history');
  assert.equal(v.steps[v.cursor].label.key, 'MCP: Parameter „{name}“ geändert');
  assert.deepEqual(v.steps[v.cursor].object, { kind: 'device', id: dev });
  // Das Fenster nimmt es selbst zurück (⌘Z)
  await fenster('POST', '/history/undo', { step: v.steps[v.cursor].id });
  assert.equal((await param('Stufe'))[0].wert, stufe.wert);
});

test('Parameter setzen: ganz oder gar nicht, nur gültige Werte', async () => {
  const [stufe] = await param('Stufe');
  const [modus] = await param('Betriebsart');
  for (const wert of [16, -1, 2.5, 'viel', '', null, {}, [1]]) await abgelehnt('ungueltigerWert', 'parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert }] });
  await abgelehnt('ungueltigerWert', 'parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 8 }, { ref: modus.ref, wert: 'Gibt es nicht' }] });
  await abgelehnt('unbekannterParameter', 'parameterSetzen', { geraet: dev, werte: [{ ref: 'M-0000_x', wert: 1 }] });
  await abgelehnt('ungueltigeEingabe', 'parameterSetzen', { geraet: dev, werte: [] });
  assert.equal((await param('Stufe'))[0].wert, stufe.wert);
  const r = await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: '8' }, { ref: modus.ref, wert: 'Schalten' }] });
  assert.deepEqual(r.nachher.map((x) => [x.ref, x.anzeige ?? x.wert ?? x.ausgeblendet]), [[modus.ref, 'Schalten'], [stufe.ref, true]]); // „Stufe“ gibt es nur bei „Dimmen“
  const z = await gut('zuruecknehmen');
  assert.deepEqual(z.nachher, r.vorher);
});

test('Hersteller-Berechnung und Prüfskript: ablehnen, auch wenn sie erst mittelbar anspringen', () => {
  const bau = (extra) => {
    const model = {
      id: 'A', types: { Z: { kind: 'number', min: 0, max: 99 } }, coms: {}, calcs: [], validations: [], helpContexts: [], languages: [],
      params: Object.fromEntries(['a', 'b', 'c'].map((x) => [x, { name: x, text: `Feld ${x}`, type: 'Z', value: '1' }])),
      dynamic: [{ t: 'pb', id: 'pb', text: 'Seite', children: [{ t: 'p', ref: 'a' }, { t: 'p', ref: 'c' }] }, { t: 'as', target: 'b', source: 'a' }], ...extra,
    };
    return { st: { model, template: null, values: initialValues(model), defaults: initialValues(model) } };
  };
  const setze = (x, ref) => { try { applyParams(x, [{ ref, wert: 5 }]); return 'geht'; } catch (e) { return e.extra?.code ?? e.message; } };
  assert.equal(setze(bau({}), 'a'), 'geht');
  assert.equal(setze(bau({ calcs: [{ L: [{ ref: 'c' }], R: [] }] }), 'c'), 'nichtAenderbar');
  assert.equal(setze(bau({ calcs: [{ L: [{ ref: 'b' }], R: [] }] }), 'a'), 'nichtAenderbar');
  assert.equal(setze(bau({ validations: [{ id: 'v', refs: [{ ref: 'b' }] }] }), 'a'), 'nichtAenderbar');
});

test('Datum, Wahrheitswert und zweite Anzeige eines Kennworts', () => {
  const model = {
    id: 'A', types: { D: { kind: 'date' }, T: { kind: 'text', sizeBits: 80 } }, coms: {}, calcs: [], validations: [], helpContexts: [], languages: [],
    params: { d: { name: 'd', text: 'Tag', type: 'D', value: '2026-01-01' }, t: { name: 't', text: 'Titel', type: 'T', value: 'x' }, n: { name: 'n', pid: 'P', text: 'Wert', type: 'T', value: 'y' }, m: { name: 'm', pid: 'P', text: 'Kennwort', type: 'T', value: 'y' } },
    dynamic: [{ t: 'pb', id: 'pb', text: 'Seite', children: ['d', 't', 'n', 'm'].map((ref) => ({ t: 'p', ref })) }],
  };
  for (const [id, p] of Object.entries(model.params)) p.id = id;
  const geht = (ref, wert) => { try { applyParams({ st: { model, template: null, values: initialValues(model), defaults: initialValues(model) } }, [{ ref, wert }]); return true; } catch (e) { return e.extra.code; } };
  assert.deepEqual(['2026-02-28', '2026-02-31', '2026-99-99', true].map((x) => geht('d', x)), [true, 'ungueltigerWert', 'ungueltigerWert', 'ungueltigerWert']);
  assert.equal(geht('t', true), 'ungueltigerWert');
  assert.equal(geht('n', 'z'), 'gesperrterParameter'); // zweite Anzeige von „Kennwort“
});

test('verknüpfen und lösen', async () => {
  const [ko] = (await gut('kommunikationsobjekte', { geraet: dev })).eintraege;
  const r = await gut('verknuepfen', { geraet: dev, ko: ko.ko, gruppenadresse: ga });
  assert.deepEqual([r.vorher.gruppenadressen, r.nachher.gruppenadressen.map((x) => x.id)], [[], [ga]]);
  assert.equal(r.gruppenadresse.vorher.id, ga);
  const adresse = r.nachher.gruppenadressen[0].adresse;
  assert.deepEqual(Object.values((await fenster('GET', '')).devices[0].links), [[ga]]);
  const s = await gut('verknuepfen', { geraet: '1.1.5', ko: ko.nummer, gruppenadresse: ga2, sendend: true });
  assert.deepEqual(s.nachher.gruppenadressen.map((x) => x.id), [ga2, ga]);
  const l = await gut('verknuepfungLoesen', { geraet: dev, ko: ko.ko, gruppenadresse: adresse });
  assert.deepEqual([l.vorher.gruppenadressen.length, l.nachher.gruppenadressen.map((x) => x.id)], [2, [ga2]]);
  assert.deepEqual((await gut('zuruecknehmen')).nachher, l.vorher);
  await gut('zuruecknehmen');
  await gut('zuruecknehmen');
  assert.deepEqual((await gut('kommunikationsobjekte', { geraet: dev })).eintraege[0].gruppenadressen, []);
  await abgelehnt('nichtGefunden', 'verknuepfen', { geraet: dev, ko: 'O-9999_R-1', gruppenadresse: ga });
  await abgelehnt('nichtGefunden', 'verknuepfen', { geraet: dev, ko: ko.ko, gruppenadresse: '31/7/255' });
});

test('unpassende Größe: abgelehnt, ohne die Meldung der App mit ihren Namen', async () => {
  const kos = (await gut('kommunikationsobjekte', { geraet: dev })).eintraege;
  const a = kos[0];
  const b = kos.find((x) => x.groesse !== a.groesse);
  await gut('verknuepfen', { geraet: dev, ko: a.ko, gruppenadresse: ga });
  const r = await claude('verknuepfen', { geraet: dev, ko: b.ko, gruppenadresse: ga });
  assert.deepEqual([r.ok, r.code, r.gaTexts], [false, 'objectSize', undefined]);
  assert.match(r.error, /anderer Größe/);
  assert.ok(!r.error.includes('Kanal'));
  assert.deepEqual((await gut('kommunikationsobjekte', { geraet: dev, suche: b.ko })).eintraege[0].gruppenadressen, []);
  await gut('zuruecknehmen');
});

test('fällt eine Verknüpfung weg, braucht es den Schalter', async () => {
  const [modus] = await param('Betriebsart');
  const vorher = (await gut('kommunikationsobjekte', { geraet: dev })).eintraege;
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: modus.ref, wert: 'Aus' }] });
  const nachher = new Set((await gut('kommunikationsobjekte', { geraet: dev })).eintraege.map((x) => x.ko));
  await gut('zuruecknehmen');
  const weg = vorher.find((x) => !nachher.has(x.ko));
  assert.ok(weg, 'Das Testprodukt blendet mit „Aus“ Objekte aus');
  await gut('verknuepfen', { geraet: dev, ko: weg.ko, gruppenadresse: ga });
  const nein = await abgelehnt('verknuepfungenFallenWeg', 'parameterSetzen', { geraet: dev, werte: [{ ref: modus.ref, wert: 'Aus' }] });
  assert.deepEqual(nein.betroffen.map((x) => x.ko), [weg.ko]);
  const ja = await gut('parameterSetzen', { geraet: dev, werte: [{ ref: modus.ref, wert: 'Aus' }], verknuepfungenLoesen: true });
  assert.deepEqual(ja.geloest.map((x) => x.ko), [weg.ko]);
  await gut('zuruecknehmen'); // holt Wert und Verknüpfung zusammen zurück
  assert.deepEqual((await gut('kommunikationsobjekte', { geraet: dev, suche: weg.ko })).eintraege[0].gruppenadressen.map((x) => x.id), [ga]);
  await gut('zuruecknehmen');
});

const schritte = async () => (await gut('verlauf')).eintraege.filter((x) => !x.zurueckgenommen);
const gaMit = async (id) => (await gut('gruppenadressen')).eintraege.find((x) => x.id === id);

test('Gruppenadressen ändern: viele auf einmal, ein Schritt, ganz oder gar nicht', async () => {
  const aendern = (aenderungen, extra = {}) => ['gruppenadressenAendern', { aenderungen, ...extra }];
  const vorher = await schritte();
  for (const x of [undefined, [], [null], [{ gruppenadresse: ga }], [{ gruppenadresse: ga, name: ' ' }], [{ gruppenadresse: ga, name: 5 }], [{ gruppenadresse: ga, datentyp: '999.999' }], [{ gruppenadresse: '0/0', datentyp: '1.001' }], [{ gruppenadresse: ga, name: 'a' }, { gruppenadresse: ga, name: 'b' }]]) await abgelehnt('ungueltigeEingabe', ...aendern(x));
  await abgelehnt('nichtGefunden', ...aendern([{ gruppenadresse: ga, name: 'halb' }, { gruppenadresse: '31/7/255', name: 'x' }]));
  assert.equal((await claude(...aendern([{ gruppenadresse: ga, name: 'halb' }, { gruppenadresse: ga2, name: 'x'.repeat(5000) }]))).ok, false);
  assert.deepEqual([(await gaMit(ga)).name, (await schritte()).length], ['Küche', vorher.length]);

  const { adresse } = await gaMit(ga2);
  const r = await gut(...aendern([{ gruppenadresse: ga, name: 'Küche Decke', beschreibung: 'Schaltet die Decke', datentyp: '1.001' }, { gruppenadresse: adresse, name: 'Bad Decke' }, { gruppenadresse: '0/0', name: 'Schalten neu' }]));
  assert.deepEqual(r.vorher.map((x) => x.name), ['Küche', 'Bad', 'Schalten']);
  assert.deepEqual(r.nachher.map(({ name, dpt, beschreibung }) => [name, dpt, beschreibung]), [['Küche Decke', '1.001', 'Schaltet die Decke'], ['Bad Decke', '', undefined], ['Schalten neu', '', undefined]]);
  const danach = await schritte();
  assert.deepEqual([danach.length, danach.at(-1).text], [vorher.length + 1, 'MCP: 3 Gruppenadressen und Gruppen geändert']);
  assert.equal((await gaMit(ga)).beschreibung, 'vorhanden');
  // Eine vorhandene Beschreibung bleibt, solange der Schalter fehlt. Ihr Text steht in keiner Antwort.
  await fenster('PATCH', `/group-addresses/${ga}`, { description: 'Code am Kasten' });
  const nein = await abgelehnt('beschreibungVorhanden', ...aendern([{ gruppenadresse: ga, beschreibung: 'neu' }]));
  const ja = await gut(...aendern([{ gruppenadresse: ga, beschreibung: 'neu' }], { beschreibungErsetzen: true }));
  assert.ok(![nein, ja].some((x) => JSON.stringify(x).includes('Kasten')));
  // Eine ersetzte Beschreibung holt nur das Fenster zurück
  await abgelehnt('nurImFenster', 'zuruecknehmen');
  const v = await fenster('GET', '/history');
  await fenster('POST', '/history/undo', { step: v.steps[v.cursor].id });
  assert.ok((await fenster('GET', '/group-addresses')).mains[0].middles[0].addresses.some((x) => x.description === 'Code am Kasten'));
  assert.match((await gut(...aendern([{ gruppenadresse: ga2, name: 'Bad Decke' }]))).hinweis, /schon so/);
  await fenster('PATCH', `/group-addresses/${ga}`, { name: 'Küche', description: '', dpt: '' });
  await gut(...aendern([{ gruppenadresse: ga2, name: 'Bad' }, { gruppenadresse: '0/0', name: 'Schalten' }]));
});

test('ein unpassender Datentyp wird abgelehnt, ohne Namen der verknüpften Objekte', async () => {
  const ko = (await gut('kommunikationsobjekte', { geraet: dev })).eintraege.find((x) => x.groesse === '1 Bit' || /^1\./.test(x.dpt));
  await gut('verknuepfen', { geraet: dev, ko: ko.ko, gruppenadresse: ga });
  const r = await claude('gruppenadressenAendern', { aenderungen: [{ gruppenadresse: ga2, name: 'halb' }, { gruppenadresse: ga, datentyp: '9.001' }] });
  assert.deepEqual([r.ok, r.code, Object.keys(r).sort()], [false, 'dptSize', ['code', 'error', 'ok']]);
  assert.equal((await gaMit(ga2)).name, 'Bad');
  await abgelehnt('nochVerknuepft', 'gruppenadresseLoeschen', { gruppenadresse: ga });
  await gut('zuruecknehmen');
  const wert = (await gut('kommunikationsobjekte', { geraet: dev })).eintraege.find((x) => /^5\./.test(x.dpt));
  await gut('verknuepfen', { geraet: dev, ko: wert.ko, gruppenadresse: ga });
  const anders = { aenderungen: [{ gruppenadresse: ga, datentyp: '6.010' }] };
  assert.deepEqual(Object.keys(await abgelehnt('divergentMainType', 'gruppenadressenAendern', anders)).sort(), ['code', 'error', 'ok']);
  assert.equal((await gut('gruppenadressenAendern', { ...anders, trotzAnderemDatentyp: true })).nachher[0].dpt, '6.010');
  await gut('zuruecknehmen');
  await gut('zuruecknehmen');
});

test('vorhandene Beschreibungen lassen sich nicht erraten, und jede Änderung zählt als eine', async () => {
  const neu = await gut('gruppenadresseAnlegen', { gruppe: '0/0', name: 'Rate mal', beschreibung: '   ' });
  assert.equal(neu.nachher.beschreibung, 'leer');
  const aendern = (beschreibung, mehr = {}) => ['gruppenadressenAendern', { aenderungen: [{ gruppenadresse: neu.nachher.id, beschreibung }], ...mehr }];
  await gut(...aendern('4711'));
  const antworten = [];
  for (const text of ['4711', '0815']) antworten.push(await abgelehnt('beschreibungVorhanden', ...aendern(text)));
  assert.deepEqual(antworten[0], antworten[1]);
  // „vorhanden“ als Text sieht vorher und nachher gleich aus, geändert ist es trotzdem
  const wort = await gut(...aendern('vorhanden', { beschreibungErsetzen: true }));
  assert.deepEqual([wort.vorher[0].beschreibung, wort.hinweis], ['vorhanden', undefined]);
  // Gleicher Text ist kein Schritt. Ein anderer lässt sich nicht zurücknehmen, sonst könnte man so lange raten, bis es passt.
  const gesamt = async () => (await gut('verlauf')).gesamt;
  const n = await gesamt();
  assert.match((await gut(...aendern('vorhanden', { beschreibungErsetzen: true }))).hinweis, /schon so/);
  assert.equal(await gesamt(), n);
  await abgelehnt('nurImFenster', 'zuruecknehmen');
  await gut(...aendern('', { beschreibungErsetzen: true }));
  assert.match((await gut(...aendern(''))).hinweis, /schon so/);
  await gut('gruppenadresseLoeschen', { gruppenadresse: neu.nachher.id });
});

test('löscht keine Gruppenadresse, die nur noch in der Projektdatei benutzt wird', () => {
  const { read, write } = createActions(projects);
  const p = projects.createProject({ name: 'Ohne Produktdaten' }).id;
  const { entry } = projects.addToCatalog(p, { buffer: fs.readFileSync('src/virtual/products/testdevice-0010-def.knxprod'), fileName: 'test.knxprod' });
  const d = projects.addDevice(p, { pid: entry.id, appId: entry.apps?.[0]?.id ?? entry.appId, name: 'x', address: '1.1.7' }).id;
  const m = projects.addGroupAddress(p, { parent: null, name: 'A' }); const mi = projects.addGroupAddress(p, { parent: m.id, name: 'B' });
  const g = projects.addGroupAddress(p, { parent: mi.id, name: 'C' }).id; const frei = projects.addGroupAddress(p, { parent: mi.id, name: 'D' }).id;
  projects.linkDevice(p, d, { com: read.kommunikationsobjekte({ prj: p, geraet: d }).eintraege[0].ko, ga: g });
  // Neue Änderungen stehen zuerst im Protokoll neben der Projektdatei
  settleJournal({ dir: path.join(t, 'editor', 'projects', p) }, new Map());
  const datei = fs.readdirSync(t, { recursive: true }).map(String).filter((x) => x.includes(p) && x.endsWith('0.xml')).map((x) => path.join(t, x))[0];
  const alt = fs.readFileSync(datei, 'utf8');
  const ohne = alt.replace(/ Hardware2ProgramRefId="[^"]*"/g, '');
  assert.notEqual(ohne, alt);
  fs.writeFileSync(datei, ohne);
  assert.deepEqual(projects.groupAddressAssociations(p, g), [], 'die App selbst sieht die Verknüpfung nicht mehr');
  assert.throws(() => write.gruppenadresseLoeschen({ prj: p, gruppenadresse: g }), /wird noch benutzt/);
  // Ein Name, der zufällig wie die Kennung aussieht, sperrt nichts
  projects.updateGroupAddress(p, m.id, { name: projects.readProjectShared(p).groupAddresses.mains[0].middles[0].addresses.find((y) => y.id === frei).ets.id.split('_')[1] });
  write.gruppenadresseLoeschen({ prj: p, gruppenadresse: frei }).run();
});

test('Gruppenadresse anlegen und löschen, aber nur, wenn sie nirgends benutzt wird', async () => {
  const neu = await gut('gruppenadresseAnlegen', { gruppe: '0/0', name: 'Flur', datentyp: '1.001', beschreibung: 'neu' });
  assert.deepEqual([neu.nachher.beschreibung], ['vorhanden']);
  assert.deepEqual([neu.vorher, neu.nachher.name, neu.nachher.dpt], [null, 'Flur', '1.001']);
  const fest = await gut('gruppenadresseAnlegen', { gruppe: '0/0', adresse: '0/0/77', name: 'Keller' });
  assert.equal(fest.nachher.adresse, '0/0/77');
  assert.equal((await claude('gruppenadresseAnlegen', { gruppe: '0/0', adresse: '0/0/77', name: 'Doppelt' })).ok, false);
  for (const x of [{ gruppe: '0', name: 'x' }, { gruppe: ga, name: 'x' }, { gruppe: '0/0' }, { gruppe: '0/0', name: 'x', adresse: '1/0/3' }, { gruppe: '0/0', name: 'x', adresse: '3' }]) await abgelehnt('ungueltigeEingabe', 'gruppenadresseAnlegen', x);
  assert.equal((await gut('gruppenadresseLoeschen', { gruppenadresse: '0/0/77' })).nachher, null);
  assert.equal((await gut('zuruecknehmen')).nachher.adresse, '0/0/77');
  await gut('gruppenadresseLoeschen', { gruppenadresse: '0/0/77' });
  await abgelehnt('nurImFenster', 'gruppenadresseLoeschen', { gruppenadresse: '0/0' });
  // Nur in einer Funktion benutzt, an keinem Gerät
  const haus = projects.addSpace(prj, { type: 'building', name: 'Testhaus' }).id;
  const fn = projects.addFunction(prj, haus, { type: 'FT-0', name: 'Licht' }).id;
  projects.addFunctionGroupAddress(prj, fn, { ga: neu.nachher.id });
  await abgelehnt('nochVerknuepft', 'gruppenadresseLoeschen', { gruppenadresse: neu.nachher.id });
});

test('Gruppenadressen in der zweistufigen und der freien Ansicht', async () => {
  const zwei = projects.createProject({ name: 'Zweistufig' }).id;
  projects.setGroupAddressStyle(zwei, 'TwoLevel');
  const haupt = projects.addGroupAddress(zwei, { parent: null, name: 'Licht', address: 1 });
  const { write, read } = createActions(projects);
  assert.throws(() => write.gruppenadresseAnlegen({ prj: zwei, gruppe: '1', adresse: '1/2/3', name: 'x' }), /ganze Gruppenadresse/);
  assert.equal(write.gruppenadresseAnlegen({ prj: zwei, gruppe: haupt.id, adresse: '1/5', name: 'Flur' }).run().nachher.adresse, '1/5');
  assert.equal(write.gruppenadressenAendern({ prj: zwei, aenderungen: [{ gruppenadresse: '1/5', name: 'Diele' }] }).run().nachher[0].name, 'Diele');
  assert.deepEqual(read.gruppen({ prj: zwei }).eintraege.map((x) => [x.adresse, x.art]), [['1', 'Hauptgruppe']]);
  // Die freie Ansicht entsteht sonst nur beim Import aus der ETS
  const frei = projects.createProject({ name: 'Frei' }).id;
  const datei = fs.readdirSync(t, { recursive: true }).map(String).filter((x) => x.includes(frei) && x.endsWith('.xml')).map((x) => path.join(t, x)).find((x) => fs.readFileSync(x, 'utf8').includes('GroupAddressStyle="ThreeLevel"'));
  fs.writeFileSync(datei, fs.readFileSync(datei, 'utf8').replace('GroupAddressStyle="ThreeLevel"', 'GroupAddressStyle="Free"'));
  const bereich = projects.addGroupAddress(frei, { kind: 'range', name: 'Alles', start: 1, end: 999 }).id;
  assert.deepEqual(read.gruppen({ prj: frei }).eintraege.map((x) => [x.adresse, x.art]), [['1–999', 'Gruppenbereich']]);
  assert.throws(() => write.gruppenadresseAnlegen({ prj: frei, gruppe: bereich, adresse: '0/0/7', name: 'x' }), /ganze Gruppenadresse/);
  assert.equal(write.gruppenadresseAnlegen({ prj: frei, gruppe: bereich, adresse: '7', name: 'Flur' }).run().nachher.adresse, '7');
  assert.deepEqual(write.gruppenadressenAendern({ prj: frei, aenderungen: [{ gruppenadresse: '7', name: 'Diele' }, { gruppenadresse: bereich, name: 'Neu' }] }).run().nachher.map((x) => x.name), ['Diele', 'Neu']);
  write.gruppenadresseLoeschen({ prj: frei, gruppenadresse: '7' }).run();
  assert.equal(read.gruppenadressen({ prj: frei }).gesamt, 0);
});

test('Gerät beschriften, in einen Raum setzen, Raum umbenennen', async () => {
  const haus = projects.addSpace(prj, { type: 'building', name: 'Haus A' }).id;
  const raum = projects.addSpace(prj, { parent: haus, type: 'room', name: 'Zimmer' }).id;
  const zwilling = projects.addSpace(prj, { parent: haus, type: 'room', name: 'Zimmer' }).id;
  assert.deepEqual((await gut('orte', { suche: 'zimmer' })).eintraege.slice(0, 1), [{ id: raum, name: 'Zimmer', art: 'Raum', pfad: 'Haus A › Zimmer' }]);
  const r = await gut('geraetBeschriften', { geraet: '1.1.5', name: 'Taster Tür', raum });
  assert.deepEqual([r.vorher.name, r.vorher.raum, r.nachher.name, r.nachher.raum], ['Testgerät', '', 'Taster Tür', 'Haus A › Zimmer']);
  const nein = await abgelehnt('beschreibungVorhanden', 'geraetBeschriften', { geraet: dev, beschreibung: 'neu' });
  assert.ok(!JSON.stringify(nein).includes('bleibt-drin'));
  await abgelehnt('nichtGefunden', 'geraetBeschriften', { geraet: dev, raum: 'x' });
  assert.equal((await claude('geraetBeschriften', { geraet: dev, raum: haus })).ok, false); // Im Gebäude selbst liegen keine Geräte
  await abgelehnt('ungueltigeEingabe', 'geraetBeschriften', { geraet: dev });
  // Zwei Räume mit gleichem Namen: Die Antwort sieht gleich aus, umgezogen ist das Gerät trotzdem
  const umzug = await gut('geraetBeschriften', { geraet: dev, raum: zwilling });
  assert.deepEqual([umzug.vorher.raum, umzug.nachher.raum, umzug.hinweis], ['Haus A › Zimmer', 'Haus A › Zimmer', undefined]);
  assert.match((await gut('geraetBeschriften', { geraet: dev, raum: zwilling, name: 'Taster Tür' })).hinweis, /schon so/);
  await gut('zuruecknehmen');
  assert.equal((await gut('ortUmbenennen', { ort: raum, name: 'Diele' })).nachher.pfad, 'Haus A › Diele');
  assert.equal((await gut('geraete', { suche: 'diele' })).eintraege[0].id, dev);
  await gut('zuruecknehmen');
  await gut('zuruecknehmen');
  assert.deepEqual((await gut('geraete')).eintraege, [{ id: dev, adresse: '1.1.5', name: 'Testgerät', beschreibung: 'vorhanden', applikation: 'M-00FA_A-AF10-10-AF10' }]);
});

test('zurücknehmen nur, was über den MCP-Server kam', async () => {
  await fenster('PATCH', `/group-addresses/${ga}`, { name: 'Küche Decke' });
  await abgelehnt('nichtUeberMcp', 'zuruecknehmen');
  const letzter = (await gut('verlauf')).eintraege.filter((x) => !x.zurueckgenommen).at(-1);
  assert.equal(letzter.ueberMcp, false);
  assert.ok(!JSON.stringify(letzter).includes('Decke'));
});

test('ein ungespeicherter Stand im Fenster überschreibt Claudes Änderung nicht', async () => {
  const alt = await fenster('GET', `/devices/${dev}/state`);
  const [stufe] = await param('Stufe');
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 7 }] });
  const r = await roh({ method: 'PUT', pfad: `/editor/api/projects/${prj}/devices/${dev}/state`, body: JSON.stringify(alt), headers: { Authorization: `Bearer ${PASSWORT}`, 'X-OpenKNX-Window': FENSTER, 'X-OpenKNX-Base': alt.changedAt ?? 'none' } });
  assert.deepEqual([r.status, JSON.parse(r.text).code], [409, 'stale']);
  await gut('zuruecknehmen');
});

test('Änderungen gelten nicht als Lebenszeichen des Fensters', async () => {
  const { seen } = projects.editHolder(prj);
  await new Promise((r) => { setTimeout(r, 5); });
  const [stufe] = await param('Stufe');
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 4 }] });
  await gut('zuruecknehmen');
  assert.equal(projects.editHolder(prj).seen, seen);
});

test('ohne geöffnetes Fenster und bei verwaistem Fenster wird nicht gearbeitet', async () => {
  await fenster('POST', '/edit-session/release', {});
  await abgelehnt('nichtGeoeffnet', 'geraete');
  assert.equal((await gut('projekte')).projekte[0].geoeffnet, false);
  await oeffnen();
  await gut('geraete');
  const jetzt = Date.now;
  try {
    Date.now = () => jetzt() + ORPHAN_MS + 1000;
    await abgelehnt('nichtGeoeffnet', 'geraete');
  } finally { Date.now = jetzt; }
});

test('das Fenster erfährt jede Änderung, auch wenn es gerade nicht zuhörte', async () => {
  const lies = (n) => new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/editor/api/events', agent: false, headers: { Authorization: `Bearer ${PASSWORT}` } }, (res) => {
      let text = '';
      res.on('data', (x) => { text += x; const e = [...text.matchAll(/event: projectChanged\ndata: (.*)\n/g)].map((m) => JSON.parse(m[1])); if (e.length >= n) { req.destroy(); resolve(e); } });
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  });
  const [vorher] = await lies(1);
  const wartet = lies(2);
  const [stufe] = await param('Stufe');
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 6 }] });
  const [, live] = await wartet;
  assert.deepEqual(live, { prj, n: vorher.n + 1 });
  await gut('zuruecknehmen');
});

test('schließt das Fenster während der Änderung, wird nichts gespeichert', async () => {
  const [stufe] = await param('Stufe');
  const echt = projects.devicesAhead;
  try {
    projects.devicesAhead = async (...a) => { const r = await echt(...a); if (a[2]?.facts) projects.releaseEdit(prj, FENSTER); return r; };
    await abgelehnt('nichtGeoeffnet', 'parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 5 }] });
  } finally { projects.devicesAhead = echt; await oeffnen(); }
  assert.equal((await param('Stufe'))[0].wert, stufe.wert);
});

test('Fenster: einmal nachladen, aber erst nach einer offenen Eingabe', async () => {
  const rufe = [];
  let tippt = 2; let leiste = 1; let speichert = 1;
  const P = { data: new Map([['p', { project: { devices: [{ id: 'a' }, { id: 'b' }] } }]]) };
  const st = { prj: 'p', get saveRun() { return speichert > 0 && tippt === 0; } };
  const ctx = { hasPending: (sel) => sel({ prj: 'p' }) && tippt > 0, tabs: [{ state: st }], projectUndo: { load: (x) => rufe.push(['verlauf', x]) } };
  const wait = async () => { rufe.push('wartet'); if (tippt) tippt -= 1; else if (speichert) speichert -= 1; else leiste -= 1; };
  const melden = createProjectChanged({ ctx, P, wait, typingInProps: () => leiste > 0, sh: { afterProjectHistory: async (x, r) => rufe.push(['stand', x, r]) } });
  melden({ prj: 'p', n: 1 }); melden({ prj: 'p', n: 2 }); await melden({ prj: 'p', n: 2 }); await melden({ prj: 'zu', n: 1 });
  // kein changedAt und keine values: Damit bliebe die Prüfung auf veralteten Stand aus
  assert.deepEqual(rufe, [...Array(4).fill('wartet'), ['verlauf', 'p'], ['stand', 'p', { changed: { project: true, devices: [{ id: 'a' }, { id: 'b' }] } }]]);
});

const LESEN = [['geraete', {}], ['parameter', { geraet: '1.1.5' }], ['parameterMehrererGeraete', { suche: 'Betriebsart' }], ['kommunikationsobjekte', { geraet: '1.1.5' }], ['einstellungSuchen', { geraet: '1.1.5', suche: 'a' }], ['freieKanaele', { geraet: '1.1.5' }], ['gruppenadressen', {}], ['gruppen', {}], ['orte', {}], ['verlauf', {}]];
const AENDERN = () => [['parameterSetzen', { geraet: dev, werte: [{ ref: 'x', wert: 1 }] }], ['verknuepfen', { geraet: dev, ko: 1, gruppenadresse: ga }], ['verknuepfungLoesen', { geraet: dev, ko: 1, gruppenadresse: ga }], ['zuruecknehmen', {}],
  ['gruppenadressenAendern', { aenderungen: [{ gruppenadresse: ga, name: 'x' }] }], ['gruppenadresseAnlegen', { gruppe: '0/0', name: 'x' }], ['gruppenadresseLoeschen', { gruppenadresse: ga2 }], ['geraetBeschriften', { geraet: dev, name: 'x' }], ['ortUmbenennen', { ort: 'x', name: 'x' }], ['aenderungenZusammen', { schritte: [{ werkzeug: 'ort_umbenennen', angaben: { ort: 'x', name: 'x' } }] }]];

test('Rechte: jede Stufe gegen jede Aktion, neue Projekte nur lesen', async () => {
  const neu = projects.createProject({ name: 'Neu' }).id;
  assert.equal((await einstellung('GET')).projects.find((x) => x.id === neu).right, 'lesen');
  await abgelehnt('nurLesen', 'zuruecknehmen', { projekt: neu });
  const [{ ref, wert }] = await param('Stufe');
  const lesen = [...LESEN, ['einblendenPlanen', { geraet: '1.1.5', ref }], ['parameterProbelauf', { geraet: '1.1.5', werte: [{ ref, wert: wert === '4' ? '5' : '4' }] }]];
  const verlauf = JSON.stringify(await gut('verlauf'));
  try {
    await recht('lesen');
    for (const [a, args] of lesen) await gut(a, args);
    assert.deepEqual([JSON.stringify(await gut('verlauf')), (await param('Stufe'))[0].wert], [verlauf, wert]);
    for (const [a, args] of AENDERN()) await abgelehnt('nurLesen', a, args);
    assert.equal((await gut('projekte')).projekte.find((x) => x.id === prj).recht, 'lesen');
    await recht('aus');
    for (const [a, args] of [...lesen, ...AENDERN()]) await abgelehnt('keinRecht', a, args);
    assert.equal((await gut('projekte')).projekte.some((x) => x.id === prj), false);
  } finally { await recht('aendern'); }
});

test('Recht während des Wartens entzogen: nichts geändert, nichts gelesen', async () => {
  const [stufe] = await param('Stufe');
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 4 }] });
  const echt = projects.devicesAhead;
  let laeufe = 0;
  const dazwischen = (right, bei) => { laeufe = 0; projects.devicesAhead = async (...a) => { const r = await echt(...a); laeufe += 1; if (bei(a)) await recht(right); return r; }; };
  try {
    dazwischen('lesen', (a) => a[2]?.facts);
    await abgelehnt('nurLesen', 'parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 5 }] });
    assert.ok(laeufe);
    dazwischen('aus', () => true);
    await abgelehnt('keinRecht', 'parameter', { geraet: dev });
  } finally { projects.devicesAhead = echt; await recht('aendern'); }
  const alt = key;
  try {
    projects.devicesAhead = async (...a) => { const r = await echt(...a); if (a[2]?.facts) key = null; return r; };
    await abgelehnt('ausgeschaltet', 'parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 5 }] });
  } finally { projects.devicesAhead = echt; key = alt; }
  const tail = projects.aheadTail;
  try {
    let einmal = true;
    projects.aheadTail = (...a) => { if (!einmal) return tail?.(...a); einmal = false; return recht('lesen'); };
    await abgelehnt('nurLesen', 'zuruecknehmen');
    assert.equal(einmal, false);
  } finally { projects.aheadTail = tail; await recht('aendern'); }
  assert.equal((await param('Stufe'))[0].wert, '4');
  await gut('zuruecknehmen');
});

test('Rechtedatei kaputt: alles zu, und eine neue Einstellung öffnet nur das eine Projekt', async () => {
  const anderes = projects.createProject({ name: 'Anderes' }).id;
  const vorher = fs.readFileSync(rechteDatei());
  try {
    for (const inhalt of ['kaputt', '[]', 'null', JSON.stringify({ [prj]: 'alles' }), JSON.stringify({ [prj]: null })]) {
      fs.writeFileSync(rechteDatei(), inhalt);
      await abgelehnt('keinRecht', 'geraete');
    }
    fs.rmSync(rechteDatei()); fs.mkdirSync(rechteDatei()); // nicht lesbar: zu, und die Einstellungen melden es
    await abgelehnt('keinRecht', 'geraete');
    assert.equal((await einstellung('GET')).code, 'claudeAccessUnreadable');
    assert.equal((await einstellung('PUT', `/${prj}`, { extra: { name: 'senden', on: true } })).code, 'claudeAccessUnreadable');
    fs.rmdirSync(rechteDatei());
    fs.writeFileSync(rechteDatei(), 'kaputt');
    const { projects: liste } = await recht('lesen');
    assert.deepEqual([prj, anderes].map((id) => liste.find((x) => x.id === id).right), ['lesen', 'aus']);
  } finally { fs.writeFileSync(rechteDatei(), vorher); }
  await recht('aus', anderes);
  const kopie = await roh({ pfad: `/editor/api/projects/${anderes}/duplicate`, body: '{}', headers: { Authorization: `Bearer ${PASSWORT}` } });
  assert.equal(kopie.status, 201, kopie.text);
  assert.equal((await einstellung('GET')).projects.find((x) => x.id === JSON.parse(kopie.text).id).right, 'aus');
});

test('Rechte und Schalter gibt es nur mit der Anmeldung der App', async () => {
  for (const [method, pfad, body] of [['GET', '', ''], ['PUT', '', '{"on":true}'], ['PUT', `/${prj}`, '{"right":"aendern"}']]) {
    const r = await roh({ method, pfad: `/editor/api/claude-access${pfad}`, body, headers: signRequest(key, Buffer.from(body)).headers });
    assert.equal(r.status, 401, `${method} ${pfad}`);
  }
  assert.equal((await einstellung('PUT', `/${prj}`, { right: 'alles' })).status, 400);
  assert.equal((await einstellung('PUT', '/gibt-es-nicht', { right: 'lesen' })).status, 404);
  assert.equal((await einstellung('PUT', '', { on: 'ja' })).status, 400);
});

test('außerhalb der Mac-App: kein Schalter, keine Projektliste', async () => {
  const app = express();
  claudeAccessRoutes(app, { projects, access: createAccessStore({ dataDir: t }), claudeKey: null });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/claude-access`;
    assert.deepEqual(await (await fetch(url)).json(), { available: false, on: false, projects: [] });
  } finally { server.closeAllConnections(); server.close(); }
});

test('über den Netzwerkzugriff: weder Schalter noch Rechte noch Mitschrift', async () => {
  const app = express();
  app.use((req, res, next) => { req.t = (text) => text; next(); });
  let geschaltet = 0;
  const zugang = { read: async () => 'da', create: async () => { geschaltet += 1; }, remove: async () => { geschaltet += 1; return true; } };
  const access = createAccessStore({ dataDir: t });
  claudeAccessRoutes(app, { projects, access, claudeKey: zugang });
  claudeLiveRoute(app, { projects, access, claudeKey: zugang, windowIn: () => null });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const rufe = (pfad, netz, body) => fetch(`http://127.0.0.1:${server.address().port}/api/${pfad}`, { headers: { 'Content-Type': 'application/json', ...(netz && { [NETWORK_HEADER]: '1' }) }, ...(body && { method: 'PUT', body: JSON.stringify(body) }) });
    const vorher = access.right(prj);
    assert.deepEqual(await (await rufe('claude-access', true)).json(), { available: false, on: false, projects: [] });
    assert.deepEqual(await (await rufe('claude-live', true)).json(), { on: false, entries: [], projects: [] });
    assert.equal((await rufe('claude-access', true, { on: false })).status, 404);
    assert.equal((await rufe(`claude-access/${prj}`, true, { right: 'aus' })).status, 404);
    assert.deepEqual([geschaltet, access.right(prj)], [0, vorher]);
    assert.equal((await (await rufe('claude-access', false)).json()).available, true);
    assert.equal((await (await rufe('claude-live', false)).json()).on, true);
  } finally { server.closeAllConnections(); server.close(); }
});

test('Schalter: kein zweiter Schlüssel, sofort aus, Fehler wird gemeldet, Schlüssel bleibt geheim', async () => {
  const alt = key;
  const r = await einstellung('PUT', '', { on: true });
  assert.deepEqual([r.available, r.on, key], [true, true, alt]);
  assert.ok(!JSON.stringify(r).includes(alt));
  const { remove } = schluessel;
  schluessel.remove = async () => false;
  assert.equal((await einstellung('PUT', '', { on: false })).status, 503);
  schluessel.remove = remove;
  assert.equal((await einstellung('PUT', '', { on: false })).on, false);
  await assert.rejects(anfrage(alt, port, { aktion: 'projekte' }), /nicht angenommen/);
  const { read } = schluessel;
  schluessel.read = async () => { throw new Error('gesperrt'); }; // nicht lesbar heißt nicht „aus“
  assert.deepEqual([(await einstellung('GET')).status, (await einstellung('PUT', '', { on: false })).status], [503, 503]);
  schluessel.read = read;
  let angelegt = 0;
  const { create } = schluessel;
  schluessel.create = async () => { angelegt += 1; await create(); };
  await Promise.all([einstellung('PUT', '', { on: true }), einstellung('PUT', '', { on: true })]);
  schluessel.create = create;
  assert.equal(angelegt, 1);
  await gut('geraete');
  assert.equal((await einstellung('GET')).projects.find((x) => x.id === prj).right, 'aendern');
});

test('jeder Text der Einstellungsseite hat eine englische Fassung', () => {
  const { has } = createI18n('en');
  for (const datei of ['shared/ui/claude-section.js', 'shared/ui/mcp-setup.js', 'editor/server/routes/claude-access.js', 'editor/server/claude/access.js']) {
    const texte = [...fs.readFileSync(new URL(`../../src/${datei}`, import.meta.url), 'utf8').matchAll(/\b(?:t|N_)\('([^']+)'/g)].map((m) => m[1]);
    assert.ok(texte.length); assert.deepEqual(texte.filter((x) => !has(x)), [], datei);
  }
});

test('MCP-Server: Werkzeuge, Aufruf, Fehler, ausgeschaltet', async () => {
  const rede = async (nachrichten, readKey = async () => key) => {
    const eingabe = new PassThrough(); const ausgabe = new PassThrough(); let text = '';
    ausgabe.on('data', (x) => { text += x; });
    mcp({ readKey, port, eingabe, ausgabe });
    for (const m of nachrichten) eingabe.write(`${typeof m === 'string' ? m : JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    const soll = nachrichten.filter((m) => typeof m === 'string' || m.id !== undefined).length;
    while (text.split('\n').length - 1 < soll) await new Promise((r) => { setTimeout(r, 5); });
    eingabe.end();
    return text.trim().split('\n').map((z) => JSON.parse(z));
  };
  const rufe = (name, args = {}) => ({ id: 9, method: 'tools/call', params: { name, arguments: args } });
  const alle = await rede([
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'notifications/initialized' }, { id: 2, method: 'tools/list' },
    rufe('geraete', { projekt: prj, aktion: 'projekte' }), rufe('programmieren'), { id: 4, method: 'tools/call', params: null }, 'kein json', { id: 3, method: 'resources/list' }, { id: 5 }, { id: 6, method: 'ping' },
  ]);
  assert.equal(alle.find((x) => x.id === 5).error.code, -32600);
  // Ein Lebenszeichen kommt an den wartenden Aufrufen vorbei
  assert.ok(alle.findIndex((x) => x.id === 6) < alle.findIndex((x) => x.id === 9));
  assert.equal(alle.find((x) => x.id === 1).result.serverInfo.name, 'openknx-nightly');
  const werkzeuge = alle.find((x) => x.id === 2).result.tools;
  assert.deepEqual(werkzeuge.filter((w) => !w.annotations.readOnlyHint).map((w) => w.name), ['parameter_setzen', 'verknuepfen', 'verknuepfung_loesen', 'gruppenadressen_aendern', 'gruppenadresse_anlegen', 'gruppenadresse_loeschen', 'gruppe_anlegen', 'gruppenadresse_verschieben', 'geraet_beschriften', 'ort_umbenennen', 'ort_anlegen', 'ort_loeschen', 'bereich_anlegen', 'linie_anlegen', 'linie_umbenennen', 'linie_loeschen', 'geraet_loeschen', 'geraet_umadressieren', 'flags_setzen', 'geraet_einfuegen', 'geraet_kopieren', 'applikation_aktualisieren', 'aenderungen_zusammen', 'zuruecknehmen', 'im_verlauf_springen', 'verbindung_waehlen', 'programmieren_starten', 'geraete_programmieren_starten', 'geraet_entladen', 'geraet_neustarten', 'telegramm_senden', 'auftrag_abbrechen']);
  assert.ok(werkzeuge.every((w) => w.inputSchema.type === 'object' && !('aktion' in w)));
  const [erstes, zweites] = alle.filter((x) => x.id === 9);
  assert.equal(JSON.parse(erstes.result.content[0].text).eintraege[0].name, 'Testgerät');
  assert.equal(zweites.result.isError, true);
  assert.equal(alle.find((x) => x.id === 4).result.isError, true);
  assert.equal(alle.find((x) => x.id === 3).error.code, -32601);
  assert.equal(alle.find((x) => x.id === null).error.code, -32700);
  const [aus] = await rede([rufe('projekte')], async () => null);
  assert.match(aus.result.content[0].text, /MCP-Server ist in der App ausgeschaltet/);
});

test('MCP-Server: neue Werkzeuge erfährt auch eine laufende Sitzung', async () => {
  const eingabe = new PassThrough(); const ausgabe = new PassThrough(); const zeilen = []; let melde;
  ausgabe.on('data', (x) => zeilen.push(...String(x).trim().split('\n').map((z) => JSON.parse(z))));
  mcp({ readKey: async () => key, port, eingabe, ausgabe, beobachten: (f) => { melde = f; } });
  const frage = async (m) => { const n = zeilen.length; eingabe.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, ...m })}\n`); while (zeilen.length === n) await new Promise((r) => { setTimeout(r, 5); }); return zeilen.at(-1).result; };
  assert.equal((await frage({ method: 'initialize', params: {} })).capabilities.tools.listChanged, true);
  for (const [wunsch, antwort] of [['2024-11-05', '2024-11-05'], ['2099-01-01', '2025-06-18']]) assert.equal((await frage({ method: 'initialize', params: { protocolVersion: wunsch } })).protocolVersion, antwort);
  melde(WERKZEUGE); melde(undefined);
  await new Promise((r) => { setImmediate(r); });
  assert.equal(zeilen.length, 3, 'ohne Änderung keine Meldung');
  eingabe.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  await new Promise((r) => { setTimeout(r, 20); });
  melde([{ ...WERKZEUGE[0], name: 'neu' }]);
  await new Promise((r) => { setImmediate(r); });
  assert.deepEqual(zeilen.at(-1), { jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  assert.deepEqual((await frage({ method: 'tools/list' })).tools.map((w) => w.name), ['neu']);
  assert.ok(Array.isArray(JSON.parse((await frage({ method: 'tools/call', params: { name: 'neu' } })).content[0].text).projekte));
  eingabe.end();
});

test('Einstellungen nennen das zuletzt benutzte Programm, gesäubert und gekürzt', async () => {
  const eingabe = new PassThrough(); const ausgabe = new PassThrough(); let n = 0;
  ausgabe.on('data', (x) => { n += String(x).split('\n').length - 1; });
  mcp({ readKey: async () => key, port, eingabe, ausgabe });
  for (const m of [{ method: 'initialize', params: { clientInfo: { name: 'codex', title: 'Codex <b>', version: '1.2' } } }, { method: 'tools/call', params: { name: 'projekte' } }]) eingabe.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, ...m })}\n`);
  while (n < 2) await new Promise((r) => { setTimeout(r, 5); });
  eingabe.end();
  const { last } = await einstellung('GET');
  assert.equal(last.name, 'Codex b 1.2');
  assert.ok(Date.now() - Date.parse(last.at) < 60_000);
  await anfrage(key, port, { aktion: 'projekte', programm: 'x'.repeat(500) });
  assert.equal((await einstellung('GET')).last.name.length, 60);
  await anfrage(key, port, { aktion: 'projekte' });
  assert.equal((await einstellung('GET')).last.name.length, 60, '„status“ zählt nicht');
  await anfrage(key, port, { aktion: 'geraete', projekt: prj });
  assert.equal((await einstellung('GET')).last.name, '', 'jeder andere Aufruf zählt auch ohne Namen');
  await anfrage(key, port, { aktion: 'projekte', programm: { a: 1 } });
  assert.equal((await einstellung('GET')).last.name, '');
});

test('Einrichten: Pfade mit Leerzeichen und Anführungszeichen bleiben heil', () => {
  const start = { command: '/opt/homebrew/bin/node', args: ["/Users/x/Mein \"Repo's/zugang.mjs", 'mcp'] };
  const s = Object.fromEntries(mcpSetups(start).map((x) => [x.id, x.text]));
  assert.deepEqual(JSON.parse(s.json), { mcpServers: { 'openknx-nightly': start } });
  const teile = (zeile) => execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${zeile}`], { encoding: 'utf8' }).trimEnd().split('\n');
  assert.deepEqual(teile(s.command), [start.command, ...start.args]);
  assert.deepEqual(teile(s.claude).slice(-4), ['--', start.command, ...start.args]);
  assert.deepEqual(teile(s.codex).slice(-4), ['--', start.command, ...start.args]);
  assert.deepEqual(JSON.parse(teile(s.vscode).at(-1)), { name: 'openknx-nightly', ...start });
});

test('Der Startbefehl kommt aus der gebauten App, sonst fehlt er', () => {
  const datei = path.join(t, 'nightly.json');
  const lies = (mcpStart, da = () => true) => { fs.writeFileSync(datei, JSON.stringify({ mcp: mcpStart })); return readStart(datei, da); };
  assert.deepEqual(lies({ command: '/a/node', script: '/b/z.mjs' }), { command: '/a/node', args: ['/b/z.mjs', 'mcp'] });
  assert.equal(lies({ command: '/a/node', script: '/b/z.mjs' }, () => false), null);
  assert.equal(lies({ command: 'node', script: '/b/z.mjs' }), null);
  assert.equal(lies(null), null);
  assert.equal(readStart(path.join(t, 'fehlt.json')), null);
});

test('eine Antwort ohne gültige Unterschrift wird verworfen', async () => {
  const fremd = http.createServer((req, res) => res.end('{"projekte":[]}'));
  await new Promise((r) => { fremd.listen(0, '127.0.0.1', r); });
  await assert.rejects(anfrage(key, fremd.address().port, { aktion: 'projekte' }), /nicht angenommen/);
  await new Promise((r) => { fremd.close(r); });
  await assert.rejects(anfrage(key, 1, { aktion: 'projekte' }), /läuft nicht/);
});

test('gesperrtes Projekt: nur die Meldung', async () => {
  await projects.setPassword(prj, { newPassword: 'projekt-passwort' });
  await fenster('POST', '/lock', {});
  assert.equal(projects.lockState(prj).locked, true);
  for (const [a, args] of [['geraete', {}], ['parameter', { geraet: dev }], ['verknuepfen', { geraet: dev, ko: 1, gruppenadresse: ga }], ['verlauf', {}], ['zuruecknehmen', {}]]) await abgelehnt('gesperrt', a, args);
  assert.deepEqual((await gut('projekte')).projekte.filter((x) => x.id === prj), [{ id: prj, name: 'Testprojekt', gesperrt: true, geoeffnet: false, recht: 'aendern', bus: 'aus', busZusaetzlich: [], versteckteEinstellungen: false }]);
  assert.equal(projects.lockState(prj).locked, true);
  // Auch einem gesperrten Projekt lässt sich das Recht entziehen
  assert.equal((await recht('aus')).projects[0].right, 'aus');
  await abgelehnt('keinRecht', 'geraete');
  assert.equal(projects.lockState(prj).locked, true);
});
