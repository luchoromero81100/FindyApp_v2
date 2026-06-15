/**
 * analytics.js — Usage events for admin dashboard.
 */

'use strict';

const db = require('../pool');

/**
 * Persists a usage event row for admin dashboard analytics.
 * @param {Object} params
 * @param {string} params.clientId
 * @param {string} [params.appUserId]
 * @param {string} [params.storeCode]
 * @param {string} [params.storeName]
 * @param {string} [params.skuScanned]
 * @param {string} [params.skuResolved]
 * @param {string} [params.detectedSize]
 * @param {string} [params.eventType] - e.g. 'stock_lookup', 'product_search'
 */
async function insertEvent({
  clientId,
  appUserId,
  storeCode,
  storeName,
  skuScanned,
  skuResolved,
  detectedSize,
  eventType,
}) {
  await db.query(
    `INSERT INTO usage_events (
       client_id, app_user_id, store_code, store_name,
       sku_scanned, sku_resolved, detected_size, event_type
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      clientId,
      appUserId ?? null,
      storeCode ?? null,
      storeName ?? null,
      skuScanned ?? null,
      skuResolved ?? null,
      detectedSize ?? null,
      eventType || 'stock_lookup',
    ]
  );
}

/**
 * Aggregates usage metrics for the admin dashboard (totals, by store, top sizes,
 * top users, top SKUs).
 *
 * Two ways to specify the period:
 *  - { days } legacy lookback (clamped 1-365)
 *  - { from, to } explicit ISO timestamps (preferred for "today", "yesterday",
 *    and the "personalizado" date picker on the UI)
 *
 * If both are passed, `from`/`to` win.
 *
 * @param {string} clientId
 * @param {Object} period
 * @param {number} [period.days]   - Legacy lookback in days
 * @param {Date|string} [period.from] - Inclusive lower bound (ISO or Date)
 * @param {Date|string} [period.to]   - Inclusive upper bound (ISO or Date)
 * @returns {Promise<{ periodDays: number, periodFrom: string|null, periodTo: string|null, totals: Object, byStore: Array, topSizes: Array, topUsers: Array, topSkus: Array }>}
 */
async function getDashboardStats(clientId, period = {}) {
  // Resolve [fromTs, toTs] either from explicit ISO bounds or from the legacy
  // `days` shortcut. The two SQL bind params are the same regardless of
  // which path we took, so the queries below stay simple.
  const { fromTs, toTs, periodDays } = _resolvePeriod(period);

  const params = [clientId, fromTs, toTs];
  const sinceFilter = `created_at >= $2 AND created_at <= $3`;

  const [totals, byStore, topSizes, topUsers, topSkus] = await Promise.all([
    db.queryOne(
      `SELECT
         COUNT(*)::int AS total_events,
         COUNT(*) FILTER (WHERE event_type = 'stock_lookup')::int AS stock_lookups,
         COUNT(*) FILTER (WHERE event_type = 'product_search')::int AS product_searches
       FROM usage_events
       WHERE client_id = $1 AND ${sinceFilter}`,
      params
    ),
    db.query(
      `SELECT
         COALESCE(store_code, 'sin_tienda') AS store_code,
         COALESCE(MAX(store_name), store_code, 'Sin tienda') AS store_name,
         COUNT(*)::int AS count
       FROM usage_events
       WHERE client_id = $1 AND ${sinceFilter}
         AND event_type IN ('stock_lookup', 'product_search')
       GROUP BY store_code
       ORDER BY count DESC`,
      params
    ),
    db.query(
      `SELECT detected_size AS size, COUNT(*)::int AS count
       FROM usage_events
       WHERE client_id = $1 AND ${sinceFilter}
         AND event_type = 'stock_lookup'
         AND detected_size IS NOT NULL AND TRIM(detected_size) <> ''
       GROUP BY detected_size
       ORDER BY count DESC
       LIMIT 15`,
      params
    ),
    db.query(
      `SELECT
         ue.app_user_id,
         COALESCE(au.email, 'Usuario desconocido') AS email,
         COALESCE(au.display_name, au.email, 'Usuario') AS display_name,
         COUNT(*)::int AS count
       FROM usage_events ue
       LEFT JOIN app_users au ON au.id = ue.app_user_id
       WHERE ue.client_id = $1
         AND ue.created_at >= $2
         AND ue.created_at <= $3
       GROUP BY ue.app_user_id, au.email, au.display_name
       ORDER BY count DESC
       LIMIT 15`,
      params
    ),
    // Top scanned SKUs aggregated at the BASE level (size/color stripped):
    //   * `0D3HY28-39` and `0D3HY28-440` both count as `0D3HY28`.
    //   * EAN scans count too because stockQueryService maps EAN → intRef
    //     and stores the resolved base in sku_resolved.
    //   * Falls back to sku_scanned only when sku_resolved is NULL (older
    //     events from before the resolved column was populated).
    db.query(
      `SELECT
         UPPER(COALESCE(NULLIF(TRIM(sku_resolved), ''), sku_scanned)) AS sku,
         COUNT(*)::int AS count
       FROM usage_events
       WHERE client_id = $1 AND ${sinceFilter}
         AND event_type = 'stock_lookup'
         AND COALESCE(NULLIF(TRIM(sku_resolved), ''), sku_scanned) IS NOT NULL
       GROUP BY UPPER(COALESCE(NULLIF(TRIM(sku_resolved), ''), sku_scanned))
       ORDER BY count DESC
       LIMIT 15`,
      params
    ),
  ]);

  return {
    periodDays,
    periodFrom: fromTs.toISOString(),
    periodTo:   toTs.toISOString(),
    totals: totals || { total_events: 0, stock_lookups: 0, product_searches: 0 },
    byStore: byStore || [],
    topSizes: topSizes || [],
    topUsers: topUsers || [],
    topSkus:  topSkus  || [],
  };
}

/**
 * Computes inclusive [fromTs, toTs] timestamps from either explicit bounds
 * or a legacy `days` shortcut. Both fall through the same retention guards:
 *   - the lower bound is never older than 7 months ago (we wipe older rows)
 *   - the window length never exceeds 7 months (no point asking for more)
 *
 * @param {{ days?: number, from?: Date|string, to?: Date|string }} period
 * @returns {{ fromTs: Date, toTs: Date, periodDays: number }}
 */
function _resolvePeriod(period) {
  const RETENTION_DAYS = 7 * 31; // ~7 months upper bound; matches the cron retention policy
  const now            = new Date();
  const earliestAllowed = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000);

  let fromTs;
  let toTs;

  if (period.from || period.to) {
    fromTs = _parseDate(period.from) || earliestAllowed;
    toTs   = _parseDate(period.to)   || now;

    if (fromTs > toTs) {
      [fromTs, toTs] = [toTs, fromTs];
    }
  } else {
    const days   = Math.min(Math.max(Number(period.days) || 30, 1), RETENTION_DAYS);
    toTs   = now;
    fromTs = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  }

  // Clamp to retention window. Anything older simply doesn't exist in the
  // table any more — we're transparent about that here so the SQL doesn't
  // generate a bogus 0-row result for an "impossible" range.
  if (fromTs < earliestAllowed) fromTs = earliestAllowed;
  if (toTs > now) toTs = now;

  // Cap the total window to RETENTION_DAYS days even when the explicit
  // bounds say otherwise. Defends against UIs sending a 5-year range.
  const maxToTs = new Date(fromTs.getTime() + RETENTION_DAYS * 24 * 60 * 60 * 1000);
  if (toTs > maxToTs) toTs = maxToTs;

  const periodDays = Math.max(
    1,
    Math.round((toTs.getTime() - fromTs.getTime()) / (24 * 60 * 60 * 1000))
  );

  return { fromTs, toTs, periodDays };
}

/**
 * Best-effort date parser. Accepts Date instances, ISO 8601 strings, or the
 * `YYYY-MM-DD` shorthand commonly emitted by `<input type="date">`. Returns
 * `null` for anything unparseable so the caller can fall back to defaults.
 *
 * @param {Date|string|null|undefined} value
 * @returns {Date|null}
 */
function _parseDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const s = String(value).trim();
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

module.exports = { insertEvent, getDashboardStats };
