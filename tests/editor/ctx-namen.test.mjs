// Was die Bausteine beim Start an `ctx` hängen, darf dessen Merker nicht überschreiben. Sonst hält sich die App etwa für fertig geladen und zeigt einen leeren Katalog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const lies = (p) => fs.readFileSync(new URL(`../../src/shared/${p}`, import.meta.url), 'utf8');
// Namen der obersten Ebene eines Objekts, dessen Zeilen mit `einzug` Leerzeichen beginnen
const namen = (text, von, bis, einzug) => {
  const a = text.indexOf(von);
  assert.ok(a >= 0, von);
  const block = text.slice(a + von.length, text.indexOf(bis, a));
  return [...block.matchAll(new RegExp(`^ {${einzug}}(\\w+)(?=[:,(])`, 'gm'))].map((m) => m[1]);
};

test('Projektteil überschreibt keine Merker von ctx', () => {
  const merker = namen(lies('boot/boot.js'), '\n  const ctx = {', '\n  };', 4);
  const projekt = namen(lies('ui/project-shell.js'), '\n  return {', '\n  };', 4);
  assert.ok(merker.includes('catalogLoaded') && projekt.includes('catalogProject') && projekt.includes('globalCatalogLoaded'));
  assert.deepEqual(projekt.filter((n) => merker.includes(n)), []);
});
