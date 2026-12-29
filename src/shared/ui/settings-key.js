import { isSettingsKey } from './keys.js';

const OPEN_SETTINGS_EVENT = 'openknx:open-settings'; // schickt desktop-kit/settings-bridge.mjs
const settingsTab = () => document.querySelector('#shell-tabs [data-tab="settings"]');
const OPEN_DIALOG = 'dialog[open], [role="dialog"]'; // das zweite sind Aufklappfenster wie „Suche zusammenstellen“, sie stehen nur offen im Dokument
const dialogOpen = () => !!document.querySelector(OPEN_DIALOG);

// Derselbe Weg wie ein Mausklick auf den Reiter: Drücken schließt offene Menüs, der Fokuswechsel übernimmt die Eingabe im Feld.
function openSettings() {
  const tab = settingsTab();
  if (!tab || tab.classList.contains('active') || dialogOpen()) return;
  const press = { bubbles: true, cancelable: true, button: 0 };
  tab.dispatchEvent(new PointerEvent('pointerdown', { ...press, pointerType: 'mouse' }));
  tab.dispatchEvent(new MouseEvent('mousedown', press));
  settingsTab()?.focus({ preventScroll: true });
  const release = settingsTab() ?? document;
  release.dispatchEvent(new PointerEvent('pointerup', { ...press, pointerType: 'mouse' }));
  release.dispatchEvent(new MouseEvent('mouseup', press));
  if (dialogOpen()) return; // die übernommene Eingabe hat eine Rückfrage ausgelöst
  settingsTab()?.click();
}

export function createSettingsKey() {
  const ac = new AbortController();
  window.addEventListener('keydown', (e) => {
    if (!isSettingsKey(e)) return;
    e.preventDefault(); // auch bei offenem Dialog: Sonst käme das Kürzel über das Menü noch einmal
    if (!e.repeat) openSettings();
  }, { capture: true, signal: ac.signal });
  window.addEventListener(OPEN_SETTINGS_EVENT, openSettings, { signal: ac.signal });
  return { destroy: () => ac.abort() };
}
