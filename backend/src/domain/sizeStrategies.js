/**
 * sizeStrategies.js
 *
 * Per-tenant size normalization strategies.
 *
 * The generic `utils/sku.js` parser is tenant-agnostic. Some tenants, however,
 * have quirks in how their stock backend reports size codes — most famously
 * Quanam reports "300" / "305" where the human-displayed size is "30" / "30.5".
 *
 * Rather than baking those quirks into the generic core, we expose an explicit
 * `SizeStrategy` API. A tenant declares its strategy in `client_settings`
 * (`sku.strategy = 'laisla' | 'default' | ...`) and the strategy is loaded
 * once per tenant.
 *
 * Strategies are intentionally tiny — they only cover the parts of size
 * handling that legitimately differ between tenants. Everything else stays
 * in `utils/sku.js`.
 */

'use strict';

/**
 * @typedef {Object} SizeStrategy
 * @property {(rawSize: string) => string} normalizeKey
 *   Collapses provider-specific size variants into a single display key.
 *   E.g. La Isla / Quanam: '300' → '30', '305' → '305' (kept).
 *
 * @property {(skuOrSize: string) => boolean} [isUnsized]
 *   Returns true for size tokens that mean "no size" (e.g. 'U', 'OS').
 */

/**
 * Default strategy: do nothing. Suitable for any tenant whose stock provider
 * already returns size codes that match the human-readable size.
 *
 * @type {SizeStrategy}
 */
const defaultStrategy = {
  normalizeKey(raw) {
    return String(raw || '').trim().toUpperCase();
  },
  isUnsized(token) {
    const t = String(token || '').trim().toUpperCase();
    return t === 'U' || t === 'OS';
  },
};

/**
 * La Isla strategy: handles Quanam's trailing-zero footwear sizes.
 *
 * Quanam returns "300" for size 30, "320" for size 32, etc.
 * However "285" / "305" / "315" / ... are real half-sizes (28.5, 30.5, 31.5)
 * and must NOT be collapsed.
 *
 * Rule: a 3-digit numeric code ending in 0 → drop the trailing zero.
 *
 * @type {SizeStrategy}
 */
const laislaStrategy = {
  normalizeKey(raw) {
    const upper = String(raw || '').trim().toUpperCase();
    if (/^\d{3}$/.test(upper) && upper.endsWith('0')) {
      return upper.slice(0, -1);
    }
    return upper;
  },
  isUnsized: defaultStrategy.isUnsized,
};

const _strategies = {
  default: defaultStrategy,
  laisla:  laislaStrategy,
};

/**
 * Returns a strategy by name. Falls back to `default` for unknown names.
 *
 * @param {string} [name]
 * @returns {SizeStrategy}
 */
function getSizeStrategy(name) {
  if (!name) return defaultStrategy;
  const key = String(name).trim().toLowerCase();
  return _strategies[key] || defaultStrategy;
}

/**
 * Resolves the size strategy for a tenant context, by reading the
 * `sku.strategy` setting. Tenants that don't set it use `default`.
 *
 * @param {Object} tenantContext
 * @returns {SizeStrategy}
 */
function getSizeStrategyForTenant(tenantContext) {
  const name =
    tenantContext &&
    tenantContext.settings &&
    tenantContext.settings['sku.strategy'];
  return getSizeStrategy(name);
}

module.exports = {
  defaultStrategy,
  laislaStrategy,
  getSizeStrategy,
  getSizeStrategyForTenant,
};
