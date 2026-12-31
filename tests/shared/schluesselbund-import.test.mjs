// Ein Schlüsselbund mit ungültiger Signatur wird abgelehnt, und ein Import nimmt keinen gespeicherten Code weg.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildKeyring, readKeyring } from '../../src/shared/server/knx-secure/keyring.js';
import { createKeyringStore } from '../../src/shared/server/knx-secure/keyring-store.js';
import { readProjectKeyring } from '../../src/editor/server/knxproj/project-keyring.js';

const PW = 'testdatei';
const HOST = '1.1.5';
const TUNNEL = { individualAddress: '1.1.6', type: 'Tunneling', host: HOST, userId: 2, password: 'tunnel' };
const datei = ({ interfaces = [TUNNEL], devices = [] } = {}) => buildKeyring({ project: 'Test', createdBy: 'Test', interfaces, devices, groups: [] }, { password: PW });
const veraendert = () => Buffer.from(datei().toString('utf8').replace(`Host="${HOST}"`, 'Host="1.1.9"'));
const bund = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bund-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return createKeyringStore({ file: path.join(dir, 'keyring.knxkeys') });
};

test('eine nachträglich geänderte Datei wird abgelehnt', (t) => {
  assert.throws(() => readKeyring(veraendert(), PW), (e) => e.code === 'signature');
  assert.throws(() => readKeyring(veraendert(), PW, { strict: true }), (e) => e.code === 'format');
  assert.throws(() => readKeyring(datei(), 'falsch'), (e) => e.code === 'password');
  assert.equal(readKeyring(datei(), PW).interfaces[0].password, 'tunnel');
  assert.throws(() => readProjectKeyring(veraendert(), PW), (e) => e.extra?.code === 'keyringSignature' || e.code === 'keyringSignature');
  const s = bund(t);
  assert.throws(() => s.importKnxkeys({ data: veraendert(), password: PW }), (e) => e.status === 400 && e.code === 'signature');
  assert.deepEqual(s.state().interfaces, []);
});

test('ein Import ohne Authentifizierungscode lässt den gespeicherten stehen', (t) => {
  const s = bund(t);
  s.addInterface({ host: HOST, tunnelIa: '1.1.6', user: 2, password: 'alt', authCode: 'code' });
  s.addManagement({ host: HOST, password: 'alt', authCode: 'code' });
  s.importKnxkeys({ data: datei({ devices: [{ individualAddress: HOST, managementPassword: 'neu' }] }), password: PW });
  const lies = () => ({ tunnel: s.findInterface({ hostIa: HOST, purpose: 'tunnel' }), verwaltung: s.findInterface({ hostIa: HOST, purpose: 'management' }) });
  assert.equal(lies().tunnel.password, 'tunnel');
  assert.equal(lies().tunnel.authCode, 'code');
  assert.equal(lies().verwaltung.password, 'neu');
  assert.equal(lies().verwaltung.authCode, 'code');
  s.importKnxkeys({ data: datei({ interfaces: [{ ...TUNNEL, authentication: 'neuer' }] }), password: PW });
  assert.equal(lies().tunnel.authCode, 'neuer');
});

test('steht die Verwaltung doppelt in der Datei, geht der Code nicht verloren', (t) => {
  const s = bund(t);
  s.importKnxkeys({ data: datei({ interfaces: [{ individualAddress: HOST, type: 'Tunneling', host: HOST, userId: 1, password: 'neu', authentication: 'code' }], devices: [{ individualAddress: HOST, managementPassword: 'neu' }] }), password: PW });
  assert.equal(s.findInterface({ hostIa: HOST, purpose: 'management' }).authCode, 'code');
});

test('auch ein neu eingegebener Zugang ohne Code behält den gespeicherten', (t) => {
  const s = bund(t);
  s.addInterface({ host: HOST, tunnelIa: '1.1.6', user: 2, password: 'alt', authCode: 'code' });
  s.addInterface({ host: HOST, tunnelIa: '1.1.6', user: 2, password: 'neu' });
  assert.equal(s.findInterface({ hostIa: HOST, purpose: 'tunnel' }).authCode, 'code');
});
