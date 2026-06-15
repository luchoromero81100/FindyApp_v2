/**
 * health.routes.js — health probes (public, no auth).
 *
 *   GET /health        → liveness: cheap, never touches the DB. Returns 200 as
 *                        long as the process is alive (avoids a DB blip killing
 *                        the Cloud Run container).
 *   GET /health/ready  → readiness: runs `SELECT 1` against the existing pool
 *                        with a short timeout. 200 when the DB responds, 503
 *                        with a generic message otherwise (no host/credential
 *                        leakage). Suitable as a Cloud Run readiness probe.
 */
'use strict';

const router = require('express').Router();
const db = require('../db/pool');
const logger = require('../utils/logger');

// Max time we wait for the readiness probe query before giving up.
const READINESS_TIMEOUT_MS = 2000;

/** Liveness: must stay cheap and dependency-free. */
router.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'findy', ts: new Date().toISOString() });
});

/**
 * Rejects with a timeout error if the given promise does not settle within
 * `ms` milliseconds. The pool does not expose a per-query timeout, so we
 * enforce it here with Promise.race.
 */
function _withTimeout(promise, ms) {
  let timer = null;
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`readiness timeout after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Readiness: verifies the DB pool can answer a trivial query. */
router.get('/ready', async (_req, res) => {
  try {
    await _withTimeout(db.query('SELECT 1'), READINESS_TIMEOUT_MS);
    res.json({ status: 'ready' });
  } catch (err) {
    // Log the real cause internally; never expose host/credentials/err.message.
    logger.error('[health] readiness check failed:', err.message);
    res.status(503).json({ status: 'not_ready', error: 'database unavailable' });
  }
});

module.exports = router;
