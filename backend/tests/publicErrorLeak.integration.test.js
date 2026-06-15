/**
 * publicErrorLeak.integration.test.js — Integration tests for task 03.
 *
 * Covers task 03: the public link context middleware must NOT leak internal
 * error messages to unauthenticated clients. When resolving a public link
 * fails with an internal error (e.g. a DB failure whose message references a
 * secret name or internal host), the 500 response must be a generic, stable
 * message with no `detail` field and no trace of the sensitive string.
 *
 * Strategy:
 *   We stub `pg` Pool.query so the publicLinks lookup rejects with an Error
 *   carrying a sensitive message. publicLinkContext calls
 *   db/queries/publicLinks.getPublicLinkBySlug, which uses the pg pool, so the
 *   rejection propagates into the middleware's final catch handler.
 *
 *   A single request does not trip the public rate limiter (task 02), so we
 *   leave the seeded limit untouched.
 */

'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { loadApp, stubPgQuery, restorePg } = require('./helpers/app');

const SENSITIVE = 'secret la-isla-quanam-password not found at host db.internal';

afterEach(() => restorePg());

test('public route 500 does not leak internal error detail', async () => {
  // Any DB query rejects with a sensitive internal error message.
  stubPgQuery(async () => {
    throw new Error(SENSITIVE);
  });
  const app = loadApp();

  const res = await request(app).get('/api/public/algunslug/bootstrap');

  assert.equal(res.status, 500);
  assert.equal(res.body.error, 'Failed to resolve public link context');
  assert.equal(res.body.detail, undefined);
  assert.ok(
    !JSON.stringify(res.body).includes(SENSITIVE),
    'response body must not contain the sensitive internal error message'
  );
});
