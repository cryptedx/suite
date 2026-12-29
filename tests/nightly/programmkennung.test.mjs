// Ohne eigene LC_UUID verwechselt macOS die Nightly beim lokalen Netzwerk mit anderen Electron-Apps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eigeneKennung, kennungFuer, kennungStelle } from '../../nightly/programmkennung.mjs';

const befehl = (art, inhalt) => {
  const b = Buffer.alloc(8 + inhalt.length);
  b.writeUInt32LE(art, 0); b.writeUInt32LE(b.length, 4); inhalt.copy(b, 8);
  return b;
};
const programm = (...befehle) => {
  const kopf = Buffer.alloc(32);
  const alle = Buffer.concat(befehle);
  kopf.writeUInt32LE(0xfeedfacf, 0); kopf.writeUInt32LE(befehle.length, 16); kopf.writeUInt32LE(alle.length, 20);
  return Buffer.concat([kopf, alle, Buffer.from('Programmcode')]);
};
const ALT = Buffer.alloc(16, 0x4c);
const ANDERER = befehl(0x19, Buffer.alloc(64, 7));

test('die Kennung ist fest je App und je App verschieden', () => {
  assert.deepEqual(kennungFuer('a.b'), kennungFuer('a.b'));
  assert.notDeepEqual(kennungFuer('a.b'), kennungFuer('a.c'));
});

test('ersetzt nur die 16 Bytes der Kennung', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kennung-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const datei = path.join(dir, 'app');
  fs.writeFileSync(datei, programm(ANDERER, befehl(0x1b, ALT), ANDERER), { mode: 0o755 });
  eigeneKennung(datei, 'a.b');
  assert.deepEqual(fs.readFileSync(datei), programm(ANDERER, befehl(0x1b, kennungFuer('a.b')), ANDERER));
  assert.equal(fs.statSync(datei).mode & 0o777, 0o755);
});

test('lehnt fremde, beschädigte und mehrdeutige Dateien ab', () => {
  assert.throws(() => kennungStelle(Buffer.from('#!/bin/sh\n'.repeat(9))), /Kein Mach-O/);
  assert.throws(() => kennungStelle(programm(ANDERER)), /keine Programmkennung/);
  assert.throws(() => kennungStelle(programm(befehl(0x1b, ALT), befehl(0x1b, ALT))), /nicht eindeutig/);
  const kaputt = programm(befehl(0x1b, ALT)); kaputt.writeUInt32LE(0, 36);
  assert.throws(() => kennungStelle(kaputt), /beschädigt/);
});
