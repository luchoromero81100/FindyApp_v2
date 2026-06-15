/**
 * TenantService.js
 *
 * Manages per-tenant provider instances with a simple cache.
 * On first request for a tenant, instantiates and caches:
 *   - stockProvider
 *   - catalogProvider
 *   - imageProvider
 *
 * Subsequent requests reuse the same instances (important for:
 *   - Quanam session cookies
 *   - Fenicio XML in-memory cache
 *   - Supabase client
 * ).
 *
 * Usage (in a route handler):
 *   const providers = TenantService.getProviders(req.tenantContext);
 *   const stock     = await providers.stock.getStock(sku);
 */

'use strict';

const StockProviderFactory   = require('../integrations/stock/StockProviderFactory');
const CatalogProviderFactory = require('../integrations/catalog/CatalogProviderFactory');
const ImageProviderFactory   = require('../integrations/images/ImageProviderFactory');
const TenantCache            = require('./TenantCache');
const logger                 = require('../utils/logger');

// Cache: clientId → { fingerprint, providers }
const _providerCache = new Map();

/** JSON fingerprint of integration config; used to invalidate provider cache on change. */
function _integrationFingerprint(integrations) {
  return JSON.stringify(integrations);
}

/**
 * Returns (or creates) provider instances for a tenant.
 * Rebuilds providers when integration config changes (e.g. DB update to Supabase table).
 * @param {Object} tenantContext - req.tenantContext
 * @returns {{ stock: Object, catalog: Object, image: Object }}
 */
function getProviders(tenantContext) {
  const { client, integrations } = tenantContext;
  const clientId = client.id;
  const fingerprint = _integrationFingerprint(integrations);

  const cached = _providerCache.get(clientId);
  if (cached?.fingerprint === fingerprint) {
    return cached.providers;
  }

  if (cached) {
    cached.providers.image?.stopAutoRefresh?.();
    logger.info(`[TENANT-SERVICE] Config changed for ${client.slug}, reinitializing providers`);
  } else {
    logger.info(`[TENANT-SERVICE] Initializing providers for tenant: ${client.slug}`);
  }

  const providers = {};

  // ── Stock provider ───────────────────────────────────────────────────────
  if (integrations.stock) {
    const { provider, config } = integrations.stock;
    providers.stock = StockProviderFactory(provider, config);
  } else {
    logger.warn(`[TENANT-SERVICE] No stock integration configured for ${client.slug}`);
    providers.stock = StockProviderFactory('mock', {});
  }

  // ── Catalog provider ─────────────────────────────────────────────────────
  if (integrations.catalog) {
    const { provider, config } = integrations.catalog;
    providers.catalog = CatalogProviderFactory(provider, config);
  } else {
    providers.catalog = CatalogProviderFactory('mock', {});
  }

  // ── Image provider ───────────────────────────────────────────────────────
  if (integrations.images) {
    const { provider, config } = integrations.images;
    providers.image = ImageProviderFactory(provider, config);
    providers.image.startAutoRefresh();
  } else {
    providers.image = ImageProviderFactory('mock', {});
  }

  _providerCache.set(clientId, { fingerprint, providers });
  logger.info(`[TENANT-SERVICE] Providers ready for: ${client.slug}`);

  return providers;
}

/**
 * Invalidates the provider cache for a tenant.
 * Call this after a write that mutates `client_integrations` so all
 * subsequent requests rebuild providers with the new config.
 *
 * Also invalidates the resolved-tenant snapshot cache so users on this
 * tenant pick up the new integration config without waiting for the TTL.
 *
 * @param {string} clientId
 */
function invalidateProviders(clientId) {
  const cached = _providerCache.get(clientId);
  if (cached) {
    cached.providers.image?.stopAutoRefresh?.();
    _providerCache.delete(clientId);
    logger.info(`[TENANT-SERVICE] Invalidated providers for client: ${clientId}`);
  }
  // Tenant snapshot cache also needs to drop entries for this client so that
  // requests don't keep using stale resolved integration configs.
  TenantCache.invalidateClient(clientId);
}

module.exports = { getProviders, invalidateProviders };
