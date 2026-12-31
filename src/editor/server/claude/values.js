// Werte vom Bus: Gruppenadressen des Projekts abfragen (GroupValueRead) und zeigen, was die App zuletzt mitgehört hat. Ändert keinen Wert.
import { abortError } from '../../../shared/core/abort.js';
import { buildGroupCemi, parseCemi, parseGroupAddress } from '../../../shared/core/cemi.js';
import { gaNumber, gaOf, gaSecurity, walkGa } from '../../../shared/core/group-addresses.js';
import { gaSecure } from '../../../shared/core/group-security.js';
import { iaText, KNXIP_MULTICAST } from '../../../shared/core/knxip.js';
import { dptInfo } from '../../../shared/core/dpt-spec.js';
import { deviceName } from '../../../shared/core/device-label.js';
import { createSendQueue } from '../../../shared/core/scan-transport.js';
import { decodeDpt } from '../../core/dpt-codec.js';
import { forTarget, guardLink, openToolLink } from '../knxip/tool-link.js';
import { BUS_NEEDS } from './access.js';
import { STALE } from './approvals.js';
import { bad, only, refuse } from './device.js';
import { pageOf } from './pages.js';
import { CODE_FREE_DPTS, looksSecret } from './secrets.js';
import { meaning, SCENES } from './send.js';

export const MAX_READS = 20;
// `gapMs` schont den Bus, `replyMs` läuft ab der letzten Anfrage, `moreMs` wartet auf ein zweites Gerät, das anders antwortet
const TIMING = { gapMs: 200, conMs: 3000, replyMs: 3000, moreMs: 300, limitMs: 60_000 };
const SMALL_BITS = 6;

export const STATES = { got: 'Wert erhalten', none: 'keine Antwort', rejected: 'nicht auf dem Bus', lost: 'keine Verbindung', unasked: 'nicht gefragt', stopped: 'abgebrochen' };
const { got: GOT, none: NONE, rejected: REJECTED, lost: LOST, unasked: UNASKED, stopped: STOPPED } = STATES;
const TIME_UP = { code: 'zeitlimit', text: 'Das Lesen hat zu lange gedauert und wurde beendet.' };
const UNCONFIRMED = { code: 'nichtBestaetigt', text: 'Die Schnittstelle bestätigt die Anfrage nicht.' };
const own = (reason) => Object.assign(new Error(reason.code), { own: reason });

const datentypOf = (dpt) => { const i = dpt ? dptInfo(dpt) : null; return i ? [i.number, i.name].filter(Boolean).join(' ') : null; };

// Passt das Telegramm in Form und Länge zum Datentyp? Kurze Werte stecken im Telegrammkopf, `bits: null` heißt beliebig lang.
const fits = ({ bits }, { data, small }) => (bits === null ? !small && data.length > 0 : bits <= SMALL_BITS ? small === true && data.length === 1 : !small && data.length === bits / 8);

// Was auf dem Bus stand, nach dem Datentyp im Projekt. Passt er nicht, nur die Bytes: Ein geratener Wert wäre schlimmer als keiner.
export function valueView(dpt, t) {
  const { data } = t;
  const bytes = Buffer.from(data).toString('hex');
  const info = dpt ? dptInfo(dpt) : null;
  if (!info || info.sub === null) return { wert: null, bytes, hinweis: 'Die Gruppenadresse hat im Projekt keinen genauen Datentyp (wie 1.001), deshalb nur die Bytes.' };
  const r = fits(info, t) ? decodeDpt(dpt, data) : null;
  if (!r || r.error) return { wert: null, bytes, hinweis: 'Die Bytes passen nicht zum Datentyp im Projekt, oder die App kann ihn nicht umrechnen.' };
  const means = meaning(info, { bytes: data });
  // In den Feldern einer Szene zählte sie ab 0, überall sonst ab 1
  const fields = r.value && typeof r.value === 'object' && !Object.hasOwn(SCENES, info.main) ? r.value : null;
  return { wert: r.text.replace(/\p{Cc}+/gu, ' ').trim(), ...(means && { bedeutung: means }), ...(fields && { felder: fields }), bytes };
}

export function createValueActions({ store, lane, telegramLog, lastValues, guardTexts = () => new Set(), approvals, base, timing = {} }) {
  const T = { ...TIMING, ...timing };
  let active = null;
  // Klingt der Name geheim, war nur der Datentyp unverdächtig. Passt der Wert nicht dazu, kann in den Bytes doch ein Code stecken.
  const shownValue = ({ node, secretName, hidden }, t) => {
    if (hidden) return { gesperrt: true };
    const view = valueView(node.dpt, t);
    return secretName && view.wert === null ? { gesperrt: true, hinweis: 'Der Wert passt nicht zum Datentyp und könnte ein Code oder Passwort sein. Zu sehen ist er nur im Fenster der App.' } : view;
  };

  // Alle Gruppenadressen des Projekts nach ihrer Nummer. `lock` sagt, warum ihr Wert nur im Fenster zu sehen ist.
  function groupsIn(p) {
    const out = new Map();
    const texts = guardTexts();
    walkGa(p.groupAddresses, (node, level, main, middle, chain) => {
      if (level !== 'ga') return;
      const number = main ? gaNumber(main, middle, node) : node.address;
      const info = dptInfo(node.dpt ?? '');
      const names = [node, ...(chain ?? [main, middle])].map((x) => x?.name);
      const secretName = names.some(looksSecret);
      const secret = info?.main === 15 || (secretName && !(info && info.sub !== null && CODE_FREE_DPTS.has(String(info.main))));
      const secure = gaSecure({ security: gaSecurity(node, [middle, main].filter(Boolean)), keyed: node.keyed === true });
      out.set(number, { node, number, secretName, lock: secure ? 'nurImFenster' : secret || texts.has(number) ? 'gesperrterWert' : null });
    });
    return out;
  }
  const headOf = (p, { node }) => ({ adresse: gaOf(p.groupAddresses, node.id).text, name: node.name ?? '', datentyp: datentypOf(node.dpt) });
  const senderIn = (p, src) => { const adresse = iaText(src); const d = (p.devices ?? []).filter((x) => x.address === adresse); return { adresse, ...(d.length === 1 && { name: deviceName(d[0]) }) }; };

  function planned(prj, wishes) {
    if (!Array.isArray(wishes) || !wishes.length || wishes.length > MAX_READS || wishes.some((w) => typeof w !== 'string' || !w)) throw bad(`„gruppenadressen“ muss eine Liste mit 1 bis ${MAX_READS} Gruppenadressen sein.`);
    const p = store.readProjectShared(prj);
    const all = groupsIn(p);
    const byId = new Map([...all.values()].map((g) => [g.node.id, g]));
    const targets = wishes.map((wish) => {
      const hit = byId.get(wish) ?? all.get(parseGroupAddress(wish));
      const g = only('Eine der Gruppenadressen gibt es im Projekt nicht.', '')(hit && Number.isInteger(hit.number) && hit.number > 0 ? [hit] : []);
      const view = headOf(p, g);
      if (g.lock === 'nurImFenster') throw refuse(`${view.adresse} ist gesichert (KNX Secure). Lesen geht dort nur im Fenster der App.`, 'nurImFenster');
      if (g.lock) throw refuse(`Der Wert von ${view.adresse} könnte ein Code oder Passwort sein. Das geht nur im Fenster der App.`, 'gesperrterWert');
      return { ...g, view };
    });
    if (new Set(targets.map((g) => g.number)).size !== targets.length) throw bad('Jede Gruppenadresse darf nur einmal vorkommen.');
    return { p, targets, connection: base.fixedConnection(prj), ziel: targets.map((g) => g.node.id).join(), stand: JSON.stringify(targets.map((g) => [g.node.id, g.number, g.node.dpt ?? null, g.secretName])) };
  }

  // Wurde eine Adresse gesperrt oder geändert, während die Antwort ausstand? Dann bleibt ihr Wert verborgen.
  function hideChanged({ prj, entries }) {
    let now = new Map();
    try { now = groupsIn(store.readProjectShared(prj)); } catch { /* gesperrt oder weg: nichts zeigen */ }
    for (const e of entries) { const g = now.get(e.number); e.hidden = g?.node.id !== e.node.id || !!g.lock || g.secretName !== e.secretName || g.node.dpt !== e.node.dpt; }
  }

  async function run(order, approval, wishes, check) {
    const { prj, entries, stop } = order;
    const open = () => entries.filter((e) => e.state === null);
    const left = (state, unasked = state) => { for (const e of open()) e.state = e.asked ? state : unasked; };
    let timeUp = false;
    const limit = setTimeout(() => { timeUp = true; stop.abort(); }, T.limitMs);
    let lease = null;
    let queue = null;
    let guard = null;
    let off = null;
    let wake = () => {};
    const pause = (ms, until = () => false) => new Promise((resolve, reject) => {
      const { signal } = guard;
      const end = (fn, v) => { clearTimeout(timer); signal.removeEventListener('abort', gone); wake = () => {}; fn(v); };
      const gone = () => end(reject, guard.failure() ?? abortError());
      const timer = setTimeout(() => end(resolve), ms);
      wake = () => { if (until()) end(resolve); };
      if (signal.aborted) gone(); else { signal.addEventListener('abort', gone, { once: true }); wake(); }
    });
    function hear(cemi) {
      const t = parseCemi(cemi);
      if (t?.kind !== 'ind' || !t.group || t.service !== 'response') return;
      const e = entries.find((x) => x.number === t.dst);
      if (!e?.asked) return;
      const same = e.answers.some((a) => a.t.src === t.src && a.t.small === t.small && Buffer.from(a.t.data).equals(Buffer.from(t.data)));
      if (same || e.answers.length >= MAX_READS) return;
      e.answers.push({ t, at: new Date().toISOString() });
      e.state = GOT;
      lastValues.receive(prj, t);
      wake();
    }
    try {
      await telegramLog.run({ kind: 'mcp-group-read', device: null, project: prj, ga: entries.map((e) => e.view.adresse).join(' ') }, async () => {
        const key = approval.verbindung;
        const forIa = forTarget(null, key, store.backboneMulticast(prj) ?? KNXIP_MULTICAST, prj);
        const bus = lane.pick(key, forIa);
        lease = await bus.acquire({ key, forIa, signal: stop.signal });
        const { link } = await openToolLink(bus, { reserved: lane.reserved, signal: stop.signal, project: prj });
        guard = guardLink(link, stop.signal);
        off = link.listen(hear);
        const halted = new Promise((_, reject) => { guard.signal.addEventListener('abort', () => reject(guard.failure() ?? abortError()), { once: true }); });
        halted.catch(() => {});
        queue = createSendQueue({ link, conMs: T.conMs, signal: guard.signal });
        for (const [i, e] of entries.entries()) {
          if (i) await pause(T.gapMs);
          // Verbinden und Warten dauern: Gilt vor jeder Anfrage noch, was vorbereitet war?
          check();
          const now = planned(prj, wishes);
          if (now.stand !== approval.stand || now.connection.verbindung !== key) throw own(STALE);
          if (guard.signal.aborted) throw guard.failure() ?? abortError();
          e.asked = true;
          lastValues.expectRead(prj, e.number); // sonst bekäme das Projekt eines laufenden Gruppenmonitors die Antwort auch
          // Die Schlange selbst wartet auch nach einem Abbruch noch auf die Bestätigung
          const { ok, unconfirmed } = await Promise.race([queue.send(buildGroupCemi({ dst: e.number, service: 'read' })), halted]);
          if (unconfirmed) order.unconfirmed = true;
          else if (ok === false) e.state ??= REJECTED;
          else if (ok !== true && e.state !== GOT) {
            // Diese Schnittstelle nimmt nichts mehr an. Auf schon Bestätigtes kann noch eine Antwort kommen.
            order.error = UNCONFIRMED;
            for (const x of entries.slice(i)) x.state = LOST;
            break;
          }
        }
        await pause(T.replyMs, () => !open().length);
        await pause(T.moreMs);
      });
      left(NONE);
      order.state = order.error ? 'error' : 'done';
    } catch (e) {
      const cause = guard?.failure() ?? e;
      if (timeUp) { if (guard) left(STOPPED, UNASKED); else left(LOST); order.state = 'error'; order.error = TIME_UP; return; }
      if (cause?.name === 'AbortError') { left(STOPPED, UNASKED); order.state = 'cancelled'; order.error = null; return; }
      // Von der App selbst abgelehnt (Recht, Projektstand): Das liegt nicht an der Verbindung
      const denied = cause?.own === STALE ? STALE : cause?.extra?.code ? { code: cause.extra.code, text: cause.message } : null;
      if (denied && denied.code !== 'verbindungNichtErreichbar') left(STOPPED, UNASKED); else left(LOST);
      order.state = 'error';
      order.error = denied ?? cause?.own ?? connectionError(cause);
    } finally { hideChanged(order); clearTimeout(limit); off?.(); guard?.stop(); queue?.dispose(); lease?.release(); }
  }
  // Die Texte der übrigen Aufträge sprechen vom Gerät. Hier fehlt die Verbindung, ein Gerät ist nicht im Spiel.
  function connectionError(e) {
    const { code, text } = base.failure(e);
    return ['timeout', 'noReply', 'refused'].includes(code) ? { code: 'connect', text: 'Die Verbindung zum Bus ist fehlgeschlagen.' } : { code, text };
  }

  function entryView(p, order, e) {
    const [first, ...more] = e.answers;
    const answer = ({ t, at }) => ({ ...shownValue(e, t), von: senderIn(p, t.src), zeit: at });
    const zustand = e.state ?? (e.asked ? 'wartet' : UNASKED);
    if (first) {
      const main = answer(first);
      const differ = more.some((a) => a.t.small !== first.t.small || !Buffer.from(a.t.data).equals(Buffer.from(first.t.data)));
      const hints = [main.hinweis, differ && 'Mehrere Geräte antworten verschieden.'].filter(Boolean);
      return { ...e.view, zustand, ...main, ...(hints.length && { hinweis: hints.join(' ') }), ...(more.length && { weitere: more.map(answer) }) };
    }
    const hint = { [NONE]: `Niemand hat geantwortet. Oft fehlt nur an allen verknüpften Objekten das Lesen-Flag, dann ist nichts kaputt.${order.unconfirmed ? ' Über Routing gibt es außerdem keine Bestätigung, dass die Anfrage auf dem Bus war.' : ''}`, [REJECTED]: 'Die Schnittstelle meldet, dass die Anfrage nicht angekommen ist.' }[zustand];
    return { ...e.view, zustand, ...(hint && { hinweis: hint }) };
  }

  return {
    active: () => active,
    actions: {
      werteLesen({ prj, gruppenadressen, freigabe }, check, onOrder) {
        const { p, targets, connection, ziel, stand } = planned(prj, gruppenadressen);
        if (freigabe === undefined) {
          return { gruppenadressen: targets.map((g) => g.view), verbindung: connection, wirkung: 'Fragt jede Adresse einmal am Bus ab und ändert keinen Wert. Die Antworten sieht der ganze Bus: Ein Objekt mit Aktualisieren-Flag übernimmt sie.',
            hinweis: 'Noch ist nichts gesendet. Dem Nutzer Gruppenadressen und Verbindung nennen und sein Ja abwarten, dann noch einmal mit „freigabe“ aufrufen.', ...approvals.give({ prj, aktion: 'lesen', ziel, stand, verbindung: connection.verbindung }) };
        }
        const approval = approvals.find(freigabe, { prj, aktion: 'lesen', ziel, verbindung: connection.verbindung });
        if (approval.stand !== stand) throw refuse('Eine Gruppenadresse wurde seit dem Vorbereiten geändert. Bitte neu vorbereiten.', 'freigabeUngueltig');
        base.notBusy();
        approvals.used(freigabe);
        const order = { prj, art: 'werte lesen', need: BUS_NEEDS.werteLesen, targets: targets.map((g) => g.view), connection, state: 'running', error: null, unconfirmed: false, stop: new AbortController(), entries: targets.map((g) => ({ ...g, asked: false, state: null, answers: [] })) };
        order.cancel = () => order.stop.abort();
        order.progress = () => ({ phase: 'values', unit: 'addresses', done: order.entries.filter((e) => e.asked).length, total: order.entries.length });
        order.view = () => (order.state === 'running' ? {} : { ...(order.error && { fehler: order.error }), ergebnis: { erhalten: order.entries.filter((e) => e.state === GOT).length, werte: order.entries.map((e) => entryView(p, order, e)) } });
        active = order;
        order.settled = run(order, approval, gruppenadressen, check).finally(() => { active = null; });
        return base.add(order, check, onOrder);
      },
      letzteWerte({ prj, ...q }) {
        const p = store.readProjectShared(prj);
        const all = groupsIn(p);
        const heard = Object.entries(lastValues.get(prj).values ?? {}).map(([n, v]) => ({ g: all.get(Number(n)), v }));
        const known = heard.filter((x) => x.g).sort((a, b) => b.v.rev - a.v.rev);
        const list = known.map(({ g, v }) => ({ ...headOf(p, g), ...(g.lock ? { gesperrt: true } : shownValue(g, v)), art: v.service === 'response' ? 'Antwort' : 'geschrieben', ...(v.dir === 'out' ? { vonDieserApp: true } : { von: senderIn(p, v.src) }), zeit: v.time }));
        return { ...pageOf(list, q, ['adresse', 'name', 'datentyp']), ...(heard.length > known.length && { nichtImProjekt: heard.length - known.length }),
          hinweis: 'Nur was die App seit ihrem Start mitgehört hat: solange im Fenster der Gruppenmonitor läuft oder sie selbst Werte liest. Fehlt eine Gruppenadresse, heißt das nicht, dass dort nichts kam. Ein alter Wert kann überholt sein, siehe „zeit“.' };
      },
    },
  };
}
