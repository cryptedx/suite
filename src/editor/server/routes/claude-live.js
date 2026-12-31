// Was der MCP-Tab zeigt: die Mitschrift aus claude/live.js, dazu die Projekte mit ihren Rechten. Nur mit der Anmeldung der App erreichbar, Neues kommt als Ereignis „mcp“.
import { handle } from './kit.js';
import { ID_RE } from '../store/projects.js';
import { onDropMemory } from '../store/projects/derive.js';
import { deviceView } from '../claude/device.js';
import { createLive } from '../claude/live.js';
import { compareDevicesByAddress } from '../../../shared/core/device-label.js';
import { fromNetwork } from '../../../shared/server/access/gateway.js';

export function claudeLiveRoute(app, { projects, access, claudeKey, windowIn }) {
  const devicesOf = (prj) => projects.readProjectShared(prj).devices ?? [];
  const viewOf = (d) => { const { id, adresse, name } = deviceView(d); return { id, address: adresse, name }; };
  const isLocked = (prj) => !projects.exists(prj) || projects.lockState(prj).locked;
  const live = createLive({
    send: (data) => app.locals.events?.send('mcp', data),
    hasProject: (prj) => typeof prj === 'string' && ID_RE.test(prj) && projects.exists(prj),
    isLocked,
    findDevice: (prj, wish) => { const hits = windowIn(prj) ? devicesOf(prj).filter((d) => d.id === wish || d.address === wish) : []; return hits.length === 1 ? viewOf(hits[0]) : null; },
  });
  onDropMemory((prj, reason) => { if (reason === 'lock' || reason === 'delete') live.locked(prj); });

  // Gesperrt heißt: nicht einmal der Name
  function projectView({ id, name }, right) {
    const locked = isLocked(id);
    const open = !locked && !!windowIn(id);
    let devices = [];
    if (open) try { devices = [...devicesOf(id)].sort(compareDevicesByAddress).map(viewOf); } catch { }
    return { id, name: locked ? null : name, locked, open, ...right, devices };
  }
  app.get('/api/claude-live', handle(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!claudeKey || fromNetwork(req.headers)) return res.json({ on: false, entries: [], projects: [] });
    // Nicht lesbar ist nicht „aus“
    const on = await claudeKey.read().then((key) => !!key, () => null);
    if (on === false) return res.json({ on, entries: [], projects: [] });
    const all = projects.listProjects();
    const rights = access.rights(all.map((x) => x.id));
    const now = live.snapshot();
    // Ohne Recht nur, wenn dort etwas abgelehnt wurde
    const seen = new Set(now.entries.map((e) => e.project));
    return res.json({ on, ...now, projects: all.filter((x) => rights.get(x.id).right !== 'aus' || seen.has(x.id)).map((x) => projectView(x, rights.get(x.id))) });
  }));
  return live;
}
