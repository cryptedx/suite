// Den Schutz lesen und schalten, mit nachgebautem Bus. Es zählt nur, was das Modul selbst meldet; gesendet wird nie von allein ein zweites Mal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildGroupCemi, CEMI, parseCemi } from '../../src/shared/core/cemi.js';
import { createGuardService } from '../../src/editor/server/guard/service.js';

const IA = 0x1105;
const GA = { on: 1, off: 2, status: 3 };
const PASS = [...Buffer.from('Erfunden-Text!')];
const timing = { readMs: 60, switchMs: 80, conMs: 40 };
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

// `modul` antwortet wie das echte: { an, meldet, antwortet, richtig }
function aufbau({ modul = {}, teile = {}, bus = {} } = {}) {
  const x = {
    modul: { an: true, meldet: true, antwortet: true, richtig: true, src: IA, ...modul }, gesendet: [], ereignisse: [], belegt: false, verbindung: 'tunnel:1', gesperrt: false, offen: 0, abriss: new Set(),
    module: { dev: 'd', name: 'Modul', address: '1.1.5', ia: IA, on: { ga: GA.on }, off: { ga: GA.off }, status: { ga: GA.status }, ...teile }, passwort: PASS, gelesen: 0, ...bus,
  };
  const listeners = new Set();
  x.hoeren = (cemi) => { for (const fn of [...listeners]) fn(cemi); };
  x.status = (an, { src = x.modul.src, service = 'write', ...mehr } = {}) => x.hoeren(buildGroupCemi({ code: CEMI.L_DATA_IND, src, dst: GA.status, service, data: [Number(an)], small: true, ...mehr }));
  const link = {
    ia: 0x11ff, confirms: true, listen: (fn, weg) => { listeners.add(fn); if (weg) x.abriss.add(weg); return () => { listeners.delete(fn); x.abriss.delete(weg); }; },
    send: async (cemi) => {
      const t = parseCemi(cemi);
      x.gesendet.push([Object.keys(GA).find((k) => GA[k] === t.dst), t.service, t.data]);
      if (x.sendefehler) throw Object.assign(new Error('weg'), { code: 'closed' });
      if (x.stumm) return;
      setImmediate(() => {
        x.hoeren(Uint8Array.from([CEMI.L_DATA_CON, ...cemi.subarray(1)]));
        if (t.service === 'read') { if (x.modul.antwortet) x.status(x.modul.an, { service: 'response' }); return; }
        if (t.dst === GA.off) { if (x.modul.richtig) x.modul.an = false; } else x.modul.an = true;
        if (x.modul.meldet) x.status(x.modul.an);
      });
    },
  };
  const eins = { acquire: async ({ signal } = {}) => { if (x.verbindungsfehler) throw Object.assign(new Error('nein'), { code: 'timeout' }); await x.warten; if (signal?.aborted) throw Object.assign(new Error('ab'), { name: 'AbortError' }); x.offen++; return { release: () => { x.offen--; } }; }, status: () => ({ target: { kind: 'tunnel' } }), ownAddress: async () => 0x11ff, link: () => link };
  x.dienst = createGuardService({
    modules: { find: () => { if (x.gesperrt) throw new Error('gesperrt'); return x.module; }, password: () => { x.gelesen++; return x.passwort; }, groups: ({ fresh } = {}) => { x.frisch = fresh; return { text: new Set(), own: new Set() }; } },
    lane: { pick: () => eins }, connectionOf: () => x.verbindung, busBusy: () => x.belegt, multicastOf: () => null, telegramLog: { run: (_, fn) => fn() }, onChange: (prj) => x.ereignisse.push([prj, x.dienst.view(prj).state]), timing: { ...timing, ...bus.timing },
  });
  x.zustand = () => { const { state, reason } = x.dienst.view('p'); return [state, reason]; };
  return x;
}

test('Lesen: an, aus, keine Antwort', async () => {
  for (const [modul, soll] of [[{ an: true }, ['on', null]], [{ an: false }, ['off', null]], [{ antwortet: false }, ['unclear', 'noAnswer']]]) {
    const x = aufbau({ modul });
    assert.deepEqual(x.zustand(), ['unclear', 'notRead'], 'vor dem ersten Lesen');
    await x.dienst.read('p');
    assert.deepEqual(x.zustand(), soll);
    assert.deepEqual(x.gesendet, [['status', 'read', []]]);
    assert.equal(x.offen, 0, 'die Verbindung ist wieder frei');
    assert.equal(x.gelesen, 0, 'dafür braucht es kein Passwort');
  }
});

test('Ausschalten: genau ein Telegramm mit dem Text, dann zählt die Meldung des Moduls', async () => {
  const x = aufbau();
  assert.deepEqual(await x.dienst.set('p', 'off'), { ok: true });
  assert.deepEqual(x.gesendet, [['off', 'write', PASS]]);
  assert.deepEqual(x.zustand(), ['off', null]);
  assert.equal(x.frisch, true, 'die Adresse des Texts ist vor dem Senden neu gelesen, damit er nirgends gespeichert wird');
  assert.deepEqual(await x.dienst.set('p', 'on'), { ok: true });
  assert.deepEqual(x.gesendet[1], ['on', 'write', [1]]);
  assert.deepEqual(x.zustand(), ['on', null]);
  assert.equal(x.ereignisse.at(-1)[1], 'on');
});

test('Meldet das Modul nichts von selbst, wird einmal nachgefragt', async () => {
  const x = aufbau({ modul: { meldet: false } });
  assert.deepEqual(await x.dienst.set('p', 'off'), { ok: true });
  assert.deepEqual(x.gesendet.map((g) => g.slice(0, 2)), [['off', 'write'], ['status', 'read']]);
  assert.deepEqual(x.zustand(), ['off', null]);
});

test('Falsches Passwort: Das Modul bleibt an, die App sagt es und sendet nicht noch einmal', async () => {
  for (const meldet of [true, false]) {
    const x = aufbau({ modul: { richtig: false, meldet } });
    assert.deepEqual(await x.dienst.set('p', 'off'), { ok: false, reason: 'refused' });
    assert.deepEqual(x.zustand(), ['on', 'refused']);
    assert.equal(x.gesendet.filter(([k]) => k === 'off').length, 1);
  }
});

test('Gar keine Antwort: unklar, nie geraten', async () => {
  const x = aufbau({ modul: { meldet: false, antwortet: false } });
  assert.deepEqual(await x.dienst.set('p', 'off'), { ok: false, reason: 'noAnswer' });
  assert.deepEqual(x.zustand(), ['unclear', 'noAnswer']);
});

test('Nur das Modul selbst zählt: fremder Absender, falsche Länge und Lesefragen ändern nichts', async () => {
  const x = aufbau({ modul: { antwortet: false } });
  const lesen = x.dienst.read('p');
  await pause(20);
  x.status(false, { src: 0x1106 });
  x.status(false, { small: false });
  x.hoeren(buildGroupCemi({ code: CEMI.L_DATA_IND, src: IA, dst: GA.status, service: 'read' }));
  x.hoeren(buildGroupCemi({ code: CEMI.L_DATA_IND, src: IA, dst: 9, data: [0], small: true }));
  await lesen;
  assert.deepEqual(x.zustand(), ['unclear', 'noAnswer']);
});

test('Mithören: Schaltet jemand anders, zeigt die App es sofort', async () => {
  const x = aufbau();
  await x.dienst.read('p');
  const t = (an, src = IA) => parseCemi(buildGroupCemi({ code: CEMI.L_DATA_IND, src, dst: GA.status, data: [an], small: true }));
  x.dienst.hear(t(0, 0x1106), 'tunnel:1');
  x.dienst.hear(t(0), 'tunnel:2');
  assert.equal(x.zustand()[0], 'on');
  const vorher = x.ereignisse.length;
  x.dienst.hear(t(0), 'tunnel:1');
  assert.deepEqual(x.zustand(), ['off', null]);
  x.dienst.hear(t(0), 'tunnel:1');
  assert.equal(x.ereignisse.length, vorher + 1, 'nur bei einer Änderung');
});

test('Sendefehler und fehlende Verbindung: unklar mit Grund, ohne zu warten', async () => {
  for (const [bus, grund] of [[{ sendefehler: true }, 'connection'], [{ verbindungsfehler: true }, 'connection'], [{ stumm: true }, 'notSent']]) {
    const x = aufbau({ bus });
    assert.deepEqual(await x.dienst.set('p', 'off'), { ok: false, reason: grund });
    assert.deepEqual(x.zustand(), ['unclear', grund]);
    assert.equal(x.gesendet.length <= 1, true);
    assert.equal(x.offen, 0);
  }
});

test('Was vorher schon nicht geht, sendet nichts und liest kein Passwort', async () => {
  const faelle = [[{ teile: { off: { reason: 'password' } } }, 'password'], [{ teile: { status: { reason: 'notLinked' } } }, 'status'], [{ bus: { module: null } }, 'none'], [{ bus: { gesperrt: true } }, 'locked'], [{ bus: { verbindung: null } }, 'noConnection'], [{ bus: { belegt: true } }, 'busy']];
  for (const [bau, grund] of faelle) {
    const x = aufbau(bau);
    assert.deepEqual(x.dienst.check('p', 'off'), { ok: false, reason: grund });
    assert.deepEqual(await x.dienst.set('p', 'off'), { ok: false, reason: grund });
    assert.deepEqual([x.gesendet, x.gelesen], [[], 0]);
  }
  assert.deepEqual(aufbau({ teile: { off: { reason: 'password' } } }).dienst.check('p', 'on'), { ok: true }, 'Einschalten braucht kein Passwort');
});

test('Ändert sich beim Verbinden etwas, wird nicht gesendet', async () => {
  for (const [aendern, grund] of [[(x) => { x.gesperrt = true; }, 'locked'], [(x) => { x.verbindung = 'tunnel:2'; }, 'changed'], [(x) => { x.module = { ...x.module, off: { reason: 'notProgrammed' } }; }, 'notProgrammed']]) {
    let weiter;
    const x = aufbau({ bus: { warten: new Promise((r) => { weiter = r; }) } });
    const lauf = x.dienst.set('p', 'off');
    aendern(x);
    weiter();
    assert.deepEqual(await lauf, { ok: false, reason: grund });
    assert.deepEqual(x.gesendet, []);
  }
});

test('Ein Auftrag zugleich; solange gilt der Bus als belegt', async () => {
  const x = aufbau({ modul: { meldet: false } });
  const lauf = x.dienst.set('p', 'off');
  assert.equal(x.dienst.busy(), true);
  assert.equal(x.dienst.busyFor('p'), true);
  assert.equal(x.dienst.busyFor('q'), false);
  assert.equal(x.dienst.view('p').busy, 'off');
  assert.deepEqual(await x.dienst.set('p', 'on'), { ok: false, reason: 'busy' });
  await lauf;
  assert.equal(x.dienst.busy(), false);
  assert.equal(x.dienst.view('p').busy, null);
});

test('Abbrechen und Beenden: vor dem Senden bleibt der alte Stand, danach ist er unklar', async () => {
  const x = aufbau({ bus: { warten: pause(30) } });
  await x.dienst.read('p');
  x.warten = pause(30);
  const vor = x.dienst.set('p', 'off');
  x.dienst.cancel('p');
  assert.deepEqual(await vor, { ok: false, reason: 'cancelled' });
  assert.deepEqual(x.zustand(), ['on', null]);
  assert.equal(x.gesendet.length, 1, 'nur das Lesen');
  x.modul.meldet = false;
  x.warten = null;
  const nach = x.dienst.set('p', 'off');
  await pause(20);
  const zu = x.dienst.close();
  assert.deepEqual(await nach, { ok: false, reason: 'cancelled' });
  await zu;
  assert.equal(x.zustand()[0], 'unclear');
  assert.deepEqual(await x.dienst.set('p', 'off'), { ok: false, reason: 'cancelled' }, 'nach dem Beenden fängt nichts mehr an');
});

test('Vergessen: nach Sperren oder Wechsel der Verbindung ist der Stand wieder unbekannt', async () => {
  const x = aufbau();
  await x.dienst.read('p');
  x.dienst.forget('p');
  assert.deepEqual(x.zustand(), ['unclear', 'notRead']);
  x.dienst.hear(parseCemi(buildGroupCemi({ code: CEMI.L_DATA_IND, src: IA, dst: GA.status, data: [0], small: true })), 'tunnel:1');
  assert.deepEqual(x.zustand(), ['off', null], 'mithören geht weiter');
});

test('Wechselt die Verbindung mitten im Auftrag oder ohne Meldung, gilt der Stand der alten nicht für die neue', async () => {
  const x = aufbau({ modul: { antwortet: false } });
  const liest = x.dienst.read('p');
  await pause(10);
  x.verbindung = 'tunnel:2';
  x.dienst.forget('p');
  x.status(true);
  await liest;
  assert.deepEqual(x.zustand(), ['unclear', 'notRead']);
  const y = aufbau();
  await y.dienst.read('p');
  y.verbindung = 'tunnel:2';
  assert.deepEqual(y.zustand(), ['unclear', 'notRead']);
  y.verbindung = null;
  assert.equal(y.dienst.view('p').connected, false);
});

test('Nur Schalten hält das Programmieren auf, Abfragen nicht', async () => {
  const x = aufbau({ modul: { antwortet: false } });
  const liest = x.dienst.read('p');
  assert.deepEqual([x.dienst.busy(), x.dienst.switching()], [true, false]);
  await liest;
  const schaltet = x.dienst.set('p', 'on');
  assert.equal(x.dienst.switching(), true);
  await schaltet;
  assert.equal(x.dienst.switching(), false);
});

test('Bekommt das Modul beim Verbinden eine andere Adresse, wird nicht gesendet', async () => {
  for (const neu of [{ ia: IA + 1 }, { status: { ga: 9 } }]) {
    let weiter;
    const x = aufbau({ bus: { warten: new Promise((f) => { weiter = f; }) } });
    const schaltet = x.dienst.set('p', 'off');
    x.module = { ...x.module, ...neu };
    weiter();
    assert.deepEqual(await schaltet, { ok: false, reason: 'changed' });
    assert.deepEqual(x.gesendet, []);
  }
});

test('Die Ansicht nennt Modul, Stand und was nicht geht, aber nichts Geheimes', async () => {
  const x = aufbau({ teile: { off: { reason: 'secure' } } });
  assert.deepEqual(x.dienst.view('p'), { module: { dev: 'd', name: 'Modul', address: '1.1.5' }, state: 'unclear', reason: 'notRead', busy: null, connected: true, blocked: { on: null, off: 'secure', status: null } });
  x.module = null;
  assert.deepEqual(x.dienst.view('p'), { module: null });
  const y = aufbau();
  await y.dienst.set('p', 'off');
  assert.equal(JSON.stringify([y.dienst.view('p'), y.ereignisse]).includes(PASS.join()), false);
});

test('Abbruch und Abriss der Verbindung enden sofort, auch mitten im Senden und Warten', async () => {
  const lang = { timing: { conMs: 5000, switchMs: 5000, readMs: 5000 } };
  const schnell = async (p) => { const ab = Date.now(); const r = await p; assert.ok(Date.now() - ab < 1000, 'wartet nicht bis zum Zeitlimit'); return r; };
  const a = aufbau({ bus: { ...lang, stumm: true } }); // die Schnittstelle bestätigt nichts
  const senden = a.dienst.set('p', 'on');
  await pause(20);
  a.dienst.cancel('p');
  assert.deepEqual(await schnell(senden), { ok: false, reason: 'cancelled' });
  assert.equal(a.offen, 0);
  const b = aufbau({ bus: lang, modul: { meldet: false } });
  const warten = b.dienst.set('p', 'on');
  await pause(20);
  for (const weg of [...b.abriss]) weg(Object.assign(new Error('weg'), { code: 'closed' }));
  assert.deepEqual(await schnell(warten), { ok: false, reason: 'connection' });
  assert.deepEqual([b.zustand(), b.gesendet.length, b.offen], [['unclear', 'connection'], 1, 0]);
  assert.deepEqual([a.abriss.size, b.abriss.size], [0, 0], 'danach hört nichts mehr mit');
});
