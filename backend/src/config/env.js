/**
 * env.js — Centralized environment variable validation and export.
 * All process.env access in the app should go through here.
 */

'use strict';

/**
 * Reads a required environment variable or throws at startup.
 * @param {string} key
 * @returns {string}
 */
function requireEnv(key) {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

/**
 * Reads an optional environment variable with a fallback default.
 * @param {string} key
 * @param {*} [defaultValue]
 * @returns {string|undefined}
 */
function optionalEnv(key, defaultValue = undefined) {
  return process.env[key] ?? defaultValue;
}

// Default CORS allow-list used when CORS_ALLOWED_ORIGINS is unset/empty.
// Covers the Firebase Hosting host and the local dev server.
const DEFAULT_CORS_ALLOWED_ORIGINS = [
  'https://findy-7c692.web.app',
  'http://localhost:8080',
];

/**
 * Parses a comma-separated env var into an array of trimmed, non-empty strings.
 * Falls back to `defaultValue` when the var is unset or yields no entries.
 * @param {string} key
 * @param {string[]} [defaultValue]
 * @returns {string[]}
 */
function listEnv(key, defaultValue = []) {
  const raw = process.env[key];
  if (!raw) {
    return defaultValue;
  }
  const items = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return items.length > 0 ? items : defaultValue;
}

const env = {
  // Server
  PORT: parseInt(optionalEnv('PORT', '8080'), 10),
  NODE_ENV: optionalEnv('NODE_ENV', 'development'),

  // PostgreSQL — Findy's central database (Cloud SQL or Supabase).
  DB_HOST: optionalEnv('DB_HOST', '127.0.0.1'),
  DB_PORT: parseInt(optionalEnv('DB_PORT', '5432'), 10),
  DB_NAME: optionalEnv('DB_NAME', 'findy'),
  DB_USER: optionalEnv('DB_USER', 'postgres'),
  DB_PASSWORD: optionalEnv('DB_PASSWORD', ''),
  DB_SOCKET_PATH: optionalEnv('DB_SOCKET_PATH', ''),    // Cloud SQL Unix socket path (legacy)
  // Supabase requires TLS. Auto-enabled when DB_HOST matches a Supabase domain;
  // can also be forced/disabled with DB_SSL=true|false.
  DB_SSL: optionalEnv('DB_SSL', ''),                    // '', 'true', 'false'
  // Pool size. Lower it (e.g. 2-3) when connecting through Supabase's
  // Transaction-mode pooler on port 6543 from a serverless runtime.
  DB_POOL_MAX: parseInt(optionalEnv('DB_POOL_MAX', '10'), 10),

  // Firebase Admin SDK
  // Option A: pass path to service account JSON file
  FIREBASE_SERVICE_ACCOUNT_PATH: optionalEnv('FIREBASE_SERVICE_ACCOUNT_PATH', ''),
  // Option B: pass JSON string directly (useful in Cloud Run via Secret Manager)
  FIREBASE_SERVICE_ACCOUNT_JSON: optionalEnv('FIREBASE_SERVICE_ACCOUNT_JSON', ''),
  // Firebase project ID (required for Admin SDK if not in service account)
  FIREBASE_PROJECT_ID: optionalEnv('FIREBASE_PROJECT_ID', ''),

  // Google Cloud Secret Manager
  GCP_PROJECT_ID: optionalEnv('GCP_PROJECT_ID', ''),
  // If false, secrets are read from env vars directly (useful for local dev)
  USE_SECRET_MANAGER: optionalEnv('USE_SECRET_MANAGER', 'false') === 'true',

  // Logging
  LOG_LEVEL: optionalEnv('LOG_LEVEL', 'info'),

  // CORS — allow-list of origins permitted to call the API (comma-separated).
  // When empty, falls back to DEFAULT_CORS_ALLOWED_ORIGINS (Hosting + localhost).
  // In production with multiple tenant domains, add each origin here, e.g.:
  //   CORS_ALLOWED_ORIGINS=https://findy-7c692.web.app,https://tienda1.com,https://tienda2.com
  CORS_ALLOWED_ORIGINS: listEnv('CORS_ALLOWED_ORIGINS', DEFAULT_CORS_ALLOWED_ORIGINS),

  // Rate limiting — applied ONLY to the public router (/api/public). Protected
  // routes already pay the cost of verifying a Firebase token, so they are not
  // throttled here. Window and max are per-IP and per-instance.
  PUBLIC_RATE_LIMIT_WINDOW_MS: parseInt(optionalEnv('PUBLIC_RATE_LIMIT_WINDOW_MS', '60000'), 10),
  PUBLIC_RATE_LIMIT_MAX: parseInt(optionalEnv('PUBLIC_RATE_LIMIT_MAX', '120'), 10),

  // TLS
  ALLOW_INSECURE_TLS: optionalEnv('ALLOW_INSECURE_TLS', 'false') === 'true',
};

module.exports = env;
