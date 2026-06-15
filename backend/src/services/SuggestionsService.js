/**
 * SuggestionsService.js
 *
 * Orchestrates suggestion lookups across capabilities.
 *
 * Why this exists
 * ---------------
 * Previously `SupabaseCatalogProvider.getSuggestionsByPrefix/Color` accepted a
 * `stockProvider` argument and called it directly to filter by stock. That
 * coupled the catalog adapter to the stock adapter — wrong direction.
 *
 * Catalog providers should only know how to read their own data and return
 * candidate parents. This service composes:
 *
 *    catalog candidates   →   filter by detected size (catalog data)
 *                         →   filter by stock (stock provider)
 *                         →   enrich with images / feed (media provider)
 *
 * The catalog adapter still owns the "how do I query my own DB for SKUs that
 * share a prefix or a color/category" logic, because that's adapter-specific.
 * Everything that combines capabilities lives here.
 *
 * Backwards compatibility
 * -----------------------
 * The old `getSuggestionsByPrefix(sku, originalSku, localId, stockProvider)`
 * methods on the catalog provider still exist; they now delegate to this
 * service so callers that haven't migrated keep working. Once all callers
 * use this service, the old methods can be deleted.
 */

'use strict';

const { stripSizeFromSku, getSizeVariants } = require('../utils/sku');
const logger = require('../utils/logger');

/**
 * Filters parent groups to only those that have at least one child SKU
 * matching the detected size in the catalog. Pure catalog-data filter.
 *
 * @param {Array<{intRef:string, children:string[]}>} parents
 * @param {string|null} size
 * @returns {Array}
 */
function filterParentsBySize(parents, size) {
  if (!size || !Array.isArray(parents) || parents.length === 0) return parents || [];
  const variants = getSizeVariants(size);
  return parents.filter(p => {
    if (!p.children || p.children.length === 0) return true;
    return p.children.some(child => {
      const upper = String(child).toUpperCase();
      return variants.some(sv => upper.endsWith('-' + sv) || upper.endsWith(sv));
    });
  });
}

/**
 * Builds the concrete SKUs to query stock for, for a single parent at a
 * requested size.
 *
 * Source-of-truth order:
 *   1. CATALOG CHILDREN (preferred): when the catalog already knows the real
 *      variant SKUs for this parent, pick the child/children whose size
 *      matches the requested size. This avoids GUESSING the SKU encoding
 *      (hyphen vs no hyphen, trailing zero, compact form, etc.) and is more
 *      accurate — we only ever query SKUs that actually exist in the catalog.
 *      It also slashes the number of candidates sent to the stock provider
 *      (was up to 4 synthesized SKUs per size per parent).
 *
 *   2. FALLBACK (no children): the catalog doesn't have this product's
 *      variants — e.g. the scanned article simply isn't in Supabase. We then
 *      synthesize candidate encodings from generic size variants so the
 *      feature keeps working without catalog data.
 *
 * Note: matching the stock response back to a candidate relies on the stock
 * provider echoing the same SKU code as the catalog stores. This is the same
 * assumption the family-matrix flow (stockQueryService._fetchSizeMatrix) makes
 * and which already runs in production, so the two paths stay consistent.
 *
 * @param {{intRef:string, children?:string[]}} parent
 * @param {string} size - requested display size (e.g. '30', 'XL')
 * @returns {string[]} upper-cased candidate SKUs (may be empty)
 */
function buildStockCandidatesForSize(parent, size) {
  const variants = getSizeVariants(size); // generic helper: '30' -> ['30','300']

  // 1. Catalog children = source of truth for the real SKU/size encoding.
  if (Array.isArray(parent.children) && parent.children.length > 0) {
    const matches = [];
    for (const child of parent.children) {
      const upper = String(child).toUpperCase();
      if (variants.some(sv => upper.endsWith('-' + sv) || upper.endsWith(sv))) {
        matches.push(upper);
      }
    }
    // Children are known: trust them. If none match the requested size, the
    // product simply doesn't come in that size → no candidates (we must NOT
    // fabricate phantom SKUs when the catalog already told us the truth).
    return matches;
  }

  // 2. Fallback: catalog has no variants for this parent (article not in
  //    Supabase, or provider without children) → synthesize candidate forms.
  const out = [];
  for (const sv of variants) {
    out.push(`${parent.intRef}-${sv}`.toUpperCase());
    out.push(`${parent.intRef}${sv}`.toUpperCase());
  }
  return out;
}

/**
 * Filters a list of candidate parents by stock availability for the given
 * size, optionally checking a specific store.
 *
 * Candidate SKUs come from `buildStockCandidatesForSize` so we prefer the
 * catalog's real variant SKUs and only synthesize when the catalog lacks them.
 *
 * Resulting items get a `hasLocalStock` boolean:
 *   - localId provided → has stock in that specific store
 *   - localId null     → has stock in any store
 *
 * @param {Array}   parents
 * @param {string|null} size
 * @param {number|string|null} localId
 * @param {Object}  stockProvider
 * @returns {Promise<Array>}
 */
async function filterParentsByStock(parents, size, localId, stockProvider) {
  if (!size || !stockProvider || !Array.isArray(parents) || parents.length === 0) {
    return parents || [];
  }

  const candidateSkus = [];
  const skuToParent = {};

  for (const p of parents) {
    for (const sku of buildStockCandidatesForSize(p, size)) {
      if (!skuToParent[sku]) {
        candidateSkus.push(sku);
        skuToParent[sku] = p.intRef;
      }
    }
  }

  // Nothing concrete to ask the stock provider (e.g. catalog says none of the
  // parents come in this size) → no parent has stock for it.
  if (candidateSkus.length === 0) return [];

  const localIdNum = localId ? parseInt(localId, 10) : null;
  const parentsWithAnyStock   = new Set();
  const parentsWithLocalStock = new Set();

  // Chunk to keep upstream calls modest in size
  const CHUNK = 50;
  for (let i = 0; i < candidateSkus.length; i += CHUNK) {
    const chunk = candidateSkus.slice(i, i + CHUNK);
    let records;
    try {
      records = await stockProvider.getStockMultiple(chunk);
    } catch (err) {
      logger.warn('[SUGGESTIONS] Stock filter chunk failed:', err.message);
      continue;
    }

    for (const r of (records || [])) {
      const skuUpper = String(r.sku || r.codigo || '').toUpperCase();
      if (skuToParent[skuUpper] && (r.quantity || 0) > 0) {
        parentsWithAnyStock.add(skuToParent[skuUpper]);
        if (localIdNum !== null && Number(r.storeCode) === localIdNum) {
          parentsWithLocalStock.add(skuToParent[skuUpper]);
        }
      }
    }
  }

  return parents
    .filter(p => parentsWithAnyStock.has(p.intRef))
    .map(p => ({
      ...p,
      hasLocalStock: localIdNum === null
        ? parentsWithAnyStock.has(p.intRef)
        : parentsWithLocalStock.has(p.intRef),
    }));
}

/**
 * Suggestions by SKU prefix (siblings sharing the first half of the SKU).
 * Catalog-only candidates are filtered by detected size and (optionally) stock.
 *
 * @param {Object} args
 * @param {Object} args.catalogProvider - adapter implementing
 *                                         findSuggestionCandidatesByPrefix
 * @param {Object} [args.stockProvider]  - optional, enables stock filtering
 * @param {string} args.sku              - base SKU to derive prefix from
 * @param {string} [args.originalSku]    - SKU as scanned, used to detect size
 * @param {number|string|null} [args.localId]
 * @returns {Promise<{prefix:string, prefix_length:number, suggestions:Array}>}
 */
async function getSuggestionsByPrefix({
  catalogProvider,
  stockProvider = null,
  sku,
  originalSku = null,
  localId = null,
}) {
  if (typeof catalogProvider.findSuggestionCandidatesByPrefix !== 'function') {
    // Back-compat: older adapters expose getSuggestionsByPrefix directly
    if (typeof catalogProvider.getSuggestionsByPrefix === 'function') {
      return catalogProvider.getSuggestionsByPrefix(sku, originalSku, localId, stockProvider);
    }
    return { prefix: '', prefix_length: 0, suggestions: [] };
  }

  const candidates = await catalogProvider.findSuggestionCandidatesByPrefix(sku, originalSku);
  // candidates: { prefix, prefix_length, parents: [{ intRef, name, color, children, ... }] }
  const detectedSize = _detectSize(originalSku);

  const withSize  = filterParentsBySize(candidates.parents || [], detectedSize);
  let withStock = stockProvider
    ? await filterParentsByStock(withSize, detectedSize, localId, stockProvider)
    : withSize;

  // Preserve previous behavior: if stock filter wipes everything but candidates
  // existed, fall back to size-filtered list (avoids a blank UI).
  if (
    withStock.length === 0 &&
    withSize.length > 0 &&
    stockProvider &&
    detectedSize
  ) {
    withStock = withSize;
  }

  return {
    prefix: candidates.prefix || '',
    prefix_length: candidates.prefix_length || 0,
    suggestions: withStock,
  };
}

/**
 * Suggestions by color + category (cross-color variants of the same product).
 *
 * @param {Object} args
 * @param {Object} args.catalogProvider - adapter implementing
 *                                         findSuggestionCandidatesByColor
 * @param {Object} [args.stockProvider]
 * @param {Object} args.product          - reference product (must have category, color)
 * @param {string} [args.originalSku]
 * @param {number|string|null} [args.localId]
 * @returns {Promise<Array>}
 */
async function getSuggestionsByColor({
  catalogProvider,
  stockProvider = null,
  product,
  originalSku = null,
  localId = null,
}) {
  if (typeof catalogProvider.findSuggestionCandidatesByColor !== 'function') {
    if (typeof catalogProvider.getSuggestionsByColor === 'function') {
      return catalogProvider.getSuggestionsByColor(product, originalSku, localId, stockProvider);
    }
    return [];
  }

  const candidates = await catalogProvider.findSuggestionCandidatesByColor(product);
  const detectedSize = _detectSize(originalSku);

  const withSize  = filterParentsBySize(candidates || [], detectedSize);
  const withStock = stockProvider
    ? await filterParentsByStock(withSize, detectedSize, localId, stockProvider)
    : withSize;

  return withStock;
}

function _detectSize(originalSku) {
  if (!originalSku) return null;
  const { size } = stripSizeFromSku(String(originalSku).trim().toUpperCase());
  if (!size) return null;
  if (size === 'U' || size === 'OS') return null;
  return size;
}

module.exports = {
  getSuggestionsByPrefix,
  getSuggestionsByColor,
  // Exported for tests / advanced composition:
  filterParentsBySize,
  filterParentsByStock,
  buildStockCandidatesForSize,
};
