/**
 * tenantContext.js — Tenant resolution middleware.
 *
 * Runs AFTER authMiddleware. Uses req.firebaseUser.uid to:
 *  1. Upsert the user in app_users (when needed; cached to avoid hammering DB)
 *  2. Find which client(s) the user belongs to
 *  3. Resolve the active tenant
 *       - 1 membership → auto-select
 *       - >1 memberships → prefer X-Client-Slug header / clientSlug query param
 *       - >1 memberships and no choice → 409 with the available list
 *  4. Load the tenant's stores, integrations, settings, permissions
 *  5. Resolve secrets from Secret Manager for each integration
 *  6. Attach everything to req.tenantContext
 *
 * Performance notes
 * -----------------
 * The previous implementation did 5–6 SQL roundtrips per protected request.
 * This version uses two layers of caching (see `services/TenantCache.js`):
 *   - per-request memoization (no double work in a single request)
 *   - per-instance TTL cache (`TENANT_CACHE_TTL_MS`, default 60s)
 *
 * Tenant config changes (integrations / settings / stores / permissions)
 * become visible to all instances within `TENANT_CACHE_TTL_MS`. For
 * faster propagation, call `TenantCache.invalidateClient(clientId)` from
 * the write path that mutates tenant data.
 */

'use strict';

const db          = require('../db/queries/tenants');
const TenantCache = require('../services/TenantCache');
const { resolveIntegrationSecrets } = require('../services/IntegrationSecrets');
const logger      = require('../utils/logger');

/**
 * Express middleware that resolves and attaches the tenant context.
 * Must run after authMiddleware.
 */
async function tenantMiddleware(req, res, next) {
  const { uid, email, name } = req.firebaseUser;

  // Explicit tenant choice (frontend sends this once the user picks a tenant).
  const requestedSlug =
    (req.headers['x-client-slug'] || req.query.clientSlug || '')
      .toString()
      .trim()
      .toLowerCase() || null;

  try {
    // Per-request memoization first, so anything in the same request reuses
    // the same resolved context (multiple middlewares, route helpers, etc.).
    const tenantContext = await TenantCache.getOrLoadOnce(
      req,
      `tenantContext:${uid}:${requestedSlug || ''}`,
      () => _loadTenantContextCached({ uid, email, name, requestedSlug })
    );

    // The loader may signal "user must pick a tenant" via a sentinel.
    if (tenantContext && tenantContext.__requiresSelection) {
      // 409 Conflict so the frontend can recognise this case unambiguously.
      // (Using 200 from a gate, like the previous version did, was a footgun:
      // it left the request "successful" while skipping all downstream
      // handlers.)
      return res.status(409).json({
        error: 'tenant_selection_required',
        message:
          'User belongs to multiple tenants. Send X-Client-Slug header or ?clientSlug=… to pick one.',
        clients: tenantContext.clients,
      });
    }

    req.tenantContext = tenantContext;
    logger.debug(
      `[TENANT] Resolved: ${tenantContext.client.slug} for user ${uid} (role: ${tenantContext.user.role})`
    );
    return next();
  } catch (err) {
    if (err && err.code === 'no_membership') {
      return res.status(403).json({ error: 'User does not belong to any active tenant' });
    }
    if (err && err.code === 'wrong_membership') {
      return res
        .status(403)
        .json({ error: `User does not belong to client "${err.slug}"` });
    }
    logger.error('[TENANT] Error resolving tenant context:', err.message);
    return res.status(500).json({ error: 'Failed to resolve tenant context' });
  }
}

/**
 * Wraps `_loadTenantContext` in the per-instance TTL cache.
 * Cache key includes the requested slug because multi-tenant users may
 * resolve to a different snapshot per tenant choice.
 */
async function _loadTenantContextCached({ uid, email, name, requestedSlug }) {
  return TenantCache.getOrLoad({
    uid,
    slug: requestedSlug,
    loader: () => _loadTenantContext({ uid, email, name, requestedSlug }),
  });
}

/**
 * Actual DB-touching tenant resolver. Should only run on cache miss.
 * Returns either a full tenant context or a sentinel `{ __requiresSelection,
 * clients }` for multi-tenant users.
 */
async function _loadTenantContext({ uid, email, name, requestedSlug }) {
  // 1. Upsert global user record. We could split this into its own short-TTL
  //    cache, but it's already fast (single UPSERT) and we only execute it
  //    on tenant-cache miss (default once a minute per uid).
  const appUser = await db.upsertAppUser({
    firebaseUid: uid,
    email,
    displayName: name,
  });

  // 2. Memberships
  const memberships = await db.getClientsByFirebaseUid(uid);

  if (memberships.length === 0) {
    const err = new Error('No memberships');
    err.code = 'no_membership';
    throw err;
  }

  // 3. Resolve active tenant
  let activeMembership;
  if (memberships.length === 1 && !requestedSlug) {
    activeMembership = memberships[0];
  } else if (requestedSlug) {
    activeMembership = memberships.find(
      m => String(m.slug).toLowerCase() === requestedSlug
    );
    if (!activeMembership) {
      const err = new Error(`User not in tenant "${requestedSlug}"`);
      err.code = 'wrong_membership';
      err.slug = requestedSlug;
      throw err;
    }
  } else {
    // Multi-tenant user with no explicit pick — return a sentinel so the
    // middleware can answer 409 with the list.
    return {
      __requiresSelection: true,
      clients: memberships.map(m => ({
        slug: m.slug,
        name: m.name,
        logoUrl: m.logo_url,
      })),
    };
  }

  const clientId = activeMembership.id;
  const role     = activeMembership.role;

  // 4. Load tenant data in parallel
  const [stores, integrations, settings, permissions] = await Promise.all([
    db.getClientStores(clientId),
    db.getClientIntegrations(clientId),
    db.getClientSettings(clientId),
    db.getPermissionsForRole(clientId, role),
  ]);

  // 5. Resolve secrets for each integration config
  const resolvedIntegrations = await resolveIntegrationSecrets(integrations);

  // 6. Build context
  return {
    client: {
      id:           activeMembership.id,
      slug:         activeMembership.slug,
      name:         activeMembership.name,
      logoUrl:      activeMembership.logo_url,
      logoUrlLight: activeMembership.logo_url_light,
      themeColor:   activeMembership.theme_color,
    },
    user: {
      id:               appUser.id,
      firebaseUid:      uid,
      email:            appUser.email,
      displayName:      appUser.display_name,
      role,
      defaultStoreCode: activeMembership.default_store_code || null,
    },
    stores,
    integrations: resolvedIntegrations,
    settings,
    permissions,
  };
}

/**
 * For each integration, resolve any secret references in config.
 * (Implementation moved to services/IntegrationSecrets.js so the public link
 * middleware can reuse it.)
 */

module.exports = tenantMiddleware;
