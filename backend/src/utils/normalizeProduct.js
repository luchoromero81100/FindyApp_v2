/**
 * normalizeProduct.js
 *
 * Converts raw product data from any provider (Supabase, Nike API, XML, etc.)
 * into the standard Findy product shape that the frontend always receives.
 *
 * Raw data should be pre-processed by each CatalogProvider before being
 * passed here. This function is the final normalization step.
 */

'use strict';

const { stripSizeFromSku } = require('./sku');

/**
 * @typedef {Object} NormalizedProduct
 * @property {string}      sku
 * @property {string}      baseSku
 * @property {string|null} name
 * @property {string|null} brand
 * @property {string|null} category
 * @property {string|null} color
 * @property {string|null} size
 * @property {string|null} description
 * @property {string|null} imageUrl
 * @property {string|null} productUrl
 * @property {NormalizedPrice|null} price
 */

/**
 * @typedef {Object} NormalizedPrice
 * @property {number|null} base
 * @property {number|null} final
 * @property {string|null} currency
 * @property {boolean}     onSale
 * @property {string|null} promoLabel
 */

/**
 * Normalizes a raw product object into the standard Findy shape.
 *
 * @param {Object} raw - Raw product from any provider
 * @param {Object} [overrides] - Optional field overrides (e.g. imageUrl from ImageProvider)
 * @returns {NormalizedProduct}
 */
function normalizeProduct(raw, overrides = {}) {
  if (!raw) return null;

  const rawSku = String(raw.sku || raw.intRef || raw.code || raw.id || '').trim().toUpperCase();
  const { base: baseSku, size } = stripSizeFromSku(rawSku);

  const price = _normalizePrice(raw);

  const feedInfo = overrides.feedInfo ?? raw.feedInfo ?? null;

  return {
    sku:         rawSku || null,
    intRef:      rawSku || null,
    baseSku:     baseSku || rawSku || null,
    name:        _str(raw.name || raw.productName || raw.nombre),
    brand:       _str(raw.brand || raw.marca),
    category:    _str(raw.category || raw.categoria),
    color:       _str(raw.color),
    size:        _str(raw.size || size),
    description: _str(raw.description || raw.descriptionShort || raw.descripcionCorta || raw.shortDescription),
    imageUrl:    _str(overrides.imageUrl ?? raw.imageUrl ?? raw.imagen ?? raw.image_url),
    productUrl:  _str(overrides.productUrl ?? raw.productUrl ?? raw.urlProducto ?? raw.link),
    price:       price,
    feedInfo:    feedInfo,
    // Pass-through of raw EAN13 for internal use (not required by frontend)
    ean13:       _str(raw.EAN13 || raw.ean13 || raw.barcode),
    // Suggestion metadata
    hasLocalStock: raw.hasLocalStock ?? null,
    children:      Array.isArray(raw.children) ? raw.children : undefined,
  };
}

/**
 * Normalize an array of raw suggestion items.
 * @param {Object[]} rawList
 * @param {Object} [overridesFn] - Function (item) => overrides object
 * @returns {NormalizedProduct[]}
 */
function normalizeProductList(rawList, overridesFn = null) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .map(item => normalizeProduct(item, overridesFn ? overridesFn(item) : {}))
    .filter(Boolean);
}

// ── Private helpers ──────────────────────────────────────────────────────────

/** Trims and returns null for empty strings. */
function _str(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s.length > 0 ? s : null;
}

/** Builds NormalizedPrice from raw product or Fenicio feed fields. */
function _normalizePrice(raw) {
  const feedInfo = raw.feedInfo || {};
  const base  = _num(raw.priceBase  ?? raw.precioBase  ?? feedInfo.precioBase);
  const final = _num(raw.priceFinal ?? raw.precioFinal ?? feedInfo.precioFinal);

  if (base === null && final === null) return null;

  const onSale     = raw.onSale ?? feedInfo.estaEnSale ?? (base !== null && final !== null && final < base);
  const promoLabel = _str(raw.promoLabel ?? raw.nombrePromo ?? feedInfo.nombrePromo);
  const currency   = _str(raw.currency ?? 'UYU');

  return { base, final, currency, onSale: Boolean(onSale), promoLabel };
}

/** Parses a finite number or returns null. */
function _num(value) {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

module.exports = { normalizeProduct, normalizeProductList };
