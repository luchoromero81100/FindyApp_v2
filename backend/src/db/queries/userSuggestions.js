/**
 * userSuggestions.js — Persistence for in-app suggestions (seller/admin feedback).
 *
 * One row per submission from the home-screen "¿Tenés una sugerencia?" form.
 * Records the tenant (empresa), the role at submission time, the free-text
 * author name and the suggestion message itself.
 */

'use strict';

const db = require('../pool');

/**
 * Inserts a suggestion row.
 *
 * @param {Object} params
 * @param {string}  params.clientId   - tenant UUID (empresa)
 * @param {string} [params.appUserId] - app_users UUID (nullable)
 * @param {string}  params.role       - 'admin' | 'seller'
 * @param {string}  params.authorName - name typed by the person
 * @param {string}  params.message    - the suggestion text
 * @returns {Promise<Object>} the inserted row
 */
async function insertSuggestion({ clientId, appUserId, role, authorName, message }) {
  return db.queryOne(
    `INSERT INTO user_suggestions (client_id, app_user_id, role, author_name, message)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, created_at`,
    [clientId, appUserId ?? null, role, authorName, message]
  );
}

module.exports = { insertSuggestion };
