// Schalter und Rechte für den MCP-Server, bedient aus den Einstellungen. Nur mit der Anmeldung der App erreichbar, nicht mit dessen Schlüssel.
import express from 'express';
import { handle } from './kit.js';
import { ID_RE, StoreError } from '../store/projects.js';
import { BUS_EXTRAS, BUS_RIGHTS, RIGHTS } from '../claude/access.js';
import { N_ } from '../../../shared/core/i18n.js';

export function claudeAccessRoutes(app, { projects, access, claudeKey, lastUse = () => null, onChange = () => {} }) {
  const json = express.json({ limit: '4kb', type: 'application/json' });
  // Nicht lesbar ist nicht „aus“
  const isOn = async () => { try { return !!(await claudeKey.read()); } catch { throw new StoreError(503, N_('Der Schlüsselbund lässt sich gerade nicht lesen. Ob der Zugang an ist, ist nicht feststellbar.')); } };
  const list = () => {
    access.check();
    const all = projects.listProjects();
    const rights = access.rights(all.map((x) => x.id));
    return all.map(({ id, name }) => ({ id, name, ...rights.get(id) }));
  };
  const state = async () => (claudeKey ? { available: true, on: await isOn(), projects: list(), last: lastUse(), start: claudeKey.start?.() ?? null } : { available: false, on: false, projects: [] });
  const send = async (res) => { const body = await state(); res.set('Cache-Control', 'no-store').json(body); };
  const needed = () => { if (!claudeKey) throw new StoreError(404, N_('Den MCP-Server gibt es nur in der App auf dem Mac.')); };

  // Nacheinander, damit ein Doppelklick keinen zweiten Schlüssel anlegt
  let queue = Promise.resolve();
  const switchTo = (on) => {
    const run = queue.then(async () => {
      if ((await isOn()) === on) return;
      access.toggled();
      const done = on ? await claudeKey.create().then(() => true, () => false) : await claudeKey.remove().catch(() => false);
      if (!done) throw new StoreError(503, on ? N_('Der Schlüsselbund hat den Zugang nicht angenommen.') : N_('Der Zugang ließ sich nicht ausschalten: Der Schlüsselbund hat den Eintrag nicht gelöscht.'));
    });
    queue = run.catch(() => {});
    return run;
  };

  app.get('/api/claude-access', handle((req, res) => send(res)));
  app.put('/api/claude-access', json, handle(async (req, res) => {
    needed();
    if (typeof req.body?.on !== 'boolean') throw new StoreError(400, N_('Ungültige Angabe.'));
    await switchTo(req.body.on);
    onChange();
    await send(res);
  }));
  // Nicht „:prj“: Daran hängen die Projektsperren der App, und ein gesperrtes Projekt soll sich ihm auch entziehen lassen
  app.put('/api/claude-access/:id', json, handle(async (req, res) => {
    needed();
    const { id } = req.params;
    if (!ID_RE.test(id) || !projects.exists(id)) throw new StoreError(404, N_('Das Projekt gibt es nicht.'));
    const { right, bus, extra } = req.body ?? {};
    if (extra !== undefined && (!BUS_EXTRAS.includes(extra?.name) || typeof extra.on !== 'boolean' || right !== undefined || bus !== undefined)) throw new StoreError(400, N_('Ungültige Angabe.'));
    access.check();
    if (extra?.on && access.bus(id) === 'aus') throw new StoreError(409, N_('Dafür muss das Projekt zuerst an den KNX-Bus dürfen.'));
    if ((right === undefined && bus === undefined && extra === undefined) || (right !== undefined && !RIGHTS.includes(right)) || (bus !== undefined && !BUS_RIGHTS.includes(bus))) throw new StoreError(400, N_('Ungültige Angabe.'));
    access.set(id, { right, bus, extra }, projects.listProjects().map((x) => x.id));
    onChange();
    await send(res);
  }));
}
