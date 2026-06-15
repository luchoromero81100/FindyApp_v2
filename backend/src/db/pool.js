/**
 * pool.js — PostgreSQL connection pool.
 *
 * Supports three connection modes:
 *  1. TCP (local dev / Supabase): DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME [, DB_SSL]
 *  2. Unix socket (Cloud SQL on Cloud Run): DB_SOCKET_PATH (e.g. /cloudsql/project:region:instance)
 *  3. Supabase pooler (PgBouncer transaction mode, port 6543): same as TCP but
 *     keep DB_POOL_MAX low (e.g. 2-3) per Cloud Run instance.
 */

'use strict';

const { Pool } = require('pg');
const env = require('../config/env');
const logger = require('../utils/logger');

let _pool = null;

/**
 * Decide whether to enable TLS.
 * - Explicit DB_SSL=true|false wins.
 * - Otherwise auto-enable for Supabase hosts (they always require TLS).
 * - Default: disabled (preserves local-dev behavior).
 */
function _shouldUseSSL() {
  const explicit = String(env.DB_SSL || '').toLowerCase();
  if (explicit === 'true')  return true;
  if (explicit === 'false') return false;

  const host = String(env.DB_HOST || '');
  return /\.supabase\.(co|com|net)$/i.test(host) || /pooler\.supabase\.com$/i.test(host);
}

/** Returns singleton PostgreSQL pool. */
function getPool() {
  if (_pool) return _pool;

  const baseConfig = {
    database: env.DB_NAME,
    user:     env.DB_USER,
    password: env.DB_PASSWORD,
    max:                     env.DB_POOL_MAX,
    idleTimeoutMillis:       30_000,
    connectionTimeoutMillis: 5_000,
  };

  if (env.DB_SOCKET_PATH) {
    // Cloud Run → Cloud SQL via Unix socket. SSL is N/A on Unix sockets.
    Object.assign(baseConfig, { host: env.DB_SOCKET_PATH });
    logger.info(`[DB] Connecting via Unix socket: ${env.DB_SOCKET_PATH}`);
  } else {
    Object.assign(baseConfig, { host: env.DB_HOST, port: env.DB_PORT });

    if (_shouldUseSSL()) {
      // Supabase / managed Postgres typically use a CA we don't bundle.
      // rejectUnauthorized:false is the standard pattern for app-level TLS
      // here; the connection itself is still encrypted.
      baseConfig.ssl = { rejectUnauthorized: false };
      logger.info(`[DB] Connecting via TCP+SSL: ${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME} (max=${baseConfig.max})`);
    } else {
      logger.info(`[DB] Connecting via TCP: ${env.DB_HOST}:${env.DB_PORT}/${env.DB_NAME} (max=${baseConfig.max})`);
    }
  }

  _pool = new Pool(baseConfig);

  _pool.on('error', (err) => {
    logger.error('[DB] Unexpected pool error:', err.message);
  });

  return _pool;
}

/**
 * Convenience wrapper: runs a parameterized query and returns rows.
 * @param {string}  sql
 * @param {Array}   [params]
 * @returns {Promise<Object[]>}
 */
async function query(sql, params = []) {
  const pool = getPool();
  const result = await pool.query(sql, params);
  return result.rows;
}

/**
 * Convenience: returns first row or null.
 * @param {string} sql
 * @param {Array}  [params]
 * @returns {Promise<Object|null>}
 */
async function queryOne(sql, params = []) {
  const rows = await query(sql, params);
  return rows[0] ?? null;
}

module.exports = { getPool, query, queryOne };
