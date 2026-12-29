export const OPEN_SETTINGS_CHANNEL = 'openknx:open-settings';
const OPEN_SETTINGS_EVENT = 'openknx:open-settings';

// Für die Vorlade-Skripte: Der Menüeintrag „Einstellungen …“ kommt auf der Seite als Ereignis an (src/shared/ui/settings-key.js).
export function forwardOpenSettings({ ipcRenderer, win }) {
  ipcRenderer.on(OPEN_SETTINGS_CHANNEL, () => { win.dispatchEvent(new Event(OPEN_SETTINGS_EVENT)); });
}
