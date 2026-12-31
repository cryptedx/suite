// Die Tafel mit Stand und Knöpfen, das Schild in der Leiste und das Angebot nach dem Programmieren. Was darin steht, sagt guard.js.
import { el } from './dom.js';
import { t } from './i18n.js';

const icon = (name) => el('span', `mdi mdi-${name}`, { 'aria-hidden': 'true' });

function actionButton(guard, prj, { action, icon: name, label, primary }) {
  const b = el('button', `btn ${primary ? 'btn-primary' : 'btn-secondary'}`, { type: 'button', 'data-guard': action }, icon(name), label);
  b.addEventListener('click', () => { if (action === 'read') guard.read(prj); else guard.act(prj, action); });
  return b;
}
// Baut `node` nur neu, wenn sich etwas ändert, und behält die Tastatur in der Tafel
function painter(node, sign, build) {
  let last = null;
  return () => {
    const next = JSON.stringify(sign());
    if (next === last) return;
    last = next;
    const held = node.contains(document.activeElement);
    build();
    if (held) (node.querySelector?.('button') ?? node).focus();
  };
}

export function guardPanel(guard, prj, { name = '', dev = null } = {}) {
  // dev: auf der Seite eines Geräts nur, wenn es das Modul ist
  const facts = () => (dev === null || guard.moduleOf(prj) === dev ? guard.facts(prj) : null);
  const node = el('section', 'guard-panel', { 'aria-label': t('Schutz der Anlage'), tabindex: '-1' });
  const update = painter(node, facts, () => {
    const f = facts();
    node.hidden = !f;
    if (!f) { node.replaceChildren(); return; }
    node.dataset.guardTone = f.tone;
    const wait = f.wait && el('p', 'guard-wait', {}, el('span', 'mdi mdi-loading mdi-spin', { 'aria-hidden': 'true' }), f.wait);
    node.replaceChildren(...[
      el('h3', '', { role: 'status' }, icon(f.icon), f.title), name && el('p', 'guard-quiet', { text: name }), el('p', '', { text: f.text }), f.note && el('p', 'guard-note', { role: 'alert', text: f.note }),
      wait || (f.buttons.length ? el('div', 'guard-buttons', {}, ...f.buttons.map((b) => actionButton(guard, prj, b))) : null),
    ].filter(Boolean));
  });
  const off = guard.subscribe(update);
  update();
  return { node, update, destroy: off };
}

export function createGuardShield(guard, { prio = 0, onChange = () => {} } = {}) {
  let prj = null;
  let panel = null;
  const button = el('button', 'tool-btn guard-shield', { type: 'button', 'data-action': 'guard', 'data-fit-prio': prio });
  const pop = el('div', 'guard-pop', { popover: 'auto' });
  button.popoverTargetElement = pop;
  pop.addEventListener('beforetoggle', (e) => {
    if (e.newState !== 'open') return;
    const at = button.getBoundingClientRect();
    pop.style.top = `${at.bottom + 4}px`;
    pop.style.right = `${Math.max(12, Math.min(innerWidth - at.right, innerWidth - 372))}px`;
  });
  const paint = painter(button, () => { const f = prj && guard.facts(prj); return f && [f.word, f.tone, f.icon]; }, () => {
    const f = prj && guard.facts(prj);
    button.hidden = !f;
    if (f) {
      button.dataset.guardTone = f.tone;
      button.setAttribute('aria-label', f.word);
      button.setAttribute('title', f.title);
      button.replaceChildren(icon(f.icon), el('span', 'tool-btn-text', { text: f.word }));
    } else pop.hidePopover?.();
    onChange();
  });
  const off = guard.subscribe(paint);
  paint();
  return {
    nodes: [button, pop],
    show(next) {
      if (next === prj) return;
      prj = next;
      panel?.destroy();
      panel = prj ? guardPanel(guard, prj) : null;
      pop.replaceChildren(...(panel ? [panel.node] : []));
      guard.show('bar', prj ? [prj] : []);
      paint();
    },
    destroy() { this.show(null); off(); button.remove(); pop.remove(); },
  };
}

export function createGuardOffer(guard, { nameOf }) {
  const node = el('div', 'guard-offer', { role: 'status', hidden: true });
  const paint = painter(node, () => { const prj = guard.offered(); return prj && [prj, guard.facts(prj)]; }, () => {
    const prj = guard.offered();
    node.hidden = !prj;
    if (!prj) { node.replaceChildren(); return; }
    const f = guard.facts(prj);
    const close = el('button', 'icon-btn', { type: 'button', 'data-guard': 'dismiss', title: t('Schließen'), 'aria-label': t('Schließen') }, icon('close'));
    close.addEventListener('click', () => guard.dismiss());
    const act = f.wait ? el('span', '', { text: f.wait }) : actionButton(guard, prj, { action: 'on', icon: 'shield-lock-outline', label: t('Schutz einschalten'), primary: true });
    node.replaceChildren(...[icon('shield-off-outline'), el('span', 'guard-offer-text', { text: t('{name}: Der Schutz ist noch aus. Fertig mit dem Programmieren?', { name: nameOf(prj) }) }), f.note && el('span', 'guard-note', { text: f.note }), act, close].filter(Boolean));
  });
  guard.subscribe(paint);
  paint();
  return { node };
}
