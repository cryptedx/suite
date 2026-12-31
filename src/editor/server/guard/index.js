// Hängt den Schutz (service.js) in den Server ein: Verbindung des Projekts, andere Arbeit am Bus, Route für den Stand.
// Schalten hat mit Absicht keine Route: Die App hängt ihr Zugangswort an alle Anfragen ihrer Fenster. Es geht nur im selben Prozess, über `app.locals.guard`.
import { connectionAvailable } from '../../../shared/core/knxip.js';
import { usbIdOf } from '../../../shared/core/usb-connect.js';
import { handle } from '../routes/kit.js';
import { StoreError } from '../store/projects.js';
import { createGuardService } from './service.js';

// Nur eine Verbindung, die für dieses Projekt feststeht: „Automatisch“ könnte an einer anderen Anlage landen
export const createConnectionOf = ({ monitor, fixedOf }) => (prj) => {
  const st = monitor.state(prj);
  const own = st.projects?.[prj];
  if (usbIdOf(own?.chosen)) monitor.needUsb?.(); // sonst veraltet die Liste der USB-Schnittstellen
  if (!own?.active || own.unreachable || own.active !== (own.chosen ?? fixedOf(prj))) return null;
  return connectionAvailable({ ...st.result, usb: st.usb?.devices ?? [], cloud: own.cloud ?? [] }, own.active) ? own.active : null;
};

export const createGuard = ({ monitor, fixedOf, others, ...rest }) => createGuardService({ ...rest, connectionOf: createConnectionOf({ monitor, fixedOf }), busBusy: () => others().some((o) => o?.busy()) });

export function guardRoutes(app, { guard, exists }) {
  // Nicht „:prj“: Daran hängt die Prüfung der Projektrouten, und die meldet ein gesperrtes Projekt als Fehler
  const known = (req) => { if (!exists(req.params.id)) throw new StoreError(404, 'Projekt nicht gefunden.'); return req.params.id; };
  app.get('/api/guard/:id', handle((req, res) => res.set('Cache-Control', 'no-store').json(guard.view(known(req)))));
  app.post('/api/guard/:id/read', handle(async (req, res) => { const prj = known(req); const result = await guard.read(prj); res.json({ ...guard.view(prj), result }); }));
}
