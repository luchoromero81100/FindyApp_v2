/**
 * requireRole.js — Restrict route to specific tenant roles.
 */

'use strict';

/**
 * Express middleware factory: allows only users whose tenant role is in `roles`.
 * @param  {...string} roles - e.g. 'admin', 'staff'
 */
function requireRole(...roles) {
  const allowed = new Set(roles);
  return function roleMiddleware(req, res, next) {
    const ctx = req.tenantContext;
    if (!ctx?.user?.role) {
      return res.status(500).json({ error: 'Tenant context missing' });
    }
    if (!allowed.has(ctx.user.role)) {
      return res.status(403).json({ error: 'Acceso denegado: se requiere rol de administrador' });
    }
    return next();
  };
}

module.exports = requireRole;
