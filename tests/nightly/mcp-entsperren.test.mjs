// Nach der Selbstsperre und dem Entsperren gilt das Projekt sofort wieder als geöffnet, und der MCP-Tab erfährt es. Ohne Fenster und ohne Bus.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as warte } from 'node:timers/promises';
import { createEditSession } from '../../src/shared/ui/edit-session.js';
import { ApiError } from '../../src/shared/platform/api-client.js';
import { ORPHAN_MS } from '../../src/editor/server/store/projects/edit-lock.js';
import { PASSWORT, starteAnlage } from './claude-anlage.mjs';

let x; let sitzung;
const meldungen = [];
const ruf = async (pfad, body = {}) => {
  const r = await fetch(`http://127.0.0.1:${x.port}/editor/api/projects/${x.prj}/edit-session${pfad}`, { method: 'POST', headers: { Authorization: `Bearer ${PASSWORT}`, 'X-OpenKNX-Window': 'fenster-1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new ApiError(r.status, data.error, data);
  return data;
};
const stand = async () => (await (await fetch(`http://127.0.0.1:${x.port}/editor/api/claude-live`, { headers: { Authorization: `Bearer ${PASSWORT}` } })).json()).projects[0];
// Der Herzschlag dazwischen steht für eine lange Sperre: Er darf das gesperrte Projekt nicht wieder als geöffnet anmelden
const sperrenUndEntsperren = async () => { x.projects.lockProject(x.prj); await sitzung.beat(); x.projects.unlockProject(x.prj, { password: 'geheim123' }); };
const ruhe = async () => { await warte(150); meldungen.length = 0; };

before(async () => {
  x = await starteAnlage({ fenster: false });
  await x.projects.setPassword(x.prj, { newPassword: 'geheim123' });
  const senden = x.L.events.send;
  x.L.events.send = function (art, daten) { if (art === 'mcp') meldungen.push(structuredClone(daten)); return senden.call(this, art, daten); };
  // Der Zeitgeber läuft nie: Der Herzschlag alle 20 Sekunden darf nicht nötig sein
  sitzung = createEditSession({ api: { projects: { editSession: { acquire: (_, o) => ruf('', o), heartbeat: () => ruf('/heartbeat'), release: () => ruf('/release') } } }, choose: async () => null, doc: null, win: null, setTimer: () => 1, clearTimer: () => {} });
  assert.equal(await sitzung.open(x.prj), 'holder');
});
after(async () => { sitzung?.destroy(); await x?.ende(); });

test('Nach dem Entsperren meldet sich das Fenster gleich wieder an, und der Tab holt den Stand neu', async () => {
  assert.deepEqual([(await stand()).open, (await stand()).devices.length], [true, 1]);
  await sperrenUndEntsperren();
  assert.equal((await stand()).open, false);
  await ruhe();
  await sitzung.renew(x.prj);
  assert.deepEqual([(await stand()).open, (await stand()).devices.length], [true, 1]);
  await warte(150);
  assert.equal(meldungen.some((m) => m.stale), true);
});

test('Der gewöhnliche Herzschlag meldet nichts, nach langer Pause schon', async () => {
  await ruhe();
  await sitzung.beat();
  await warte(150);
  assert.equal(meldungen.length, 0);
  // Der Mac hat geschlafen: Die Anmeldung gibt es noch, sie gilt aber als verwaist
  const echt = Date.now;
  Date.now = () => echt() + ORPHAN_MS + 1000;
  try { assert.equal((await stand()).open, false); await ruf('/heartbeat'); } finally { Date.now = echt; }
  await warte(150);
  assert.equal(meldungen.some((m) => m.stale), true);
});

test('Ein Fenster, das nur liest oder das Projekt nicht kennt, meldet sich nicht an', async () => {
  sitzung.lost(x.prj);
  await sperrenUndEntsperren();
  await sitzung.renew(x.prj);
  await sitzung.renew('unbekannt');
  assert.equal((await stand()).open, false);
});
