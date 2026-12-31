export const TOUCH_ID_CHANNEL = 'openknx:touch-id';

// Für die Vorlade-Skripte. Das gespeicherte Passwort kommt nie auf die Seite: Die Suite entsperrt das Projekt selbst (src/suite/desktop/touch-id.mjs).
export function exposeTouchId({ contextBridge, ipcRenderer }, platform = process.platform) {
  if (platform !== 'darwin') return;
  const call = (action) => (prj, value) => ipcRenderer.invoke(TOUCH_ID_CHANNEL, action, prj, value);
  contextBridge.exposeInMainWorld('openknxTouchId', Object.freeze({ state: call('state'), unlock: call('unlock'), cancel: call('cancel'), remember: call('remember') }));
}
