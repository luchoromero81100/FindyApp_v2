/**
 * auth.js — Firebase ID Token validation middleware.
 *
 * Validates the Bearer token sent by the frontend.
 * On success, attaches req.firebaseUser = { uid, email, name }.
 * On failure, returns 401.
 *
 * Firebase Admin SDK is initialized once (singleton) on first use.
 */

'use strict';

// Lazy-loaded modules. firebase-admin in particular is heavy (~500ms cold
// require time on Cloud Run). Public routes never reach this middleware, so
// we defer the import until the first authenticated request actually arrives.
let admin = null;
let path  = null;
let fs    = null;
const env    = require('../config/env');
const logger = require('../utils/logger');

let _initialized = false;

/**
 * Returns the absolute path to the project root (one above `backend/`).
 * Used to detect when a service-account file lives inside the repo so we can
 * warn loudly. See docs/security-credentials.md.
 */
function _projectRoot() {
  return path.resolve(__dirname, '..', '..', '..');
}

/** Lazy-loads the heavy admin / path / fs modules on first authenticated request. */
function _ensureModulesLoaded() {
  if (!admin) admin = require('firebase-admin');
  if (!path)  path  = require('path');
  if (!fs)    fs    = require('fs');
}

/** Initializes Firebase Admin SDK once (service account JSON, file path, or ADC). */
function initFirebase() {
  _ensureModulesLoaded();
  if (_initialized || admin.apps.length > 0) {
    _initialized = true;
    return;
  }

  try {
    let credential;

    if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      // Option A: JSON string (from Secret Manager env var in Cloud Run)
      const serviceAccount = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
      credential = admin.credential.cert(serviceAccount);
      logger.info('[AUTH] Using FIREBASE_SERVICE_ACCOUNT_JSON');
    } else if (env.FIREBASE_SERVICE_ACCOUNT_PATH) {
      // Option B: path to a JSON file (local dev)
      const absPath = path.resolve(env.FIREBASE_SERVICE_ACCOUNT_PATH);
      _warnIfPathInsideRepo(absPath);
      // Use fs+JSON.parse instead of require() so the file is treated as data,
      // not as a CommonJS module (also works for paths without .json suffix).
      const raw = fs.readFileSync(absPath, 'utf8');
      const serviceAccount = JSON.parse(raw);
      credential = admin.credential.cert(serviceAccount);
      logger.info(`[AUTH] Using FIREBASE_SERVICE_ACCOUNT_PATH (${absPath})`);
    } else {
      // Option C: Application Default Credentials (Cloud Run service account)
      credential = admin.credential.applicationDefault();
      logger.info('[AUTH] Using Application Default Credentials');
    }

    admin.initializeApp({
      credential,
      projectId: env.FIREBASE_PROJECT_ID || undefined,
    });

    _initialized = true;
    logger.info('[AUTH] Firebase Admin SDK initialized');
  } catch (err) {
    logger.error('[AUTH] Failed to initialize Firebase Admin SDK:', err.message);
    throw err;
  }
}

/**
 * Express middleware: validates Firebase ID Token from Authorization header.
 * Sets req.firebaseUser on success.
 */
async function authMiddleware(req, res, next) {
  try {
    initFirebase();
  } catch {
    return res.status(500).json({ error: 'Auth service unavailable' });
  }

  const authHeader = req.headers['authorization'] || '';
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing or invalid Authorization header' });
  }

  const idToken = authHeader.slice('Bearer '.length).trim();

  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    req.firebaseUser = {
      uid:   decoded.uid,
      email: decoded.email ?? null,
      name:  decoded.name  ?? decoded.email ?? decoded.uid,
    };
    return next();
  } catch (err) {
    logger.warn('[AUTH] Token verification failed:', err.code ?? err.message);
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * If the configured service-account path resolves to somewhere inside the
 * repository, log a hard-to-miss warning. The file should live outside the
 * repo to make accidental commits impossible.
 *
 * See docs/security-credentials.md for the rotation procedure.
 */
function _warnIfPathInsideRepo(absPath) {
  try {
    const root = _projectRoot();
    const rel  = path.relative(root, absPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      logger.warn(
        '[AUTH] FIREBASE_SERVICE_ACCOUNT_PATH points INSIDE the repository: '
        + absPath
        + ' — move this file outside the repo (e.g. ~/.config/findy/) to avoid '
        + 'accidental commits. See docs/security-credentials.md.'
      );
    }
  } catch {
    // Best-effort warning; never fail startup over this check.
  }
}

module.exports = authMiddleware;
