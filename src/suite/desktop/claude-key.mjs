// Der Schlüssel des MCP-Servers liegt im Anmelde-Schlüsselbund. Ohne Eintrag ist der Zugang aus.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { newKey, validKey } from '../../editor/server/claude/signature.js';

const SECURITY = '/usr/bin/security';
const ACCOUNT = 'claude-code';
// Der Probelauf bekommt einen eigenen Eintrag, damit er den echten Zugang weder braucht noch einschaltet
export const serviceOf = (env = process.env) => `OpenKNX Suite Nightly Claude-Zugang${env.OPENKNX_NIGHTLY_PROBE ? ' (Probe)' : ''}`;

const NOT_FOUND = 44; // errSecItemNotFound, wie security es meldet

// null heißt sicher „kein Eintrag“. Lässt sich der Schlüsselbund nicht lesen, ist das ein Fehler: Der Zugang könnte trotzdem an sein.
export function readClaudeKey(service = serviceOf()) {
  return new Promise((resolve, reject) => {
    // Bei gesperrtem Schlüsselbund fragt macOS nach
    execFile(SECURITY, ['find-generic-password', '-s', service, '-a', ACCOUNT, '-w'], { timeout: 5000 }, (e, out) => {
      if (e && e.code !== NOT_FOUND) { reject(new Error('Der Schlüsselbund lässt sich gerade nicht lesen.')); return; }
      const key = e ? '' : String(out).trim();
      resolve(validKey(key) ? key : null);
    });
  });
}

// Über die Standardeingabe: In der Prozessliste stünde der Schlüssel sonst kurz offen da
function security(line) {
  return new Promise((resolve, reject) => {
    const p = spawn(SECURITY, ['-i'], { stdio: ['pipe', 'ignore', 'ignore'], timeout: 15_000 });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error('Der Schlüsselbund hat den Eintrag nicht angenommen.'))));
    p.stdin.on('error', () => {}); // endet security vorzeitig, meldet es „close“
    p.stdin.end(`${line}\n`);
  });
}
export async function createClaudeKey(service = serviceOf()) {
  const key = newKey();
  await security(`add-generic-password -U -s "${service}" -a "${ACCOUNT}" -T ${SECURITY} -w "${key}"`);
  if ((await readClaudeKey(service)) !== key) throw new Error('Der Eintrag im Schlüsselbund lässt sich nicht lesen.');
}
export async function removeClaudeKey(service = serviceOf()) {
  await security(`delete-generic-password -s "${service}" -a "${ACCOUNT}"`).catch(() => {});
  return !(await readClaudeKey(service));
}
// Ohne Wartepause, für die letzte Prüfung vor dem Speichern: Dazwischen soll nichts anderes laufen. Dauert um die 20 ms.
export function readClaudeKeyNow(service = serviceOf()) {
  try {
    const key = String(execFileSync(SECURITY, ['find-generic-password', '-s', service, '-a', ACCOUNT, '-w'], { timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
    return validKey(key) ? key : null;
  } catch { return null; }
}
// Der Startbefehl des MCP-Servers, wie ihn nightly/nightly.mjs beim Bauen in die App schreibt
export function readStart(file, exists = fs.existsSync) {
  try {
    const { command, script } = JSON.parse(fs.readFileSync(file, 'utf8')).mcp;
    return [command, script].every((x) => typeof x === 'string' && path.isAbsolute(x) && exists(x)) ? { command, args: [script, 'mcp'] } : null;
  } catch { return null; }
}
export const claudeKeyStore = ({ platform = process.platform, startFile = null } = {}) => (platform === 'darwin' ? { start: () => (startFile ? readStart(startFile) : null), read: () => readClaudeKey(), readNow: () => readClaudeKeyNow(), create: () => createClaudeKey(), remove: () => removeClaudeKey() } : null);
