// In einer gesicherten Sitzung zählt nur, was gesichert ankam. Aufbau und Warten nach dem Neustart laufen teils offen und müssen weiter gehen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLData, parseLData } from '../../src/shared/core/line-scan.js';
import { createDeviceSession } from '../../src/shared/core/prog-mode.js';
import { scanLine } from '../../src/shared/core/line-scan.js';
import { createSecureSession } from '../../src/shared/server/knx-secure/session.js';
import { isSecureTpdu, openData, openSyncReq, sealData, sealSyncRes } from '../../src/shared/server/knx-secure/apdu.js';
import { secureLink } from '../../src/editor/server/knxip/secure-link.js';

const IA = 0x1105;
const ICH = 0x11fe;
const KEY = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const ECHT = [0, 0x83, 1, 2, 3, 4];

/** Ein Gerät mit Tool Key. `falsch`: vor jeder gesicherten Antwort kommt eine offene mit falschem Inhalt, `nur` lässt die echte weg. */
function geraet({ falsch = false, nur = false } = {}) {
  const hoerer = new Set();
  const offen = [];
  let folge = 5000;
  let seq = 0;
  const melde = (dst, tpci, apdu) => { const c = buildLData({ dst, tpci, apdu, code: 0x29 }); c[4] = IA >> 8; c[5] = IA & 0xff; for (const h of [...hoerer]) h(c); };
  const antworte = (f, plain, sicher) => {
    const nummer = f.tpci & 0x40 ? 0x40 | (seq << 2) : 0;
    if (f.tpci & 0x40) seq = (seq + 1) & 15;
    if (sicher && falsch && plain[1] === 0xd6) melde(ICH, nummer | (plain[0] & 3), [...plain.slice(1, -4), 9, 9, 9, 9]);
    if (sicher && nur && plain[1] === 0xd6) return;
    const t = sicher ? sealData({ key: KEY, seq: folge++, src: IA, dst: ICH, tool: true, plainTpdu: Uint8Array.from([nummer | plain[0], ...plain.slice(1)]) }) : [nummer | plain[0], ...plain.slice(1)];
    melde(ICH, t[0], [...t.slice(1)]);
  };
  const link = {
    ia: ICH, maxApdu: 254, confirms: false, listen(fn) { hoerer.add(fn); return () => hoerer.delete(fn); },
    async send(cemi) {
      const f = parseLData(cemi);
      queueMicrotask(() => {
        if (f.dst !== IA || f.group) return;
        if (f.tpci === 0x80) { seq = 0; return; }
        if (f.tpci & 0x80) return;
        if (f.tpci & 0x40) melde(ICH, 0xc2 | (f.tpci & 0x3c), []);
        let tpdu = Uint8Array.from([f.tpci, ...f.apdu]);
        const sicher = isSecureTpdu(tpdu);
        if (sicher) {
          const s = openSyncReq({ key: KEY, src: ICH, dst: IA, tpdu });
          if (s.ok) {
            const t = sealSyncRes({ key: KEY, random: Uint8Array.from([1, 2, 3, 4, 5, 6]), src: IA, dst: ICH, tpci: f.tpci & 0x40 ? 0x40 | (seq << 2) : 0, challenge: s.challenge, remote: folge, local: s.seq + 1 });
            if (f.tpci & 0x40) seq = (seq + 1) & 15;
            melde(ICH, t[0], [...t.slice(1)]);
            return;
          }
          tpdu = openData({ key: KEY, src: ICH, dst: IA, tpdu }).plainTpdu;
        }
        const apci = ((tpdu[0] & 3) << 8) | tpdu[1];
        if (!sicher) offen.push(apci);
        if (apci === 0x300) antworte(f, [3, 0x40, 0x07, 0xb0], sicher);
        if (apci === 0x3d5) antworte(f, [3, 0xd6, tpdu[2], tpdu[3], 0x10, 1, ...ECHT], sicher);
      });
      return { ok: true, sentAt: Date.now() };
    },
  };
  return { link, offen };
}
const zugang = { keys: () => ({ toolKey: KEY, loaded: null, writing: null, fdsk: null }), sequence: () => 0, persist() {} };
const zeiten = { replyMs: 150, ackMs: 100, conMs: 100, repeats: 0, appRetries: 0 };


const sitzung = (g) => {
  const sec = secureLink(g.link, { ia: IA, access: zugang, timing: { secureSyncMs: 300, secureSyncGapMs: 0 } });
  const prov = sec.link.secureFor(IA);
  return { prov, s: createDeviceSession({ link: { ...sec.link, secureFor: () => prov }, ia: IA, own: ICH, timing: { ...zeiten, readyMinMs: 1, restartMs: 200, probeMs: 100 }, maxApdu: 254 }) };
};
const lies = async (s) => [...await s.readProp(11, 0)];

test('eine gesicherte Sitzung kommt zustande und liest gesichert', async () => {
  const g = geraet();
  const { s } = sitzung(g);
  await s.open();
  assert.deepEqual(await lies(s), ECHT);
  assert.deepEqual([...new Set(g.offen)], [0x300], 'offen geht nur die Maskenabfrage hinaus');
  await s.close();
});

test('eine offene Antwort zählt in der gesicherten Sitzung nicht', async () => {
  const { s } = sitzung(geraet({ falsch: true, nur: true }));
  await s.open();
  await assert.rejects(lies(s), (e) => e.code === 'noReply');
  await s.close();
});

test('ohne Verbindung gilt dasselbe, und die echte Antwort kommt durch', async () => {
  const { s, prov } = sitzung(geraet({ falsch: true }));
  await prov.attachCl(s);
  assert.deepEqual([...await s.clReadProp(11, 0, { secured: true })], ECHT);
  await s.close();
});

test('das Warten nach dem Neustart fragt offen und bekommt die offene Antwort', async () => {
  const { s, prov } = sitzung(geraet());
  await s.open();
  assert.equal(await s.waitReady(false), true);
  const klar = buildLData({ dst: ICH, tpci: 0x43, apdu: [0x40, 7, 0xb0], code: 0x29 });
  assert.notDeepEqual(prov.hook.open(klar), klar, 'danach gilt die Sperre wieder');
  await s.close();
});

test('der Linien-Scan eines gesicherten Geräts glaubt offenen Antworten nicht', async () => {
  const scan = async (g) => {
    const sec = secureLink(g.link, { ia: IA, access: zugang, timing: { secureSyncMs: 300, secureSyncGapMs: 0 } });
    const r = await scanLine({ line: '0.0', targets: [IA], link: sec.link, details: true, application: false, timing: { ...zeiten, lateMs: 1, progMs: 1 } });
    return r.found[0];
  };
  assert.match((await scan(geraet())).serial.replace(/\W/g, ''), /^008301020304$/);
  assert.equal((await scan(geraet({ falsch: true, nur: true }))).serial, null);
});

test('was nicht zu öffnen ist, wird nur bestätigt: Inhalt weg, Nummer bleibt', () => {
  const hook = createSecureSession().bind({ src: ICH, key: KEY });
  const klar = buildLData({ dst: ICH, tpci: 0x47, apdu: [0xd6, 0, 11, 0x10, 1, 9], code: 0x29 });
  const f = parseLData(hook.open(klar));
  assert.deepEqual([f.tpci, ...f.apdu], [0x47, 0xf1]);
  const gruppe = buildLData({ dst: 0x0801, group: true, tpci: 0, apdu: [0x81], code: 0x29 });
  const quittung = buildLData({ dst: ICH, tpci: 0xc2, code: 0x29 });
  const con = buildLData({ dst: IA, tpci: 0x43, apdu: [0], code: 0x2e });
  for (const c of [gruppe, quittung, con]) assert.equal(hook.open(c), c);
  hook.enable(false);
  assert.equal(hook.open(klar), klar);
});
