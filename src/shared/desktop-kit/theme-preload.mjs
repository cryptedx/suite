import { contextBridge, ipcRenderer } from 'electron';
import { exposeGuard } from './guard-bridge.mjs';
import { exposeTouchId } from './touch-id-bridge.mjs';
import { forwardOpenSettings } from './settings-bridge.mjs';
import { createViewMirror, THEME_KEY, THEME_CHANNELS } from './view-mirror.mjs';

try {
  createViewMirror({
    keys: [THEME_KEY],
    storage: window.localStorage,
    load: () => ipcRenderer.sendSync(THEME_CHANNELS.load),
    send: (entries) => ipcRenderer.send(THEME_CHANNELS.save, entries),
    listen: (type, fn) => window.addEventListener(type, fn),
    every: (fn, ms) => setInterval(fn, ms),
  }).start();
} catch { }

try { exposeTouchId({ contextBridge, ipcRenderer }); } catch { }

try { exposeGuard({ contextBridge, ipcRenderer }); } catch { }

try { forwardOpenSettings({ ipcRenderer, win: window }); } catch { }
