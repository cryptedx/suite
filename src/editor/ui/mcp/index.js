// Der MCP-Tab: zeigt live, was über den MCP-Server läuft. Dazu die Punkte an den Reitern und die Statuszeile unten. Er sieht nur zu und springt nie von selbst irgendwohin, außer das gewählte Projekt gibt es nicht mehr.
import { el } from '../../../shared/ui/dom.js';
import { t } from '../../../shared/ui/i18n.js';
import { replaceUrl } from '../../../shared/ui/nav-control.js';
import { viewHash } from '../../../shared/ui/routes.js';
import { createSegmentSwitch } from '../../../shared/ui/segment-switch.js';
import { createLiveState, fractionOf, keepSelection, lockedTab, shownProjects, toneOf } from './state.js';
import { phaseText, projectName, reasonOf, titleOf, whereOf } from './texts.js';
import { createGlyphs } from './device-glyph.js';
import { ASK_MS, createStage } from './stage.js';
import { createFocus } from './focus.js';
import { createLog } from './log.js';
import { createTicker, tickerLines } from './ticker.js';

const ALL = '-';
const REFRESH_MS = 120;
const RETRY_MS = 3000;
const RETRIES = 3; // danach holt der nächste Anlass den Stand
// Danach können Rechte, Geräte oder offene Projekte andere sein
const REFRESH_ON = new Set(['hello', 'projectChanged', 'projectClosed', 'projectIdleLock', 'editLock']);
const hashOf = (project, focus) => viewHash('mcp', focus ? project ?? ALL : project, focus ? `${focus.project}~${focus.device}` : null);

export function createMcp(ctx) {
  const api = ctx.config.api.claudeLive;
  const state = createLiveState();
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  const glyph = createGlyphs();
  let loaded = false;
  let project = null;
  let focus = null;
  let focused = false; // Der Fokus ist zu sehen, das Gerät gibt es also
  let lastFocus = null;
  let view = null;
  let fade = null;
  let wait = null;
  let loading = null;
  let again = false;
  let failed = 0;
  let early = [];
  let boot = null;

  const go = (hash) => { if (location.hash !== hash) location.hash = hash; };
  const shown = () => ctx.view === 'mcp' && !document.hidden && !!view?.node.isConnected && !view.node.closest('[hidden]');

  // --- Stand holen und Neues einarbeiten ---
  function refresh() {
    if (wait === null) wait = setTimeout(() => { wait = null; load(); }, REFRESH_MS);
  }
  async function load() {
    if (loading) { again = true; return; }
    early = [];
    loading = api.get().then((snapshot) => {
      const wasOn = state.on;
      const names = state.projects.filter((p) => !p.locked).map((p) => p.id);
      state.load(snapshot);
      failed = 0;
      loaded = true;
      if (names.some((id) => state.project(id)?.locked !== false)) view?.ticker.clear();
      for (const data of early) if (state.merge(data).gap && data.stale !== true) again = true;
      const kept = keepSelection(state, { project, focus });
      if (kept) {
        const here = location.hash === hashOf(project, focus); // sonst ist schon jemand unterwegs woandershin
        ({ project, focus } = kept);
        if (here) replaceUrl(hashOf(project, focus));
      }
      if (state.on !== wasOn) ctx.renderTabs();
      update();
    }, () => { failed += 1; if (failed <= RETRIES) setTimeout(refresh, RETRY_MS); }).finally(() => { loading = null; if (again) { again = false; refresh(); } });
    await loading;
  }
  function onEvent(type, data) {
    if (REFRESH_ON.has(type)) {
      if (type === 'hello' && data?.boot !== boot) { boot = data?.boot ?? null; state.reset(); }
      if (state.on || type === 'hello') refresh();
    }
    if (type !== 'mcp') return;
    if (loading) early.push(data);
    const { gap, changes } = state.merge(data);
    if (gap || changes.some((c) => c.entry.project && !state.project(c.entry.project))) refresh(); // oder ein Projekt, das der Tab noch nicht kennt
    if (changes.some((c) => c.entry.hidden)) view?.ticker.clear();
    if (shown() && !focused) view.ticker.push(changes.filter((c) => !project || c.entry.project === project).flatMap(tickerLines), calm.matches);
    update();
  }

  // --- Reiter, Punkte, Statuszeile ---
  function paintDot(dot, now) {
    dot.hidden = !now;
    dot.dataset.mcpTone = toneOf(now?.entry);
    dot.classList.toggle('is-running', now?.running === true);
  }
  function dot(prj = null) {
    const node = el('span', 'mcp-dot', { 'data-prj': prj ?? '', ...(prj && { title: t('MCP arbeitet hier. Ein Klick zeigt es im MCP-Tab.') }) });
    if (prj) node.addEventListener('click', (e) => { e.stopPropagation(); go(hashOf(prj)); });
    paintDot(node, state.on ? state.current(prj) : null);
    return node;
  }
  const tab = (make) => (state.on ? make({ key: 'mcp', icon: 'robot-outline', title: t('MCP'), tip: t('Zeigt live, was KI-Programme über den MCP-Server tun'), active: ctx.view === 'mcp', cls: 'is-mcp', dot: dot(), onClick: () => go(hashOf(project, focus)) }) : null);

  const barText = el('span', 'mcp-status-text');
  const barFill = el('i', '');
  const barTrack = el('span', 'mcp-bar-track', { 'aria-hidden': 'true' }, barFill);
  const barDot = el('span', 'mcp-dot');
  const bar = el('button', 'mcp-status', { type: 'button', id: 'mcp-status', title: t('Öffnet den MCP-Tab'), hidden: true }, barDot, barText, barTrack);
  bar.addEventListener('click', () => go(hashOf(null)));
  document.querySelector('.shell-body')?.after(bar);
  function paintBar(now) {
    bar.hidden = !state.on;
    if (!state.on) return;
    const e = now?.entry ?? null;
    paintDot(barDot, now);
    barDot.hidden = false;
    bar.dataset.mcpTone = toneOf(e);
    bar.classList.toggle('is-writing', now?.running === true && e.kind === 'write');
    barText.textContent = e ? t('MCP-Server: {text}', { text: [titleOf(e), whereOf(e, state.project(e.project))].filter(Boolean).join(' · ') }) : t('MCP-Server: bereit');
    const part = e ? fractionOf(e) : null;
    barTrack.hidden = !now?.running;
    barTrack.classList.toggle('is-open', part === null);
    barFill.style.width = part === null ? '' : `${part * 100}%`;
  }

  // --- Ansicht ---
  function build() {
    const title = el('h1', '');
    const sub = el('span', 'mcp-quiet');
    const filterBox = el('div', 'mcp-filter');
    const filter = createSegmentSwitch(filterBox, { segments: [], value: ALL, ariaLabel: t('Projekt'), onChange: (v) => go(hashOf(v === ALL ? null : v)) });
    const openDevice = (prj, device) => go(hashOf(project, { project: prj, device }));
    const stage = createStage({ onDevice: openDevice, onProject: (id) => go(hashOf(project === id ? null : id)), glyph, ticking: shown });
    const ticker = createTicker();
    const scroll = el('div', 'mcp-stage-scroll', {}, stage.node);
    const hintText = el('p', '');
    const unlock = el('button', 'btn btn-primary', { type: 'button', text: t('Entsperren') });
    unlock.addEventListener('click', async () => {
      const tab = lockedTab(state, ctx.monitorProjects?.() ?? [], project);
      if (!tab) return;
      try { await ctx.unlockOpenProject(tab.id); } catch (e) { ctx.setStatus(e.message, e); }
      refresh();
    });
    const hint = el('div', 'mcp-stage-hint', {}, hintText, unlock);
    const stageBox = el('section', 'mcp-stage', { 'aria-label': t('Leitstand') }, scroll, ticker.node, hint);
    const focusView = createFocus({ onBack: () => go(hashOf(project)), ticking: shown });
    const log = createLog({ onDevice: openDevice, guard: ctx.guard });
    const body = el('div', 'mcp-body', {}, stageBox, focusView.node, log.node);
    const settings = el('button', 'btn btn-primary', { type: 'button', text: t('Einstellungen öffnen') });
    settings.addEventListener('click', () => { location.hash = viewHash('settings', 'claude'); });
    const offText = el('p', '');
    const off = el('div', 'mcp-off', {}, el('span', 'mdi mdi-robot-off-outline', { 'aria-hidden': 'true' }), offText, settings);
    const head = el('header', 'mcp-head', {}, el('div', 'mcp-head-text', {}, title, sub), filterBox);
    const node = el('div', 'mcp', {}, head, body, off);
    new ResizeObserver(() => { if (shown()) { if (focused) focusView.redraw(); else update(); } }).observe(body);
    return { node, title, sub, filter, filterSign: '', stage, stageBox, scroll, hint, hintText, unlock, ticker, focusView, log, body, head, off, offText, settings };
  }

  function paintView(now) {
    const v = view;
    v.head.hidden = v.body.hidden = !state.on;
    v.off.hidden = state.on;
    v.offText.textContent = loaded && !state.known ? t('Ob der MCP-Server eingeschaltet ist, ließ sich nicht lesen.') : loaded ? t('Der MCP-Server ist aus. Eingeschaltet zeigt dieser Tab live, was KI-Programme mit deinen Projekten tun.') : t('wird geladen …');
    v.settings.hidden = !loaded;
    if (!state.on) { v.stage.stop(); ctx.guard?.show('mcp', []); return; }
    const projects = shownProjects(state);
    const here = projects.filter((p) => !project || p.id === project);
    const segments = [{ value: ALL, label: t('Alle Projekte') }, ...projects.map((p) => ({ value: p.id, label: projectName(p) })), ...(project && !here.length && state.project(project) ? [{ value: project, label: projectName(state.project(project)) }] : [])];
    const sign = JSON.stringify(segments);
    if (sign !== v.filterSign) { v.filterSign = sign; v.filter.update({ segments, value: project ?? ALL }); } else v.filter.update({ value: project ?? ALL });

    const e = now?.entry ?? null;
    v.node.dataset.mcpTone = toneOf(e);
    v.title.textContent = e ? titleOf(e) : t('MCP-Server bereit');
    v.sub.textContent = e ? [whereOf(e, state.project(e.project)), now.running ? (e.progress ? phaseText(e) : '') : reasonOf(e)].filter(Boolean).join(' · ') : t('Gerade arbeitet kein KI-Programm.');

    const before = document.activeElement;
    const held = focused ? v.focusView.node.contains(before) : v.stageBox.contains(before);
    const was = focused && lastFocus;
    const turned = focused;
    focused = !!focus && v.focusView.show({ state, project: focus.project, device: focus.device, still: calm.matches });
    v.focusView.node.hidden = !focused;
    v.stageBox.hidden = focused;
    if (focused) v.stage.stop();
    else {
      v.focusView.stop();
      const { clientWidth: width, clientHeight: height } = v.scroll;
      if (width) v.stage.show({ width, height, projects: here, state, now, still: calm.matches, program: state.list(project).find((x) => x.program)?.program ?? '' });
      v.ticker.room(v.stage.tickerLines);
      v.hint.hidden = here.some((p) => p.open);
      const shut = lockedTab(state, ctx.monitorProjects?.() ?? [], project);
      v.hintText.textContent = shut ? t('Das Projekt „{name}“ ist gesperrt. Entsperrt erscheinen hier seine Geräte.', { name: shut.name }) : t('Öffne ein Projekt, dann erscheinen hier seine Geräte.');
      v.unlock.hidden = !shut;
    }
    // Verschwindet, was die Tastatur hielt, geht sie mit in die andere Ansicht
    if (held && turned !== focused) { if (focused) v.focusView.focusBack(); else v.stage.focusDevice(was.device); }
    lastFocus = focus;
    const seen = here.filter((p) => p.open && !p.locked);
    ctx.guard?.show('mcp', seen.map((p) => p.id));
    v.log.show({ state, project, guarded: seen });
  }

  function update() {
    clearTimeout(fade);
    const all = state.on ? state.current() : null;
    // Der nächste Augenblick, an dem sich ohne neue Meldung etwas ändert
    const asked = all?.running ? all.entry.start + ASK_MS - Date.now() : 0;
    const next = Math.min(state.nextFade() ?? Infinity, asked > 0 ? asked : Infinity);
    fade = next === Infinity ? null : setTimeout(update, next + 20);
    paintBar(all);
    for (const d of document.querySelectorAll('.shell-tab .mcp-dot')) paintDot(d, state.on ? state.current(d.dataset.prj || null) : null);
    if (shown()) paintView(project ? state.current(project) : all);
    else { view?.stage.stop(); ctx.guard?.show('mcp', []); }
  }

  document.addEventListener('visibilitychange', update);
  window.addEventListener('focus', refresh);
  calm.addEventListener('change', update);
  new MutationObserver(() => { if (shown() && focused) view.focusView.redraw(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  return {
    tab, dot, onEvent,
    // Adresse: #/mcp, #/mcp/<Projekt>, #/mcp/<Projekt oder ->/<Projekt>~<Gerät>
    render(host, key, param) {
      view ??= build();
      if (view.node.parentNode !== host) host.replaceChildren(view.node);
      const before = project;
      project = key && key !== ALL ? key : null;
      const [prj, device] = (param ?? '').split('~');
      focus = prj && device ? { project: prj, device } : null;
      if (before !== project) view.ticker.clear();
      update();
      refresh();
    },
  };
}
