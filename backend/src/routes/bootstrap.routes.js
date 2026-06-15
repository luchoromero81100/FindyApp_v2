/**
 * bootstrap.routes.js — GET /api/bootstrap
 *
 * Returns everything the frontend needs to initialize:
 *  - Tenant branding (name, logo, theme color)
 *  - Store list
 *  - Feature flags
 *  - User permissions
 *
 * The frontend calls this once on app load, then renders accordingly.
 * No hardcoded stores, locales or features in the frontend.
 */

'use strict';

const router = require('express').Router();

router.get('/', (req, res) => {
  const { client, stores, settings, permissions, user } = req.tenantContext;

  // Parse feature flags from settings (stored as 'true'/'false' strings)
  const features = {
    scanner:          _bool(settings['features.scanner'],          true),
    suggestions:      _bool(settings['features.suggestions'],      true),
    colorSuggestions: _bool(settings['features.colorSuggestions'], true),
    sizeMatrix:       _bool(settings['features.sizeMatrix'],       true),
    priceDisplay:     _bool(settings['features.priceDisplay'],     false),
  };

  // Warehouse store codes (e.g. "Central", Quanam 180) are NOT sellable
  // branches: they must not appear in the store selector, but they DO appear
  // in stock tables. We expose the codes so the frontend can render them
  // accordingly, and we exclude them from the `stores` list used to populate
  // the selector.
  const warehouseCodes = _parseStringArray(settings['stores.warehouseCodes']);
  const warehouseSet = new Set(warehouseCodes.map(String));

  res.json({
    tenant: {
      id:           client.id,
      slug:         client.slug,
      name:         client.name,
      logoUrl:      client.logoUrl,
      logoUrlLight: client.logoUrlLight,
      themeColor:   client.themeColor,
    },
    stores: stores
      .filter(s => !warehouseSet.has(String(s.store_code)))
      .map(s => ({
        code: s.store_code,
        name: s.store_name,
      })),
    warehouseCodes,
    features,
    permissions,
    user: {
      role:             user.role,
      email:            user.email,
      displayName:      user.displayName,
      defaultStoreCode: user.defaultStoreCode || null,
    },
  });
});

/** Parses tenant setting strings ('true'/'false') into booleans. */
function _bool(value, defaultVal) {
  if (value === undefined || value === null) return defaultVal;
  return String(value).toLowerCase() === 'true';
}

/**
 * Parses a setting that holds a JSON array of strings (e.g.
 * '["180"]'). Returns [] for missing/invalid values so callers can rely on
 * an array.
 */
function _parseStringArray(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

module.exports = router;
