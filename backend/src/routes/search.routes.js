/**
 * search.routes.js — GET /api/search?q=...
 */

'use strict';

const router                  = require('express').Router();
const TenantService           = require('../services/TenantService');
const requirePermission       = require('../middleware/requirePermission');
const { normalizeProductList } = require('../utils/normalizeProduct');
const { validateSearchQuery, parseLocalId }  = require('../utils/validation');
const logger                  = require('../utils/logger');
const usageService            = require('../services/usageService');

router.get('/', requirePermission('search_products'), async (req, res) => {
  const parsed = validateSearchQuery(req.query.q, { min: 2, max: 80 });
  if (!parsed.ok) return res.status(400).json({ error: parsed.error });

  // ?store=121 or ?localId=121 — which branch the seller was on when searching.
  // Optional: an empty value means "no store" and the event is logged without
  // one. In public-link sessions forcePublicStore has already pinned it.
  const parsedLocal = parseLocalId(req.query.store ?? req.query.localId);
  if (!parsedLocal.ok) {
    return res.status(400).json({ error: parsedLocal.error });
  }
  const storeCode = parsedLocal.value != null ? String(parsedLocal.value) : null;

  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);
  const { catalog: catalogProvider, image: imageProvider } =
    TenantService.getProviders(req.tenantContext);

  // Wait (briefly) for the media feed so the "is this on the web?" filter below
  // is meaningful on a cold instance. ensureReady has its own timeout, after
  // which we fail open (see the feedReady check).
  if (imageProvider?.ensureReady) {
    await imageProvider.ensureReady();
  }

  try {
    // Run both lookups in parallel:
    //  - name match (substring, AND across words)
    //  - SKU prefix match (intRef STARTS WITH query, e.g. "0D3HY" → 0D3HY28)
    // The SKU-prefix search is optional: a catalog provider that doesn't
    // implement it simply contributes no SKU matches.
    const [skuMatches, nameMatches] = await Promise.all([
      typeof catalogProvider.searchBySkuPrefix === 'function'
        ? catalogProvider.searchBySkuPrefix(parsed.value, { limit }).catch(err => {
            logger.warn('[SEARCH-ROUTE] SKU prefix search failed:', err.message);
            return [];
          })
        : Promise.resolve([]),
      catalogProvider.search(parsed.value, { limit }),
    ]);

    // Merge: SKU-prefix hits first (more precise intent when typing a code),
    // then name hits. Deduplicate by base SKU so a product isn't listed twice.
    // Only surface products the media feed knows about: a result the feed
    // doesn't have isn't published on the web, so it isn't really in stock.
    // Filter BEFORE merging/capping so the limit fills with real (in-feed)
    // hits. Fail open while the feed is still loading, or for tenants without a
    // real feed, so search never goes silently empty.
    const feedReady = typeof imageProvider.isReady === 'function'
      ? imageProvider.isReady()
      : true;
    const isInFeed = item => {
      const ref = item.intRef || item.sku;
      return Boolean(imageProvider.getImage(ref) || imageProvider.getFeedInfo(ref));
    };
    const skuVisible  = feedReady ? skuMatches.filter(isInFeed)  : skuMatches;
    const nameVisible = feedReady ? nameMatches.filter(isInFeed) : nameMatches;

    const merged = _mergeByIntRef(skuVisible, nameVisible, limit);

    const enriched = normalizeProductList(merged, item => ({
      imageUrl: imageProvider.getImage(item.intRef),
    }));

    usageService.recordEventSafe(req.tenantContext, {
      storeCode,
      skuScanned:  parsed.value,
      eventType:   'product_search',
    });

    return res.json({ query: parsed.value, total: enriched.length, items: enriched });
  } catch (err) {
    logger.error('[SEARCH-ROUTE] Error:', err.message);
    return res.status(500).json({ error: 'Error en la búsqueda' });
  }
});

/**
 * Merges two result lists, deduplicating by intRef (case-insensitive),
 * preserving order (first list wins) and capping at `limit`.
 * @param {Object[]} primary
 * @param {Object[]} secondary
 * @param {number} limit
 * @returns {Object[]}
 */
function _mergeByIntRef(primary, secondary, limit) {
  const seen = new Set();
  const out = [];
  for (const item of [...(primary || []), ...(secondary || [])]) {
    const key = String(item.intRef || item.sku || '').trim().toUpperCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

module.exports = router;
