// Genau ein Gerät programmieren, entladen oder neu starten, in zwei Schritten: Vorbereiten plant ohne Bus und gibt eine einmalige Freigabe, Starten schreibt genau das Geplante oder gar nichts.
import crypto from 'node:crypto';
import { expectedApp, sameApp } from '../../../shared/core/device-app.js';
import { applicationText } from '../../../shared/core/line-scan-catalog.js';
import { loadStateKey } from '../../../shared/core/device-info.js';
import { NO_PROPERTIES } from '../../../shared/core/line-scan.js';
import { ipToolManaged } from '../../../shared/core/ip-config.js';
import { isCouplerItem } from '../knxip/program-target.js';
import { BUS_NEEDS } from './access.js';
import { STALE } from './approvals.js';
import { bad, deviceView, refuse, sameAddress } from './device.js';

const PROGRAMMING = { teilweise: 'partial', ganz: 'full' };
const KINDS = { ...PROGRAMMING, entladen: 'unloadApp', neustart: 'restart' };
const EFFECT = {
  entladen: 'Entfernt Applikation, Parameter und Verknüpfungen aus dem Gerät, die Adresse bleibt. Danach arbeitet es nicht mehr, bis es ganz programmiert ist.',
  neustart: 'Startet das Gerät neu. Es ist kurz weg; je nach Parametern kann es dabei Ausgänge schalten.',
};
const FLAGS = { address: 'Adresse', application: 'Applikation', parameters: 'Parameter', groups: 'Gruppenadressen', config: 'IP-Einstellungen' };
const PARTS = { par: ['Parameter'], grp: ['Gruppenadressen'], 'par,grp': ['Parameter', 'Gruppenadressen'], all: ['Applikation', 'Parameter', 'Gruppenadressen'] };
const WINDOW = 'Das geht nur im Fenster der App.';
const INTERFACE = `Über dieses Gerät läuft gerade die Verbindung zum Bus. ${WINDOW}`;
// Fehler beim Planen und Schreiben, nur eigene Texte. Unbekannte nennt die Antwort mit ihrem Kürzel.
const FAILED = {
  partialCheckFailed: 'Ob das Gerät zum Projekt passt, ließ sich nicht prüfen. Es wurde nichts geschrieben.',
  partialNotPossible: 'Teilweise programmieren reicht hier nicht: Das Gerät hat einen anderen Stand, als die App beim letzten Laden gespeichert hat.',
  differentProgramLoaded: 'Im Gerät ist eine andere Applikation als im Projekt.', addressConflict: 'Auf diese Adresse antworten mehrere Geräte.',
  noReply: 'Das Gerät antwortet nicht.', refused: 'Das Gerät hat einen Schritt abgelehnt.', busy: 'In der App läuft gerade ein anderer Busauftrag.',
  secureNoCertificate: 'Dem Projekt fehlt das Zertifikat des Geräts (KNX Secure).', secureNoSync: 'Das Gerät antwortet nicht auf den gesicherten Zugriff, der Schlüssel im Projekt passt nicht.',
  noProcedure: `Für dieses Gerät kennt die App keinen passenden Ablauf. ${WINDOW}`,
  noApplication: 'Das Gerät hat im Projekt keine Applikation, oder sie lässt sich nicht laden.', noMaster: 'Der App fehlen die KNX-Stammdaten für dieses Gerät.',
  downloadPlugin: `Das Gerät braucht ein Zusatzprogramm des Herstellers. ${WINDOW}`, tables: 'Die Verknüpfungen des Geräts lassen sich nicht in Tabellen fassen.',
  connect: 'Die Verbindung zum Bus oder zum Gerät ist fehlgeschlagen.', closed: 'Die Verbindung zum Bus ist abgebrochen.',
};
const PHASE = { 'Gerät prüfen': 'check', Planen: 'plan', Schreiben: 'write', 'Neu starten': 'restart' };
export const programFailure = (e) => { const code = e?.code ?? 'connect'; return { code, text: FAILED[code] ?? `Der Auftrag ist fehlgeschlagen (${code}).` }; };

// Alles, was geschrieben würde, samt der Angaben, von denen es abhängt. Schlüssel gehen nur in die Prüfsumme ein, und die verlässt den Server nicht.
const plain = (_, v) => (ArrayBuffer.isView(v) ? { hex: Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('hex') } : v instanceof Map ? [...v] : v instanceof Set ? [...v] : typeof v === 'bigint' ? `${v}n` : v);
const fingerprint = (d, item, groupAddresses) => crypto.createHash('sha256').update(JSON.stringify([d.id, d.address, d.serialNumber ?? null, d.appId, d.loaded ?? null, item.plan, groupAddresses, ['keys', 'tables', 'proxyKeys'].map((k) => item.secure?.[k]?.() ?? null), item.secureOps?.keys?.() ?? null], plain)).digest('hex');

const openFlags = (d) => Object.keys(FLAGS).filter((k) => k !== 'config' && d.loaded?.[k] !== true).map((k) => FLAGS[k]);
const partsOf = (art, item) => PARTS[art === 'ganz' ? 'all' : item.plan.sub];

export function createProgramActions({ store, device, program, plan, written, closeSessions, changed, approvals, base }) {
  let active = null;

  // Ohne Bus. Lehnt ab, was über „Applikation, Parameter und Verknüpfungen dieses einen Geräts schreiben“ hinausginge.
  async function planned(prj, adresse, art, check) {
    const kind = KINDS[art];
    const id = base.deviceAt(prj, adresse).id;
    let item;
    try { item = await plan({ project: prj, kind, device: id }); } catch (e) {
      if (e?.name !== 'ProgramError') throw e;
      const { code, text } = programFailure(e);
      throw refuse(text, code);
    }
    check();
    const d = base.deviceAt(prj, adresse);
    const connection = base.fixedConnection(prj);
    base.onlyThisDevice(prj, d);
    if (d.id !== id) throw refuse('Das Projekt wurde gerade geändert. Bitte neu vorbereiten.', 'freigabeUngueltig');
    if (d.loaded?.address !== true) throw refuse(`Laut Projekt hat das Gerät seine Adresse noch nicht bekommen. ${WINDOW}`, 'nurImFenster');
    if (isCouplerItem(item)) throw refuse(`Koppler und Router fasst dieser Zugang nicht an. ${WINDOW}`, 'nurImFenster');
    if (ipToolManaged({ mask: item.mask, ipEnabled: item.ipEnabled, hasConfig: !!d.ipConfig }) || item.plan?.ipSecure || item.plan?.readIp) throw refuse(`Geräte mit IP-Einstellungen fasst dieser Zugang nicht an. ${WINDOW}`, 'nurImFenster');
    if (base.isInterface(prj, d.address, connection.verbindung)) throw refuse(INTERFACE, 'nurImFenster');
    if (item.unloadAppViaReset) throw refuse(`Dieses Gerät entlädt die App über ein Zurücksetzen, das auch seinen Schlüssel für KNX Secure löscht. ${WINDOW}`, 'nurImFenster');
    if (item.secureOff) throw refuse(`KNX Secure ist im Projekt aus, im Gerät aber noch an: Die App würde es zuerst auf Werkseinstellungen setzen. ${WINDOW}`, 'nurImFenster');
    if (kind === 'partial' && !item.plan.upToDate && (item.plan.fallback || item.plan.sub === 'all' || !PARTS[item.plan.sub])) throw refuse('Teilweise programmieren reicht hier nicht, die App würde das ganze Gerät neu laden. Wenn der Nutzer das will: „ganz“ vorbereiten.', 'nurGanz');
    return { d, item, connection, stand: fingerprint(d, item, store.readProjectShared(prj).groupAddresses) };
  }

  // Vor dem Schreiben nachsehen, wer an der Adresse wirklich antwortet
  const serialKnown = (info, d) => !!(info.serial && d.serialNumber);
  function wrongDevice(info, d, art) {
    if (!info.reachable) return { code: 'noReply' };
    if (info.conflict) return { code: 'addressConflict' };
    const serial = (s) => String(s ?? '').replace(/\W/g, '').toUpperCase();
    if (serialKnown(info, d) && serial(info.serial) !== serial(d.serialNumber)) return { code: 'andereSeriennummer', text: 'An dieser Adresse antwortet ein Gerät mit einer anderen Seriennummer als im Projekt.' };
    if (d.serialNumber && !info.serial && !NO_PROPERTIES.has(info.mask)) return { code: 'seriennummerUnbekannt', text: `Das Gerät nennt keine Seriennummer, im Projekt steht aber eine. Ob es das richtige ist, lässt sich nicht prüfen. ${WINDOW}` };
    // Was das Projekt nicht weiß, etwa ohne Applikation, sagt das Gerät selbst
    if (isCouplerItem({ mask: info.mask }) || ipToolManaged({ mask: info.mask })) return { code: 'nurImFenster', text: `An dieser Adresse antwortet ein Koppler, Router oder IP-Gerät. ${WINDOW}` };
    if (art === 'neustart') return null;
    const app = info.application && !info.application.empty ? info.application : null;
    // Alte Geräte (BCU1) kennen keinen Ladezustand, dort zählt die Applikation im Speicher
    const loaded = loadStateKey(info.loadState) === 'loaded' || (info.loadState === null && info.memoryApp === true);
    if (app && !sameApp(app, expectedApp(d.appId))) return { code: 'differentProgramLoaded' };
    if (app) return art !== 'teilweise' || loaded ? null : { code: 'nichtGeladen', text: 'Die Applikation im Gerät ist nicht geladen. Dafür „ganz“ vorbereiten.' };
    if (art === 'ganz' && (loadStateKey(info.loadState) === 'unloaded' || info.application?.empty === true)) return null;
    return { code: 'applikationUnbekannt', text: `Welche Applikation im Gerät ist, lässt sich nicht lesen. ${WINDOW}` };
  }

  // Nur beim richtigen Gerät: Seriennummer und Adresse prüft „neustart“ genauso, mehr nicht
  const alreadyEmpty = (info, d) => !wrongDevice(info, d, 'neustart') && (loadStateKey(info.loadState) === 'unloaded' || (info.loadState === null && info.application?.empty === true));

  // Vom Schreiben selbst: fertig, abgebrochen oder gescheitert
  function endState(view, item) {
    if (item.state === 'done' || item.state === 'error') return item.state;
    return view.state === 'cancelled' || (item.state === 'cancelled' && !view.error) ? 'cancelled' : 'error';
  }
  const outcome = (order, state, error = null) => { order.state = state; order.error = error && { code: error.code, text: error.text ?? programFailure(error).text }; };
  // `owner` hält den Platz am Bus: der Auftrag selbst oder der über mehrere Geräte (program-many.js)
  async function run(order, approval, check, owner) {
    const { prj } = order;
    const { adresse, art, verbindung, stand } = approval;
    const stale = (p) => p.stand !== stand || p.connection.verbindung !== verbindung;
    order.phase = 'Gerät prüfen';
    // Schon vor dem Lesen: Der Weg zum Gerät kann inzwischen über einen Koppler führen, den die App umstellen müsste
    const first = await planned(prj, adresse, art, check);
    if (order.cancelled) return outcome(order, 'cancelled');
    if (stale(first)) return outcome(order, 'error', STALE);
    base.notBusy(owner);
    const { d } = first;
    order.info = device.startInfo(d.address, { project: prj, key: verbindung, progModeSearch: false });
    await order.info.settled;
    if (order.cancelled || order.info.state === 'cancelled') return outcome(order, 'cancelled');
    // Eine USB-Schnittstelle nennt ihre Adresse erst, wenn die Verbindung steht. Sich selbst antwortet sie nicht, daher zuerst
    if (sameAddress(order.info.meta.source?.ia, d.address)) return outcome(order, 'error', { code: 'nurImFenster', text: INTERFACE });
    if (order.info.state !== 'done') return outcome(order, 'error', order.info.meta.failure ?? { code: 'connect' });
    if (art === 'entladen' && alreadyEmpty(order.info.result, d)) { order.result = { geschrieben: false, entladen: true, schonEntladen: true, hinweis: 'Nichts geschrieben: Im Gerät ist keine geladene Applikation.' }; return outcome(order, 'done'); }
    const wrong = wrongDevice(order.info.result, d, art);
    if (wrong) return outcome(order, 'error', wrong);

    order.phase = 'Planen';
    await closeSessions(prj);
    const now = await planned(prj, adresse, art, check);
    if (order.cancelled) return outcome(order, 'cancelled');
    if (stale(now)) return outcome(order, 'error', STALE);
    base.notBusy(owner);
    // Ab hier ohne Warten bis zum Start, damit die Prüfungen noch gelten
    order.again = () => base.standNow(prj, d.id, adresse);
    Object.assign(order, order.again());
    order.phase = art === 'neustart' ? 'Neu starten' : 'Schreiben';
    order.job = program.start({ kind: KINDS[art], project: prj, items: [now.item], key: verbindung, exact: true, onDevice: written(prj),
      // Nach dem Verbinden, direkt vor dem Ladeablauf. Danach hält ein Rechteentzug nichts mehr auf.
      beforeRun: () => { try { check(); if (order.cancelled) throw new Error('Abgebrochen'); order.loading = true; } catch { throw Object.assign(new Error('Abgebrochen'), { name: 'AbortError' }); } } });
    try { await order.job.settled; } catch { }
    const view = program.view(order.job);
    const it = view.items[0];
    const r = it.error ?? it.result;
    const started = it.step !== null || it.bytes !== null;
    // Ohne klare Angabe heißt es „unbekannt“, nicht „nein“
    const told = (v) => (typeof v === 'boolean' ? v : started && !it.upToDate ? null : false);
    const serial = !serialKnown(order.info.result, d) && { seriennummer: 'nicht verglichen, sie fehlt im Gerät oder im Projekt' };
    if (art === 'neustart') {
      // Ohne Bestätigung des Geräts ist nur sicher, dass der Befehl abging
      const restarted = it.state === 'done' && r?.confirmed !== false;
      order.result = { neustart: restarted || (order.loading ? null : false), ...(it.state === 'done' && { bestaetigt: r?.confirmed ?? null, antwortetWieder: r?.alive ?? null, ...(!restarted && { hinweis: 'Das Gerät hat den Befehl nicht bestätigt. Ob es neu gestartet ist, ist unbekannt.' }) }), ...serial };
      return outcome(order, endState(view, it), it.error ?? view.error ?? null);
    }
    order.result = { geschrieben: told(r?.wrote), entladen: it.state === 'done' ? art === 'entladen' : told(r?.unloaded), ...serial, ...(it.upToDate && { schonAktuell: true, hinweis: 'Nichts geschrieben: Laut Projekt, und soweit am Gerät prüfbar, ist alles aktuell.' }), ...(r?.restarted && { neustart: true }), ...(it.projectError && { hinweis: `${it.state === 'done' ? `Das Gerät ist ${art === 'entladen' ? 'entladen' : 'geladen'}, aber der` : 'Der'} neue Stand des Geräts ließ sich nicht im Projekt vermerken.` }) };
    order.projectError = !!it.projectError;
    changed(prj);
    outcome(order, endState(view, it), it.error ?? view.error ?? null);
  }

  const execute = (order, approval, check, owner = order) => run(order, approval, check, owner)
    .catch((e) => outcome(order, 'error', e?.extra?.code ? { code: e.extra.code, text: e.message } : { code: e?.code ?? 'connect' }));

  const resultView = (order) => {
    if (order.kind === 'neustart') return order.result ?? { neustart: false };
    const r = order.result ?? { geschrieben: false, entladen: false };
    return { ...r, ...(r.entladen !== false && order.state !== 'done' && { achtung: r.entladen ? 'Das Gerät ist entladen und arbeitet nicht, bis es ganz programmiert ist.' : 'Ob das Gerät entladen ist, ist unbekannt. Zuerst auslesen.' }) };
  };

  function newOrder({ prj, adresse, art, aktion, need, connection, parts }) {
    const order = { prj, kind: art, writes: true, need, art: aktion === 'programmieren' ? `programmieren (${art})` : art, device: deviceView(base.deviceAt(prj, adresse)), connection, state: 'running', phase: null, info: null, job: null, loading: false, cancelled: false, projectError: false, result: null, error: null, parts, stand: null, loadedAt: null };
    order.cancel = () => { order.cancelled = true; if (order.job) program.cancel(order.job.id); else if (order.info) device.cancel(order.info.id); };
    order.view = () => {
      if (order.state === 'running') { const s = order.job && program.view(order.job).items[0].step; return { schritt: order.phase, ...(s && { fortschritt: { schritt: s.index + 1, von: s.count } }) }; }
      return { ...(order.error && { fehler: order.error }), ergebnis: resultView(order) };
    };
    order.progress = () => {
      const it = order.job && program.view(order.job).items[0];
      // Gemessen sind Bytes und Schritte. Den Balken der App (`work`) nicht: Er schätzt Zeit und steht nach einem zweiten Anlauf falsch.
      const { step, bytes } = it?.step ? it : {};
      return { phase: order.phase === 'Schreiben' && art === 'entladen' ? 'unload' : PHASE[order.phase] ?? null, ...(step && { step: step.index + 1, steps: step.count }), ...(step && bytes?.known && bytes.total > 0 && { done: bytes.done, total: bytes.total }) };
    };
    return order;
  }

  function start({ prj, adresse, freigabe }, aktion, need, check, onOrder) {
    const find = (verbindung) => approvals.find(freigabe, { prj, aktion, ziel: adresse, verbindung });
    find();
    const connection = base.fixedConnection(prj);
    const approval = find(connection.verbindung);
    base.notBusy();
    approvals.used(freigabe);
    const order = newOrder({ prj, adresse, art: approval.art, aktion, need, connection, parts: approval.parts });
    active = order;
    order.settled = execute(order, { ...approval, adresse }, check).finally(() => { active = null; });
    return base.add(order, check, onOrder);
  }

  // Ein Werkzeug für beide Schritte: ohne Freigabe nur nachsehen, mit ihr ausführen
  const twoSteps = (art, need) => async (args, check, onOrder) => {
    const { prj, adresse, freigabe } = args;
    if (freigabe !== undefined) return start(args, art, need, check, onOrder);
    const { d, connection, stand } = await planned(prj, adresse, art, check);
    return { ...base.guardNote(prj), geraet: deviceView(d), verbindung: connection, applikation: applicationText(expectedApp(d.appId)), wirkung: EFFECT[art], hinweis: 'Noch ist nichts gesendet. Dem Nutzer Gerät, Adresse, Aktion und Wirkung nennen und sein Ja abwarten, dann noch einmal mit „freigabe“ aufrufen.',
      ...approvals.give({ prj, aktion: art, ziel: adresse, art, verbindung: connection.verbindung, stand }) };
  };

  return {
    active: () => active,
    one: { planned, newOrder, execute, openFlags, partsOf, failure: programFailure },
    actions: {
      async programmierenVorbereiten({ prj, adresse, art }, check) {
        if (!Object.hasOwn(PROGRAMMING, art ?? '')) throw bad('„art“ muss „teilweise“ oder „ganz“ sein.');
        const { d, item, connection, stand } = await planned(prj, adresse, art, check);
        const view = { geraet: deviceView(d), art, verbindung: connection, applikation: applicationText(expectedApp(d.appId)), offenLautProjekt: openFlags(d) };
        if (item.plan.upToDate) return { ...view, schonAktuell: true, hinweis: 'Laut Projekt ist nichts zu programmieren.' };
        return { ...view, ...base.guardNote(prj), schreibt: partsOf(art, item), hinweis: 'Noch ist nichts geschrieben. Dem Nutzer Gerät, Adresse, Art und Verbindung nennen und sein Ja abwarten, dann „programmieren_starten“.',
          ...approvals.give({ prj, aktion: 'programmieren', ziel: adresse, art, verbindung: connection.verbindung, stand, parts: partsOf(art, item) }) };
      },
      programmierenStarten: (args, check, onOrder) => start(args, 'programmieren', BUS_NEEDS.programmierenStarten, check, onOrder),
      geraetEntladen: twoSteps('entladen', BUS_NEEDS.geraetEntladen),
      geraetNeustarten: twoSteps('neustart', BUS_NEEDS.geraetNeustarten),
    },
  };
}
