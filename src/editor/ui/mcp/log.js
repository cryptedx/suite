// Das Protokoll rechts: jede Anfrage eine Zeile, Einzelheiten beim Anklicken. Nur die geänderten Zeilen werden neu gebaut.
import { el, syncChildren } from '../../../shared/ui/dom.js';
import { t } from '../../../shared/ui/i18n.js';
import { guardPanel } from '../../../shared/ui/guard-panel.js';
import { tableType, toneOf } from './state.js';
import { rowsTable } from './focus.js';
import { clock, duration, projectName, reasonOf, resultText, rightsText, titleOf, whereOf } from './texts.js';

export function createLog({ onDevice, guard = null }) {
  const rights = el('p', 'mcp-quiet mcp-rights');
  const list = el('ol', 'mcp-log-list');
  const empty = el('p', 'mcp-quiet mcp-log-empty', { text: t('Noch keine Anfragen. Sobald ein KI-Programm etwas tut, steht es hier.') });
  const guardBox = el('div', 'mcp-guard');
  const panels = new Map(); // je Projekt seine Tafel
  const node = el('aside', 'mcp-log', { 'aria-label': t('MCP-Protokoll') }, guardBox, el('h2', '', { text: t('MCP-Protokoll') }), rights, empty, list);
  const rows = new Map();
  let open = null;
  let last = null;

  function details(e) {
    const facts = [e.program ? t('Programm: {name}', { name: e.program }) : '', e.state === 'running' ? '' : t('Dauer: {time}', { time: duration(e) })].filter(Boolean).join(' · ');
    const go = e.device && el('button', 'btn btn-secondary', { type: 'button', text: t('Gerät ansehen') });
    if (go) go.addEventListener('click', () => onDevice(e.project, e.device.id));
    return el('div', 'mcp-log-more', {}, ...[reasonOf(e), resultText(e)].filter(Boolean).map((text) => el('p', '', { text })), e.result?.rows?.length ? rowsTable({ type: tableType(e), ...e.result }) : null, facts ? el('p', 'mcp-quiet', { text: facts }) : null, go);
  }
  function row(e, project) {
    const isOpen = open === e.id;
    const head = el('button', 'mcp-log-head', { type: 'button', 'aria-expanded': String(isOpen) }, el('time', '', { text: clock(e.start) }), el('span', 'mcp-log-title', { text: titleOf(e) }), el('small', '', { text: whereOf(e, project) }));
    head.addEventListener('click', () => { open = isOpen ? null : e.id; show(last); rows.get(e.id)?.node.querySelector('button')?.focus(); });
    return el('li', `mcp-log-row${e.state === 'running' ? ' is-running' : ''}${isOpen ? ' is-open' : ''}`, { 'data-mcp-tone': toneOf(e), 'data-entry': e.id }, head, isOpen ? details(e) : null);
  }
  function showGuards(projects) {
    const sign = (p) => `${p.id}|${projects.length > 1 ? projectName(p) : ''}`;
    const wanted = new Set(projects.map(sign));
    for (const [key, panel] of panels) if (!wanted.has(key)) { panel.destroy(); panels.delete(key); }
    for (const p of projects) if (!panels.has(sign(p))) panels.set(sign(p), guardPanel(guard, p.id, { name: projects.length > 1 ? projectName(p) : '' }));
    syncChildren(guardBox, projects.map((p) => panels.get(sign(p)).node));
  }
  function show({ state, project, guarded = [] }) {
    last = { state, project, guarded };
    if (guard) showGuards(guarded);
    const p = project ? state.project(project) : null;
    rights.textContent = !project ? t('Alle Projekte zusammen') : p && !p.locked ? rightsText(p) : '';
    const entries = state.list(project);
    empty.hidden = entries.length > 0;
    const nodes = entries.map((e) => {
      const owner = state.project(e.project);
      // Fortschritt steht im Kreis, die Zeile braucht ihn nicht
      const sign = [e.state, e.hidden, e.code, e.times, e.result?.cells?.length, e.device?.id, e.device?.address, e.device?.name, e.target?.line, e.target?.group, e.target?.name, owner?.name, owner?.locked, open === e.id].join('|');
      let r = rows.get(e.id);
      if (r?.sign !== sign) { r = { sign, node: row(e, owner) }; rows.set(e.id, r); }
      return r.node;
    });
    if (rows.size > entries.length + 200) { const here = new Set(nodes); for (const [id, r] of rows) if (!here.has(r.node)) rows.delete(id); }
    syncChildren(list, nodes);
  }
  return { node, show };
}
