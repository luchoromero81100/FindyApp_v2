/**
 * IntegrationSecrets.js — Resolves Secret Manager references in integration
 * configs into in-memory values.
 *
 * Convention: any key in `config_json` ending in `Secret` (e.g. `passwordSecret`)
 * holds a *reference* to a secret name. This module fetches the actual value
 * via SecretService and exposes it under the key without the suffix
 * (e.g. `password`). The original `*Secret` field is preserved as the secret
 * NAME (never the value) for audit/debug.
 *
 * This logic was originally inlined in tenantContext.js and is now shared with
 * the public link middleware so authenticated and public requests resolve
 * provider configs identically.
 */

'use strict';

const secrets = require('./SecretService');
const logger  = require('../utils/logger');

/**
 * Resolves *Secret-suffixed config fields into runtime values.
 *
 * Performance: each `*Secret` field maps to one Secret Manager round-trip
 * (~700 ms cold). We resolve them in parallel so a tenant with N secrets
 * costs the same as one secret on cold instances. SecretService caches
 * resolved values process-wide, so subsequent calls hit memory.
 *
 * @param {Object} integrations - { capability: { provider, config } }
 * @returns {Promise<Object>}
 */
async function resolveIntegrationSecrets(integrations) {
  // Step 1: collect every *Secret reference across all integrations as a flat
  // list of { capability, key, secretName }. We deduplicate by secretName so
  // a value referenced multiple times costs a single round-trip.
  const refs = [];
  const dedup = new Map(); // secretName -> Promise<string>

  for (const [capability, integration] of Object.entries(integrations)) {
    const config = integration.config || {};
    for (const [key, value] of Object.entries(config)) {
      if (key.endsWith('Secret') && typeof value === 'string') {
        refs.push({ capability, key, secretName: value });
        if (!dedup.has(value)) {
          dedup.set(value, secrets.getSecret(value));
        }
      }
    }
  }

  // Step 2: wait for all distinct secret fetches to settle (in parallel).
  let resolvedSecrets;
  try {
    const entries = await Promise.all(
      Array.from(dedup.entries()).map(async ([name, promise]) => [
        name,
        await promise,
      ])
    );
    resolvedSecrets = new Map(entries);
  } catch (err) {
    logger.error('[INTEGRATION-SECRETS] Failed to resolve one or more secrets');
    throw err;
  }

  // Step 3: rebuild the integrations map, substituting the resolved values.
  const resolved = {};
  for (const [capability, integration] of Object.entries(integrations)) {
    const config = { ...(integration.config || {}) };
    const resolvedConfig = {};

    for (const [key, value] of Object.entries(config)) {
      if (key.endsWith('Secret') && typeof value === 'string') {
        const resolvedKey = key.slice(0, -'Secret'.length);
        resolvedConfig[resolvedKey] = resolvedSecrets.get(value);
        // Keep the reference name only (NOT the value)
        resolvedConfig[key] = value;
      } else {
        resolvedConfig[key] = value;
      }
    }

    resolved[capability] = {
      provider: integration.provider,
      config:   resolvedConfig,
    };
  }

  return resolved;
}

module.exports = { resolveIntegrationSecrets };
