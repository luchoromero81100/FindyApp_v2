/**
 * rateLimit.integration.test.js — Integration tests for the public rate limiter.
 *
 * Covers task 02: express-rate-limit is applied ONLY to the public router
 * (/api/public). We assert:
 *   1. Requests below the limit are NOT throttled (they may 404, but not 429).
 *   2. Once PUBLIC_RATE_LIMIT_MAX is exceeded in the window, the next request
 *      to the public router gets 429 with a Spanish JSON { error: '...' }.
 *   3. /health is NOT affected by the limiter, even past the limit.
 *
 * Strategy (documented in REPORT.md):
 *   We lower PUBLIC_RATE_LIMIT_MAX to a small number by setting process.env
 *   BEFORE loadApp() and clearing the require cache for config/env.js and
 *   src/app.js (same pattern as cors.integration.test.js) so both re-read it.
 *
 *   Hitting /api/public/<slug> would normally resolve the slug against the DB.
 *   To isolate the limiter we stub pg so publicLinks queries return no rows:
 *   the slug then yields a 404, but crucially the limiter runs FIRST and any
 *   request over the limit returns 429 before reaching the DB. So below the
 *   limit we accept any non-429 status (typically 404), and over the limit we
 *   require 429.
 *
 *   After the suite we restore env to the seeded defaults and clear the cache
 *   again so other test files (cors, smoke) boot a clean, un-throttled app.
 */

'use strict';

const { test, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const path = require('path');

const { loadApp, stubPgQuery, restorePg } = require('./helpers/app');

const ENV_PATH = require.resolve(path.join(__dirname, '..', 'src', 'config', 'env.js'));
const APP_PATH = require.resolve(path.join(__dirname, '..', 'src', 'app.js'));

/**
 * Loads a fresh app instance with deterministic rate-limit settings. Clearing
 * the require cache for env.js and app.js ensures the new env values are picked
 * up even though both modules are cached from earlier requires.
 */
function loadAppWithLimit(max, windowMs) {
  process.env.PUBLIC_RATE_LIMIT_MAX = String(max);
  process.env.PUBLIC_RATE_LIMIT_WINDOW_MS = String(windowMs);
  delete require.cache[ENV_PATH];
  delete require.cache[APP_PATH];
  return loadApp();
}

afterEach(() => restorePg());

// Restore the seeded defaults and reload modules so later test files (cors,
// smoke) don't inherit our low limit or a stale app instance.
after(() => {
  process.env.PUBLIC_RATE_LIMIT_MAX = '120';
  process.env.PUBLIC_RATE_LIMIT_WINDOW_MS = '60000';
  delete require.cache[ENV_PATH];
  delete require.cache[APP_PATH];
});

test('public router throttles after exceeding the limit (429 JSON)', async () => {
  const MAX = 2;
  // Empty rows → slug resolution fails (404), keeping DB out of the picture.
  stubPgQuery(async () => ({ rows: [] }));
  const app = loadAppWithLimit(MAX, 60000);

  // The first MAX requests must NOT be rate-limited (404 is fine).
  for (let i = 0; i < MAX; i += 1) {
    const res = await request(app).get('/api/public/demo/stock/123');
    assert.notEqual(res.status, 429, `request ${i + 1} should not be throttled`);
  }

  // The (MAX + 1)-th request must be throttled.
  const limited = await request(app).get('/api/public/demo/stock/123');
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error, 'Demasiadas solicitudes. Intentá de nuevo más tarde.');
});

test('/health is NOT affected by the public limiter', async () => {
  const MAX = 2;
  const app = loadAppWithLimit(MAX, 60000);

  // Hit /health well past the public limit; it must keep returning 200.
  for (let i = 0; i < MAX + 3; i += 1) {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200, `/health request ${i + 1} should not be throttled`);
  }
});
