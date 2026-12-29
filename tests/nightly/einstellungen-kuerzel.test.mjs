import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSettingsKey } from '../../src/shared/ui/settings-key.js';
import { forwardOpenSettings, OPEN_SETTINGS_CHANNEL } from '../../src/shared/desktop-kit/settings-bridge.mjs';
import { macMenuTemplate, SETTINGS_ITEM } from '../../src/shared/desktop-kit/menu.mjs';
import { translator } from '../../src/suite/desktop/launch.mjs';

// Kleiner Ersatz für die Seite: ein Reiter „Einstellungen“ und ein Dialog, der offen sein kann. `ablauf` schreibt mit, was am Reiter ankommt.
let ablauf; let aktiv; let dialog; let beimVerlassen; let taste; let restore;
const setGlobal = (name, value) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return () => { if (old) Object.defineProperty(globalThis, name, old); else delete globalThis[name]; };
};
function seite(platform) {
  const reiter = {
    classList: { contains: (c) => c === 'active' && aktiv },
    dispatchEvent: (e) => ablauf.push(e.type),
    focus: () => { ablauf.push('focus'); beimVerlassen?.(); },
    click: () => { ablauf.push('click'); aktiv = true; },
  };
  restore = [
    setGlobal('window', new EventTarget()),
    setGlobal('document', { querySelector: (s) => (s.split(', ').includes(dialog) ? {} : s === '#shell-tabs [data-tab="settings"]' ? reiter : null) }),
    setGlobal('navigator', { platform }),
    setGlobal('MouseEvent', class extends Event {}),
    setGlobal('PointerEvent', class extends Event {}),
  ];
  taste = createSettingsKey();
}
beforeEach(() => { ablauf = []; aktiv = false; dialog = null; beimVerlassen = null; });
afterEach(() => { taste.destroy(); for (const r of restore.reverse()) r(); });

function druecke(props) {
  const e = Object.assign(new Event('keydown', { cancelable: true }), { key: ',', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...props });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}
const WIE_MAUSKLICK = ['pointerdown', 'mousedown', 'focus', 'pointerup', 'mouseup', 'click'];

test('Mac: Cmd+Komma geht den Weg eines Mausklicks auf den Reiter, das Feld wird vorher verlassen', () => {
  seite('MacIntel');
  assert.equal(druecke({ metaKey: true }), true);
  assert.deepEqual(ablauf, WIE_MAUSKLICK);
});

test('Mac: andere Tasten bleiben unberührt', () => {
  seite('MacIntel');
  for (const p of [{}, { ctrlKey: true }, { metaKey: true, shiftKey: true }, { metaKey: true, altKey: true }, { metaKey: true, key: '.' }]) assert.equal(druecke(p), false);
  assert.deepEqual(ablauf, []);
});

test('Windows und Linux: Strg+Komma', () => {
  seite('Win32');
  assert.equal(druecke({ metaKey: true }), false);
  assert.equal(druecke({ ctrlKey: true }), true);
  assert.deepEqual(ablauf, WIE_MAUSKLICK);
});

test('schon offen: nichts passiert, auch nicht bei gehaltener Taste', () => {
  seite('MacIntel');
  assert.equal(druecke({ metaKey: true, repeat: true }), true);
  assert.deepEqual(ablauf, []);
  aktiv = true;
  assert.equal(druecke({ metaKey: true }), true);
  assert.deepEqual(ablauf, []);
});

test('offener Dialog oder „Suche zusammenstellen“: weder Taste noch Menü nehmen den Fokus', () => {
  seite('MacIntel');
  for (dialog of ['dialog[open]', '[role="dialog"]']) {
    assert.equal(druecke({ metaKey: true }), true);
    window.dispatchEvent(new Event('openknx:open-settings'));
    assert.deepEqual(ablauf, []);
  }
});

test('löst das Verlassen des Feldes eine Rückfrage aus, bleibt die Ansicht stehen', () => {
  seite('MacIntel');
  beimVerlassen = () => { dialog = 'dialog[open]'; };
  druecke({ metaKey: true });
  assert.deepEqual(ablauf, WIE_MAUSKLICK.slice(0, -1));
});

test('der Menüeintrag kommt über das Vorlade-Skript auf demselben Weg an', () => {
  seite('MacIntel');
  const kanaele = {};
  forwardOpenSettings({ ipcRenderer: { on: (k, fn) => { kanaele[k] = fn; } }, win: window });
  kanaele[OPEN_SETTINGS_CHANNEL]();
  assert.deepEqual(ablauf, WIE_MAUSKLICK);
});

test('App-Menü: „Einstellungen …“ mit Cmd+Komma gleich nach „Über“, deutsch und englisch', () => {
  seite('MacIntel');
  let geoeffnet = 0;
  for (const [lang, label] of [['de', 'Einstellungen …'], ['en', 'Settings …']]) {
    const [{ submenu }] = macMenuTemplate(translator(lang), 'App', {}, { openSettings: () => { geoeffnet++; } });
    assert.equal(submenu[0].role, 'about');
    const { click, ...item } = submenu[2];
    assert.deepEqual(item, { id: SETTINGS_ITEM, label, accelerator: 'CommandOrControl+,' });
    click();
  }
  assert.equal(geoeffnet, 2);
  assert.ok(!macMenuTemplate(translator('de'), 'App')[0].submenu.some((i) => i.id === SETTINGS_ITEM));
});

test('Editor, Gerätemanager und Virtual binden das Kürzel ein', () => {
  for (const datei of ['shared/boot/boot.js', 'devices/ui/main.js', 'virtual/ui/main.js']) {
    const code = fs.readFileSync(new URL(`../../src/${datei}`, import.meta.url), 'utf8');
    assert.match(code, /^import \{[^}]*\bcreateSettingsKey\b[^}]*\} from /m, `${datei}: Import fehlt`);
    assert.match(code, /\bcreateSettingsKey\(\);/, `${datei}: Aufruf fehlt`);
  }
});
