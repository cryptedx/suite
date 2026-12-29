import { el } from './dom.js';
import { t } from './i18n.js';
import { writeClipboard } from './app-context-menu.js';

// Feste Länge: Die Punkte verraten nicht, wie lang das Geheimnis ist
export const SECRET_MASK = '••••••••••••';

function secretButton(action, icon, title, label) {
  const b = el('button', 'secret-btn', { type: 'button', 'data-action': action }, el('span', '', { 'aria-hidden': 'true' }));
  const set = (nextIcon, nextTitle) => {
    b.firstChild.className = `mdi mdi-${nextIcon}`;
    b.title = nextTitle;
    b.setAttribute('aria-label', label ? `${label}: ${nextTitle}` : nextTitle);
  };
  set(icon, title);
  b.addEventListener('mousedown', (e) => e.preventDefault());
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

function createSecretCopy(value, { label = '', onStatus } = {}) {
  const { button } = secretButton('secret-copy', 'content-copy', t('Kopieren'), label);
  button.addEventListener('click', async () => {
    const text = value();
    if (!text) return;
    if (await writeClipboard(text)) onStatus?.(t('Kopiert.'));
    else onStatus?.(t('Kopieren nicht möglich – der Browser verweigert den Zugriff auf die Zwischenablage.'), true);
  });
  return button;
}

export function createSecretField(input, { label = '', copy = true, onStatus } = {}) {
  const eye = createSecretEye((on) => { input.type = on ? 'text' : 'password'; }, { label });
  const copyButton = copy ? createSecretCopy(() => input.value, { label, onStatus }) : null;
  // Eigene Kennung je Feld: Nach dem Speichern sucht das Neuzeichnen damit den Fokus, sonst landet er am Auge des ersten Felds
  if (input.id) { eye.button.id = `${input.id}-eye`; if (copyButton) copyButton.id = `${input.id}-copy`; }
  input.classList.add('is-secret');
  return el('div', `secret-field${copy ? ' has-copy' : ''}`, {}, input, el('span', 'secret-btns', {}, eye.button, copyButton));
}

export function createSecretText(value, { label = '', onStatus, onShow } = {}) {
  const text = el('span', 'secret-value');
  const eye = createSecretEye((on) => { text.textContent = on ? value : SECRET_MASK; }, { label, onShow });
  return { element: el('span', 'secret-text', {}, eye.button, createSecretCopy(() => value, { label, onStatus }), text), hide: eye.hide };
}
