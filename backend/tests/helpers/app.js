/**
 * tests/helpers/app.js — Integration test harness for the Express app.
 *
 * Role:
 *   Boots the Findy Express application (src/app.js) in memory for use with
 *   supertest, WITHOUT touching real services (Firebase, Supabase/Postgres,
 *   Quanam, Secret Manager). It does this by seeding safe/dummy environment
 *   variables BEFORE the app (and its config/env.js) is required.
 *
 *   NOTE: this loads `src/app.js`, NOT `src/server.js`. server.js calls
 *   app.listen(); supertest does not need a real listening port.
 *
 * Hermetic env:
 *   _seedTestEnv() sets dummy defaults (NODE_ENV=test, LOG_LEVEL=error, DB_*
 *   dummies, FIREBASE_PROJECT_ID, USE_SECRET_MANAGER=false, ...) but only for
 *   keys that are NOT already set, so a developer can still override any value
 *   from the real environment. Values mirror backend/.env.test.example.
 *
 * Exports:
 *   - loadApp()            → returns the Express app instance (require cached).
 *   - stubVerifyIdToken()  → opt-in stub for firebase-admin's verifyIdToken.
 *   - restoreFirebase()    → undo the firebase-admin stub.
 *   - stubPgQuery()        → opt-in stub for the `pg` Pool.query.
 *   - restorePg()          → undo the pg stub.
 *
 * How to stub AUTH (firebase-admin) in a test:
 *
 *   const { loadApp, stubVerifyIdToken, restoreFirebase } = require('./helpers/app');
 *   const request = require('supertest');
 *   const { test, afterEach } = require('node:test');
 *
 *   afterEach(() => restoreFirebase());
 *
 *   test('protected route with fake token', async () => {
 *     // Any Bearer token will now resolve to this decoded user.
 *     stubVerifyIdToken(async () => ({ uid: 'u1', email: 'u1@test.dev' }));
 *     const app = loadApp();
 *     await request(app).get('/me').set('Authorization', 'Bearer x').expect(200);
 *   });
 *
 * How to stub the DB (`pg`) in a test:
 *
 *   const { stubPgQuery, restorePg } = require('./helpers/app');
 *   const { afterEach } = require('node:test');
 *
 *   afterEach(() => restorePg());
 *
 *   // Return canned rows for any query; inspect (sql, params) if you need to.
 *   stubPgQuery(async (_sql, _params) => ({ rows: [{ id: 1 }] }));
 *
 * Both stubs are OPT-IN: the real firebase-admin and pg modules are left
 * untouched until a test explicitly calls one of the stub helpers.
 */

'use strict';

/**
 * Seeds safe dummy env vars for tests. Only sets a key if it is not already
 * present in process.env, keeping the harness hermetic but overridable.
 */
function _seedTestEnv() {
  const defaults = {
    // Server
    PORT: '8080',
    NODE_ENV: 'test',
    LOG_LEVEL: 'error',

    // PostgreSQL (dummy — pool is lazy and never connected in these tests)
    DB_HOST: '127.0.0.1',
    DB_PORT: '5432',
    DB_NAME: 'findy_test',
    DB_USER: 'postgres',
    DB_PASSWORD: 'test_password',
    DB_SSL: 'false',
    DB_POOL_MAX: '2',

    // Firebase Admin SDK (dummy — auth must be stubbed in tests)
    FIREBASE_PROJECT_ID: 'findy-test',

    // Secret Manager OFF in tests
    GCP_PROJECT_ID: 'findy-test',
    USE_SECRET_MANAGER: 'false',

    // Dummy tenant secrets (providers are mocked in tests)
    LA_ISLA_QUANAM_USER: 'test_user',
    LA_ISLA_QUANAM_PASSWORD: 'test_password',
    LA_ISLA_SUPABASE_ANON_KEY: 'test_anon_key',

    // TLS
    ALLOW_INSECURE_TLS: 'false',

    // Tenant cache
    TENANT_CACHE_TTL_MS: '60000',
    TENANT_CACHE_MAX_ENTRIES: '500',

    // CORS allow-list (task 01)
    CORS_ALLOWED_ORIGINS: 'https://findy-7c692.web.app,http://localhost:8080',

    // Rate limiting (task 02)
    PUBLIC_RATE_LIMIT_WINDOW_MS: '60000',
    PUBLIC_RATE_LIMIT_MAX: '120',
  };

  for (const [key, value] of Object.entries(defaults)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

/**
 * Boots the Express app with a hermetic test environment.
 * @returns {import('express').Express} the Express application instance.
 */
function loadApp() {
  _seedTestEnv();
  // Required AFTER env seeding so src/config/env.js reads the dummy values.
  return require('../../src/app');
}

// ── firebase-admin stub (opt-in) ──────────────────────────────────────────────

let _firebaseStubbed = false;
let _originalAuth = null;

/**
 * Stubs firebase-admin's `admin.auth().verifyIdToken`. Opt-in: only call this
 * from tests that exercise authenticated routes. Does not initialize a real
 * Firebase app.
 * @param {(idToken: string) => Promise<Object>} impl decoded-token factory.
 */
function stubVerifyIdToken(impl) {
  const admin = require('firebase-admin');
  if (!_firebaseStubbed) {
    _originalAuth = admin.auth;
    _firebaseStubbed = true;
  }
  admin.auth = () => ({
    verifyIdToken: (idToken) => Promise.resolve(impl(idToken)),
  });
}

/** Restores the real firebase-admin `auth` factory. Safe to call if unused. */
function restoreFirebase() {
  if (!_firebaseStubbed) return;
  const admin = require('firebase-admin');
  admin.auth = _originalAuth;
  _firebaseStubbed = false;
  _originalAuth = null;
}

// ── pg stub (opt-in) ──────────────────────────────────────────────────────────

let _pgStubbed = false;
let _originalQuery = null;

/**
 * Stubs `pg`'s `Pool.prototype.query` so no real DB connection is opened.
 * Opt-in: only call this from tests that hit DB-backed routes.
 * @param {(sql: string, params: Array) => Promise<{rows: Object[]}>} impl
 */
function stubPgQuery(impl) {
  const { Pool } = require('pg');
  if (!_pgStubbed) {
    _originalQuery = Pool.prototype.query;
    _pgStubbed = true;
  }
  Pool.prototype.query = function query(sql, params) {
    return Promise.resolve(impl(sql, params));
  };
}

/** Restores the real `pg` Pool.query. Safe to call if unused. */
function restorePg() {
  if (!_pgStubbed) return;
  const { Pool } = require('pg');
  Pool.prototype.query = _originalQuery;
  _pgStubbed = false;
  _originalQuery = null;
}

module.exports = {
  loadApp,
  stubVerifyIdToken,
  restoreFirebase,
  stubPgQuery,
  restorePg,
};
