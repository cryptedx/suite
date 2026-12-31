export const GUARD_CHANNEL = 'openknx:guard';

// Für die Vorlade-Skripte: den Schutz der Anlage (Sicherheitsmodul) schalten. Alles Weitere prüft die Suite selbst (src/suite/desktop/guard.mjs).
export function exposeGuard({ contextBridge, ipcRenderer }, platform = process.platform) {
  if (platform !== 'darwin') return;
  const call = (action) => (prj, lang) => ipcRenderer.invoke(GUARD_CHANNEL, action, prj, lang);
  contextBridge.exposeInMainWorld('openknxGuard', Object.freeze({ on: call('on'), off: call('off'), cancel: call('cancel') }));
}
