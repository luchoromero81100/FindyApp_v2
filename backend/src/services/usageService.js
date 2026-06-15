/**
 * usageService.js — Fire-and-forget usage logging for dashboard analytics.
 */

'use strict';

const analytics = require('../db/queries/analytics');
const logger    = require('../utils/logger');

/**
 * Writes a usage event to PostgreSQL (blocking).
 * Resolves store name from tenant stores when only storeCode is provided.
 * @param {Object} tenantContext - req.tenantContext
 * @param {Object} payload
 * @param {string} [payload.storeCode]
 * @param {string} [payload.storeName]
 * @param {string} [payload.skuScanned]
 * @param {string} [payload.skuResolved]
 * @param {string} [payload.detectedSize]
 * @param {string} [payload.eventType]
 */
async function recordEvent(tenantContext, payload) {
  const { client, user, stores } = tenantContext;
  const storeCode = payload.storeCode != null ? String(payload.storeCode) : null;
  let storeName = payload.storeName || null;

  if (storeCode && !storeName && Array.isArray(stores)) {
    const found = stores.find(s => String(s.store_code) === storeCode);
    storeName = found?.store_name || null;
  }

  await analytics.insertEvent({
    clientId:     client.id,
    appUserId:    user?.id,
    storeCode,
    storeName,
    skuScanned:   payload.skuScanned,
    skuResolved:  payload.skuResolved,
    detectedSize: payload.detectedSize || null,
    eventType:    payload.eventType || 'stock_lookup',
  });
}

/**
 * Fire-and-forget wrapper: logs failures without affecting the HTTP response.
 * @param {Object} tenantContext
 * @param {Object} payload
 */
function recordEventSafe(tenantContext, payload) {
  recordEvent(tenantContext, payload).catch(err => {
    logger.warn('[USAGE] Failed to record event:', err.message);
  });
}

module.exports = { recordEvent, recordEventSafe };
