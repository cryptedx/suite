// Genau ein Telegramm (GroupValueWrite) an eine Gruppenadresse des Projekts. Was daran hängt, reagiert sofort.
import { abortError } from '../../../shared/core/abort.js';
import { buildGroupCemi } from '../../../shared/core/cemi.js';
import { gaNumber, gaOf, walkGa } from '../../../shared/core/group-addresses.js';
import { KNXIP_MULTICAST } from '../../../shared/core/knxip.js';
import { dptInfo } from '../../../shared/core/dpt-spec.js';
import { createSendQueue } from '../../../shared/core/scan-transport.js';
import { dptCodable, encodeDpt } from '../../core/dpt-codec.js';
import { forTarget, openToolLink } from '../knxip/tool-link.js';
import { BUS_NEEDS } from './access.js';
import { STALE } from './approvals.js';
import { deviceName } from '../../../shared/core/device-label.js';
import { bad, only, refuse } from './device.js';

const MAX_BYTES = 14;
const SHOWN = 30;
const CON_MS = 3000;

// Szenen zählen hier wie im Fenster und in der ETS ab 1, im Telegramm ab 0
export const SCENES = { 17: null, 18: 'learn', 26: 'inactive' };
function sceneValue(main, wert) {
  const zero = (n) => { if (!Number.isInteger(n) || n < 1 || n > 64) throw bad('Szenen gehen von 1 bis 64.'); return n - 1; };
  if (!SCENES[main]) return zero(wert);
  if (!wert || typeof wert !== 'object') throw bad(`„wert“ muss ein Objekt sein: {"${SCENES[main]}":0,"scene":1}.`);
  return { ...wert, scene: zero(wert.scene) };
}
// Was der Wert heißt, soweit es der Datentyp sagt: „0=Up; 1=Down“
export function meaning(info, value) {
  if (info.main === 18) return `Szene ${(value.bytes[0] & 63) + 1} ${value.bytes[0] & 0x80 ? 'speichern' : 'abrufen'}`;
  if (info.main === 17 || info.main === 26) return `Szene ${(value.bytes[0] & 63) + 1}`;
  if (!info.values) return null;
  if (info.bits !== 1) return info.values;
  return info.values.split('; ').find((v) => v.startsWith(`${value.bytes[0]}=`))?.slice(2) ?? info.values;
}

export function createSendActions({ store, lane, groupSendTargets, guardGroups = () => new Set(), telegramLog, approvals, base }) {
  let active = null;

  function planned(prj, wish, wert) {
    if (typeof wish !== 'string' || !wish) throw bad('„gruppenadresse“ fehlt.');
    const p = store.readProjectShared(prj);
    const hits = [];
    walkGa(p.groupAddresses, (node, level, main, middle) => { if (level === 'ga') { const { text } = gaOf(p.groupAddresses, node.id); if (node.id === wish || text === wish) hits.push({ node, text, number: main ? gaNumber(main, middle, node) : node.address }); } });
    const { node, text, number } = only('Die Gruppenadresse gibt es im Projekt nicht.', 'Diese Angabe passt auf mehrere, bitte die Kennung nehmen.')(hits);
    if (!Number.isInteger(number) || number < 1 || number > 0xffff) throw refuse('An diese Gruppenadresse lässt sich nichts senden.', 'nichtSendbar');
    if (guardGroups().has(number)) throw refuse('Diese Gruppenadresse gehört zum Schutz der Anlage (Sicherheitsmodus). Schalten kann ihn nur der Nutzer im Fenster der App.', 'nurImFenster');
    const info = node.dpt ? dptInfo(node.dpt) : null;
    // Nur ein Haupttyp (wie 5) sagt nicht, ob 50 für 50 % oder für das Byte 50 steht
    if (!info || info.sub === null || !dptCodable(node.dpt)) throw refuse('Die Gruppenadresse hat im Projekt keinen genauen Datentyp (wie 1.001), oder die App kann ihn nicht kodieren.', 'keinDatentyp');
    const value = encodeDpt(node.dpt, Object.hasOwn(SCENES, info.main) ? sceneValue(info.main, wert) : wert);
    if (!value || value.error) throw bad(`„wert“ passt nicht zum Datentyp ${info.number}.`);
    if (value.bytes.length < 1 || value.bytes.length > MAX_BYTES) throw bad(`Der Wert ist zu lang, mehr als ${MAX_BYTES} Byte gehen nicht.`);
    // Ungesichert wäre das Telegramm wirkungslos oder eine Lücke, gesichert ginge es über ein anderes Gerät
    if (groupSendTargets(prj, number).secure) throw refuse('Diese Gruppenadresse ist gesichert (KNX Secure). Dorthin senden geht nur im Fenster der App.', 'nurImFenster');
    const connection = base.fixedConnection(prj);
    // Nur Typen bis 6 Bit stecken im kurzen Telegramm. Ein kleiner Wert in einem ganzen Byte gehört nicht dazu.
    const small = Number.isInteger(value.bits) && value.bits <= 6;
    const linked = (p.devices ?? []).filter((d) => Object.values(d.links ?? {}).some((l) => Array.isArray(l) && l.includes(node.id))).map((d) => deviceName(d));
    const means = meaning(info, value);
    return { number, connection, small, bytes: value.bytes, linked, view: { adresse: text, name: node.name ?? '', datentyp: [info.number, info.name].filter(Boolean).join(' '), wert: value.text, ...(means && { bedeutung: means }), eingabe: wert, bytes: Buffer.from(value.bytes).toString('hex') },
      ziel: node.id, stand: JSON.stringify([node.id, number, node.dpt, value.bytes, small]) };
  }

  const outcome = (order, state, error = null) => { order.state = state; order.error = error; };
  async function run(order, approval, args, check) {
    const { prj } = order;
    const ready = () => {
      check();
      if (order.stop.signal.aborted) throw abortError();
      const now = planned(prj, args.gruppenadresse, args.wert);
      if (now.stand !== approval.stand || now.connection.verbindung !== approval.verbindung) throw Object.assign(new Error(STALE.code), { own: STALE });
      return now;
    };
    let lease = null;
    let queue = null;
    try {
      const { number, view, connection: { verbindung: key } } = ready();
      const { signal } = order.stop;
      await telegramLog.run({ kind: 'mcp-group-send', device: null, project: prj, ga: view.adresse }, async () => {
        // Ohne eigene Adresse im Projekt gilt die übliche, sonst nähme die App bei Routing die des Projekts in der Diagnose
        const forIa = forTarget(null, key, store.backboneMulticast(prj) ?? KNXIP_MULTICAST, prj);
        const bus = lane.pick(key, forIa);
        lease = await bus.acquire({ key, forIa, signal });
        const { link } = await openToolLink(bus, { reserved: lane.reserved, signal, project: prj });
        const { bytes, small } = ready();
        queue = createSendQueue({ link, conMs: CON_MS });
        order.loading = true;
        // Erst die Bestätigung der Schnittstelle sagt, dass es auf dem Bus war. Über Routing gibt es keine.
        const { ok, unconfirmed } = await queue.send(buildGroupCemi({ dst: number, service: 'write', data: bytes, small }));
        order.sent = ok === true || (unconfirmed ? 'unbestaetigt' : null);
        if (!order.sent) throw Object.assign(new Error('unbestätigt'), { own: { code: 'nichtBestaetigt', text: ok === false ? 'Die Schnittstelle meldet, dass das Telegramm nicht angekommen ist.' : 'Die Schnittstelle hat das Telegramm nicht bestätigt.' } });
      });
      outcome(order, 'done');
    } catch (e) {
      if (e?.name === 'AbortError' && !order.loading) return outcome(order, 'cancelled');
      outcome(order, 'error', e?.own ?? (e?.extra?.code ? { code: e.extra.code, text: e.message } : base.failure(e)));
    } finally { queue?.dispose(); lease?.release(); }
  }

  return {
    active: () => active,
    actions: {
      telegrammSenden({ prj, gruppenadresse, wert, freigabe }, check, onOrder) {
        const { connection, linked, view, ziel, stand } = planned(prj, gruppenadresse, wert);
        if (freigabe === undefined) {
          return { gruppenadresse: view, verbindung: connection, verknuepfteGeraete: linked.slice(0, SHOWN), ...(linked.length > SHOWN && { weitereGeraete: linked.length - SHOWN }), wirkung: 'Alles, was auf diese Gruppenadresse hört, reagiert sofort. Es kann etwas schalten oder sich bewegen.',
            hinweis: 'Noch ist nichts gesendet. Dem Nutzer Gruppenadresse, Name, Wert und mögliche Wirkung nennen und sein Ja abwarten, dann noch einmal mit „freigabe“ aufrufen.', ...approvals.give({ prj, aktion: 'senden', ziel, stand, verbindung: connection.verbindung }) };
        }
        const approval = approvals.find(freigabe, { prj, aktion: 'senden', ziel, verbindung: connection.verbindung });
        if (approval.stand !== stand) throw refuse('Wert oder Gruppenadresse sind andere als beim Vorbereiten. Bitte neu vorbereiten.', 'freigabeUngueltig');
        base.notBusy();
        approvals.used(freigabe);
        const order = { prj, writes: true, need: BUS_NEEDS.telegrammSenden, art: 'telegramm senden', target: view, connection, state: 'running', error: null, loading: false, sent: null, stop: new AbortController() };
        order.cancel = () => order.stop.abort();
        order.view = () => (order.state === 'running' ? {} : { ...(order.error && { fehler: order.error }), ergebnis: order.state === 'done' ? { gesendet: true, hinweis: `${order.sent === true ? 'Das Telegramm war auf dem Bus.' : 'Das Telegramm ging ins Netz, über Routing kommt keine Bestätigung vom Bus.'} Ob ein Gerät reagiert hat, sagt das nicht.` } : { gesendet: order.loading ? null : false, ...(order.loading && { hinweis: 'Ob das Telegramm auf dem Bus war, ist unbekannt. Nicht von selbst wiederholen.' }) } });
        active = order;
        order.settled = run(order, approval, { gruppenadresse, wert }, check).finally(() => { active = null; });
        return base.add(order, check, onOrder);
      },
    },
  };
}
