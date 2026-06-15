/**
 * suggestions.routes.js — GET /api/suggestions/:sku?localId=...
 *
 * Returns SKU family / size matrix for the given base SKU.
 * This is the endpoint that powers the "Escanear familia" / size matrix view.
 *
 * Mirrors the logic from Find My Item's api/stock-family/[sku].js
 * but uses providers instead of direct Quanam/Supabase calls.
 */

'use strict';

const router              = require('express').Router();
const TenantService       = require('../services/TenantService');
const requirePermission   = require('../middleware/requirePermission');
const { normalizeSizeMatrix } = require('../utils/normalizeStock');
const { normalizeSkuLike, parseLocalId } = require('../utils/validation');
const { stripSizeFromSku } = require('../utils/sku');
const { _buildSizeMap, _fetchSizeMatrix, _getChildrenByPrefix } = require('../services/stockQueryService');
const { getSizeStrategyForTenant } = require('../domain/sizeStrategies');
const logger              = require('../utils/logger');

router.get('/:sku', requirePermission('scan_items'), async (req, res) => {
  const parsedSku = normalizeSkuLike(req.params.sku, { minLength: 3, maxLength: 30 });
  if (!parsedSku.ok) return res.status(400).json({ error: `SKU inválido: ${parsedSku.error}` });

  const parsedLocal = parseLocalId(req.query.localId);
  if (!parsedLocal.ok) return res.status(400).json({ error: parsedLocal.error });

  const sku     = parsedSku.value;
  const localId = parsedLocal.value;

  // Optional: explicit child list (when user clicks a suggestion pill)
  const explicitSkus = req.query.skus
    ? req.query.skus.split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
    : null;

  const { catalog: catalogProvider, stock: stockProvider, image: imageProvider } =
    TenantService.getProviders(req.tenantContext);
  const { stores } = req.tenantContext;

  try {
    const { base: baseSku } = stripSizeFromSku(sku);
    const sizeStrategy = getSizeStrategyForTenant(req.tenantContext);

    // ── MODE A: Explicit SKUs (user clicked a pill) ─────────────────────────
    if (explicitSkus?.length > 0) {
      const sizeMap = _buildSizeMap(explicitSkus, sizeStrategy);
      const stockMatrix = await _fetchSizeMatrix(sizeMap, stockProvider);
      const activeSizes = Object.keys(stockMatrix).filter(s => Object.values(stockMatrix[s]).some(q => q > 0));
      const result = normalizeSizeMatrix(baseSku, activeSizes.length > 0 ? activeSizes : Object.keys(sizeMap), stockMatrix, stores);
      return res.json({ mode: 'family', scannedSku: sku, ...result });
    }

    // ── MODE B: Look up family in catalog provider ──────────────────────────
    const baseDetails = await catalogProvider.getProductBaseDetails(baseSku);
    const children    = baseDetails ? await _getChildrenByPrefix(baseSku, catalogProvider) : [];

    if (children.length > 0) {
      const sizeMap     = _buildSizeMap(children, sizeStrategy);
      const stockMatrix = await _fetchSizeMatrix(sizeMap, stockProvider);
      const activeSizes = Object.keys(stockMatrix).filter(s =>
        Object.values(stockMatrix[s]).some(q => q > 0)
      );
      const sizes = activeSizes.length > 0 ? activeSizes : Object.keys(sizeMap);
      const result  = normalizeSizeMatrix(baseSku, sizes, stockMatrix, stores);
      return res.json({ mode: 'family', scannedSku: sku, imageUrl: imageProvider.getImage(baseSku), ...result });
    }

    // ── MODE C: Fallback — single SKU stock ─────────────────────────────────
    const rawStock   = await stockProvider.getStock(sku);
    const { normalizeStock } = require('../utils/normalizeStock');
    const normalized = normalizeStock(sku, rawStock, stores);
    return res.json({ mode: 'single', scannedSku: sku, ...normalized });

  } catch (err) {
    logger.error(`[SUGGESTIONS-ROUTE] Error for SKU "${sku}":`, err.message);
    return res.status(500).json({ error: 'Error consultando familia de producto' });
  }
});

module.exports = router;
