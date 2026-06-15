/**
 * legacyStockResponse.js
 *
 * ⚠ LEGACY ADAPTER — keep, but isolate.
 *
 * Adapts normalized Findy stock payloads to the FindMyItem-shaped JSON that
 * the production frontend (frontend/hosting/public) still consumes today
 * (`{ stock, family, detectedSize, suggestions }`).
 *
 * This file intentionally lives outside the generic stock pipeline. Once the
 * frontend has fully migrated to the normalized v2 shape, this whole module
 * can be deleted in a single commit. Until then:
 *
 *   - new code MUST NOT import this file
 *   - new endpoints MUST return the normalized shape (see normalizeStock.js)
 *   - the only legitimate caller is `routes/stock.routes.js`
 *
 * If you find yourself adding new fields here, that's a sign the new frontend
 * needs to consume the normalized shape directly instead.
 */

'use strict';

const { stripSizeFromSku } = require('./sku');

/**
 * @param {Object} result - Output from stockQueryService.lookup()
 * @param {Object[]} stores - req.tenantContext.stores
 * @param {Object} [opts]
 * @param {boolean} [opts.maskQuantities=false]
 *        When true, every numeric quantity is replaced by 0 / 1 (presence
 *        only). Used for no-login customer-facing public links so real
 *        inventory counts never reach the browser. Frontend renders a ✓
 *        instead of the number based on the same flag.
 * @returns {Object}
 */
function toLegacyStockPayload(result, stores, opts = {}) {
  const activeStores = (stores || []).filter(s => s.active !== false);
  const maskQty = !!opts.maskQuantities;
  const cap = (q) => (maskQty ? (Number(q) > 0 ? 1 : 0) : Number(q) || 0);

  if (result.mode === 'family') {
    const family = _buildFamilyRows(result.sizes, result.stockBySize, activeStores, cap);
    const hasAnyStock = family.some(row =>
      Object.values(row.sizes || {}).some(qty => qty > 0)
    );
    if (!hasAnyStock && family.length === 0) {
      return { stock: [], family: [], maskedQuantities: maskQty };
    }
    return {
      family,
      detectedSize: result.detectedSize || '',
      suggestions: result.suggestions || [],
      maskedQuantities: maskQty,
    };
  }

  const stock = (result.stockByStore || []).map(row => ({
    branch: row.storeName,
    name:   row.storeName,
    store:  row.storeCode,
    quantity: cap(row.quantity),
    stock:    cap(row.quantity),
  }));

  return {
    stock,
    suggestions: result.suggestions || [],
    maskedQuantities: maskQty,
  };
}

/** Builds legacy `family` rows: one row per store with sizes as columns. */
function _buildFamilyRows(sizes, stockBySize, stores, cap) {
  const capFn = typeof cap === 'function' ? cap : (q) => Math.max(0, Number(q) || 0);
  const storeList = stores.length > 0
    ? stores
    : _storesFromMatrix(stockBySize);

  return storeList.map(store => {
    const code = String(store.store_code ?? store.storeCode ?? store.code ?? '');
    const name = String(store.store_name ?? store.storeName ?? store.name ?? code);
    const sizesObj = {};

    for (const size of sizes) {
      sizesObj[size] = capFn(stockBySize?.[size]?.[code] ?? 0);
    }

    return { branch: name, name, store: code, sizes: sizesObj };
  });
}

/** Derives store list from stock matrix keys when tenant stores are unavailable. */
function _storesFromMatrix(stockBySize) {
  const codes = new Set();
  for (const sizeData of Object.values(stockBySize || {})) {
    Object.keys(sizeData || {}).forEach(code => codes.add(code));
  }
  return Array.from(codes).map(code => ({ store_code: code, store_name: code }));
}

/**
 * Detects size suffix from scanned SKU vs base SKU.
 */
function detectSizeFromSku(scannedSku, baseSku) {
  const scanned = String(scannedSku || '').toUpperCase();
  const base    = String(baseSku || '').toUpperCase().replace(/-$/, '');
  if (!scanned.startsWith(base)) return '';

  let suffix = scanned.slice(base.length).replace(/^-/, '');
  if (!suffix) return '';

  if (/^\d+$/.test(suffix) && suffix.endsWith('0') && suffix.length >= 3) {
    const trimmed = suffix.slice(0, -1);
    if (/^\d{1,2}$/.test(trimmed)) suffix = trimmed;
  }
  return suffix;
}

module.exports = { toLegacyStockPayload, detectSizeFromSku };
