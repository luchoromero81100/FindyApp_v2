/**
 * stock.routes.js — GET /api/stock/:sku
 *
 * Returns stock for a SKU (single table or size matrix).
 * Response uses the legacy FindMyItem-style shape for the Firebase frontend.
 */

'use strict';

const router              = require('express').Router();
const stockQueryService   = require('../services/stockQueryService');
const usageService        = require('../services/usageService');
const requirePermission   = require('../middleware/requirePermission');
const { toLegacyStockPayload } = require('../utils/legacyStockResponse');
const { normalizeSkuLike, parseLocalId } = require('../utils/validation');
const logger              = require('../utils/logger');

router.get('/:sku', requirePermission('view_stock'), async (req, res) => {
  const parsed = normalizeSkuLike(req.params.sku, { minLength: 3, maxLength: 30 });
  if (!parsed.ok) {
    return res.status(400).json({ error: `SKU inválido: ${parsed.error}` });
  }

  // ?store=121 or ?localId=121 (optional, reserved for future filtering)
  const parsedLocal = parseLocalId(req.query.store ?? req.query.localId);
  if (!parsedLocal.ok) {
    return res.status(400).json({ error: parsedLocal.error });
  }

  const sku = parsed.value;

  try {
    const result = await stockQueryService.lookup(req.tenantContext, sku);
    // Public no-login sessions (role === 'public') see only presence/absence,
    // not real quantities. The legacy adapter masks each cell to 0/1 so the
    // exact inventory count never reaches the browser.
    const isPublic = req.tenantContext?.user?.role === 'public';
    const payload = toLegacyStockPayload(result, req.tenantContext.stores, {
      maskQuantities: isPublic,
    });

    usageService.recordEventSafe(req.tenantContext, {
      storeCode:    parsedLocal.value != null ? String(parsedLocal.value) : null,
      skuScanned:   sku,
      skuResolved:  result.baseSku || sku,
      detectedSize: result.detectedSize || null,
      eventType:    'stock_lookup',
    });

    return res.json(payload);
  } catch (err) {
    logger.error(`[STOCK-ROUTE] Error for SKU "${sku}":`, err.message);
    return res.status(502).json({ error: 'Error consultando stock' });
  }
});

module.exports = router;
