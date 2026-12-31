// Den Schutz der Anlage aus dem Fenster schalten. Eine Adresse im Server gibt es dafür mit Absicht nicht: Die App hängt ihr Zugangswort an
// alle Anfragen ihrer Fenster, und ein KI-Programm oder jemand im Netzwerk soll nie schalten können (src/editor/server/guard/index.js).
import { ID_RE } from '../../editor/server/store/projects/base.js';
import { GUARD_CHANNEL } from '../../shared/desktop-kit/guard-bridge.mjs';
import { fromEditor } from './touch-id.mjs';

const no = (reason) => ({ ok: false, reason });

export function attachGuard({ ipcMain, touchId, guard, editor, origin, log }) {
  const isEditor = fromEditor(origin);
  const cancel = (prj) => { touchId?.cancel(prj); guard.cancel(prj); };
  const actions = new Map([
    ['on', (prj) => guard.set(prj, 'on')],
    ['off', async (prj, lang) => {
      const can = guard.check(prj, 'off');
      if (!can.ok) return can;
      const { state } = touchId ? await touchId.confirm(prj, { lang }) : {};
      if (state !== 'ok') return no({ cancelled: 'cancelled', busy: 'fingerBusy' }[state] ?? 'noFinger');
      return guard.set(prj, 'off'); // prüft alles noch einmal: Der Finger kann eine Minute gedauert haben
    }],
    ['cancel', cancel],
  ]);
  ipcMain.handle(GUARD_CHANNEL, async (e, action, prj, lang) => {
    if (e.sender !== editor() || !isEditor(e) || !actions.has(action) || typeof prj !== 'string' || !ID_RE.test(prj)) throw new Error('Schutz: nicht erlaubt');
    const stop = () => cancel(prj);
    e.sender.once('destroyed', stop);
    try { return await actions.get(action)(prj, lang); } catch (err) {
      log(`Schutz: ${action} gescheitert (${err?.code ?? err?.name ?? 'unbekannt'})`); // nie die Meldung selbst, sie könnte Werte nennen
      return no('connection');
    } finally { e.sender.off('destroyed', stop); }
  });
}
