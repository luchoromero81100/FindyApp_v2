/**
 * health.integration.test.js — Integration tests for the health probes.
 *
 * Verifies that the Express app boots in memory (via tests/helpers/app.js) and:
 *   - GET /health returns 200 { status: 'ok' } without touching the DB.
 *   - GET /health/ready returns 200 { status: 'ready' } when the pool query
 *     resolves, and 503 { status: 'not_ready' } when it rejects — without
 *     leaking the underlying host/IP or error detail. The `pg` Pool.query is
 *     stubbed so no real database connection is opened.
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { loadApp, stubPgQuery, restorePg } = require('./helpers/app');

afterEach(() => restorePg());

test('GET /health → 200 { status: "ok" }', async () => {
  const app = loadApp();
  const res = await request(app).get('/health');

  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('GET /health/ready → 200 { status: "ready" } when SELECT 1 resolves', async () => {
  stubPgQuery(async () => ({ rows: [{ '?column?': 1 }] }));
  const app = loadApp();
  const res = await request(app).get('/health/ready');

  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ready');
});

test('GET /health/ready → 503 { status: "not_ready" } when query rejects, without leaking host', async () => {
  stubPgQuery(async () => { throw new Error('connect ECONNREFUSED 10.0.0.1:5432'); });
  const app = loadApp();
  const res = await request(app).get('/health/ready');

  assert.equal(res.status, 503);
  assert.equal(res.body.status, 'not_ready');
  assert.equal(res.body.error, 'database unavailable');

  // The generic message must not leak the underlying host/IP or error detail.
  const body = JSON.stringify(res.body);
  assert.ok(!body.includes('10.0.0.1'), 'host/IP must not leak in response body');
  assert.ok(!body.includes('ECONNREFUSED'), 'error detail must not leak in response body');
});
