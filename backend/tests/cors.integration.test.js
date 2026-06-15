/**
 * cors.integration.test.js — Integration tests for the CORS allow-list.
 *
 * Covers task 01: cors() is configured with an origin allow-list driven by
 * env.CORS_ALLOWED_ORIGINS. We assert the three required behaviours:
 *   1. An allowed Origin receives the Access-Control-Allow-Origin header.
 *   2. A disallowed Origin does NOT receive it and does NOT cause a 500.
 *   3. A request without an Origin header works (GET /health → 200).
 *
 * To make the allow-list deterministic regardless of the developer's
 * environment, we set process.env.CORS_ALLOWED_ORIGINS BEFORE loadApp() and
 * clear the require cache for config/env.js and src/app.js so they re-read it.
 */

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const path = require('path');

const { loadApp } = require('./helpers/app');

const ALLOWED_ORIGIN = 'https://findy-7c692.web.app';
const DISALLOWED_ORIGIN = 'https://evil.example.com';

/**
 * Loads a fresh app instance with a deterministic CORS allow-list. Clearing the
 * require cache for env.js and app.js ensures the new env value is picked up
 * even though both modules are cached from earlier requires.
 */
function loadAppWithAllowList(origins) {
  process.env.CORS_ALLOWED_ORIGINS = origins;
  delete require.cache[require.resolve(path.join(__dirname, '..', 'src', 'config', 'env.js'))];
  delete require.cache[require.resolve(path.join(__dirname, '..', 'src', 'app.js'))];
  return loadApp();
}

test('allowed Origin receives Access-Control-Allow-Origin header', async () => {
  const app = loadAppWithAllowList(`${ALLOWED_ORIGIN},http://localhost:8080`);
  const res = await request(app).get('/health').set('Origin', ALLOWED_ORIGIN);

  assert.equal(res.status, 200);
  assert.equal(res.headers['access-control-allow-origin'], ALLOWED_ORIGIN);
});

test('disallowed Origin does not receive CORS header and does not 500', async () => {
  const app = loadAppWithAllowList(`${ALLOWED_ORIGIN},http://localhost:8080`);
  const res = await request(app).get('/health').set('Origin', DISALLOWED_ORIGIN);

  assert.equal(res.headers['access-control-allow-origin'], undefined);
  assert.notEqual(res.status, 500);
  assert.equal(res.status, 200);
});

test('request without Origin header works (GET /health 200)', async () => {
  const app = loadAppWithAllowList(`${ALLOWED_ORIGIN},http://localhost:8080`);
  const res = await request(app).get('/health');

  assert.equal(res.status, 200);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});
