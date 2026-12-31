// Nach einem Merge von OpenKNX darf die Nightly nicht wieder auf Namen, Kennung oder Daten der offiziellen App fallen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APP_ID, APP_NAME, SUITE_PORT, suitePaths } from '../../src/suite/desktop/launch.mjs';
import { suiteStufeSvg } from '../../src/suite/desktop/symbol.mjs';
import { GREEN } from '../../src/shared/desktop-kit/werkzeug-zeichen.mjs';
import { createUpdateCheck } from '../../src/shared/server/suite/update-check.js';
import { PORTS } from '../../src/shared/core/ports.js';
import { APP, orte } from '../../nightly/tausch.mjs';
import { appPackage } from '../../scripts/suite/build-desktop.mjs';
import { buildChannel } from '../../scripts/shared/build.js';

const { build } = JSON.parse(fs.readFileSync(new URL('../../src/suite/desktop/package.json', import.meta.url), 'utf8'));

test('eigener Name, eigene Kennung, eigener Port', () => {
  assert.equal(APP_NAME, 'OpenKNX Suite Nightly');
  assert.equal(`${APP_NAME}.app`, APP);
  assert.equal(build.productName, APP_NAME);
  assert.equal(appPackage({ version: '1.0.0' }).productName, APP_NAME);
  assert.equal(APP_ID, 'me.11bit.openknx-suite-nightly');
  assert.equal(build.appId, APP_ID);
  assert.ok(!Object.values(PORTS).includes(SUITE_PORT));
});

test('eigener Datenordner, derselbe wie im Einspiel-Skript', () => {
  const { root } = suitePaths({}, 'darwin', '/Users/x', []);
  assert.equal(root, '/Users/x/Library/Application Support/OpenKNX/Suite Nightly');
  assert.equal(root, orte('/Users/x').daten);
});

test('eigene Symbolfarbe', () => {
  const T = [16, 32, 64, 128, 256, 512, 1024].find((x) => { try { return suiteStufeSvg(x, '<svg></svg>'); } catch { return false; } });
  assert.ok(T); assert.ok(!suiteStufeSvg(T, '<svg></svg>').includes(GREEN));
});

test('ohne Kanal fragt die App nicht nach offiziellen Updates', () => {
  const pruefung = createUpdateCheck({ channel: buildChannel({ OPENKNX_CHANNEL: '' }), distribution: 'mac', current: '2026.12.27-1958' });
  assert.equal(pruefung.state().enabled ?? false, false);
});
