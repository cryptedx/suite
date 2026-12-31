// Der Leitstand: Kreis, Leitungen, Projekte, Geräte. Gezeichnet wird bei Änderungen, bewegt nur, solange etwas läuft oder nachleuchtet.
import { fractionOf, isMany, isRefusal, toneOf, verdictOf } from './state.js';
import { layoutStage } from './layout.js';
import { doneText, endText, iconOf, lineName, percentText, phaseText, projectName, stepText } from './texts.js';
import { deviceGlyph } from './device-glyph.js';
import { t } from '../../../shared/ui/i18n.js';

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) { if (k === 'text') e.textContent = v; else e.setAttribute(k, v); }
  e.append(...kids.filter(Boolean));
  return e;
}
const TAU = Math.PI * 2;
const COMETS = 3;
const MAX_LINES = 8; // Mehr Leitungen zugleich kosten nur Leistung
export const ASK_MS = 1500; // So lange leuchtet die Leitung zum KI-Programm nach einer Anfrage

export function createStage({ onDevice, onProject, glyph, ticking = () => true }) {
  const root = svg('svg', { class: 'mcp-stage-svg', role: 'group', 'aria-label': t('Leitstand') });
  const pen = document.createElement('canvas').getContext('2d');
  let layout = null;
  let sign = '';
  let parts = null;
  let scene = null;
  let frame = null;

  // SVG kürzt Text nicht selbst
  function fit(text, width, font) {
    pen.font = font;
    if (pen.measureText(text).width <= width) return text;
    let n = text.length;
    while (n > 1 && pen.measureText(`${text.slice(0, n)}…`).width > width) n--;
    return `${text.slice(0, n).trimEnd()}…`;
  }
  const button = (g, label, fn) => {
    for (const [k, v] of Object.entries({ role: 'button', tabindex: '0', 'aria-label': label })) g.setAttribute(k, v);
    g.append(svg('title', { text: label }));
    g.addEventListener('click', fn);
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    return g;
  };

  function tileNode(d) {
    const { x, y, w, h, mode, device } = d;
    const g = svg('g', { class: `mcp-tile is-${mode}`, 'data-device': device.id });
    const fill = svg('rect', { class: 'mcp-tile-fill', x, y, width: 0, height: h, rx: 7 });
    g.append(svg('rect', { class: 'mcp-box', x, y, width: w, height: h, rx: 7 }), fill);
    const base = y + h / 2 + 4;
    const address = device.address ?? '';
    if (mode === 'mini') g.append(svg('text', { class: 'mcp-tile-address', x: x + w / 2, y: base, 'text-anchor': 'middle', text: address }));
    else {
      const left = x + (mode === 'row' ? 42 : 9);
      const addressW = mode === 'row' ? 62 : 46;
      if (mode === 'row') g.append(svg('text', { class: 'mcp-glyph', x: x + 21, y: base + 3, text: glyph(deviceGlyph(device.name)) }));
      g.append(svg('text', { class: 'mcp-tile-name', x: left, y: base, text: fit(device.name || t('Ohne Namen'), x + w - addressW - left - (mode === 'row' ? 16 : 4), mode === 'row' ? '13px "Segoe UI", Selawik, sans-serif' : '12px "Segoe UI", Selawik, sans-serif') }),
        svg('text', { class: 'mcp-tile-address', x: x + w - (mode === 'row' ? 30 : 9), y: base, 'text-anchor': 'end', text: address }));
    }
    const mark = svg('text', { class: 'mcp-mark', x: x + w - (mode === 'row' ? 15 : 1), y: mode === 'row' ? y + h / 2 + 5 : y + 5 });
    g.append(mark);
    button(g, [address, device.name].filter(Boolean).join(' '), () => onDevice(d.project, device.id));
    return { ...d, g, fill, mark, wire: null };
  }

  function build(projects, byId) {
    const { center: c, ai } = layout;
    const defs = svg('defs', {}, svg('radialGradient', { id: 'mcp-core' }, svg('stop', { offset: 0, class: 'mcp-core-in' }), svg('stop', { offset: 0.62, class: 'mcp-core-mid' }), svg('stop', { offset: 1, class: 'mcp-core-out' })));
    const wires = svg('g', { class: 'mcp-wires' });
    const wire = (d, project) => { const p = svg('path', { class: 'mcp-wire', d, 'data-project': project }); wires.append(p); return p; };
    const aiWire = wire(ai.path);
    const several = new Set(layout.hubs.map((h) => h.project)).size > 1;
    const hubs = layout.hubs.map((h) => {
      const label = several ? `${lineName(h.line)}, ${projectName(byId.get(h.project))}` : lineName(h.line);
      return { ...h, wire: wire(h.path, h.project), g: svg('g', { class: 'mcp-hub', 'data-project': h.project }, svg('circle', { cx: h.x, cy: h.y, r: 5 }), svg('text', { x: h.x, y: h.y - 12, 'text-anchor': 'middle', text: fit(label, layout.mode === 'row' ? 150 : 132, '11px "Segoe UI", Selawik, sans-serif') }, svg('title', { text: label }))) };
    });
    for (const r of layout.rails) wire(r.path, r.project);
    const tiles = layout.tiles.map(tileNode);
    for (const x of tiles) x.wire = wire(x.branch, x.project);
    const pills = layout.pills.map((p) => {
      const project = byId.get(p.project);
      const name = projectName(project);
      const g = svg('g', { class: `mcp-pill${project.locked ? ' is-closed' : ''}`, 'data-project': p.project }, svg('rect', { class: 'mcp-box', x: p.x, y: p.y, width: p.w, height: p.h, rx: p.h / 2 }),
        svg('text', { class: 'mcp-glyph', x: p.x + 30, y: p.y + p.h / 2 + 8, text: glyph(project.locked ? 'lock-outline' : 'home-city-outline') }), svg('text', { x: p.x + 50, y: p.y + p.h / 2 + 5, text: fit(name, p.w - 66, '13px "Segoe UI", Selawik, sans-serif') }));
      button(g, name, () => onProject(p.project));
      return { ...p, g, wire: wire(p.path, p.project) };
    });
    const comets = svg('g', { class: 'mcp-comets' });
    const aiName = svg('text', { x: ai.x, y: ai.y + ai.r + 22, 'text-anchor': 'middle' });
    const aiNode = svg('g', { class: 'mcp-ai' }, svg('circle', { class: 'mcp-box', cx: ai.x, cy: ai.y, r: ai.r }), svg('text', { class: 'mcp-glyph is-large', x: ai.x, y: ai.y + 11, text: glyph('robot-outline') }), aiName);
    const aura = svg('circle', { class: 'mcp-aura', cx: c.x, cy: c.y, r: c.r * 2.2, fill: 'url(#mcp-core)' });
    const inner = svg('circle', { class: 'mcp-inner', cx: c.x, cy: c.y, r: c.r - 10 });
    const wreath = svg('circle', { class: 'mcp-wreath', cx: c.x, cy: c.y, r: c.r + 13 });
    const ring = svg('circle', { class: 'mcp-ring', cx: c.x, cy: c.y, r: c.r });
    const k = c.r / 92;
    const icon = svg('text', { class: 'mcp-glyph mcp-center-icon', x: c.x, y: c.y - 28 * k });
    const big = svg('text', { class: 'mcp-center-big', x: c.x, y: c.y + 13 * k });
    const small = svg('text', { class: 'mcp-center-small', x: c.x, y: c.y + 36 * k });
    const step = svg('text', { class: 'mcp-center-step', x: c.x, y: c.y + 54 * k });
    // Im schmalen Fenster ist der Kreis kleiner, die Schrift geht mit
    for (const [node, size] of [[icon, 30], [small, 13], [step, 11]]) node.style.fontSize = `${Math.max(10, Math.round(size * k))}px`;
    root.replaceChildren(defs, aura, wires, comets, ...hubs.map((h) => h.g), ...tiles.map((x) => x.g), ...pills.map((p) => p.g), aiNode, inner, wreath, svg('circle', { class: 'mcp-track', cx: c.x, cy: c.y, r: c.r }), ring, icon, big, small, step);
    root.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    root.setAttribute('width', layout.width);
    root.setAttribute('height', layout.height);
    return { aiWire, aiNode, aiName, hubs, tiles, pills, comets, aura, wreath, ring, icon, big, small, step, flows: [], flowKey: '' };
  }

  function flow(paths) {
    const key = paths.map((p) => `${p.path}|${p.back}`).join('#');
    if (key === parts.flowKey) return;
    parts.flowKey = key;
    parts.comets.replaceChildren();
    parts.flows = paths.map(({ path, back }) => {
      const pairs = Array.from({ length: COMETS }, () => ['mcp-comet is-soft', 'mcp-comet'].map((cls) => { const p = svg('path', { class: cls, d: path }); parts.comets.append(p); return p; }));
      return { back, pairs, length: pairs[0][0].getTotalLength() };
    });
  }

  const focusOn = (selector) => root.querySelector(selector)?.focus({ preventScroll: true });
  let turn = 0;
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  function setRing(part, angle = 0) {
    turn = angle;
    const { x, y, r } = layout.center;
    parts.ring.setAttribute('stroke-dasharray', `${TAU * r * part} ${TAU * r}`);
    parts.ring.setAttribute('transform', `rotate(${angle - 90} ${x} ${y})`);
    parts.ring.classList.toggle('is-empty', part <= 0);
  }

  function paint() {
    const { now, program } = scene;
    const e = now?.entry ?? null;
    const tone = toneOf(e);
    const running = now?.running === true;
    const part = e ? fractionOf(e) : null;
    root.parentElement?.setAttribute('data-mcp-tone', tone);
    root.classList.toggle('is-running', running);
    const bad = !!e && isRefusal(e);
    const onDeviceNow = !!e?.device && (e.kind === 'busRead' || e.kind === 'write');

    const tile = e?.device ? parts.tiles.find((x) => x.project === e.project && x.device.id === e.device.id) : null;
    // Ein Scan gilt einer Linie, ein Telegramm geht über den ganzen Bus. Mehrere Geräte nacheinander zeigen sich je Gerät, nicht als alle Linien.
    const reach = e && !e.device && !bad && !isMany(e) && (e.kind === 'busRead' || e.kind === 'write') ? parts.hubs.filter((h) => h.project === e.project && (e.target?.line ? h.line === e.target.line : h.line !== null)) : [];
    for (const x of parts.tiles) {
      const on = x === tile || (!!e?.target?.line && reach.some((h) => x.path.startsWith(h.path)));
      x.g.classList.toggle('is-on', on);
      x.wire.classList.toggle('is-on', on && (onDeviceNow || reach.length > 0));
      x.fill.setAttribute('width', x === tile && part !== null ? Math.round(x.w * part) : 0);
      const verdict = on && running ? null : scene.verdicts.get(`${x.project}|${x.device.id}`) ?? null;
      x.g.dataset.verdict = verdict ?? '';
      setText(x.mark, verdict ? glyph(verdict === 'same' ? 'check-circle' : 'not-equal-variant') : '');
    }
    for (const h of parts.hubs) h.wire.classList.toggle('is-on', reach.includes(h) || !!tile && onDeviceNow && h.project === tile.project && tile.path.startsWith(h.path));
    for (const p of parts.pills) { const on = !!e && e.project === p.project; p.g.classList.toggle('is-on', on); p.wire.classList.toggle('is-on', on && !onDeviceNow && !reach.length && !bad); }

    // Lesen bringt etwas zurück, Ändern und Schreiben bringt etwas hin
    const back = e?.kind === 'read' || e?.kind === 'busRead';
    const pill = e ? parts.pills.find((p) => p.project === e.project) : null;
    const targets = tile && onDeviceNow ? [tile.path] : reach.length ? reach.slice(0, MAX_LINES).map((h) => h.path) : pill ? [pill.path] : [];
    const talks = !!e && (!running || Date.now() - e.start < ASK_MS);
    parts.aiNode.classList.toggle('is-on', talks);
    parts.aiWire.classList.toggle('is-on', talks);
    setText(parts.aiName, fit(e?.program || program || t('KI-Programm'), 132, '13px "Segoe UI", Selawik, sans-serif'));
    const moving = !!e && !scene.still;
    flow(!moving ? [] : [...(talks ? [{ path: layout.ai.path, back: !running }] : []), ...(bad ? [] : targets.map((path) => ({ path, back })))]);

    if (!e) {
      setRing(0);
      setText(parts.icon, glyph('sleep'));
      setText(parts.big, t('Bereit'));
      setText(parts.small, t('wartet auf Aufträge'));
      setText(parts.step, '');
    } else {
      if (!running) setRing(1); else if (part !== null) setRing(part); else setRing(0.22, scene.still ? 0 : turn);
      setText(parts.icon, glyph(iconOf(e)));
      setText(parts.big, running ? (part !== null ? percentText(part) : t('Läuft')) : endText(e));
      setText(parts.small, running ? phaseText(e) : doneText(e));
      setText(parts.step, running ? stepText(e) : '');
    }
    parts.big.style.fontSize = `${Math.round((part === null ? 25 : 35) * layout.center.r / 92)}px`;
  }

  function tick(ms) {
    frame = null;
    if (!scene?.now || scene.still || !root.isConnected || !ticking()) return;
    const s = ms / 1000;
    const e = scene.now.entry;
    const { x, y, r } = layout.center;
    const fast = e.kind === 'write';
    for (const f of parts.flows) f.pairs.forEach((pair, j) => {
      let q = (s * (fast ? 0.85 : 0.55) + j / COMETS) % 1;
      const glow = Math.sin(q * Math.PI) * (scene.now.running ? 1 : Math.max(0, 1 - scene.age() / 1800));
      if (f.back) q = 1 - q;
      const long = Math.min(90, f.length * 0.35);
      pair.forEach((p, sharp) => {
        const len = sharp ? long * 0.35 : long;
        p.setAttribute('stroke-dasharray', `${len} ${f.length * 2}`);
        p.setAttribute('stroke-dashoffset', -(q * (f.length + len) - len));
        p.setAttribute('opacity', (glow * (sharp ? 1 : 0.45)).toFixed(3));
      });
    });
    if (scene.now.running) {
      parts.wreath.setAttribute('transform', `rotate(${(s * (fast ? 38 : 14)) % 360} ${x} ${y})`);
      if (fractionOf(e) === null) setRing(0.22, (s * 150) % 360);
    }
    parts.aura.setAttribute('r', (r * 2.2 + Math.sin(s * 2.4) * 13).toFixed(1));
    frame = requestAnimationFrame(tick);
  }

  return {
    node: root,
    get tickerLines() { return layout?.tickerLines ?? 0; },
    // `still`: keine Bewegung, weil das System sie abgeschaltet hat
    show({ width, height, projects, state, now, program, still }) {
      const next = JSON.stringify([width, height, projects.map((p) => [p.id, p.name, p.locked, p.devices])]);
      if (next !== sign || !parts) {
        sign = next;
        layout = layoutStage({ width, height, projects });
        const held = root.contains(document.activeElement) ? document.activeElement.dataset : null;
        parts = build(projects, new Map(projects.map((p) => [p.id, p])));
        if (held) focusOn(held.device ? `[data-device="${CSS.escape(held.device)}"]` : `.mcp-pill[data-project="${CSS.escape(held.project ?? '')}"]`);
      }
      const verdicts = new Map(layout.tiles.map((x) => [`${x.project}|${x.device.id}`, verdictOf(state, x.project, x.device.id)]).filter(([, v]) => v));
      const at = performance.now() - (now?.since ?? 0);
      scene = { now, program, still, verdicts, age: () => performance.now() - at };
      paint();
      if (now && !still && frame === null) frame = requestAnimationFrame(tick);
    },
    focusDevice: (id) => focusOn(`[data-device="${CSS.escape(id)}"]`),
    stop() { if (frame !== null) cancelAnimationFrame(frame); frame = null; },
  };
}
