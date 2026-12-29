// Hat der Claude-Zugang etwas geändert, holt das offene Fenster den neuen Stand, wie nach ⌘Z.
import { valuesOpen } from '../device/state.js';
import { isTyping } from './deferred-redraw.js';

const AGAIN_MS = 300;

export function createProjectChanged({ ctx, sh, P, wait = (ms) => new Promise((r) => { setTimeout(r, ms); }), typingInProps = () => { const el = document.querySelector('#props'); return !!el && isTyping(el); } }) {
  const seen = new Map();
  let turn = Promise.resolve();
  // Neu zeichnen würde eine offene Eingabe verwerfen: erst, wenn sie fertig und gespeichert ist
  const busy = (prj) => !!ctx.hasPending?.((st) => st?.prj === prj) || !!ctx.tabs?.some((x) => x.state?.prj === prj && valuesOpen(x.state)) || typingInProps();
  async function refresh(prj, n) {
    while (P.data.get(prj)?.project && busy(prj)) await wait(AGAIN_MS);
    const d = P.data.get(prj);
    if (!d?.project || seen.get(prj) !== n) return; // eine neuere Meldung holt alles auf einmal
    ctx.projectUndo?.load(prj);
    await sh.afterProjectHistory(prj, { changed: { project: true, devices: d.project.devices.map((v) => ({ id: v.id })) } });
  }
  return ({ prj, n } = {}) => {
    if (!prj || seen.get(prj) === n) return turn;
    seen.set(prj, n);
    turn = turn.then(() => refresh(prj, n)).catch((e) => ctx.setStatus?.(String(e?.message ?? e), e));
    return turn;
  };
}
