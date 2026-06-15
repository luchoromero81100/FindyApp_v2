/**
 * me.routes.js — Authenticated user endpoints.
 *
 * Routes:
 *   GET    /me                  → user + tenant context
 *   GET    /me/preferences      → user-scoped UI preferences
 *   PATCH  /me/preferences      → update preferences (currently: theme)
 */

'use strict';

const router = require('express').Router();
const usersDb = require('../db/queries/users');
const logger  = require('../utils/logger');

router.get('/', (req, res) => {
  const { user, client, permissions } = req.tenantContext;
  res.json({
    user: {
      id:          user.id,
      email:       user.email,
      displayName: user.displayName,
      role:        user.role,
    },
    client: {
      id:           client.id,
      slug:         client.slug,
      name:         client.name,
      logoUrl:      client.logoUrl,
      logoUrlLight: client.logoUrlLight,
      themeColor:   client.themeColor,
    },
    permissions,
  });
});

/**
 * GET /me/preferences
 * Returns the authenticated user's UI preferences. Tolerant of the
 * window between deploy and DB migration: if `theme_preference`
 * doesn't exist yet, we return the safe default instead of 500ing
 * the bootstrap.
 */
router.get('/preferences', async (req, res) => {
  try {
    const prefs = await usersDb.getPreferences(req.tenantContext.user.id);
    res.json({
      theme: prefs?.theme || 'dark',
    });
  } catch (err) {
    if (_isMissingColumn(err)) {
      logger.warn('[ME] theme_preference column missing — run database/migrate-user-preferences.sql');
      return res.json({ theme: 'dark' });
    }
    logger.error('[ME] getPreferences failed:', err.message);
    res.status(500).json({ error: 'Failed to load preferences' });
  }
});

/**
 * PATCH /me/preferences
 * Body: { theme?: 'light' | 'dark' }
 * Updates only the keys that are present. Unknown keys are ignored.
 */
router.patch('/preferences', async (req, res) => {
  const userId = req.tenantContext.user.id;
  const { theme } = req.body || {};

  if (theme !== undefined) {
    if (!usersDb.VALID_THEMES.has(theme)) {
      return res.status(400).json({
        error: 'invalid_theme',
        message: `theme must be one of: ${[...usersDb.VALID_THEMES].join(', ')}`,
      });
    }
  }

  try {
    let updated = null;
    if (theme !== undefined) {
      updated = await usersDb.setThemePreference(userId, theme);
    }
    const current = updated || (await usersDb.getPreferences(userId));
    res.json({ theme: current?.theme || 'dark' });
  } catch (err) {
    if (err.code === 'invalid_theme') {
      return res.status(400).json({ error: 'invalid_theme', message: err.message });
    }
    if (_isMissingColumn(err)) {
      logger.warn('[ME] theme_preference column missing — run database/migrate-user-preferences.sql');
      // Acknowledge so the client doesn't keep retrying. The choice will
      // re-sync on the user's next visit once the migration lands.
      return res.json({ theme: theme || 'dark' });
    }
    logger.error('[ME] setPreferences failed:', err.message);
    res.status(500).json({ error: 'Failed to update preferences' });
  }
});

/**
 * Detects the Postgres "column does not exist" error so we can degrade
 * gracefully when the deploy outpaces the migration.
 */
function _isMissingColumn(err) {
  // 42703 = undefined_column (Postgres SQLSTATE)
  return err && (err.code === '42703' ||
                 /column .* does not exist/i.test(err.message || ''));
}

module.exports = router;
