// Die Laufschrift: Zeilen aus dem, was wirklich hereinkam, Neues oben. Sie steht nur im Bild, das Protokoll sagt dasselbe für Vorleseprogramme.
import { el } from '../../../shared/ui/dom.js';
import { isMany, toneOf } from './state.js';
import { clock, phaseText, rowLabel, stepText, titleOf } from './texts.js';

const STEP_MS = 110;
const MAX_NAMES = 14;

// Was ein Eintrag Neues erzählt, seit er das letzte Mal kam
export function tickerLines({ old, entry }) {
  if (entry.hidden) return [];
  const tone = toneOf(entry);
  if (entry.state === 'running') {
    if (!old || old.state !== 'running') return [{ tone, text: titleOf(entry) }];
    const text = stepText(entry);
    if (entry.progress && old.progress?.phase !== entry.progress.phase) return [{ tone, text: phaseText(entry) }];
    return text && text !== stepText(old) ? [{ tone, text: `› ${text}` }] : [];
  }
  if (old?.state === entry.state) return [];
  const names = (entry.result?.rows ?? []).slice(0, MAX_NAMES).map((r) => ({ tone, text: `${entry.kind === 'change' || r.field === 'finished' ? '→' : isMany(entry) ? '·' : entry.action === 'werteLesen' ? '‹' : '≠'} ${rowLabel(r)}` }));
  return [...names, { tone, text: `${clock(entry.end ?? entry.start)}  ${titleOf(entry)}` }];
}

export function createTicker() {
  const node = el('div', 'mcp-ticker', { 'aria-hidden': 'true' });
  let queue = [];
  let room = 5;
  let timer = null;
  function next() {
    timer = null;
    const line = queue.shift();
    if (!line) return;
    node.prepend(el('div', '', { 'data-mcp-tone': line.tone, text: line.text }));
    trim();
    if (queue.length) timer = setTimeout(next, STEP_MS);
  }
  const trim = () => { while (node.childElementCount > room) node.lastChild.remove(); };
  return {
    node,
    push(lines, still) {
      queue = [...queue, ...lines].slice(-30);
      if (still) { while (queue.length) { clearTimeout(timer); next(); } } else if (queue.length && timer === null) next();
    },
    room(n) { room = n; node.hidden = n < 1; trim(); },
    clear() { queue = []; clearTimeout(timer); timer = null; node.replaceChildren(); },
  };
}
