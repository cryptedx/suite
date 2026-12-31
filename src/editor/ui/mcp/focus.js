// Ein Gerät im Fokus: Stufen, Raster der verglichenen Werte, vorher und nachher. Alles aus den Einträgen dieses Geräts.
import { el } from '../../../shared/ui/dom.js';
import { t } from '../../../shared/ui/i18n.js';
import { comparisonOf, deviceEntries, fractionOf, stagesOf, tableOf, toneOf } from './state.js';
import { cell, LINK_STATES, num, percentText, phaseText, projectName, reasonOf, resultText, rowLabel, STAGE_NAMES, stepText, TABLE_HEADS, titleOf } from './texts.js';

const SWEEP_MS = 900;
const MAX_HEIGHT = 300;

export function rowsTable({ type, rows, more }) {
  const heads = TABLE_HEADS[type].map((h) => el('th', '', { scope: 'col', text: t(h) }));
  const body = rows.map((r) => el('tr', '', {}, el('td', '', {}, el('span', '', { text: rowLabel(r) }), r.page ? el('small', '', { text: r.page }) : null),
    ...(r.locked ? [el('td', 'is-locked', { colspan: 2, text: t('gesperrt, kein Wert gezeigt') })]
      : r.field === 'description' ? [el('td', 'is-locked', { colspan: 2, text: t('geändert, der Text wird nicht gezeigt') })]
        : ['links', 'scan', 'values', 'devices'].includes(type) ? [el('td', 'is-new', { text: t(LINK_STATES[r.field]) }), el('td', '', { text: cell(r.after) })]
          : [el('td', '', { text: cell(r.before) }), el('td', 'is-new', { text: cell(r.after) })])));
  return el('div', 'mcp-table-box', {}, el('table', `mcp-table is-${type}`, {}, el('thead', '', {}, el('tr', '', {}, ...heads)), el('tbody', '', {}, ...body)),
    more ? el('p', 'mcp-quiet', { text: t('und {count} weitere', { count: num(more) }) }) : null);
}

export function createFocus({ onBack, ticking }) {
  const title = el('h2', '');
  const sub = el('p', 'mcp-quiet');
  const back = el('button', 'btn btn-secondary mcp-back', { type: 'button' }, el('span', 'mdi mdi-arrow-left', { 'aria-hidden': 'true' }), el('span', '', { text: t('Zum Leitstand') }));
  back.addEventListener('click', onBack);
  const stages = el('ol', 'mcp-stages');
  const live = el('div', 'mcp-live');
  const canvas = el('canvas', 'mcp-raster', { role: 'img' });
  const legend = el('div', 'mcp-legend');
  const note = el('p', 'mcp-quiet');
  const raster = el('div', 'mcp-raster-box', {}, canvas, legend, note);
  const table = el('div', '');
  const node = el('div', 'mcp-focus', {}, el('header', 'mcp-focus-head', {}, el('div', '', {}, title, sub), back), stages, live, raster, table);
  let drawn = null;
  let shown = 0; // jüngster Vergleich, der schon einmal aufgedeckt wurde
  let opened = '';
  let sweep = null;
  let tableSign = '';
  let stagesSign = '';
  const barFill = el('i', '');
  const bar = el('div', 'mcp-bar-track', { role: 'progressbar' }, barFill);
  const liveText = el('p', '');
  live.append(bar, liveText);

  // Stehen lassen, was gleich bleibt: Neue Knoten fingen ihre Bewegung jedes Mal von vorn an
  function showLive(now) {
    live.hidden = !now;
    if (!now) return;
    const running = now.state === 'running';
    const part = fractionOf(now);
    bar.hidden = !running;
    bar.classList.toggle('is-open', part === null);
    bar.setAttribute('aria-label', phaseText(now));
    if (part === null) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow', Math.round(part * 100));
    barFill.style.width = part === null ? '' : `${part * 100}%`;
    liveText.textContent = running ? [phaseText(now), part === null ? '' : percentText(part), stepText(now)].filter(Boolean).join(' · ') : [reasonOf(now), resultText(now)].filter(Boolean).join(' ');
    liveText.hidden = !liveText.textContent;
  }

  function draw(part = 1) {
    if (!drawn || !canvas.isConnected) return;
    const width = raster.clientWidth;
    if (!width) return;
    const { cells, written, faded } = drawn;
    // So groß wie möglich, ohne dass viele tausend Werte die Seite sprengen
    let size = 17;
    while (size > 4 && Math.ceil(cells.length / Math.floor(width / size)) * size > MAX_HEIGHT) size--;
    const cols = Math.floor(width / size);
    const height = Math.ceil(cells.length / cols) * size;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.height = `${height}px`;
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(node);
    const color = (name) => css.getPropertyValue(name);
    const paint = { s: [color('--mcp-read'), 0.62], d: [color(written ? '--mcp-change' : '--mcp-write'), 1], u: [color('--color-text-muted'), 0.75], l: [color('--color-border'), 0.8] };
    const open = Math.floor(cells.length * part);
    const gap = size > 7 ? 2 : 1;
    for (let i = 0; i < cells.length; i++) {
      const [fill, alpha] = i < open ? paint[cells[i]] : [color('--color-line'), 1];
      c.globalAlpha = (i < open && i > open - cols / 2 && part < 1 ? 1 : alpha) * (faded ? 0.45 : 1);
      c.fillStyle = fill;
      c.beginPath();
      c.roundRect((i % cols) * size + gap / 2, Math.floor(i / cols) * size + gap / 2, size - gap, size - gap, size > 7 ? 2 : 0);
      c.fill();
    }
  }
  function stopSweep() { if (sweep !== null) cancelAnimationFrame(sweep); sweep = null; }
  function reveal() {
    stopSweep();
    const from = performance.now();
    const step = (now) => {
      const part = Math.min(1, (now - from) / SWEEP_MS);
      draw(part);
      sweep = part < 1 && node.isConnected && ticking() ? requestAnimationFrame(step) : null;
      if (sweep === null && part < 1) draw();
    };
    sweep = requestAnimationFrame(step);
  }

  function showRaster(comparison, still, fresh) {
    raster.hidden = !comparison?.compare.result.cells;
    if (raster.hidden) { drawn = null; stopSweep(); return; }
    const { compare, written, outdated } = comparison;
    const { cells } = compare.result;
    const count = (c) => cells.split(c).length - 1;
    const parts = [['s', 'is-same', t('gleich')], ['d', written ? 'is-written' : 'is-differs', written ? t('neu geschrieben') : t('weicht ab')], ['u', 'is-unread', t('nicht lesbar')], ['l', 'is-lost', t('überschreibt das Laden immer')]].map(([c, cls, text]) => [count(c), cls, text]).filter(([n], i) => n > 0 || i < 2);
    legend.replaceChildren(...parts.map(([n, cls, text]) => el('span', cls, {}, el('i', ''), `${text}: ${num(n)}`)));
    canvas.setAttribute('aria-label', parts.map(([n, , text]) => `${text}: ${num(n)}`).join(', '));
    note.textContent = outdated ? t('Stand des letzten Vergleichs. Seitdem hat sich etwas geändert.') : '';
    drawn = { cells, written: !!written, faded: outdated };
    const news = compare.id !== shown;
    shown = compare.id;
    if (news && !fresh && !still) reveal(); else if (sweep === null) draw();
  }

  return {
    node,
    redraw: () => draw(),
    stop: stopSweep,
    focusBack: () => back.focus({ preventScroll: true }),
    // Falsch: Das Gerät gibt es hier nicht (mehr)
    show({ state, project, device, still }) {
      const list = deviceEntries(state, project, device);
      const p = state.project(project);
      const d = p?.devices.find((x) => x.id === device) ?? list[0]?.device;
      if (!d) return false;
      const fresh = opened !== `${project}|${device}`;
      opened = `${project}|${device}`;
      const now = list.find((e) => e.state === 'running') ?? list[0] ?? null;
      node.dataset.mcpTone = toneOf(now);
      title.textContent = now ? titleOf(now) : t('Hier ist noch nichts passiert');
      sub.textContent = `${[d.address, d.name].filter(Boolean).join(' ')}, ${projectName(p)}`;
      const steps = stagesOf(state, project, device);
      const signNow = JSON.stringify(steps);
      if (signNow !== stagesSign) {
        stagesSign = signNow;
        stages.replaceChildren(...steps.map((s) => el('li', s.state ? `is-${s.state}` : '', { 'aria-current': s.state === 'running' ? 'step' : null }, el('span', '', { text: t(STAGE_NAMES[s.name]) }),
          el('small', '', { text: s.state === 'running' ? t('läuft') : s.state === 'done' ? t('fertig') : s.state === 'bad' ? t('nicht geklappt') : '' }))));
      }
      showLive(now);
      showRaster(comparisonOf(state, project, device), still, fresh);
      const rows = tableOf(state, project, device);
      const sign = JSON.stringify(rows && [rows.type, rows.rows, rows.more]);
      if (sign !== tableSign || fresh) { tableSign = sign; table.replaceChildren(...(rows ? [rowsTable(rows)] : [])); }
      return true;
    },
  };
}
