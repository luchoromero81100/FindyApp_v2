/**
 * SecretService.js — Secret Manager abstraction.
 *
 * In production (Cloud Run): reads secrets from Google Cloud Secret Manager.
 * In development: reads secrets from environment variables directly
 *   (set USE_SECRET_MANAGER=false and define the secret name as an env var).
 *
 * Caches resolved secrets in-memory for the process lifetime to avoid
 * repeated API calls on every request.
 */

'use strict';

const env    = require('../config/env');
const logger = require('../utils/logger');

// In-memory cache: secretName → secretValue
const _cache = new Map();

/**
 * Resolves a secret by name.
 * - If USE_SECRET_MANAGER=true: fetches from GCP Secret Manager (latest version).
 * - If USE_SECRET_MANAGER=false: reads process.env[secretName] directly.
 *
 * @param {string} secretName - e.g. "la-isla-quanam-password"
 * @returns {Promise<string>}
 */
async function getSecret(secretName) {
  if (!secretName) throw new Error('SecretService.getSecret: secretName is required');

  if (_cache.has(secretName)) {
    return _cache.get(secretName);
  }

  let value;

  if (env.USE_SECRET_MANAGER) {
    value = await _fetchFromSecretManager(secretName);
  } else {
    // Local dev: convert secret name to env var key
    // e.g. "la-isla-quanam-password" → "LA_ISLA_QUANAM_PASSWORD"
    const envKey = secretName.replace(/-/g, '_').toUpperCase();
    value = process.env[envKey] ?? process.env[secretName];
    if (!value) {
      throw new Error(
        `SecretService: secret "${secretName}" not found. ` +
        `Set env var "${envKey}" or "${secretName}" for local development.`
      );
    }
    logger.debug(`[SECRETS] Resolved "${secretName}" from env var "${envKey}"`);
  }

  _cache.set(secretName, value);
  return value;
}

/**
 * Clears the in-memory secret cache.
 * Useful in tests or if secrets are rotated.
 */
function clearCache() {
  _cache.clear();
}

// ── Private ──────────────────────────────────────────────────────────────────

async function _fetchFromSecretManager(secretName) {
  // Lazy-load the GCP library to avoid errors when running without it locally
  let SecretManagerServiceClient;
  try {
    ({ SecretManagerServiceClient } = require('@google-cloud/secret-manager'));
  } catch {
    throw new Error(
      'SecretService: @google-cloud/secret-manager is not installed. ' +
      'Run: npm install @google-cloud/secret-manager'
    );
  }

  const client    = new SecretManagerServiceClient();
  const projectId = env.GCP_PROJECT_ID;

  if (!projectId) {
    throw new Error('SecretService: GCP_PROJECT_ID is required when USE_SECRET_MANAGER=true');
  }

  const name = `projects/${projectId}/secrets/${secretName}/versions/latest`;

  logger.debug(`[SECRETS] Fetching from Secret Manager: ${name}`);

  const [version] = await client.accessSecretVersion({ name });
  const payload   = version.payload?.data;

  if (!payload) {
    throw new Error(`SecretService: Empty payload for secret "${secretName}"`);
  }

  const value = payload.toString('utf8').trim();
  logger.info(`[SECRETS] Successfully fetched secret "${secretName}"`);
  return value;
}

module.exports = { getSecret, clearCache };
