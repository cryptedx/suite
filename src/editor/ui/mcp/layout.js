// Anordnung des Leitstands in Pixeln: links das KI-Programm, in der Mitte der Kreis, rechts die Geräte nach Linien. Ohne DOM.
import { NO_ADDRESS } from '../../../shared/core/device-label.js';

const MIN_WIDTH = 720;
const EDGE = 18;
const PILL = { w: 182, h: 46, gap: 14 };
// Von großzügig bis dicht. Passt auch die dichteste nicht, wird die Fläche höher als das Fenster.
const DENSITIES = [
  { mode: 'row', tile: [240, 310], h: 34, pitch: [38, 47], gap: 22, share: 0.29, cols: () => 1 },
  { mode: 'tile', tile: [148, 220], h: 30, pitch: [40, 44], gap: 16, share: 0.44, cols: (w) => Math.max(2, Math.floor((w + 8) / 156)) },
  { mode: 'tile', tile: [140, 200], h: 23, pitch: [29, 34], gap: 14, share: 0.46, cols: (w) => Math.max(2, Math.floor((w + 8) / 148)) },
  { mode: 'mini', tile: [54, 74], h: 22, pitch: [31, 34], gap: 14, share: 0.42, cols: (w) => Math.max(3, Math.floor((w + 8) / 62)) },
];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const lineOf = (address) => (address && !address.startsWith(NO_ADDRESS.slice(0, 1)) ? address.split('.').slice(0, 2).join('.') : null);
function groupDevices(projects) {
  const groups = [];
  for (const p of projects) {
    const lines = new Map();
    for (const d of p.devices ?? []) { const line = lineOf(d.address); if (!lines.has(line)) lines.set(line, []); lines.get(line).push(d); }
    for (const [line, devices] of lines) groups.push({ project: p.id, line, devices });
  }
  return groups;
}

export function layoutStage({ width, height, projects }) {
  const W = Math.max(MIN_WIDTH, Math.round(width));
  const seen = Math.max(380, Math.round(height));
  const groups = groupDevices(projects);
  const R = Math.round(clamp(Math.min(W * 0.085, seen * 0.17), 56, 92));

  let devices = null;
  if (groups.length) {
    for (const [i, d] of DENSITIES.entries()) {
      const region = Math.round(clamp(W * d.share, d.tile[0], d.mode === 'row' ? d.tile[1] : 620));
      const cols = d.cols(region);
      const gapX = 8;
      const w = Math.min(d.tile[1], Math.floor((region - (cols - 1) * gapX) / cols));
      const rows = groups.reduce((n, g) => n + Math.ceil(g.devices.length / cols), 0);
      const gaps = (groups.length - 1) * d.gap;
      const room = seen - 2 * EDGE - gaps;
      if (rows * d.pitch[0] > room && i < DENSITIES.length - 1) continue;
      const pitch = clamp(room / rows, d.pitch[0], d.pitch[1]);
      devices = { ...d, cols, w, gapX, pitch, x: W - EDGE - (cols * w + (cols - 1) * gapX), total: rows * pitch + gaps };
      break;
    }
  }
  const H = Math.max(seen, devices ? Math.ceil(devices.total + 2 * EDGE) : 0);
  const hubX = devices ? devices.x - (devices.mode === 'row' ? 104 : 72) : W;
  const cx = Math.round(devices ? (132 + hubX - 18) / 2 : W / 2);
  const cy = Math.round(seen * 0.46);
  const ai = { x: devices ? 74 : Math.max(74, cx - R - 210), y: cy, r: 40 };

  const hubs = [];
  const tiles = [];
  const rails = [];
  if (devices) {
    const { cols, w, h, gapX, pitch, x: x0, gap, total, mode } = devices;
    let y = Math.max(EDGE, (H - total) / 2);
    for (const g of groups) {
      const rows = Math.ceil(g.devices.length / cols);
      const hub = { x: hubX, y: Math.round(y + (rows * pitch) / 2), project: g.project, line: g.line };
      const trunk = `M${cx + R} ${cy}C${cx + R + 44} ${cy} ${hubX - 56} ${hub.y} ${hubX} ${hub.y}`;
      hubs.push({ ...hub, path: trunk });
      for (let r = 0; r < rows; r++) {
        const top = Math.round(y + r * pitch + (pitch - h) / 2);
        const row = g.devices.slice(r * cols, (r + 1) * cols);
        const rail = mode === 'row' ? null : top + h + 4;
        const bend = (to, ty) => `C${hubX + (to - hubX) * 0.55} ${hub.y} ${hubX + (to - hubX) * 0.45} ${ty} ${to} ${ty}`;
        if (rail !== null) rails.push({ project: g.project, path: `M${hubX} ${hub.y}${bend(x0 - 6, rail)}H${Math.round(x0 + (row.length - 1) * (w + gapX) + w / 2)}` });
        row.forEach((d, c) => {
          const x = Math.round(x0 + c * (w + gapX));
          const mid = Math.round(x + w / 2);
          tiles.push({ project: g.project, device: d, x, y: top, w, h, mode,
            branch: rail === null ? `M${hubX} ${hub.y}${bend(x, top + h / 2)}` : `M${mid} ${rail}V${top + h}`,
            path: trunk + (rail === null ? bend(x, top + h / 2) : `${bend(x0 - 6, rail)}H${mid}V${top + h}`) });
        });
      }
      y += rows * pitch + gap;
    }
  }

  // Die Projekte unter dem Kreis, mehrere Reihen, wenn eine nicht reicht
  const left = 14;
  const right = devices ? hubX - 26 : W - 14;
  const perRow = Math.max(1, Math.floor((right - left + PILL.gap) / (PILL.w + PILL.gap)));
  const pills = projects.map((p, i) => {
    const row = Math.floor(i / perRow);
    const inRow = Math.min(perRow, projects.length - row * perRow);
    const wide = inRow * PILL.w + (inRow - 1) * PILL.gap;
    const x0 = clamp(cx - wide / 2, left, Math.max(left, right - wide));
    const x = Math.round(x0 + (i % perRow) * (PILL.w + PILL.gap));
    const y = Math.round(Math.min(cy + R + 74, seen - 62) + row * (PILL.h + 10));
    const mid = x + PILL.w / 2;
    const from = cx + clamp((mid - cx) * 0.25, -R * 0.5, R * 0.5);
    const fy = cy + Math.sqrt(R * R - (from - cx) ** 2);
    return { project: p.id, x, y, w: PILL.w, h: PILL.h, path: `M${Math.round(from)} ${Math.round(fy)}C${Math.round(from)} ${Math.round(fy + 40)} ${mid} ${y - 44} ${mid} ${y}` };
  });
  const bottom = pills.length ? Math.max(...pills.map((p) => p.y + p.h)) + EDGE : 0;
  return { width: W, height: Math.max(H, bottom), mode: devices?.mode ?? null, center: { x: cx, y: cy, r: R }, ai: { ...ai, path: `M${ai.x + ai.r} ${cy}H${cx - R}` }, hubs, rails, tiles, pills, tickerLines: clamp(Math.floor((cy - R - 34) / 21), 0, 6) };
}
