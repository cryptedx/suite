import { el } from './dom.js';
import { t } from './i18n.js';
import { writeClipboard } from './app-context-menu.js';
import { SECRET_MASK } from '../core/share-secrets.js';

export { SECRET_MASK };

const COPIED_MS = 1500;

function secretButton(action, icon, title, label) {
  const b = el('button', 'secret-btn', { type: 'button', 'data-action': action }, el('span', '', { 'aria-hidden': 'true' }));
  const set = (nextIcon, nextTitle) => {
    b.firstChild.className = `mdi mdi-${nextIcon}`;
    b.title = nextTitle;
    b.setAttribute('aria-label', label ? `${label}: ${nextTitle}` : nextTitle);
  };
  set(icon, title);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', (e) => e.stopPropagation()); // eine Tabellenzeile zeichnete sonst neu und verdeckte es gleich wieder
  return { button: b, set };
}

export function createSecretEye(apply, { label = '', onShow } = {}) {
  let shown = false;
  let away = null;
  const { button, set } = secretButton('secret-eye', 'eye-outline', t('Klartext anzeigen'), label);
  const show = (on) => {
    if (on) onShow?.();
    shown = on;
    button.setAttribute('aria-pressed', String(on));
    set(on ? 'eye-off-outline' : 'eye-outline', on ? t('Klartext verbergen') : t('Klartext anzeigen'));
    apply(on);
    away?.disconnect();
    away = null;
    // Manche Seite bleibt beim Wegklicken im Speicher: Was nicht mehr zu sehen ist, geht wieder zu
    if (on && typeof IntersectionObserver === 'function') {
      away = new IntersectionObserver((seen) => { if (!seen.at(-1).isIntersecting) show(false); });
      away.observe(button);
    }
  };
  button.addEventListener('click', () => show(!shown));
  show(false);
  return { button, hide: () => { if (shown) show(false); } };
}

export function createSecretCopy(value, { label = '', onStatus } = {}) {
  let back = null;
  const { button, set } = secretButton('secret-copy', 'content-copy', t('Kopieren'), label);
  button.addEventListener('click', async () => {
    const text = value();
    if (!text) return;
    const ok = await writeClipboard(text);
    const said = ok ? t('Kopiert.') : t('Kopieren nicht möglich – der Browser verweigert den Zugriff auf die Zwischenablage.');
    // Dialoge haben keine Statuszeile: Das Zeichen am Knopf sagt, ob es geklappt hat
    set(ok ? 'check' : 'alert-outline', said);
    clearTimeout(back);
    back = setTimeout(() => set('content-copy', t('Kopieren')), COPIED_MS);
    back.unref?.();
    onStatus?.(said, !ok);
  });
  return button;
}

export function createSecretField(input, { label = '', onStatus } = {}) {
  // Ein mehrzeiliges Feld kennt keinen Passwort-Typ, dort verdeckt das Stylesheet
  const eye = createSecretEye((on) => { if (input.tagName === 'TEXTAREA') input.classList.toggle('is-masked', !on); else input.type = on ? 'text' : 'password'; }, { label });
  const copyButton = createSecretCopy(() => input.value, { label, onStatus });
  // Eigene Kennung je Feld: Nach dem Speichern sucht das Neuzeichnen damit den Fokus, sonst landet er am Auge des ersten Felds
  if (input.id) { eye.button.id = `${input.id}-eye`; copyButton.id = `${input.id}-copy`; }
  input.classList.add('is-secret');
  return el('div', 'secret-field', {}, input, el('span', 'secret-btns', {}, eye.button, copyButton));
}

export function createSecretText(value, { label = '', onStatus, onShow } = {}) {
  const text = el('span', 'secret-value');
  const eye = createSecretEye((on) => { text.textContent = on ? value : SECRET_MASK; }, { label, onShow });
  return { element: el('span', 'secret-text', {}, eye.button, createSecretCopy(() => value, { label, onStatus }), text), hide: eye.hide };
}

export const createKeyringField = (input, label) => el('div', 'keyring-field', {}, el('span', 'keyring-field-icon mdi mdi-lock-outline', { 'aria-hidden': 'true' }), createSecretField(input, { label }));
