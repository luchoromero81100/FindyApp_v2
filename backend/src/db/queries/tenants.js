/**
 * tenants.js — Database queries for tenant/client resolution.
 */

'use strict';

const { query, queryOne } = require('../pool');

/**
 * Finds all clients a Firebase user belongs to (via app_users → client_users → clients).
 * @param {string} firebaseUid
 * @returns {Promise<Array>}
 */
async function getClientsByFirebaseUid(firebaseUid) {
  return query(
    `SELECT
       c.id,
       c.slug,
       c.name,
       c.logo_url,
       c.logo_url_light,
       c.theme_color,
       cu.role,
       cu.active             AS membership_active,
       cu.default_store_code AS default_store_code
     FROM app_users au
     JOIN client_users cu ON cu.app_user_id = au.id
     JOIN clients c        ON c.id = cu.client_id
     WHERE au.firebase_uid = $1
       AND au.id IS NOT NULL
       AND c.active = TRUE
       AND cu.active = TRUE
     ORDER BY c.name`,
    [firebaseUid]
  );
}

/**
 * Fetches a single client by slug.
 * @param {string} slug
 * @returns {Promise<Object|null>}
 */
async function getClientBySlug(slug) {
  return queryOne(
    `SELECT id, slug, name, logo_url, logo_url_light, theme_color, active
     FROM clients
     WHERE slug = $1 AND active = TRUE`,
    [slug]
  );
}

/**
 * Fetches all active stores for a client.
 * @param {string} clientId
 * @returns {Promise<Array>}
 */
async function getClientStores(clientId) {
  return query(
    `SELECT store_code, store_name, address, sort_order
     FROM client_stores
     WHERE client_id = $1 AND active = TRUE
     ORDER BY sort_order, store_name`,
    [clientId]
  );
}

/**
 * Fetches all active integrations for a client, keyed by capability.
 * @param {string} clientId
 * @returns {Promise<Object>}  e.g. { stock: { provider, config_json }, catalog: { ... } }
 */
async function getClientIntegrations(clientId) {
  const rows = await query(
    `SELECT capability, provider, config_json
     FROM client_integrations
     WHERE client_id = $1 AND active = TRUE`,
    [clientId]
  );

  const map = {};
  for (const row of rows) {
    map[row.capability] = {
      provider:   row.provider,
      config:     row.config_json,
    };
  }
  return map;
}

/**
 * Fetches all settings for a client as a flat key→value object.
 * @param {string} clientId
 * @returns {Promise<Object>}
 */
async function getClientSettings(clientId) {
  const rows = await query(
    `SELECT key, value FROM client_settings WHERE client_id = $1`,
    [clientId]
  );
  const settings = {};
  for (const row of rows) settings[row.key] = row.value;
  return settings;
}

/**
 * Fetches all permissions for a given role within a client.
 * @param {string} clientId
 * @param {string} role
 * @returns {Promise<string[]>}
 */
async function getPermissionsForRole(clientId, role) {
  const rows = await query(
    `SELECT permission FROM client_permissions
     WHERE client_id = $1 AND role = $2`,
    [clientId, role]
  );
  return rows.map(r => r.permission);
}

/**
 * Upserts an app_user record (called after Firebase token validation).
 * @param {{ firebaseUid: string, email: string, displayName: string }} user
 * @returns {Promise<Object>}
 */
async function upsertAppUser({ firebaseUid, email, displayName }) {
  return queryOne(
    `INSERT INTO app_users (firebase_uid, email, display_name)
     VALUES ($1, $2, $3)
     ON CONFLICT (firebase_uid) DO UPDATE
       SET email        = EXCLUDED.email,
           display_name = EXCLUDED.display_name,
           updated_at   = NOW()
     RETURNING id, firebase_uid, email, display_name, created_at`,
    [firebaseUid, email ?? null, displayName ?? null]
  );
}

module.exports = {
  getClientsByFirebaseUid,
  getClientBySlug,
  getClientStores,
  getClientIntegrations,
  getClientSettings,
  getPermissionsForRole,
  upsertAppUser,
};
