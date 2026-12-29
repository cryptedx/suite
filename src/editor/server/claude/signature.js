// Unterschrift für den Claude-Zugang: Das Geheimnis geht nie über die Leitung, jede Anfrage gilt einmal und nur kurz.
import crypto from 'node:crypto';

export const CLAUDE_PATH = '/api/claude';
export const TIME_HEADER = 'x-claude-time';
export const NONCE_HEADER = 'x-claude-nonce';
export const SIGN_HEADER = 'x-claude-signature';
export const VALID_MS = 60_000;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const SIGN_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_NONCES = 5000;

export const newKey = () => crypto.randomBytes(32).toString('base64url');
export const validKey = (key) => typeof key === 'string' && KEY_RE.test(key);

const mac = (key, parts, body) => {
  const h = crypto.createHmac('sha256', Buffer.from(key, 'base64url'));
  h.update(`${parts.join('\n')}\n`);
  h.update(body);
  return h.digest('base64url');
};
const same = (a, b) => typeof a === 'string' && SIGN_RE.test(a) && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function signRequest(key, body, { now = Date.now(), nonce = crypto.randomBytes(16).toString('base64url') } = {}) {
  const time = String(now);
  return { nonce, headers: { [TIME_HEADER]: time, [NONCE_HEADER]: nonce, [SIGN_HEADER]: mac(key, ['v1', 'anfrage', time, nonce], body) } };
}
export const signAnswer = (key, nonce, status, body) => mac(key, ['v1', 'antwort', nonce, String(status)], body);
export const answerValid = (key, nonce, status, body, signature) => same(signature, signAnswer(key, nonce, status, body));

// Aus einem Browser kommt immer mindestens eines dieser Merkmale mit
const BROWSER = ['origin', 'referer', 'sec-fetch-site', 'sec-fetch-mode', 'cookie'];
export function isClaudeCall(req) {
  const h = req?.headers ?? {};
  return req?.method === 'POST' && req.originalUrl === CLAUDE_PATH && !BROWSER.some((k) => h[k] !== undefined)
    && /^127\.0\.0\.1:\d+$/.test(h.host ?? '') && SIGN_RE.test(h[SIGN_HEADER] ?? '') && NONCE_RE.test(h[NONCE_HEADER] ?? '') && /^\d{13}$/.test(h[TIME_HEADER] ?? '');
}

// readKey liest bei jeder Anfrage neu: Ein gelöschter Schlüssel gilt sofort nicht mehr.
export function createVerifier({ readKey, now = () => Date.now() }) {
  const seen = new Map();
  let reading = null;
  const currentKey = () => (reading ??= Promise.resolve().then(readKey).catch(() => null).finally(() => { reading = null; }));
  const fresh = (time) => Math.abs(now() - time) <= VALID_MS;
  return async function verify(req, body) {
    if (!isClaudeCall(req) || !Buffer.isBuffer(body)) return null;
    const time = req.headers[TIME_HEADER];
    const nonce = req.headers[NONCE_HEADER];
    if (!fresh(Number(time))) return null;
    const key = await currentKey();
    if (!validKey(key) || !same(req.headers[SIGN_HEADER], mac(key, ['v1', 'anfrage', time, nonce], body))) return null;
    for (const [n, until] of seen) if (until < now()) seen.delete(n);
    if (seen.has(nonce) || seen.size >= MAX_NONCES) return null;
    seen.set(nonce, Number(time) + 2 * VALID_MS);
    return { key, nonce };
  };
}
