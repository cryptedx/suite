// Touch ID statt Projektpasswort, nur auf dem Mac. Das Passwort liegt verschlüsselt in touch-id.json. Aufschließen kann es nur der
// Sicherheitschip dieses Macs, und der verlangt jedes Mal einen Finger (touch-id.swift). Es verlässt den Hauptprozess nicht.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { N_, SOURCE_LANG, UI_LANG_HEADER, uiLangOf } from '../../shared/core/i18n.js';
import { TOUCH_ID_CHANNEL } from '../../shared/desktop-kit/touch-id-bridge.mjs';
import { writeFileAtomicDurable } from '../../shared/server/durable-write.js';
import { ID_RE } from '../../editor/server/store/projects/base.js';
import { APP_NAME, translator } from './launch.mjs';
import { windowUrl } from './routing.mjs';

const STATES = { 0: 'ok', 10: 'cancelled', 11: 'unavailable', 12: 'invalid' }; // wie in touch-id.swift

export function createHelper(file, log = () => {}) {
  const running = new Set();
  const run = (command, input = {}, signal = null) => new Promise((resolve) => {
    const child = spawn(file, [command]);
    const abort = () => child.kill();
    signal?.addEventListener('abort', abort, { once: true });
    const out = [];
    const err = [];
    running.add(child);
    child.stdout?.on('data', (b) => out.push(b));
    child.stderr?.on('data', (b) => err.push(b));
    child.stdin?.on('error', () => {});
    child.on('error', () => { running.delete(child); resolve({ state: 'unavailable' }); });
    child.on('close', (code, killed) => {
      running.delete(child);
      signal?.removeEventListener('abort', abort);
      const state = killed ? 'cancelled' : STATES[code] ?? 'unavailable'; // Signal: gewollter Abbruch (`signal`), Zeit abgelaufen, App beendet oder Absturz
      if (!signal?.aborted && (killed || ![0, 10, 11].includes(code))) log(`Touch ID: ${command} endet mit ${killed ?? code} ${Buffer.concat(err).toString('utf8').trim().slice(0, 300)}`);
      resolve({ state, out: Buffer.concat(out).toString('utf8') });
    });
    child.stdin?.end(JSON.stringify(input));
  });
  return { run, stop: () => { for (const child of running) child.kill(); } };
}

export function createTouchId({ helper, file, unlockProject, watchSpace = () => () => {} }) {
  const read = () => { try { return new Map(Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))); } catch { return new Map(); } };
  const write = (entries) => writeFileAtomicDurable(file, JSON.stringify(Object.fromEntries(entries)), { mode: 0o600 });
  const forget = (prj) => { const entries = read(); if (entries.delete(prj)) write(entries); };
  let asking = null; // { prj, cancelled, window }: Es gibt nur ein Fenster von macOS zugleich
  async function ask(prj, command, input, then = () => ({ state: 'ok' })) {
    if (asking) return { state: 'cancelled' };
    const me = asking = { prj, cancelled: false, window: null };
    let unwatch = () => {};
    try {
      try { unwatch = watchSpace(() => me.window.abort()); } catch { /* dann zieht das Fenster nicht um, der Finger zählt trotzdem */ }
      let state, out;
      do {
        me.window = new AbortController();
        ({ state, out } = await helper.run(command, input, me.window.signal));
      } while (state === 'cancelled' && me.window.signal.aborted && !me.cancelled);
      return state === 'ok' ? await then(out) : { state };
    } finally { asking = null; unwatch(); }
  }
  return {
    async state(prj) {
      return { available: (await helper.run('available')).state === 'ok', stored: read().has(prj) };
    },
    // Ohne Passwort nur vergessen. Scheitert das Verschließen, bleibt der bisherige Eintrag.
    async remember(prj, password) {
      if (!password) { forget(prj); return true; }
      const { state, out } = await helper.run('seal', { project: prj, password: String(password) });
      if (state !== 'ok') return false;
      write(read().set(prj, JSON.parse(out)));
      return true;
    },
    // Die Sprache kommt von der Seite, damit das Fenster von macOS zu ihr passt. Vergessen wird nur ein falsches Passwort. Schließt der
    // Chip nicht mehr auf, ersetzt die nächste Eingabe den Eintrag: Ob das nur vorübergehend ist, sagt macOS nicht zuverlässig.
    async unlock(prj, { name, lang }) {
      const entry = read().get(prj);
      if (!entry) return { state: 'invalid' };
      return ask(prj, 'open', { project: prj, entry, ...touchIdTexts(name, lang) }, async (out) => {
        const result = await unlockProject(prj, out, lang);
        if (result.state === 'invalid') forget(prj);
        return result;
      });
    },
    // Nur ein Ja mit dem Finger, für den Schutz der Anlage (guard.mjs). Gibt nichts heraus.
    async confirm(prj, { lang }) {
      if (asking) return { state: 'busy' };
      const t = translator(lang);
      return ask(prj, 'confirm', { reason: t(N_('den Schutz der Anlage ausschalten')), cancel: t(N_('Abbrechen')) });
    },
    cancel(prj) {
      if (asking?.prj !== prj) return;
      asking.cancelled = true;
      asking.window.abort();
    },
  };
}

// Wie das Fenster selbst: über den eigenen Server, damit Sperre bei Fehlversuchen und Meldungen gleich bleiben.
export const unlockVia = ({ origin, password }) => async (prj, projectPassword, lang) => {
  const r = await fetch(`${origin}/editor/api/projects/${prj}/unlock`, {
    method: 'POST', body: JSON.stringify({ password: projectPassword }),
    headers: { 'Content-Type': 'application/json', [UI_LANG_HEADER]: uiLangOf(lang) ?? SOURCE_LANG, ...(password && { Authorization: `Bearer ${encodeURIComponent(password)}` }) },
  });
  if (r.ok) return { state: 'ok' };
  const { code, error = `HTTP ${r.status}` } = await r.json().catch(() => ({}));
  return code === 'wrongPassword' ? { state: 'invalid' } : { state: code === 'throttle' ? 'cancelled' : 'failed', error };
};

const touchIdTexts = (name, lang) => {
  const t = translator(lang);
  // Steht bei macOS nach „… möchte“, daher ohne „zu“
  return { reason: t(N_('das Projekt „{name}“ öffnen'), { name: String(name ?? '').replace(/\s+/g, ' ').slice(0, 80) }), cancel: t(N_('Passwort eingeben')) };
};

export const fromEditor = (origin) => (e) => !!e.senderFrame && e.senderFrame.parent === null && e.senderFrame.url.split(/[?#]/)[0] === windowUrl('editor', origin);

// Das Fenster von macOS bleibt auf dem Schreibtisch, auf dem es aufging. Holt der Klick ins Dock die App von einem anderen her, ist das noch
// der alte, und niemand sieht es. Wer von der App weggeht, dem springt es nicht hinterher: Sie muss nach dem Wechsel vorn sein.
export const spaceWatcher = ({ systemPreferences, focused, settleMs = 300 }) => (moved) => {
  let timer = null;
  const id = systemPreferences.subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (focused()) moved(); }, settleMs);
  });
  return () => { clearTimeout(timer); systemPreferences.unsubscribeWorkspaceNotification(id); };
};

const PAGE_ACTIONS = ['state', 'remember', 'unlock', 'cancel'];

export function attachTouchId({ app, ipcMain, systemPreferences, focused, dir, origin, password, log }) {
  if (process.platform !== 'darwin') return null;
  // Der Name der Datei steht im Fenster von macOS, daher heißt sie wie die App (nightly/nightly.mjs).
  const helper = createHelper(path.resolve(process.resourcesPath, '..', 'Helpers', APP_NAME), log);
  const touchId = createTouchId({ helper, file: path.join(dir, 'touch-id.json'), unlockProject: unlockVia({ origin, password }), watchSpace: spaceWatcher({ systemPreferences, focused }) });
  const trusted = fromEditor(origin);
  ipcMain.handle(TOUCH_ID_CHANNEL, async (e, action, prj, value) => {
    if (!trusted(e) || !PAGE_ACTIONS.includes(action) || typeof prj !== 'string' || !ID_RE.test(prj)) throw new Error('Touch ID: nicht erlaubt');
    const stop = () => touchId.cancel(prj); // ohne den Editor soll auch das Fenster von macOS nicht stehen bleiben oder neu aufgehen
    e.sender.once('destroyed', stop);
    try { return await touchId[action](prj, value); } finally { e.sender.off('destroyed', stop); }
  });
  app.on('will-quit', helper.stop);
  return touchId;
}
