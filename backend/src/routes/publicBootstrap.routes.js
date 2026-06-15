/**
 * publicBootstrap.routes.js — GET /api/public/:slug/bootstrap
 *
 * Public-mode counterpart of /api/bootstrap. Returns the minimum the frontend
 * needs to render the scanner UI for a no-login session:
 *   - tenant branding (no IDs / no internal data)
 *   - a single forced store (the one the public link points at)
 *   - feature flags (same as authenticated bootstrap)
 *   - a fixed permission allow-list
 *   - a synthetic user object representing the public actor
 *
 * No integration configs, secrets, or admin data are exposed.
 */

'use strict';

const router = require('express').Router({ mergeParams: true });

router.get('/', (req, res) => {
  const { client, stores, settings, permissions, user } = req.tenantContext;

  const features = {
    scanner:          _bool(settings['features.scanner'],          true),
    suggestions:      _bool(settings['features.suggestions'],      true),
    colorSuggestions: _bool(settings['features.colorSuggestions'], true),
    sizeMatrix:       _bool(settings['features.sizeMatrix'],       true),
    priceDisplay:     _bool(settings['features.priceDisplay'],     false),
  };

  // Warehouse codes (e.g. Central / Quanam 180): not sellable branches. The
  // public selector is hidden anyway, but the frontend uses these to render
  // the warehouse last (and labelled) in the stock table.
  const warehouseCodes = _parseStringArray(settings['stores.warehouseCodes']);

  res.json({
    mode: 'public',
    tenant: {
      // Note: `id` is NOT exposed in public mode (avoid leaking internal IDs).
      slug:         client.slug,
      name:         client.name,
      logoUrl:      client.logoUrl,
      logoUrlLight: client.logoUrlLight,
      themeColor:   client.themeColor,
    },
    stores: stores.map(s => ({
      code: s.store_code,
      name: s.store_name,
    })),
    warehouseCodes,
    forcedStoreCode: req.publicLink.storeCode,
    features,
    permissions,
    user: {
      role:        user.role,
      displayName: user.displayName,
    },
    publicLink: {
      slug: req.publicLink.slug,
    },
  });
});

function _bool(value, defaultVal) {
  if (value === undefined || value === null) return defaultVal;
  return String(value).toLowerCase() === 'true';
}

/** Parses a JSON-array-of-strings setting (e.g. '["180"]') into an array. */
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
