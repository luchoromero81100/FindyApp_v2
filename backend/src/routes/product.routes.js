/**
 * product.routes.js — GET /api/product/:code
 *
 * Resolves a product by SKU or EAN13 barcode and returns:
 *   - exact match (catalog provider)
 *   - SKU-prefix suggestions (catalog candidates filtered by stock — composed
 *     in SuggestionsService, not the catalog adapter)
 *   - color/category suggestions (same composition path)
 *   - image + Fenicio-style feed metadata (media provider)
 *
 * Orchestration lives here. Providers stay thin.
 */

'use strict';

const router               = require('express').Router();
const TenantService        = require('../services/TenantService');
const SuggestionsService   = require('../services/SuggestionsService');
const requirePermission    = require('../middleware/requirePermission');
const { normalizeProduct, normalizeProductList } = require('../utils/normalizeProduct');
const { normalizeSkuLike, parseLocalId }         = require('../utils/validation');
const { looksLikeBarcode } = require('../domain/barcode');
const logger               = require('../utils/logger');

router.get('/:code', requirePermission('scan_items'), async (req, res) => {
  const parsedCode = normalizeSkuLike(req.params.code, { minLength: 3, maxLength: 30 });
  if (!parsedCode.ok) return res.status(400).json({ error: `Código inválido: ${parsedCode.error}` });

  const parsedLocal = parseLocalId(req.query.localId);
  if (!parsedLocal.ok) return res.status(400).json({ error: parsedLocal.error });

  const code        = parsedCode.value;
  const localId     = parsedLocal.value;
  const originalSku = req.query.originalSku
    ? String(req.query.originalSku).trim().toUpperCase()
    : code;

  const { catalog: catalogProvider, image: imageProvider, stock: stockProvider } =
    TenantService.getProviders(req.tenantContext);

  if (imageProvider?.ensureReady) {
    await imageProvider.ensureReady();
  }

  try {
    // 1. Exact match (by SKU or EAN13)
    const exactRaw    = await catalogProvider.getProduct(code);
    const baseDetails = exactRaw || await catalogProvider.getProductBaseDetails(code);

    // If a barcode was scanned, resolve SKU for size detection
    let resolvedSku = originalSku;
    if (looksLikeBarcode(resolvedSku) && exactRaw?.intRef) {
      resolvedSku = String(exactRaw.intRef).trim().toUpperCase();
    }

    // Determine base SKU for suggestions
    let skuForSuggestions = code;
    if (baseDetails?.intRef) skuForSuggestions = baseDetails.intRef;
    skuForSuggestions = skuForSuggestions.replace(/-U$/, '').replace(/-OS$/, '').replace(/-$/, '');

    // 2. Prefix suggestions — orchestrated in SuggestionsService.
    const { prefix, prefix_length, suggestions: rawSuggestions } =
      await SuggestionsService.getSuggestionsByPrefix({
        catalogProvider,
        stockProvider,
        sku: skuForSuggestions,
        originalSku: resolvedSku,
        localId,
      });

    // 3. Color suggestions — same path.
    let rawColorSuggestions = [];
    if (baseDetails?.category && baseDetails?.color) {
      rawColorSuggestions = await SuggestionsService.getSuggestionsByColor({
        catalogProvider,
        stockProvider,
        product: baseDetails,
        originalSku: resolvedSku,
        localId,
      });
    }

    // 4. Enrich with images / Fenicio feed metadata
    const lookupRef = ref => ref || code;
    const enrichSuggestion = item => {
      const ref = lookupRef(item.intRef || item.sku);
      return {
        imageUrl: imageProvider.getImage(ref),
        feedInfo: imageProvider.getFeedInfo(ref),
      };
    };

    // A suggestion the media feed doesn't know about isn't published on the
    // web — which for these tenants means it isn't really in stock. Drop those
    // so we never suggest a product the customer can't actually get.
    //
    // Fail open: only filter once the feed has loaded (isReady). On a cold
    // instance, or for a tenant without a real feed, keep the suggestions
    // rather than returning an empty list. Never touches the scanned
    // exact_match — only the suggestion lists.
    const feedReady = typeof imageProvider.isReady === 'function'
      ? imageProvider.isReady()
      : true;
    const isInFeed = item => {
      const ref = item.intRef || item.sku;
      return Boolean(imageProvider.getImage(ref) || imageProvider.getFeedInfo(ref));
    };
    const onlyInFeed = list => (feedReady ? list.filter(isInFeed) : list);

    const lookupRefs = [
      skuForSuggestions,
      resolvedSku,
      code,
      exactRaw?.intRef,
      baseDetails?.intRef,
    ].filter(Boolean);

    let currentImageUrl = null;
    let currentFeedInfo = null;
    for (const ref of lookupRefs) {
      if (!currentImageUrl) currentImageUrl = imageProvider.getImage(ref);
      if (!currentFeedInfo) currentFeedInfo = imageProvider.getFeedInfo(ref);
      if (currentImageUrl && currentFeedInfo) break;
    }

    // 5. Normalize everything
    const exact = exactRaw
      ? normalizeProduct(exactRaw, { imageUrl: currentImageUrl, feedInfo: currentFeedInfo })
      : null;

    const suggestions      = normalizeProductList(onlyInFeed(rawSuggestions), enrichSuggestion);
    const colorSuggestions = normalizeProductList(onlyInFeed(rawColorSuggestions), enrichSuggestion);

    return res.json({
      exact_match:        exact,
      suggested_matches:  suggestions,
      suggested_by_color: colorSuggestions,
      prefix_used:        prefix,
      prefix_length,
      currentImageUrl,
      currentFeedInfo,
    });

  } catch (err) {
    logger.error(`[PRODUCT-ROUTE] Error for code "${code}":`, err.message);
    return res.status(500).json({ error: 'Error consultando producto' });
  }
});

module.exports = router;
