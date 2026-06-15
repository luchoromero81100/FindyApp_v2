/**
 * normalizeStock.js
 *
 * Converts raw stock data from any provider (Quanam, Nike API, custom SQL, mock...)
 * into the standard Findy stock shape that the frontend always receives.
 *
 * The frontend never needs to know if stock came from Quanam or anywhere else.
 */

'use strict';

const { stripSizeFromSku } = require('./sku');

/**
 * @typedef {Object} StoreStock
 * @property {string} storeCode
 * @property {string} storeName
 * @property {number} quantity
 */

/**
 * @typedef {Object} NormalizedStock
 * @property {string}       sku
 * @property {string}       baseSku
 * @property {StoreStock[]} stockByStore
 */

/**
 * @typedef {Object} NormalizedSizeMatrix
 * @property {string}   baseSku
 * @property {string[]} sizes          - Active sizes (those with at least 1 unit somewhere)
 * @property {Object}   stockBySize    - { [size]: { [storeCode]: quantity } }
 */

/**
 * Normalizes a list of raw stock records into the standard shape.
 *
 * @param {string}   sku        - The queried SKU
 * @param {Object[]} rawRecords - Array of { storeCode, storeName, quantity } from any provider
 * @param {Object[]} [knownStores] - Full store list from tenant config, used to fill zeroes
 * @returns {NormalizedStock}
 */
function normalizeStock(sku, rawRecords, knownStores = []) {
  const upperSku = String(sku || '').trim().toUpperCase();
  const { base: baseSku } = stripSizeFromSku(upperSku);

  // Index raw records by storeCode for fast lookup
  const byCode = {};
  for (const r of (rawRecords || [])) {
    const code = String(r.storeCode ?? r.store_code ?? r.local ?? '');
    if (!code) continue;
    const qty = Math.max(0, Number(r.quantity ?? r.stock ?? 0) || 0);
    if (byCode[code]) {
      byCode[code].quantity += qty;
    } else {
      byCode[code] = {
        storeCode: code,
        storeName: String(r.storeName ?? r.store_name ?? r.localName ?? code),
        quantity:  qty,
      };
    }
  }

  let stockByStore;

  if (knownStores.length > 0) {
    // Return an entry for EVERY known store, even those with 0 stock
    stockByStore = knownStores.map(store => ({
      storeCode: String(store.store_code ?? store.storeCode ?? store.code),
      storeName: String(store.store_name ?? store.storeName ?? store.name),
      quantity:  byCode[String(store.store_code ?? store.storeCode ?? store.code)]?.quantity ?? 0,
    }));
  } else {
    // Only return stores that appeared in the raw response
    stockByStore = Object.values(byCode);
  }

  return {
    sku: upperSku,
    baseSku: baseSku || upperSku,
    stockByStore,
  };
}

/**
 * Normalizes a size family stock matrix.
 *
 * @param {string}   baseSku
 * @param {string[]} sizes
 * @param {Object}   stockBySize  - Raw { [size]: { [storeCode]: quantity } }
 * @param {Object[]} [knownStores]
 * @returns {NormalizedSizeMatrix}
 */
function normalizeSizeMatrix(baseSku, sizes, stockBySize, knownStores = []) {
  const normalizedMatrix = {};

  for (const size of sizes) {
    const rawSizeStock = stockBySize[size] || {};
    if (knownStores.length > 0) {
      normalizedMatrix[size] = {};
      for (const store of knownStores) {
        const code = String(store.store_code ?? store.storeCode ?? store.code);
        normalizedMatrix[size][code] = rawSizeStock[code] ?? 0;
      }
    } else {
      // Use whatever the provider returned
      normalizedMatrix[size] = Object.fromEntries(
        Object.entries(rawSizeStock).map(([k, v]) => [k, Math.max(0, Number(v) || 0)])
      );
    }
  }

  return {
    baseSku: String(baseSku || '').toUpperCase(),
    sizes,
    stockBySize: normalizedMatrix,
  };
}

module.exports = { normalizeStock, normalizeSizeMatrix };
