/**
 * users.js — Database queries for per-user state (preferences, etc.).
 */

'use strict';

const { queryOne } = require('../pool');

const VALID_THEMES = new Set(['light', 'dark']);

/**
 * Reads a user's UI preferences.
 * @param {string} appUserId
 * @returns {Promise<{ theme: 'light' | 'dark' } | null>}
 */
async function getPreferences(appUserId) {
  const row = await queryOne(
    `SELECT theme_preference AS theme
       FROM app_users
      WHERE id = $1`,
    [appUserId]
  );
  return row || null;
}

/**
 * Persists the user's theme preference.
 * @param {string} appUserId
 * @param {'light' | 'dark'} theme
 * @returns {Promise<{ theme: 'light' | 'dark' }>}
 * @throws {Error & { code: 'invalid_theme' }} if `theme` is not one of the
 *   accepted values. Validating here as well as at the route layer keeps the
 *   data layer trustworthy in isolation.
 */
async function setThemePreference(appUserId, theme) {
  if (!VALID_THEMES.has(theme)) {
    const err = new Error(`Invalid theme preference: ${theme}`);
    err.code = 'invalid_theme';
    throw err;
  }
  const row = await queryOne(
    `UPDATE app_users
        SET theme_preference = $2,
            updated_at       = NOW()
      WHERE id = $1
      RETURNING theme_preference AS theme`,
    [appUserId, theme]
  );
  return row;
}

module.exports = {
  getPreferences,
  setThemePreference,
  VALID_THEMES,
};
