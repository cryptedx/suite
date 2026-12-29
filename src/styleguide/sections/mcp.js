// Der MCP-Tab der Nightly mit erfundenen Projekten und Geräten
import { createLiveState, toneOf } from '../../editor/ui/mcp/state.js';
import { createGlyphs } from '../../editor/ui/mcp/device-glyph.js';
import { createStage } from '../../editor/ui/mcp/stage.js';
import { createFocus } from '../../editor/ui/mcp/focus.js';
import { createLog } from '../../editor/ui/mcp/log.js';
import { el } from '../../shared/ui/dom.js';
import { sample, frame, row } from './helfer.js';

const NAMES = ['Schaltaktor Keller', 'Dimmaktor Wohnen', 'Jalousieaktor Süd', 'Taster Flur', 'Präsenz Küche', 'Wetterstation', 'Heizungsaktor', 'Logikmodul', 'Binäreingang', 'Taster Schlafen', 'Dimmaktor Bad', 'Schaltaktor Garten'];
const devices = (count, lines) => Array.from({ length: count }, (_, i) => ({ id: `d${i}`, name: count > NAMES.length ? `${NAMES[i % NAMES.length]} ${i + 1}` : NAMES[i], address: `1.${1 + Math.floor((i * lines) / count)}.${i + 1}` }));
const project = (id, name, list = [], more = {}) => ({ id, name, locked: false, open: true, right: 'aendern', bus: 'programmieren', devices: list, ...more });
const START = new Date(2026, 0, 15, 14, 30).getTime();
const ROWS = [{ label: 'Fahrzeit Kanal A', page: 'Kanal A', field: 'value', before: '45 s', after: '60 s' }, { label: 'Zugangscode', page: 'Allgemein', field: 'value', locked: true }];
const CELLS = Array.from({ length: 640 }, (_, i) => (i === 90 || i === 402 ? 'd' : i % 97 === 5 ? 'u' : 's')).join('');
const entry = (id, more) => ({ id, rev: 1, kind: 'read', action: 'geraete', project: 'a', device: null, program: 'KI-Programm', start: START + id * 4000, end: START + id * 4000 + 900, state: 'done', code: null, progress: null, result: null, hidden: false, ...more });
const running = (more) => ({ state: 'running', end: null, ...more });

function stateOf(projects, entries) {
  const state = createLiveState();
  state.load({ on: true, seq: 1, projects, entries: entries.filter((e) => e.state === 'running') });
  state.merge({ seq: 2, entries: entries.filter((e) => e.state !== 'running') });
  return state;
}

export const SECTIONS_MCP = [
  { name: 'mcp', bereich: 'ansichten', doku: 'ansichten/mcp.md', title: 'MCP-Tab (nur Editor)', css: 'src/shared/design/components/mcp.css', api: 'stage.js: createStage({ onDevice, onProject, glyph }) → { node, show({ width, height, projects, state, now, program, still }), stop() } · focus.js: createFocus({ onBack, ticking }) → { node, show({ state, project, device, still }), redraw(), stop() } · log.js: createLog({ onDevice }) → { node, show({ state, project }) }',
    intro: 'Zeigt live, was KI-Programme über den MCP-Server tun. Eine Farbe je Art: blau lesen, grün im Projekt ändern, orange ins Gerät schreiben, rot abgelehnt. Eine Prozentzahl steht nur da, wenn der Fortschritt gemessen ist, sonst läuft der Ring ohne Zahl. Die Muster stehen still, in der App wandern Lichtimpulse über die Leitungen.',
    build(body) {
      const glyph = createGlyphs();
      const house = project('a', 'Musterhaus', devices(12, 2));
      const shed = project('b', 'Werkstatt');
      const stageShot = (projects, e, { width = 1080, height = 680 } = {}) => {
        const stage = createStage({ onDevice: () => {}, onProject: () => {}, glyph });
        const host = el('section', 'mcp-stage', {}, el('div', 'mcp-stage-scroll', {}, stage.node));
        const state = stateOf(projects, e ? [e] : []);
        stage.show({ width, height, projects, state, now: e ? { entry: e, running: e.state === 'running', since: 0 } : null, still: true, program: 'KI-Programm' });
        return frame('sg-fixed sg-flex', `width:${width}px;height:${height}px`, host);
      };
      const at = (i, list = house.devices) => list[i];
      const big = project('a', 'Musterhaus', devices(80, 5));
      const read = entry(9, running({ kind: 'busRead', action: 'parameterVergleichen', device: at(2), progress: { phase: 'read', done: 830, total: 1000 } }));

      const past = [entry(1), entry(2, { action: 'parameter', device: at(2), result: { count: 24 } }), entry(3, { kind: 'change', action: 'parameterSetzen', device: at(2), result: { count: 2, rows: ROWS } }),
        entry(4, { kind: 'busRead', action: 'parameterVergleichen', device: at(2), result: { equal: false, compared: 640, differ: 2, unread: 7, rows: ROWS, more: 0, cells: CELLS } }), entry(5, { state: 'refused', code: 'nurLesen', kind: 'change', action: 'parameterSetzen', project: 'b' })];
      const write = entry(6, running({ kind: 'write', action: 'programmierenStarten', device: at(2), basis: 4, progress: { phase: 'write', step: 12, steps: 36 } }));
      const state = stateOf([house, shed], [...past, write]);
      const focus = createFocus({ onBack: () => {}, ticking: () => false });
      focus.show({ state, project: 'a', device: 'd2', still: true });
      const log = createLog({ onDevice: () => {} });
      log.show({ state, project: null });
      const focusBox = frame('sg-fixed sg-flex', 'width:1080px;height:620px', el('div', 'mcp', { 'data-mcp-tone': toneOf(write) }, el('div', 'mcp-body', {}, focus.node, log.node)));
      new ResizeObserver(() => focus.redraw()).observe(focusBox);
      body.append(
        row(sample('Leitstand: liest ein Gerät, der Fortschritt ist gemessen', stageShot([house, shed], read))),
        row(sample('Schreiben ohne gemessenen Anteil: der Ring läuft, darunter der echte Schritt', stageShot([house, shed], { ...write, device: at(7) }))),
        row(sample('Abgelehnt', stageShot([house, shed], past[4])), sample('Bereit, ein Projekt ist gesperrt', stageShot([{ ...shed, id: 'c', name: null, locked: true, devices: [] }], null, { width: 760, height: 460 }))),
        row(sample('80 Geräte auf fünf Linien, große Fläche: mit Namen', stageShot([big], { ...read, device: at(40, big.devices) }, { width: 1380, height: 900 }))),
        row(sample('80 Geräte, kleine Fläche: nur Adressen, der Name steht im Tooltip und in der Kopfzeile', stageShot([big], { ...read, device: at(40, big.devices) }, { width: 1000, height: 680 }))),
        row(sample('Gerät im Fokus und Protokoll: Stufen, Raster der verglichenen Werte, vorher und nachher; gesperrte Felder ohne Wert', focusBox)),
      );
    } },
];
