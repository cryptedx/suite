// Tageskontingent der KNX Product Search Database: echte Zahlen des Dienstes, aber nie die Kontodaten aus derselben Antwort.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProductSearch } from '../../src/editor/server/store/product-search.js';
import { createProductSearchRoutes } from '../../src/editor/server/routes/product-search.js';

const KONTO = { id: 7, email: 'jemand@example.org', csrfToken: 'geheim' };
const dienst = (antwort, { status = 200, token = 'test-token' } = {}) => {
  const abrufe = [];
  const fetch = async (url, init) => { abrufe.push({ url: String(url), init }); return new Response(JSON.stringify(antwort), { status }); };
  const routes = createProductSearchRoutes(createProductSearch({ token: () => token, fetch, baseUrl: 'https://suche.example' }));
  return { abrufe, hole: () => routes.handle({ method: 'GET', path: 'product-search/quota', t: (s) => s }) };
};

test('Kontingent kommt vom Dienst, Kontodaten bleiben zurück', async () => {
  const d = dienst({ ...KONTO, quota: { used: 9, limit: 10, remaining: 1, resetAt: '2026-12-30T00:00:00+01:00', timezone: 'Europe/Berlin' } });
  assert.deepEqual(await d.hole(), { status: 200, json: { used: 9, limit: 10, remaining: 1, resetAt: '2026-12-29T23:00:00.000Z' } });
  assert.equal(d.abrufe.length, 1);
  assert.equal(d.abrufe[0].url, 'https://suche.example/api/me');
});

test('Grenze 0 heißt unbegrenzt', async () => {
  const d = dienst({ quota: { used: 3, limit: 0, remaining: 0, resetAt: null } });
  assert.deepEqual((await d.hole()).json, { used: 3, limit: 0, remaining: null, resetAt: null });
});

test('Ohne Token kein Abruf, unbekannte Antwort und Serverfehler sind Fehler ohne Wiederholung', async () => {
  const ohne = dienst({}, { token: '' });
  assert.equal((await ohne.hole()).json.code, 'productSearch.noToken');
  assert.equal(ohne.abrufe.length, 0);
  assert.equal((await dienst(KONTO).hole()).json.code, 'productSearch.format');
  const kaputt = dienst({}, { status: 503 });
  assert.equal((await kaputt.hole()).json.code, 'productSearch.http');
  assert.equal(kaputt.abrufe.length, 1);
});
