// Touch ID statt Projektpasswort: Die Brücke gibt es nur in der Suite auf dem Mac (src/suite/desktop/touch-id.mjs). Sonst, und bei jedem
// Fehler, bleibt es beim Passwort: Nichts hier darf das Öffnen von Hand verhindern.
import { t, uiLang } from './i18n.js';

async function call(action, prj, value, otherwise) {
  try { return await globalThis.openknxTouchId[action](prj, value); } catch { return otherwise; }
}
const stateOf = (prj) => call('state', prj, undefined, { available: false, stored: false });
const remember = (prj, password) => call('remember', prj, password, false);
export const forgetTouchId = (prj) => remember(prj, null);

const hasFocus = () => document.hasFocus();

// Ruft fn einmal, sobald der Nutzer wieder vor dem Fenster sitzt. Was nur den Dialog schließt oder von der App wegführt (Escape, ⌘, ein
// Klick ohne Mausbewegung), zählt nicht. Auch der Dialog selbst darf nicht zählen: Er setzt den Fokus in sein Feld, und geht er unter der
// Maus auf, meldet Chromium pointermove ohne Bewegung. Mit `types` zählen nur diese Regungen.
function onceActive(fn, { page = globalThis, focused = hasFocus, types = ['focus', 'pointermove', 'keydown'] } = {}) {
  const check = (e) => {
    if (!focused() || (e.type === 'focus' && e.target !== page) || (e.type === 'pointermove' && !e.movementX && !e.movementY)
      || (e.type === 'keydown' && (e.key === 'Escape' || e.metaKey))) return;
    for (const type of types) page.removeEventListener(type, check, { capture: true }); // nicht `true`: Das übersieht Node 24 in den Tests
    fn();
  };
  for (const type of types) page.addEventListener(type, check, { capture: true });
}

// Hat sich ein Projekt selbst gesperrt, fragt die App an vielen Stellen von allein wieder danach. Das Fenster von macOS springt
// dann erst auf, wenn der Nutzer zurück ist; bis dahin steht dort nur, dass und warum (`why`) gesperrt ist.
const selfLocked = new Map();
export function noteSelfLocked(id, why = '', where = {}) {
  selfLocked.set(id, why);
  onceActive(() => selfLocked.clear(), where);
}
export const touchIdStored = async (prj) => (await stateOf(prj)).stored;

// Liegt beim Sperren etwas anderes vorn, etwa der MCP-Tab, fragt niemand nach dem Projekt. Bei der Rückkehr dann `ask` für eines davon,
// am liebsten das zuletzt gezeigte: macOS zeigt nur ein Fenster zugleich. `here`: Er ist schon zurück, sofern das Fenster vorn ist.
const left = new Set();
export function askOnReturn(id, { preferred, ask, here = false }, where = {}) {
  left.add(id);
  const back = async () => {
    if (!left.size) return;
    const prj = left.has(preferred()) ? preferred() : [...left][0];
    left.clear();
    selfLocked.clear();
    const { available, stored } = await stateOf(prj);
    if (available && stored) await ask(prj);
  };
  if (here && (where.focused ?? hasFocus)()) queueMicrotask(back); else onceActive(back, where);
}

// Begleitet den Passwortdialog eines Projekts.
export async function touchIdFor({ id, name }, where = {}) {
  let { available, stored } = await stateOf(id);
  let keep = stored;
  const away = () => selfLocked.has(id) || !(where.focused ?? hasFocus)();
  let auto = stored; // einmal je Anlauf fragt Touch ID von selbst
  let next = false;

  async function finger() {
    const r = await call('unlock', id, { name, lang: uiLang() }, { state: 'unavailable' });
    if (r.state === 'ok' && !keep) await forgetTouchId(id);
    if (r.state === 'unavailable') { available = false; return { ...r, error: t('Touch ID ist gerade nicht nutzbar. Bitte das Projektpasswort eingeben.') }; }
    if (r.state === 'invalid') { stored = false; keep = true; return { ...r, error: t('Touch ID muss neu eingerichtet werden. Bitte das Projektpasswort eingeben.') }; }
    return r;
  }
  // Bis der Finger entschieden hat, verdeckt ein Hinweis das Projekt, sonst sähe es leer aus. Knöpfe hat nur das Fenster von macOS. Wer
  // trotzdem in die Suite klickt oder tippt, sieht es wohl nicht und bekommt sie auch hier; was ihn gerade erst zurückbringt (`graceMs`),
  // zählt nicht. `waits`: Der Finger kommt erst bei der Rückkehr. Liefert null, wenn der Nutzer abbricht, sonst das Ergebnis des Fingers.
  async function fingerBehindDialog(askForm, waits) {
    let gone = false;
    let result = null;
    let ready;
    let showButtons;
    const extraWhen = new Promise((r) => { ready = r; });
    const quietUntil = new Promise((r) => { showButtons = r; });
    const start = () => {
      result = (async () => {
        if (waits) ({ available, stored } = await stateOf(id)); // zugeklappt ist der Sensor weg: Es zählt der Stand bei der Rückkehr
        return available && stored && !gone ? finger() : {};
      })();
      result.then(ready);
      setTimeout(() => onceActive(showButtons, { ...where, types: ['pointerdown', 'keydown'] }), where.graceMs ?? 1000);
    };
    if (waits) onceActive(start, where);
    const shown = askForm({ title: t('Projekt „{name}“ ist gesperrt', { name }), icon: 'lock-outline', okLabel: t('Passwort eingeben'), fields: [], note: [selfLocked.get(id), t('Touch ID wartet auf den Finger.')].filter(Boolean).join(' '), extraWhen, quietUntil });
    if (!waits) start();
    const v = await shown;
    gone = true;
    if (result && !v?.extra) await call('cancel', id);
    const r = await result;
    return r?.state === 'ok' ? r : v && (r ?? {}); // war der Finger schneller als der Knopf, ist das Projekt schon offen
  }
  const form = (opts) => (!available ? opts : {
    ...opts,
    fields: [...opts.fields, { key: 'touchId', label: t('Künftig mit Touch ID öffnen'), type: 'checkbox', value: keep }],
    note: (v) => (v.touchId ? t('Das Projekt ist verschlüsselt gespeichert. Das Passwort wird auf diesem Mac verschlüsselt gemerkt und lässt sich nur mit dem Fingerabdruck wieder öffnen.') : opts.note),
    extraLabel: stored ? t('Touch ID verwenden') : '',
  });
  return {
    // Erst der Finger, nach jedem Fehlschlag der Dialog. true: Der Finger hat das Projekt geöffnet.
    async ask(askForm, opts) {
      for (let { error } = opts; ;) {
        const waits = auto && away();
        next ||= auto && available;
        auto = false;
        if (waits || next) {
          next = false;
          const r = await fingerBehindDialog(askForm, waits);
          if (!r) return r;
          if (r.state === 'ok') return true;
          error = r.error ?? '';
        }
        const v = await askForm(form({ ...opts, error }));
        if (!v) return v;
        keep = v.touchId ?? keep; // übersteht auch einen zweiten Anlauf nach einem Tippfehler
        if (!v.extra) return v;
        next = true;
      }
    },
    // Nach dem Entsperren von Hand. Fehlte das Häkchen im Dialog, bleibt alles, wie es ist.
    async settle({ touchId, password }) {
      return touchId === undefined || remember(id, touchId ? password : null);
    },
  };
}

// Beim Ändern des Projektpassworts zieht der Eintrag mit. Geht das gerade nicht oder fällt das Passwort weg, wird er vergessen.
export async function touchIdForChange(prj, mode) {
  const { available, stored } = await stateOf(prj);
  const moves = available && stored && mode === 'change';
  return {
    note: moves ? t('Das Projekt wird mit dem neuen Passwort neu verschlüsselt und damit exportiert. Touch ID gilt danach für das neue Passwort.') : null,
    async settle(password) {
      const ok = !stored || await remember(prj, moves ? password : null);
      if (!ok) await forgetTouchId(prj); // das alte Passwort gilt nicht mehr
      return ok;
    },
  };
}
