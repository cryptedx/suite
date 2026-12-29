// Das Bauwerkzeug darf kein tar vor 8.0.2 festschreiben: Die Fassungen davor haben bekannte Lücken. Fällt auf, wenn ein Merge von OpenKNX den Eintrag entfernt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { toolsCurrent } from '../../src/shared/desktop-kit/tools.mjs';

test('Bauwerkzeug: jedes tar ist mindestens 8.0.2', () => {
  const { packages } = JSON.parse(fs.readFileSync('scripts/shared/electron/package-lock.json', 'utf8'));
  const versions = Object.entries(packages).filter(([name]) => name.endsWith('node_modules/tar')).map(([, p]) => p.version);
  assert.ok(versions.length > 0, 'kein tar mehr: Test und Abschnitt in docs/nightly.md entfernen');
  for (const v of versions) {
    const [major, minor, patch] = v.split('.').map(Number);
    assert.ok(major > 8 || (major === 8 && (minor > 0 || patch >= 2)), v);
  }
});

test('Eine Installation mit altem tar gilt nicht als aktuell', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bauwerkzeug-'));
  const put = (name, version) => { const d = path.join(dir, 'node_modules', name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ version })); };
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ devDependencies: { electron: '1.0.0' }, overrides: { tar: '8.1.10' } }));
    put('electron', '1.0.0');
    put('tar', '7.5.24');
    assert.equal(toolsCurrent(dir), false);
    put('tar', '8.1.10');
    assert.equal(toolsCurrent(dir), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
