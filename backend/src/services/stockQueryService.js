/**
 * stockQueryService.js
 *
 * Resolves stock for a SKU — aligned with Find My Item stock-family flow:
 *  1. Stock provider direct lookup (exact SKU, no extra variant codes) → single
 *  2. Catalog intRef prefix → size family matrix
 *  3. Stock provider fallback → single
 *
 * Tenant quirks (e.g. Quanam's trailing-zero size codes) are applied via
 * the per-tenant `SizeStrategy` rather than baked into the core flow.
 */

'use strict';

const { normalizeStock, normalizeSizeMatrix } = require('../utils/normalizeStock');
const { detectSizeFromSku } = require('../utils/legacyStockResponse');
const { stripSizeFromSku } = require('../utils/sku');
const { looksLikeBarcode } = require('../domain/barcode');
const { getSizeStrategyForTenant } = require('../domain/sizeStrategies');
const TenantService = require('./TenantService');
const logger = require('../utils/logger');

/**
 * Maps a scanned EAN/barcode to catalog intRef when possible (same flow as Find My Item).
 * @param {Object} catalogProvider
 * @param {string} upperSku
 * @returns {Promise<string>} Effective SKU for stock lookup
 */
async function _resolveSkuForStock(catalogProvider, upperSku) {
  if (!looksLikeBarcode(upperSku)) return upperSku;
  if (!catalogProvider?.getProduct) return upperSku;

  try {
    const product = await catalogProvider.getProduct(upperSku);
    if (product?.intRef) {
      const intRef = String(product.intRef).trim().toUpperCase();
      if (intRef && intRef !== upperSku) {
        logger.info(`[STOCK-QUERY] Barcode ${upperSku} → intRef ${intRef}`);
        return intRef;
      }
    }
  } catch (err) {
    logger.warn(`[STOCK-QUERY] Catalog lookup failed for "${upperSku}":`, err.message);
  }
  return upperSku;
}

/**
 * Main stock resolution: tries direct → catalog size family → fallback.
 *
 * @param {Object} tenantContext
 * @param {string} sku
 * @returns {Promise<{ mode: 'single'|'family', scannedSku, baseSku, detectedSize, stockByStore?, sizes?, stockBySize? }>}
 */
async function lookup(tenantContext, sku) {
  const { stores } = tenantContext;
  const { catalog: catalogProvider, stock: stockProvider } =
    TenantService.getProviders(tenantContext);
  const sizeStrategy = getSizeStrategyForTenant(tenantContext);

  const scannedSku = String(sku || '').trim().toUpperCase();
  const upperSku   = await _resolveSkuForStock(catalogProvider, scannedSku);
  const { base: baseSku, size: skuSize } = stripSizeFromSku(upperSku);
  const detectedSize = detectSizeFromSku(upperSku, baseSku);

  const hasSizeDetected =
    !!skuSize && !sizeStrategy.isUnsized(skuSize);
  const lastHyphen = upperSku.lastIndexOf('-');
  const hasNonTrailingHyphen = lastHyphen > 0 && lastHyphen < upperSku.length - 1;
  const hyphenSuffix = hasNonTrailingHyphen ? upperSku.substring(lastHyphen + 1) : '';
  const looksLikeColorSuffix = /[A-Z]/.test(hyphenSuffix);
  // Color-without-size routing base. When the input has a hyphen-separated color
  // suffix and no recognized (sized) size, route the family resolution through a
  // base that PRESERVES the color so `_getChildrenByPrefix` only returns the
  // requested color's children (ilike 'RA249-BLU%') instead of every color of
  // the family (ilike 'RA249%').
  //
  // Nuance: this branch also fires for inputs whose trailing segment is an
  // *unsized* token (e.g. "RA249-BLU-U": `U` is unsized → hasSizeDetected=false,
  // yet there is still a trailing size segment to strip). We distinguish the two
  // cases via `skuSize` (the suffix stripSizeFromSku recognized as a size token):
  //   - skuSize falsy  → trailing segment IS the color  → keep the full SKU
  //                      ("RA249-BLU"  → base "RA249-BLU")  ← the fix
  //   - skuSize truthy → trailing segment is a size/unsized token → strip it
  //                      ("RA249-BLU-U" → base "RA249-BLU")  ← unchanged
  const colorVariantBase = (!hasSizeDetected && hasNonTrailingHyphen && looksLikeColorSuffix)
    ? (skuSize ? upperSku.substring(0, lastHyphen) : upperSku)
    : null;

  // ── Step 1: Stock provider direct (Find My Item §3) ───────────────────────
  if (!hasSizeDetected && !colorVariantBase) {
    const directRecords = await stockProvider.getStock(upperSku);
    const hasStock = directRecords.some(r => r.quantity > 0);
    const hasVariantPresentations = directRecords.some(r => {
      const code = String(r.sku || '').trim().toUpperCase();
      return code && code !== upperSku;
    });

    if (hasStock && !hasVariantPresentations) {
      const normalized = normalizeStock(upperSku, directRecords, stores);
      return {
        mode:         'single',
        scannedSku,
        baseSku:      normalized.baseSku,
        detectedSize,
        stockByStore: normalized.stockByStore,
      };
    }
  }

  // ── Step 2: Catalog family by intRef prefix (Find My Item §4) ─────────────
  const targetBase = hasSizeDetected ? baseSku : (colorVariantBase || upperSku);
  const children   = await _getChildrenByPrefix(targetBase, catalogProvider);

  if (children.length > 0) {
    const sizeMap     = _buildSizeMap(children, sizeStrategy);
    const stockMatrix = await _fetchSizeMatrix(sizeMap, stockProvider);
    const allSizes    = Object.keys(sizeMap);
    const activeSizes = allSizes.filter(s =>
      Object.values(stockMatrix[s] || {}).some(q => q > 0)
    );
    const sizes = activeSizes.length > 0 ? activeSizes : allSizes;
    const normalized = normalizeSizeMatrix(targetBase, sizes, stockMatrix, stores);

    return {
      mode:         'family',
      scannedSku,
      baseSku:      targetBase,
      detectedSize,
      sizes:        normalized.sizes,
      stockBySize:  normalized.stockBySize,
    };
  }

  // ── Step 3: Stock provider fallback (Find My Item §5) ─────────────────────
  const rawRecords = await stockProvider.getStock(upperSku);
  const normalized = normalizeStock(upperSku, rawRecords, stores);

  return {
    mode:         'single',
    scannedSku,
    baseSku:      normalized.baseSku,
    detectedSize,
    stockByStore: normalized.stockByStore,
  };
}

/**
 * Lists variant SKUs sharing the same intRef prefix (size/color family).
 * @param {string} baseSku
 * @param {Object} catalogProvider
 * @returns {Promise<string[]>}
 */
async function _getChildrenByPrefix(baseSku, catalogProvider) {
  const base = String(baseSku || '').trim().toUpperCase();
  if (!base) return [];

  try {
    let rows = [];
    if (typeof catalogProvider.listByIntRefPrefix === 'function') {
      rows = await catalogProvider.listByIntRefPrefix(base, { limit: 200 });
    } else {
      rows = await catalogProvider.search(base, { limit: 100 });
    }

    const children = [];
    for (const row of rows) {
      const code = String(row.intRef || row.sku || '').trim().toUpperCase();
      if (!code || code === base) continue;

      const { base: parentSku, size: potentialSize } = stripSizeFromSku(code);
      const resolvedParent = potentialSize ? parentSku : code;

      // Avoid mixing families with similar prefixes (e.g. CBECH1-9 vs CBECH1-90)
      if (resolvedParent !== base) continue;
      if (!children.includes(code)) children.push(code);
    }
    return children;
  } catch (err) {
    logger.warn(`[STOCK-QUERY] Catalog prefix lookup failed for "${base}":`, err.message);
    return [];
  }
}

/**
 * Groups SKU variants by display size for matrix stock queries.
 *
 * @param {string[]} skus
 * @param {import('../domain/sizeStrategies').SizeStrategy} [sizeStrategy]
 * @returns {Object<string, string[]>}
 */
function _buildSizeMap(skus, sizeStrategy) {
  const strategy = sizeStrategy || require('../domain/sizeStrategies').defaultStrategy;
  const map = {};
  for (const sku of skus) {
    const { size } = stripSizeFromSku(sku);
    let rawSize = size ? size : sku;
    const key = strategy.normalizeKey(rawSize);
    if (!map[key]) map[key] = [];
    if (!map[key].includes(sku)) map[key].push(sku);
  }
  return map;
}

/**
 * Fetches stock for all variants and builds { [size]: { [storeCode]: quantity } }.
 * @param {Object<string, string[]>} sizeMap
 * @param {Object} stockProvider
 * @returns {Promise<Object>}
 */
async function _fetchSizeMatrix(sizeMap, stockProvider) {
  const allSkus  = Object.values(sizeMap).flat();
  const rawStock = await stockProvider.getStockMultiple(allSkus);
  const matrix   = {};

  for (const [size] of Object.entries(sizeMap)) matrix[size] = {};

  for (const record of rawStock) {
    const skuUpper = String(record.sku || record.codigo || '').toUpperCase();
    for (const [size, variants] of Object.entries(sizeMap)) {
      if (variants.includes(skuUpper)) {
        const code = String(record.storeCode);
        matrix[size][code] = (matrix[size][code] || 0) + (record.quantity || 0);
      }
    }
  }

  return matrix;
}

module.exports = { lookup, _buildSizeMap, _fetchSizeMatrix, _getChildrenByPrefix };
