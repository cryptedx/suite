// Parameter im Gerät mit dem Projekt vergleichen. Nur gegen die virtuelle Anlage der Suite auf 127.0.0.1.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { persist } from '../../src/virtual/index.mjs';
import { assertComparable, comparisonView } from '../../src/editor/server/claude/compare.js';
import { lockedRefs } from '../../src/editor/server/claude/secrets.js';
import { ADRESSE, starteAnlage } from './claude-anlage.mjs';

let x; let L; let projects; let prj; let dev; let geraet; let gut; let abgelehnt; let recht;
const vergleiche = async () => { const r = await gut('parameterVergleichen', { adresse: ADRESSE }); assert.equal(r.zustand, 'fertig', JSON.stringify(r)); return r.ergebnis; };
const werte = () => JSON.stringify(projects.getDeviceState(prj, dev));
const param = async (name) => (await gut('parameter', { geraet: dev, suche: name })).eintraege[0];
const mitAntwort = async (aendere, tu) => {
  const start = L.device.startRead;
  L.device.startRead = (...a) => { const job = start(...a); job.settled = job.settled.then(() => { aendere(job); }); return job; };
  try { return await tu(); } finally { L.device.startRead = start; }
};

before(async () => {
  x = await starteAnlage({ produkt: 'afc9v11', datei: 'testdevice-07b0-prd-v11' });
  ({ L, projects, prj, dev, geraet, gut, abgelehnt, recht } = x);
  await recht({ right: 'aendern', bus: 'programmieren' });
  await gut('verbindungWaehlen', { verbindung: x.verbindung });
  projects.setLoaded(prj, dev, { set: ['address'] });
  const { freigabe } = await gut('programmierenVorbereiten', { adresse: ADRESSE, art: 'ganz' });
  assert.equal((await gut('programmierenStarten', { adresse: ADRESSE, freigabe })).zustand, 'fertig');
});
after(() => x?.ende());

test('nach dem Programmieren ist alles gleich, und der Vergleich ändert weder Gerät noch Projekt', async () => {
  await recht({ bus: 'auslesen' });
  const vorher = [JSON.stringify(persist(geraet)), werte(), (await gut('verlauf')).gesamt];
  const r = await vergleiche();
  assert.deepEqual([r.gleich, r.unterschiede, r.abweichend, r.nichtVerglichen], [true, 0, [], 0]);
  assert.ok(r.verglichen > 50);
  assert.deepEqual([JSON.stringify(persist(geraet)), werte(), (await gut('verlauf')).gesamt], vorher);
});

test('nennt genau, was abweicht, mit beiden Werten; gesperrte Felder ohne Wert', async () => {
  const stufe = await param('Stufe (0–15)'); const prio = await param('Standardpriorität'); const ziel = (await gut('parameter', { geraet: dev, suche: 'Zieladresse' })).eintraege[0];
  assert.equal(ziel.gesperrt, true);
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 7 }, { ref: prio.ref, wert: '3' }] });
  const alt = projects.getDeviceState(prj, dev);
  projects.putDeviceState(prj, dev, { ...alt, values: { ...alt.values, [ziel.ref]: '192.0.2.77' } });
  const r = await vergleiche();
  assert.deepEqual([r.gleich, r.unterschiede], [false, 3]);
  const zu = (ref) => r.abweichend.find((y) => y.ref === ref);
  assert.deepEqual([zu(stufe.ref).imProjekt, zu(stufe.ref).imGeraet], ['7', stufe.wert]);
  assert.deepEqual([zu(prio.ref).imProjekt, zu(prio.ref).imGeraet], ['Alarm', 'Normal']);
  assert.deepEqual(zu(ziel.ref), { ref: ziel.ref, name: ziel.name, seite: ziel.seite, gesperrt: true });
  assert.ok(!JSON.stringify(r).includes('192.0.2'));
  projects.putDeviceState(prj, dev, alt);
});

test('blendet ein abweichender Schalter andere Parameter ein oder aus, stimmt das Ergebnis trotzdem', async () => {
  const schalter = await param('Betriebsart');
  const alt = projects.getDeviceState(prj, dev);
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: schalter.ref, wert: '0' }] });
  const r = await vergleiche();
  assert.equal(r.gleich, false);
  assert.deepEqual(r.abweichend.filter((y) => y.ref === schalter.ref).map((y) => [y.imProjekt, y.imGeraet]), [['Aus', 'Dimmen']]);
  projects.putDeviceState(prj, dev, alt);
});

test('„gleich“ heißt es nur, wenn alles gelesen ist', async () => {
  const stufe = await param('Stufe (0–15)');
  await gut('parameterSetzen', { geraet: dev, werte: [{ ref: stufe.ref, wert: 2 }, { ref: (await param('Standardpriorität')).ref, wert: '1' }] });
  assert.equal((await vergleiche()).gleich, true);
  const r = await mitAntwort((job) => { job.result = { ...job.result, segments: [] }; }, vergleiche);
  assert.equal(r.gleich, null);
  assert.ok(r.nichtVerglichen > 0 && r.hinweise.length);
  const ohneApp = await mitAntwort((job) => { job.result = { ...job.result, deviceApp: null }; }, vergleiche);
  assert.deepEqual([ohneApp.gleich, ohneApp.unterschiede], [null, 0]);
  assert.match(ohneApp.hinweise[0], /nennt seine Applikation nicht/);
});

test('Zuweisungen der Applikation und Parameter ohne Speicherplatz verdecken nichts', async () => {
  let image; await mitAntwort((job) => { image = job.result; }, vergleiche);
  const stufe = await param('Stufe (0–15)');
  const alles = await projects.deviceParamsFromImage(prj, dev, image);
  const mit = (st, model, values = {}) => ({ ...st, model: { ...Object.fromEntries(Object.entries(st.model).filter(([k]) => !k.startsWith('_'))), ...model(st.model) }, values: { ...st.values, ...values } });
  const fest = (m) => ({ dynamic: [...m.dynamic, { t: 'as', target: stufe.ref, value: '9' }] });
  const zugewiesen = (project) => comparisonView({ ...alles, project: mit(alles.project, fest, { [stufe.ref]: project }), device: mit(alles.device, fest, { [stufe.ref]: '9' }) }, image);
  const r = zugewiesen('9');
  assert.deepEqual([r.gleich, r.abweichend.map((y) => [y.ref, y.imProjekt, y.imGeraet])], [false, [[stufe.ref, '9', '2']]]);
  assert.equal(zugewiesen('2').gleich, true);
  const pid = alles.project.model.params[stufe.ref].pid;
  const ohnePlatz = (m) => ({ memParams: Object.fromEntries(Object.entries(m.memParams).filter(([k]) => k !== pid)) });
  const vorher = comparisonView(alles, image).nurImProjekt;
  const o = comparisonView({ ...alles, project: mit(alles.project, ohnePlatz), device: mit(alles.device, ohnePlatz) }, image);
  assert.equal(o.nurImProjekt, vorher + 1);
  assert.ok(o.hinweise.some((h) => /nicht im Gerät ab/.test(h)));

  // Der Schalter steht im Gerät anders, aber es speichert ihn nicht. Dann verrät ihn nur ein Wert, den das Projekt gar nicht benutzt.
  const schalter = await param('Betriebsart'); const pidS = alles.project.model.params[schalter.ref].pid;
  const ohneSchalter = (m) => ({ memParams: Object.fromEntries(Object.entries(m.memParams).filter(([k]) => k !== pidS)) });
  const { seg, bit } = alles.project.model.memParams[pid];
  const gekippt = { ...image, segments: image.segments.map((y) => { if (y.id !== seg) return y; const b = Buffer.from(y.data, 'hex'); b[bit >> 3] ^= 0x80 >> (bit & 7); return { ...y, data: b.toString('hex') }; }) };
  const h = comparisonView({ ...alles, project: mit(alles.project, ohneSchalter, { [schalter.ref]: '0' }), device: mit(alles.device, ohneSchalter, { [schalter.ref]: '0' }) }, gekippt);
  assert.equal(h.gleich, null);
  assert.ok(h.hinweise.some((y) => /den das Gerät nicht speichert/.test(y)));

  // Liegt ein gesperrtes Feld auf derselben Stelle, nennt die Zeile keinen Wert
  const ziel = Object.keys(alles.project.model.params).find((ref) => lockedRefs(alles.project.model).has(ref) && alles.project.model.memParams[alles.project.model.params[ref].pid]);
  const aufeinander = (m) => ({ memParams: { ...m.memParams, [m.params[ziel].pid]: { ...m.memParams[pid] } } });
  const g = comparisonView({ ...alles, project: mit(alles.project, aufeinander, { [stufe.ref]: '7' }), device: mit(alles.device, aufeinander) }, image);
  const zeile = g.abweichend.find((y) => y.ref === stufe.ref);
  assert.deepEqual([zeile.gesperrt, zeile.imGeraet, zeile.imProjekt], [true, undefined, undefined]);
  // Ebenso, wenn es nur auf einer Seite gesperrt ist und gar keinen Platz im Speicher hat
  const heimlich = (m) => ({ ...ohnePlatz(m), params: { ...m.params, [stufe.ref]: { ...m.params[stufe.ref], text: 'Passwort' } } });
  const e = comparisonView({ ...alles, project: mit(alles.project, ohnePlatz, { [stufe.ref]: '7' }), device: mit(alles.device, heimlich) }, image).abweichend.find((y) => y.ref === stufe.ref);
  assert.deepEqual([e.gesperrt, e.imGeraet, e.imProjekt], [true, undefined, undefined]);

  // Module, die ein nicht gespeicherter Schalter ein- und ausschaltet
  const modul = { ...alles.template, dynamic: [{ t: 'choose', ref: 'weg', whens: [{ children: [{ t: 'module', args: [] }] }] }] };
  assert.equal(comparisonView({ ...alles, template: modul }, image).gleich, null);

  // Nicht gelesene Stellen zählen nicht als Null, und ein Lesefehler steht im Ergebnis
  const luecke = comparisonView(alles, { ...image, segments: image.segments.map((y) => ({ ...y, ranges: [] })) });
  assert.deepEqual([luecke.gleich, luecke.unterschiede, luecke.verglichen], [null, 0, 0]);
  const fehler = comparisonView(alles, { ...image, errors: [{ part: 'params', code: 'noAccess' }] });
  assert.equal(fehler.gleich, null);
  assert.equal(comparisonView({ ...alles, calcsOpen: true }, image).gleich, null);
  const konflikt = await mitAntwort((job) => { job.result = { ...job.result, bus: { ...job.result.bus, conflict: true } }; }, () => gut('parameterVergleichen', { adresse: ADRESSE }));
  assert.equal(konflikt.fehler.code, 'addressConflict');
});

test('Sperren wie beim Auslesen, und ein Lesefehler bekommt eigene Worte', async () => {
  await recht({ bus: 'aus' });
  const start = L.device.startRead; let gelesen = 0; L.device.startRead = (...a) => { gelesen++; return start(...a); };
  await abgelehnt('keinBusrecht', 'parameterVergleichen', { adresse: ADRESSE });
  await recht({ bus: 'auslesen' });
  for (const adresse of ['14.1.99', 'x', undefined]) assert.equal((await x.claude('parameterVergleichen', { adresse })).ok, false);
  const busy = L.device.busy; L.device.busy = () => true;
  try { await abgelehnt('busBelegt', 'parameterVergleichen', { adresse: ADRESSE }); } finally { L.device.busy = busy; }
  L.device.startRead = start;
  assert.equal(gelesen, 0);
  const r = await mitAntwort((job) => { job.result = { ...job.result, appId: 'andere' }; }, () => gut('parameterVergleichen', { adresse: ADRESSE }));
  assert.deepEqual([r.zustand, r.fehler.code], ['fehlgeschlagen', 'nichtVergleichbar']);
  const alt = projects.getDeviceState(prj, dev); const stufe = await param('Stufe (0–15)');
  const s = await mitAntwort(() => projects.putDeviceState(prj, dev, { ...alt, values: { ...alt.values, [stufe.ref]: '9' } }), () => gut('parameterVergleichen', { adresse: ADRESSE }));
  assert.deepEqual([s.zustand, s.fehler.code], ['fehlgeschlagen', 'projektGeaendert']);
  projects.putDeviceState(prj, dev, alt);
});

test('gibt die Geräteart den Speicher nicht her, sagt es die App vor dem Bus', () => {
  const { model } = projects.memoryTarget(prj, dev);
  assertComparable(model);
  for (const anders of [{ mask: 'MV-FFFF' }, { mask: null }, { memParams: {}, segments: [], loadProps: [] }]) assert.throws(() => assertComparable({ ...model, ...anders }), /lassen sich bei diesem Gerät nicht vergleichen/);
});

// Ältere Gerätearten lesen den Speicher auf anderem Weg. Das Gerät ist dort mit den Vorgaben des Produkts geladen.
for (const [maske, produkt, datei] of [['0012', 'af14v11', 'testdevice-0012-prd-v11'], ['0021', 'af23v11', 'testdevice-0021-prd-v11'], ['0701', 'af71v11', 'testdevice-0701-prd-v11'], ['0705', 'af75v11', 'testdevice-0705-prd-v11']]) {
  test(`auch Geräteart ${maske}: gleich, und nach einer Änderung genau ein Unterschied`, async () => {
    const y = await starteAnlage({ produkt, datei });
    try {
      await y.recht({ right: 'aendern', bus: 'auslesen' });
      await y.gut('verbindungWaehlen', { verbindung: y.verbindung });
      const lies = async () => (await y.gut('parameterVergleichen', { adresse: ADRESSE })).ergebnis;
      const r = await lies();
      assert.deepEqual([r.gleich, r.abweichend], [true, []], JSON.stringify(r));
      const p = (await y.gut('parameter', { geraet: y.dev, ab: 0 })).eintraege.find((e) => e.aenderbar && e.typ === 'number' && !e.auswahl);
      const neu = Number(p.wert) === p.max ? p.max - 1 : Number(p.wert) + 1;
      await y.gut('parameterSetzen', { geraet: y.dev, werte: [{ ref: p.ref, wert: neu }] });
      const z = await lies();
      assert.deepEqual([z.gleich, z.abweichend.map((e) => [e.ref, e.imProjekt, e.imGeraet])], [false, [[p.ref, String(neu), p.wert]]]);
    } finally { await y.ende(); }
  });
}
