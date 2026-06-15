/**
 * dashboard.routes.js — GET /api/dashboard/stats
 * Usage analytics for the tenant (admin-only).
 *
 * Accepts either:
 *   ?days=N             — legacy lookback (clamped 1-217 by the query layer)
 *   ?from=YYYY-MM-DD&to=YYYY-MM-DD — explicit range (preferred)
 *
 * `from`/`to` win over `days` if both are sent. The query layer enforces
 * retention/range guards so the route stays simple.
 */

'use strict';

const router      = require('express').Router();
const requireRole = require('../middleware/requireRole');
const analytics   = require('../db/queries/analytics');
const logger      = require('../utils/logger');

router.get('/stats', requireRole('admin'), async (req, res) => {
  const { client } = req.tenantContext;

  // Build the period descriptor passed to the query layer.
  const period = {};
  if (req.query.days) {
    period.days = Number(req.query.days);
  }
  if (req.query.from) {
    period.from = _parseDateBoundary(req.query.from, 'start');
  }
  if (req.query.to) {
    // For the upper bound we want to *include* the entire selected day, so we
    // bump a YYYY-MM-DD value to 23:59:59.999. Full ISO timestamps are passed
    // through unchanged.
    period.to = _parseDateBoundary(req.query.to, 'end');
  }

  try {
    const stats = await analytics.getDashboardStats(client.id, period);
    return res.json(stats);
  } catch (err) {
    logger.error('[DASHBOARD] Stats error:', err.message);
    if (err.message?.includes('usage_events')) {
      return res.status(503).json({
        error: 'Tabla usage_events no encontrada. Ejecutá el bundle de Supabase.',
      });
    }
    return res.status(500).json({ error: 'Error cargando estadísticas' });
  }
});

/**
 * Parses a query-string date and returns a Date covering the whole selected
 * day for the requested boundary. Plain `YYYY-MM-DD` is interpreted as a
 * local-day boundary (start = 00:00, end = 23:59:59.999). Full ISO strings
 * pass through verbatim.
 *
 * Returns `undefined` for unparseable input so the analytics layer can
 * fall back to its own defaults.
 */
function _parseDateBoundary(value, side) {
  if (!value) return undefined;
  const s = String(value).trim();
  if (!s) return undefined;

  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (ymdMatch) {
    const [, y, m, d] = ymdMatch;
    const yy = Number(y), mm = Number(m) - 1, dd = Number(d);
    if (side === 'end') {
      return new Date(yy, mm, dd, 23, 59, 59, 999);
    }
    return new Date(yy, mm, dd, 0, 0, 0, 0);
  }

  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

module.exports = router;
