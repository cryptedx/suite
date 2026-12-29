// Startet die fertige App mit leerem Datenordner und ohne Netz (nur dieser Mac). Der Editor sucht beim Start sonst von selbst nach KNX-Geräten.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as warte } from 'node:timers/promises';

const PROFIL = `(version 1)
(allow default)
(deny network*)
(allow network* (local unix-socket))
(allow network* (remote unix-socket))
(allow network-bind (local ip "localhost:*"))
(allow network-inbound (local ip "localhost:*"))
(allow network-outbound (remote ip "localhost:*"))
`;
const SPERRE_GREIFT = "const s=require('node:dgram').createSocket('udp4');const e=(x)=>process.exit(x?.code==='EPERM'?0:1);s.on('error',e);s.send('x',9,'239.255.255.250',e)";

export async function probestart(app, { sekunden = 40 } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'openknx-nightly-'));
  const profil = path.join(tmp, 'netz.sb');
  const daten = path.join(tmp, 'daten');
  const lies = () => { try { return fs.readFileSync(path.join(daten, 'suite', 'logs', 'suite.log'), 'utf8'); } catch { return ''; } };
  const fehler = (t) => new Error(`${t}\n${lies().slice(-1500)}`);
  let kind = null;
  try {
    fs.writeFileSync(profil, PROFIL);
    if (spawnSync('/usr/bin/sandbox-exec', ['-f', profil, process.execPath, '-e', SPERRE_GREIFT], { timeout: 10_000 }).status !== 0) throw new Error('Die Netzsperre greift nicht, kein Probestart.');
    const programm = path.join(app, 'Contents', 'MacOS', path.basename(app, '.app'));
    // --no-sandbox: Chromiums eigene Sandbox lässt sich nicht in eine zweite schachteln. Nur für diese Probe.
    kind = spawn('/usr/bin/sandbox-exec', ['-f', profil, programm, '--no-sandbox', '--data', daten], {
      stdio: 'ignore', env: { ...process.env, OPENKNX_VIRTUAL_ISOLATED: '1', OPENKNX_UPDATE_CHANNEL: '', OPENKNX_NIGHTLY_PROBE: '1' },
    });
    const ende = new Promise((r) => { kind.on('exit', (code) => r(code)); kind.on('error', () => r(-1)); });
    let gesund = false;
    for (const bis = Date.now() + sekunden * 1000; !gesund && kind.exitCode === null && Date.now() < bis; await warte(300)) {
      const url = /Suite auf (http:\/\/127\.0\.0\.1:\d+)/.exec(lies())?.[1];
      if (url) gesund = await fetch(`${url}/_health`, { signal: AbortSignal.timeout(3000) }).then((r) => r.status === 200, () => false);
    }
    if (!gesund) throw fehler('Die App ist nicht richtig gestartet.');
    await warte(1500);
    kind.kill('SIGTERM');
    const code = await Promise.race([ende, warte(20_000, 'zu lange', { ref: false })]);
    if (code !== 0 || !/ beendet\n$/.test(lies())) throw fehler(`Die App hat sich nicht sauber beendet (${code}).`);
    if (/Unerwarteter Fehler/.test(lies())) throw fehler('Fehler im Protokoll:');
  } finally {
    if (kind && kind.exitCode === null && kind.signalCode === null) kind.kill('SIGKILL');
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
