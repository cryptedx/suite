// Findet die App das Sicherheitsmodul im Projekt, und sagt sie, warum es sich nicht schalten lässt? Projekt, Gerät und Passwort sind erfunden.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProjects } from '../../src/editor/server/store/projects.js';
import { createGuardModules } from '../../src/editor/server/guard/module.js';
import { KO, mitSchutz, MODUL, P, PASSWORT } from './schutz-produkt.mjs';

const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'schutz-modul-'));
after(() => fs.rmSync(ordner, { recursive: true, force: true }));
const projects = createProjects({ dataDir: ordner, masterFetch: null });
const guard = createGuardModules({ store: projects, known: [MODUL] });
const produkt = mitSchutz();
const ALLE = { set: ['address', 'application', 'parameters', 'groups', 'config'] };

function projekt({ module = 1, werte = {}, ohne = [], geladen = ALLE, sicher = null, adresse = undefined } = {}) {
  const prj = projects.createProject({ name: 'Test' }).id;
  const { entry } = projects.addToCatalog(prj, { buffer: produkt, fileName: 'test.knxprod' });
  const haupt = projects.addGroupAddress(prj, { parent: null, name: 'Schutz', address: 5 });
  const mitte = projects.addGroupAddress(prj, { parent: haupt.id, name: 'Modus', address: 5 });
  const ga = {};
  for (const [k, address] of Object.entries({ ein: 0, text: 3, zweite: 4, status: 10 })) ga[k] = projects.addGroupAddress(prj, { parent: mitte.id, name: k, address }).id;
  const devs = Array.from({ length: module }, (_, i) => {
    const { id } = projects.addDevice(prj, { pid: entry.id, appId: entry.apps?.[0]?.id ?? entry.appId, name: `Modul ${i}`, address: adresse === undefined ? `1.1.${i + 5}` : adresse });
    projects.putDeviceState(prj, id, { values: { [P.passwort]: PASSWORT, ...werte } });
    for (const k of ['ein', 'text', 'status']) if (!ohne.includes(k)) projects.linkDevice(prj, id, { com: KO[k], gas: [ga[k], ...(k === 'text' ? [ga.zweite] : [])] });
    if (sicher) projects.updateGroupAddress(prj, ga[sicher], { security: 'on' });
    projects.setLoaded(prj, id, geladen);
    return id;
  });
  return { prj, ga, devs, mitte: mitte.id };
}
const NUMMER = (n) => (5 << 11) | (5 << 8) | n;
const BEREIT = { on: { ga: NUMMER(0) }, off: { ga: NUMMER(3) }, status: { ga: NUMMER(10) } };
const teile = ({ on, off, status }) => ({ on, off, status });

test('ein fertig programmiertes Modul: alle drei Adressen, gesendet wird an die erste', () => {
  const x = projekt();
  const m = guard.find(x.prj);
  assert.deepEqual(teile(m), BEREIT);
  assert.deepEqual([m.dev, m.name, m.ia], [x.devs[0], 'Modul 0', (1 << 12) | (1 << 8) | 5]);
  assert.equal(JSON.stringify(m).includes(PASSWORT), false, 'das Passwort gibt nur password() heraus');
  assert.deepEqual(guard.password(x.prj), [...Buffer.from(PASSWORT)]);
});

test('kein Modul, mehrere Module', () => {
  assert.equal(guard.find(projekt({ module: 0 }).prj), null);
  const m = guard.find(projekt({ module: 2 }).prj);
  assert.deepEqual(teile(m), { on: { reason: 'several' }, off: { reason: 'several' }, status: { reason: 'several' } });
  assert.equal(createGuardModules({ store: projects, known: [{ ...MODUL, app: 'M-00FA_A-AFC' }] }).find(projekt().prj), null, 'nur die ganze Nummer zählt');
});

test('jeder Grund gilt nur für das, was wirklich nicht geht', () => {
  const faelle = [
    [{ ohne: ['ein'] }, { on: 'notLinked' }], [{ ohne: ['text'] }, { off: 'notLinked' }], [{ ohne: ['status'] }, { status: 'notLinked' }],
    [{ werte: { [P.ein]: '0' } }, { on: 'disabled' }], [{ werte: { [P.textAus]: '0' } }, { off: 'disabled' }], [{ werte: { [P.status]: '0' } }, { status: 'disabled' }],
    [{ sicher: 'ein' }, { on: 'secure' }], [{ sicher: 'text' }, { off: 'secure' }], [{ sicher: 'status' }, { status: 'secure' }],
    [{ geladen: {} }, { on: 'notProgrammed', off: 'notProgrammed' }],
    [{ geladen: { set: ['address', 'application', 'parameters'] } }, { on: 'notProgrammed', off: 'notProgrammed' }],
    [{ adresse: null }, { on: 'noAddress', off: 'noAddress', status: 'noAddress' }],
  ];
  for (const [bau, gruende] of faelle) {
    const soll = Object.fromEntries(Object.entries(BEREIT).map(([k, v]) => [k, gruende[k] ? { reason: gruende[k] } : v]));
    assert.deepEqual(teile(guard.find(projekt(bau).prj)), soll, JSON.stringify(bau));
  }
  // Ob die IP-Einstellungen geladen sind, spielt für das Modul keine Rolle
  assert.deepEqual(teile(guard.find(projekt({ geladen: { set: ['address', 'application', 'parameters', 'groups'] } }).prj)), BEREIT);
});

test('Passwort: leer, zu lang und nicht darstellbar gehen nicht, kurz wird mit Nullen aufgefüllt', () => {
  for (const text of ['', '123456789012345', 'a€', 'aā']) {
    const { prj } = projekt({ werte: { [P.passwort]: text } });
    assert.deepEqual(guard.find(prj).off, { reason: 'password' }, text);
    assert.equal(guard.password(prj), null);
  }
  assert.deepEqual(guard.password(projekt({ werte: { [P.passwort]: 'äB' } }).prj), [0xe4, 0x42, ...Array(12).fill(0)]);
  assert.equal(guard.password(projekt({ ohne: ['text'] }).prj), null, 'wo nicht geschaltet werden kann, gibt es auch kein Passwort');
});

test('eine andere Fassung mit anders belegten Objekten wird nicht geraten', () => {
  const { prj } = projekt();
  for (const [teil, falsch] of [['on', { size: '1 Byte' }], ['off', { password: 'P-1_R-9' }], ['status', { com: 'O-9999' }], ['off', { enabled: 'P-1_R-9' }]]) {
    const m = createGuardModules({ store: projects, known: [{ ...MODUL, [teil]: { ...MODUL[teil], ...falsch } }] }).find(prj);
    for (const k of ['on', 'off', 'status']) assert.deepEqual(m[k], { reason: 'unknownApp' }, JSON.stringify(falsch));
  }
});

test('Textadressen: alle Verknüpfungen in allen offenen Projekten, höchstens zwei Sekunden alt', () => {
  let zeit = 0;
  const g = createGuardModules({ store: projects, known: [MODUL], now: () => zeit });
  const vorher = [...g.groups().text];
  assert.deepEqual([...new Set(vorher)].sort(), [NUMMER(3), NUMMER(4)]);
  assert.deepEqual([...g.groups().own].sort((a, b) => a - b), [0, 3, 4, 10].map(NUMMER));
  const x = projekt({ ohne: ['text'] });
  const neu = projects.addGroupAddress(x.prj, { parent: projects.readProjectShared(x.prj).groupAddresses.mains[0].middles[0].id, name: 'neu', address: 77 }).id;
  projects.linkDevice(x.prj, x.devs[0], { com: KO.text, gas: [neu] });
  assert.equal([...g.groups().text].includes(NUMMER(77)), false);
  assert.equal([...g.groups({ fresh: true }).text].includes(NUMMER(77)), true);
  zeit = 2001;
  projects.unlinkDevice(x.prj, x.devs[0], KO.text, neu);
  assert.equal([...g.groups().text].includes(NUMMER(77)), true, 'gelöst im Projekt, aber im Gerät gilt sie womöglich weiter');
  assert.equal([...g.groups().own].includes(NUMMER(77)), true);
});

test('ein gesperrtes Projekt stört die anderen nicht', () => {
  const kaputt = { ...projects, readProjectShared: (id) => { if (id === 'weg') throw new Error('gesperrt'); return projects.readProjectShared(id); }, listProjects: () => [{ id: 'weg' }, ...projects.listProjects()] };
  assert.ok([...createGuardModules({ store: kaputt, known: [MODUL] }).groups().text].includes(NUMMER(3)));
});


test('ein Nullzeichen im Passwort wird nicht gesendet: Im Telegramm hieße es Ende', () => {
  const nur = (wert) => createGuardModules({ known: [MODUL], store: { ...projects, getDeviceState: (...a) => { const s = projects.getDeviceState(...a); return { ...s, values: { ...s.values, [P.passwort]: wert } }; } } });
  const { prj } = projekt();
  for (const wert of ['ab\0cd', '\0']) {
    assert.deepEqual(nur(wert).find(prj).off, { reason: 'password' });
    assert.equal(nur(wert).password(prj), null);
  }
  assert.deepEqual(nur('ab').find(prj).off, BEREIT.off);
});

test('fehlt die Applikation oder ist das Passwort dort kein Text, gilt das Modul als unbekannt statt als nicht da', () => {
  const { prj } = projekt();
  const ALLES = Object.fromEntries(['on', 'off', 'status'].map((k) => [k, { reason: 'unknownApp' }]));
  assert.deepEqual(teile(createGuardModules({ store: { ...projects, localizedTemplate: () => null }, known: [MODUL] }).find(prj)), ALLES);
  assert.deepEqual(teile(createGuardModules({ store: projects, known: [{ ...MODUL, off: { ...MODUL.off, password: 'P-9104_R-1' } }] }).find(prj)), ALLES);
});

test('die Adressen aller Projekte: Unveränderte und gesperrte liest die App nicht jedes Mal neu', () => {
  const { prj, ga, devs, mitte } = projekt();
  let zeit = 0; let gesperrt = false; const gelesen = [];
  const store = { ...projects, listProjects: () => projects.listProjects().filter((p) => p.id === prj).map((p) => ({ ...p, ...(gesperrt && { locked: true }) })), readProjectShared: (id) => { gelesen.push(id); return projects.readProjectShared(id); } };
  const g = createGuardModules({ store, known: [MODUL], now: () => zeit });
  assert.deepEqual([...g.groups().text], [NUMMER(3), NUMMER(4)]);
  zeit += 3000;
  assert.equal(g.groups().own.size, 4);
  assert.equal(gelesen.length, 1, 'unverändert');
  const neu = projects.addGroupAddress(prj, { parent: mitte, name: 'neu', address: 7 }).id;
  projects.linkDevice(prj, devs[0], { com: KO.text, gas: [ga.text, ga.zweite, neu] });
  zeit += 3000;
  assert.equal(g.groups().text.has(NUMMER(7)), true, 'eine Änderung zählt');
  const bisher = gelesen.length;
  gesperrt = true;
  g.groups({ fresh: true });
  assert.equal(gelesen.length, bisher, 'gesperrt');
});
