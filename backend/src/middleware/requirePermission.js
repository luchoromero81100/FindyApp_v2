/**
 * requirePermission.js — Permission gate middleware factory.
 *
 * Usage:
 *   router.get('/api/stock/:sku', auth, tenant, requirePermission('view_stock'), handler);
 *
 * Checks that the current user's permissions (attached by tenantMiddleware)
 * include the required permission string.
 *
 * Admins automatically have all permissions.
 */

'use strict';

/**
 * Returns an Express middleware that checks for a specific permission.
 * @param {string} permission - e.g. 'view_stock', 'scan_items'
 */
function requirePermission(permission) {
  return function permissionMiddleware(req, res, next) {
    const ctx = req.tenantContext;

    if (!ctx) {
      return res.status(500).json({ error: 'Tenant context missing — check middleware order' });
    }

    const { role, } = ctx.user;
    const { permissions } = ctx;

    // Admins bypass permission checks
    if (role === 'admin') return next();

    if (!Array.isArray(permissions) || !permissions.includes(permission)) {
      return res.status(403).json({
        error: `Forbidden: missing permission "${permission}"`,
      });
    }

    return next();
  };
}

module.exports = requirePermission;
