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
// Maus auf, meldet Chromium pointermove ohne Bewegung.
function whenBack(fn, { page = globalThis, focused = hasFocus } = {}) {
  const types = ['focus', 'pointermove', 'keydown'];
  const check = (e) => {
    if (!focused() || (e.type === 'focus' && e.target !== page) || (e.type === 'pointermove' && !e.movementX && !e.movementY)
      || (e.type === 'keydown' && (e.key === 'Escape' || e.metaKey))) return;
    for (const type of types) page.removeEventListener(type, check, true);
    fn();
  };
  for (const type of types) page.addEventListener(type, check, true);
}

// Hat sich ein Projekt selbst gesperrt, fragt die App an vielen Stellen von allein wieder danach. Das Fenster von macOS springt
// dann erst auf, wenn der Nutzer zurück ist; bis dahin wartet der Dialog.
const selfLocked = new Set();
export function noteSelfLocked(id, where) {
  selfLocked.add(id);
  whenBack(() => selfLocked.clear(), where);
}

// Begleitet den Passwortdialog eines Projekts.
export async function touchIdFor({ id, name }, where = {}) {
  let { available, stored } = await stateOf(id);
  let keep = stored;
  const away = () => selfLocked.has(id) || !(where.focused ?? hasFocus)();
  // Bei zugeklapptem Mac ist der Sensor weg. Darum zählt der Stand bei der Rückkehr, nicht der beim Sperren.
  const back = () => new Promise((ready) => {
    whenBack(async () => { ({ available, stored } = await stateOf(id)); if (available && stored) ready(); }, where);
  });
  let auto = stored; // einmal je Anlauf fragt Touch ID von selbst
  let next = false;

  async function finger() {
    const r = await call('unlock', id, { name, lang: uiLang() }, { state: 'unavailable' });
    if (r.state === 'ok' && !keep) await forgetTouchId(id);
    if (r.state === 'unavailable') { available = false; return { ...r, error: t('Touch ID ist gerade nicht nutzbar. Bitte das Projektpasswort eingeben.') }; }
    if (r.state === 'invalid') { stored = false; keep = true; return { ...r, error: t('Touch ID muss neu eingerichtet werden. Bitte das Projektpasswort eingeben.') }; }
    return r;
  }
  const form = (opts) => (!available ? opts : {
    ...opts,
    fields: [...opts.fields, { key: 'touchId', label: t('Künftig mit Touch ID öffnen'), type: 'checkbox', value: keep }],
    note: (v) => (v.touchId ? t('Das Projekt ist verschlüsselt gespeichert. Das Passwort wird auf diesem Mac verschlüsselt gemerkt und lässt sich nur mit dem Fingerabdruck wieder öffnen.') : opts.note),
    extraLabel: stored ? t('Touch ID verwenden') : '',
  });
  return {
    // Erst der Finger, nach jedem Fehlschlag der Dialog. Ist gerade niemand da, wartet der Dialog und drückt bei der Rückkehr selbst
    // auf „Touch ID verwenden“. true: Der Finger hat das Projekt geöffnet.
    async ask(askForm, opts) {
      for (let { error } = opts; ;) {
        const extraWhen = auto && away() ? back() : null;
        next ||= auto && available && !extraWhen;
        auto = false;
        if (next) {
          next = false;
          const r = await finger();
          if (r.state === 'ok') return true;
          error = r.error ?? '';
        }
        const v = await askForm(form({ ...opts, error, ...(extraWhen && { extraWhen }) }));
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
