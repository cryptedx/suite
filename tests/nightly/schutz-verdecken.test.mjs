// Der Text, der einen Sicherheitsmodus ausschaltet, ist ein Passwort. Er darf in keinem Speicher der App stehen. Alles hier ist erfunden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGroupCemi, parseCemi } from '../../src/shared/core/cemi.js';
import { parseBusmon } from '../../src/shared/core/busmonitor.js';
import { createHiddenText } from '../../src/editor/server/guard/hidden-text.js';
import { createLastValues } from '../../src/editor/server/knxip/last-values.js';
import { createTelegramLog } from '../../src/editor/server/knxip/telegram-log.js';
import { createBus } from '../../src/editor/server/knxip/bus.js';
import { createBusHub } from '../../src/editor/server/knxip/bus-hub.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GEHEIM = 'Erfunden-Text!';
const TEXT = 0x1234;
const ANDERE = 0x1235;
const bytes = [...Buffer.from(GEHEIM, 'latin1')];
const steht = (x) => Buffer.from(x).includes(GEHEIM);
const cemi = (dst, code = 0x29, service = 'write') => buildGroupCemi({ code, src: 0x1105, dst, service, data: bytes });
const pruefsumme = (l) => 0xff ^ l.reduce((a, b) => a ^ b, 0);
function busmon(dst, erweitert = false) {
  const kopf = erweitert ? [0x3c, 0xe0, 0x11, 0x05, dst >> 8, dst & 255, 15] : [0xbc, 0x11, 0x05, dst >> 8, dst & 255, 0xe0 | 15];
  const l = [...kopf, 0x00, 0x80, ...bytes];
  return Uint8Array.from([0x2b, 3, 3, 1, 0, ...l, pruefsumme(l)]);
}
const hide = createHiddenText({ groups: () => [TEXT] });

test('cEMI: der Text wird durch Nullen ersetzt, in Senden, Bestätigung und Empfang; das Original bleibt für die Sendeschlange heil', () => {
  for (const code of [0x11, 0x2e, 0x29]) for (const service of ['write', 'response']) {
    const original = cemi(TEXT, code, service);
    const verdeckt = hide.frame(original);
    assert.equal(steht(verdeckt), false);
    assert.equal(steht(original), true, 'nie im übergebenen Puffer ändern');
    const [a, b] = [parseCemi(original), parseCemi(verdeckt)];
    assert.deepEqual({ ...b, data: 0, raw: 0 }, { ...a, data: 0, raw: 0 });
    assert.deepEqual(b.data, Array(14).fill(0));
  }
});

test('Busmonitor: auch der rohe Rahmen vom Bus wird verdeckt und bleibt ein gültiger Rahmen', () => {
  for (const erweitert of [false, true]) {
    const original = busmon(TEXT, erweitert);
    assert.equal(steht(original), true);
    const verdeckt = hide.frame(original);
    assert.equal(steht(verdeckt), false);
    const l = [...verdeckt.subarray(5)];
    assert.equal(l.at(-1), pruefsumme(l.slice(0, -1)), 'sonst verriete die Prüfsumme etwas');
    assert.deepEqual([...verdeckt.subarray(0, 12)], [...original.subarray(0, 12)]);
    assert.ok(parseBusmon(verdeckt));
  }
});

test('andere Adressen, kurze Werte und unlesbare Rahmen bleiben, wie sie sind', () => {
  for (const f of [cemi(ANDERE), busmon(ANDERE), buildGroupCemi({ dst: TEXT, data: [1], small: true }), buildGroupCemi({ dst: TEXT, service: 'read' }), Uint8Array.from([0x2b]), Uint8Array.from([0x2b, 0, 0xbc]), Uint8Array.from([])]) assert.equal(hide.frame(f), f);
  const geraet = cemi(TEXT); geraet[3] &= 0x7f; // dieselbe Zahl, aber eine physikalische Adresse
  assert.equal(hide.frame(geraet), geraet);
});

test('einmal erkannt bleibt erkannt, auch wenn das Projekt inzwischen zu ist oder nicht lesbar', () => {
  let jetzt = [TEXT];
  const h = createHiddenText({ groups: () => { if (!jetzt) throw new Error('gesperrt'); return jetzt; } });
  assert.equal(steht(h.frame(cemi(TEXT))), false);
  jetzt = [ANDERE];
  assert.equal(steht(h.frame(cemi(TEXT))), false);
  assert.equal(steht(h.frame(cemi(ANDERE))), false);
  jetzt = null;
  assert.equal(steht(h.frame(cemi(TEXT))), false);
});

test('letzte Werte: nur Nullen, egal auf welchem Weg der Wert kommt', () => {
  const v = createLastValues({ hide: hide.telegram });
  v.select('p');
  const t = parseCemi(cemi(TEXT));
  v.record(t, 'in');
  assert.deepEqual(v.get('p').values[TEXT].data, Array(14).fill(0));
  v.receive('q', t);
  v.setFor('r', { dst: TEXT, data: bytes });
  for (const p of ['q', 'r']) assert.deepEqual(v.get(p).values[TEXT].data, Array(14).fill(0));
  v.receive('q', parseCemi(cemi(ANDERE)));
  assert.deepEqual(v.get('q').values[ANDERE].data, bytes);
});

test('Telegrammprotokoll: der Text steht nicht in der Datei', async () => {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'schutz-'));
  try {
    const file = path.join(ordner, 'telegram.log');
    const log = createTelegramLog({ file, enabled: () => true, hide: hide.frame });
    for (const dst of [TEXT, ANDERE]) log.frame({ dir: 'out', cemi: cemi(dst), conn: 'x' });
    await log.flush();
    const inhalt = fs.readFileSync(file, 'utf8').replace(/[^0-9a-f]/gi, '').toLowerCase();
    assert.equal(inhalt.split(Buffer.from(bytes).toString('hex')).length, 2, 'nur die andere Adresse');
  } finally { fs.rmSync(ordner, { recursive: true, force: true }); }
});

test('Gruppenmonitor, Busmonitor und Testlauf bekommen nur Nullen', async () => {
  for (const [mode, rahmen] of [['group', cemi(TEXT)], ['busmon', busmon(TEXT)]]) {
    let sub = null;
    const gehoert = [];
    const key = 'tunnel:127.0.0.1:1';
    const conn = { ready: true, kind: 'tunnel', key, ia: 1 };
    const hub = { ...createBusHub({}), attach: (tg, s) => { sub = s; return { conn, key: tg.key, ready: Promise.resolve(), release() {} }; } };
    const devices = [{ name: 'Test', control: { ip: '127.0.0.1', port: 1 }, families: [{ id: 4, version: 1 }], found: [], via: [], tunnelling: { slots: [] } }];
    const monitor = { state: () => ({ active: key, result: { devices, interfaces: [] }, monitors: {}, projects: {} }), needUsb() {} };
    const bus = createBus({ monitor, mode, hub, hide, onGroupValue: (x) => gehoert.push(x) });
    await bus.start();
    assert.ok(sub, 'Zugang zum Empfang');
    sub.onFrame(rahmen);
    const zeilen = bus.telegrams();
    assert.equal(zeilen.filter((z) => !z.event).length, 1);
    const alles = JSON.stringify([zeilen, gehoert]);
    assert.equal(alles.toLowerCase().includes(Buffer.from(bytes).toString('hex')), false);
    assert.equal(alles.includes(bytes.join()), false);
    assert.equal(alles.includes(GEHEIM), false);
    if (mode === 'group') assert.deepEqual(gehoert[0].data, Array(14).fill(0));
    bus.close();
  }
});
