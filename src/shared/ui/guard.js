// Der Schutz der Anlage (Sicherheitsmodul) im Fenster: ein Stand je Projekt für alle Plätze, die ihn zeigen, und die Frage vor dem Programmieren.
// Den Stand liefert der Server. Schalten geht nur über die Brücke der App auf dem Mac (src/suite/desktop/guard.mjs), im Browser fehlt sie.
import { t, uiLang } from './i18n.js';
import { ask as askDialog } from './dialog.js';

const LOOK_MS = 5000; // nur beim Server nachsehen, nicht am Bus: So fällt eine getrennte oder neue Verbindung auf
const everyFew = (fn) => { const id = setInterval(fn, LOOK_MS); return () => clearInterval(id); };
const pageVisible = () => document.visibilityState !== 'hidden';

const blockedText = (reason) => ({
  several: () => t('Im Projekt gibt es mehrere Sicherheitsmodule. Die App schaltet nur, wenn es genau eines ist.'),
  noAddress: () => t('Das Sicherheitsmodul hat im Projekt noch keine physikalische Adresse.'),
  unknownApp: () => t('Diese Version des Sicherheitsmoduls kennt die App noch nicht.'),
  disabled: () => t('Das passende Kommunikationsobjekt ist in den Parametern des Sicherheitsmoduls nicht eingeschaltet.'),
  notLinked: () => t('Das passende Kommunikationsobjekt des Sicherheitsmoduls ist mit keiner Gruppenadresse verknüpft.'),
  secure: () => t('Die Gruppenadresse des Sicherheitsmoduls nutzt KNX Secure, das kann die App hier noch nicht.'),
  notProgrammed: () => t('Am Sicherheitsmodul ist etwas geändert, das noch nicht im Gerät steht. Bis dahin lässt es sich nur außerhalb der App schalten.'),
  password: () => t('Das Passwort des Sicherheitsmoduls fehlt im Projekt oder passt nicht: Es braucht 1 bis 14 gewöhnliche Zeichen.'),
}[reason] ?? (() => t('Das Schalten ist hier nicht möglich.')))();

const unclearText = (e) => (!e.connected ? t('Dieses Projekt hat gerade keine fest gewählte Verbindung zum Bus. Wähl sie im Projekt oben rechts aus, dann fragt die App das Modul.')
  : e.reason === 'notRead' ? t('Die App hat das Modul noch nicht gefragt.')
    : t('Ob der Sicherheitsmodus an ist, weiß die App gerade nicht. Vielleicht fehlt die Verbindung zum Bus, oder das Passwort im Projekt ist ein anderes als im Modul.'));

const failedText = (reason) => ({
  noFinger: () => t('Touch ID ist gerade nicht möglich, zum Beispiel bei zugeklapptem Mac. Ohne Finger schaltet die App nicht aus.'),
  fingerBusy: () => t('Es wartet schon ein Fenster von Touch ID. Schließ es und versuch es noch einmal.'),
  busy: () => t('Am Bus läuft gerade etwas anderes. Versuch es danach noch einmal.'),
  noConnection: () => t('Dieses Projekt hat gerade keine fest gewählte Verbindung zum Bus.'),
  refused: () => t('Das Modul hat abgelehnt. Vielleicht ist das Passwort im Projekt ein anderes als im Modul.'),
  noAnswer: () => '', // steht schon in der Überschrift
  cancelled: () => '',
}[reason] ?? (() => t('Das hat nicht geklappt. Frag den Stand noch einmal ab.')))();

// Was ein Platz zeigt: Wort, Farbe, Text und Knöpfe. Ohne Modul null.
function factsOf(e, pending, note, canSwitch) {
  if (!e?.module) return null;
  const doing = pending ?? e.busy;
  const wait = !doing ? '' : doing === 'read' ? t('Einen Moment …') : pending === 'off' && e.busy !== 'off' ? t('Warte auf deinen Finger …') : t('Warte auf das Modul …');
  const button = (action, icon, label, primary = false) => (e.blocked.status || e.blocked[action] || (action !== 'read' && !canSwitch) ? null : { action, icon, label, primary });
  const base = (tone, icon, word, title, text, buttons, wanted) => {
    const blocked = e.blocked.status ?? wanted.map((k) => e.blocked[k]).find(Boolean);
    const extra = blocked ? blockedText(blocked) : canSwitch ? '' : t('Schalten geht nur in der App auf dem Mac.');
    return { tone, icon, word, title, text: [text, extra].filter(Boolean).join(' '), note, wait, buttons: wait ? [] : buttons.filter(Boolean) };
  };
  if (e.state === 'on') {
    return base('on', 'shield-lock-outline', t('Schutz an'), t('Sicherheitsmodus ist an'), t('Das Modul schützt die Anlage vor fremdem Programmieren. Zum Arbeiten kurz ausschalten.'),
      [button('off', 'fingerprint', t('Mit Touch ID ausschalten'), true)], ['off']);
  }
  if (e.state === 'off') {
    return base('off', 'shield-off-outline', t('Schutz aus'), t('Sicherheitsmodus ist aus'), t('Die Anlage lässt sich programmieren. Schalte ihn danach wieder ein.'), [button('on', 'shield-lock-outline', t('Wieder einschalten'), true)], ['on']);
  }
  if (doing === 'read') return base('wait', 'shield-outline', t('Schutz …'), t('Stand wird abgefragt'), t('Die App fragt das Modul, ob der Sicherheitsmodus an ist.'), [], []);
  return base('unclear', 'shield-alert-outline', t('Schutz unklar'), e.reason === 'noAnswer' ? t('Keine Antwort vom Modul') : t('Stand unklar'), e.blocked.status ? '' : unclearText(e),
    e.connected ? [button('read', 'refresh', t('Stand abfragen'), true), button('on', 'shield-lock-outline', t('Einschalten')), button('off', 'fingerprint', t('Mit Touch ID ausschalten'))] : [], ['on', 'off']);
}

export function createGuard({ api, bridge = globalThis.openknxGuard, ask = askDialog, say = () => {}, every = everyFew, visible = pageVisible }) {
  const canSwitch = !!bridge;
  const entries = new Map();
  const pending = new Map(); // je Projekt { action, done }
  const notes = new Map();
  const places = new Map(); // wer gerade welche Projekte zeigt
  const subs = new Set();
  const asked = new Map(); // damit eine späte alte Antwort keine neuere überschreibt
  let seq = 0;
  let stop = null;
  let offered = null;

  const emit = () => { for (const fn of [...subs]) { try { fn(); } catch (e) { console.error(e); } } };
  const shown = () => new Set([...places.values()].flat());
  const facts = (prj) => factsOf(entries.get(prj), pending.get(prj)?.action, notes.get(prj) ?? '', canSwitch);
  const cannot = (e, action) => e.blocked.status ?? e.blocked[action] ?? null;

  async function fetchInto(prj, call) {
    const mine = ++seq;
    let next;
    try { next = await call(); } catch {
      const { module, blocked } = entries.get(prj) ?? {};
      next = { module: module ?? null, blocked, state: 'unclear', reason: 'connection', busy: null, connected: false, failed: true };
    }
    if (mine < (asked.get(prj) ?? 0)) return next;
    asked.set(prj, mine);
    const { result, ...view } = next;
    const old = entries.get(prj);
    entries.set(prj, view);
    if (old && old.state !== view.state) notes.delete(prj);
    if (JSON.stringify(old) !== JSON.stringify(view)) emit();
    return next;
  }
  async function load(prj) {
    const e = await fetchInto(prj, () => api.get(prj));
    if (e.module && e.connected && e.state === 'unclear' && e.reason === 'notRead' && !e.busy && !e.blocked.status && shown().has(prj)) read(prj);
    return entries.get(prj);
  }

  // Ein Platz geht auf: Hat inzwischen jemand am Taster geschaltet, wüsste die App es nicht
  async function open(prj) {
    const e = await load(prj);
    if (e?.module && e.connected && !e.busy && !e.blocked.status) read(prj);
  }

  function run(prj, action, work) {
    const p = { action };
    pending.set(prj, p);
    notes.delete(prj);
    p.done = work().finally(() => { if (pending.get(prj) === p) pending.delete(prj); emit(); });
    emit();
    return p.done;
  }
  function read(prj) {
    const now = pending.get(prj);
    if (now) return now.done;
    return run(prj, 'read', async () => (await fetchInto(prj, () => api.read(prj))).result ?? { ok: false, reason: 'connection' });
  }
  async function act(prj, action) {
    const now = pending.get(prj);
    if (now && now.action !== 'read') return { ok: false, reason: 'busy' };
    return run(prj, action, async () => {
      if (now) await now.done; // erst das Abfragen zu Ende bringen
      let r;
      try { r = await bridge[action](prj, uiLang()); } catch { r = { ok: false, reason: 'connection' }; }
      await fetchInto(prj, () => api.get(prj));
      const note = r.ok ? '' : failedText(r.reason);
      if (note) notes.set(prj, note); else notes.delete(prj);
      return r;
    });
  }

  // true: programmieren. Es wird nur gefragt, wenn der Schutz im Weg stehen könnte.
  async function beforeProgram(prj) {
    if (offered === prj) { offered = null; emit(); }
    let e = await load(prj);
    if (!e?.module || e.failed || e.blocked.status) return true;
    if (e.connected) await read(prj);
    for (;;) {
      e = entries.get(prj);
      if (!e?.module || e.state === 'off') return true;
      const on = e.state === 'on';
      const note = notes.get(prj) ?? '';
      const title = on ? t('Der Sicherheitsmodus ist an') : t('Schutz unklar');
      const buttons = (value, label) => [{ label, value, primary: true }, { label: t('Abbrechen'), value: false }];
      if (!on || !canSwitch || cannot(e, 'off')) {
        const why = !on ? unclearText(e) : canSwitch ? blockedText(cannot(e, 'off')) : t('Schalten geht nur in der App auf dem Mac.');
        const text = [note, why, t('Ist der Schutz an, wehrt das Modul das Programmieren ab.')].filter(Boolean).join('\n\n');
        return await ask(text, { title, kind: 'warning', icon: 'shield-alert-outline', buttons: buttons('go', t('Trotzdem programmieren')) }) === 'go';
      }
      const text = [note, t('Solange er an ist, wehrt das Sicherheitsmodul das Programmieren ab. Erst ausschalten?')].filter(Boolean).join('\n\n');
      if (await ask(text, { title, kind: 'warning', icon: 'shield-lock-outline', buttons: buttons('off', t('Ausschalten und programmieren')) }) !== 'off') return false;
      say(t('Warte auf das Modul …'));
      const r = await act(prj, 'off');
      say('');
      if (r.ok) return true;
      if (r.reason === 'cancelled') return false;
    }
  }
  async function afterProgram(prj, { running }) {
    if (!canSwitch) return;
    const e = await load(prj);
    if (!e?.module || e.state !== 'off' || cannot(e, 'on') || running()) return;
    offered = prj;
    emit();
  }

  return {
    facts, read, act, beforeProgram, afterProgram,
    moduleOf: (prj) => entries.get(prj)?.module?.dev ?? null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    // Ein Platz nennt die Projekte, die er zeigt: Nur für sie wird nachgesehen, und beim Öffnen das Modul gefragt
    show(place, prjs) {
      const before = places.get(place) ?? [];
      if (prjs.length) places.set(place, prjs); else places.delete(place);
      for (const prj of prjs) if (!before.includes(prj)) open(prj);
      if (places.size) stop ??= every(async () => { if (visible()) await Promise.all([...shown()].map(load)); });
      else { stop?.(); stop = null; }
    },
    onEvent({ prj } = {}) { if (entries.has(prj) || shown().has(prj)) load(prj); },
    // Das Angebot nach dem Programmieren; von selbst schaltet nichts ein
    offered: () => (offered !== null && entries.get(offered)?.state === 'off' ? offered : null),
    dismiss() { offered = null; emit(); },
  };
}
