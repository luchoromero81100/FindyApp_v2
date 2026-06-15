/**
 * publicLinkContext.js — Builds a restricted tenantContext for no-login routes.
 *
 * The route shape is `/api/public/:slug/...`. This middleware:
 *
 *   1. Looks up `:slug` in `public_links` (joined with `clients`)
 *   2. Verifies the link is enabled and the tenant is active
 *   3. Loads the tenant's integrations + settings + only the matching store
 *   4. Resolves integration secrets (same pipeline as authenticated requests)
 *   5. Constructs a tenantContext with:
 *        - role:        'public'
 *        - permissions: a fixed allow-list of safe capabilities only
 *        - stores:      single-element list (the linked store)
 *        - user.id:     the synthetic app_user_id from public_links, so usage
 *                       events appear under the actor label in dashboards
 *
 * The synthetic user's display_name is the public link's `actor_label`
 * (e.g. "Clientes Tres Cruces"). That row exists only as an attribution
 * target — it has no Firebase UID that any real token can match (the
 * `firebase_uid` is prefixed with `public:`).
 *
 * Routes mounted under `/api/public/:slug` reuse the existing handlers
 * (stock, product, search, suggestions). They check permissions via the
 * standard `requirePermission` middleware, which here sees the restricted
 * allow-list and so blocks anything outside scan_items / view_stock /
 * search_products / view_product_info.
 */

'use strict';

const publicLinkDb = require('../db/queries/publicLinks');
const tenantDb     = require('../db/queries/tenants');
const TenantCache  = require('../services/TenantCache');
const { resolveIntegrationSecrets } = require('../services/IntegrationSecrets');
const logger       = require('../utils/logger');

/**
 * Capabilities a public link is allowed to invoke.
 * Anything outside this list (dashboard, admin, settings) returns 403 via
 * the standard requirePermission middleware.
 */
const PUBLIC_PERMISSIONS = Object.freeze([
  'view_stock',
  'scan_items',
  'view_product_info',
  'search_products',
  'suggestions',
]);

/**
 * Express middleware factory.
 *
 * Resolves the public link slug from `req.params.slug` (when mounted with
 * `:slug` in the path) or from `req.publicSlug` (when set by an outer
 * router-level helper). Returns 404 for unknown slugs and 403 for disabled
 * links / inactive tenants.
 */
function publicLinkContextMiddleware() {
  return async function (req, res, next) {
    const slug = String(req.params.slug || req.publicSlug || '')
      .trim()
      .toLowerCase();

    if (!slug) {
      return res.status(400).json({ error: 'Public link slug is required' });
    }

    try {
      // Two-layer cache, mirroring tenantContext.js:
      //   1. per-instance TTL cache (`getOrLoad`) so we don't re-query DB
      //      and Secret Manager on every public request.
      //   2. per-request memoization (`getOrLoadOnce`) so multiple middlewares
      //      / handlers in the same request share one snapshot.
      // The TTL key is just the slug — public links are not user-scoped.
      //
      // We DO cache `__disabled` snapshots (cheap 403). We DO NOT cache
      // `null` (unknown slug); instead we throw and catch below so a slug
      // that gets created later is visible immediately.
      const ctx = await TenantCache.getOrLoadOnce(
        req,
        `publicLinkContext:${slug}`,
        async () => {
          try {
            return await TenantCache.getOrLoad({
              uid: `public:${slug}`,
              slug,
              loader: async () => {
                const result = await _loadPublicLinkContext(slug);
                if (!result) {
                  // Throw a sentinel so the cache layer doesn't store `null`
                  // (which would 404 a future, valid slug for up to TTL ms).
                  const err = new Error('public_link_not_found');
                  err.code = 'public_link_not_found';
                  throw err;
                }
                return result;
              },
            });
          } catch (err) {
            if (err && err.code === 'public_link_not_found') return null;
            throw err;
          }
        }
      );

      if (!ctx) {
        return res.status(404).json({ error: 'Public link not found' });
      }
      if (ctx.__disabled) {
        return res.status(403).json({ error: 'Public link is disabled' });
      }

      req.tenantContext = ctx;
      req.publicLink = {
        slug:       ctx.publicLink.slug,
        actorLabel: ctx.publicLink.actorLabel,
        storeCode:  ctx.publicLink.storeCode,
      };
      logger.debug(
        `[PUBLIC-LINK] Resolved slug="${slug}" tenant="${ctx.client.slug}" store="${ctx.publicLink.storeCode}"`
      );
      return next();
    } catch (err) {
      // Log the full stack so root causes (Secret Manager access, missing
      // table, malformed config_json, …) actually appear in Cloud Run logs.
      logger.error(
        `[PUBLIC-LINK] Error resolving slug="${slug}": ${err && err.message}`,
        err && err.stack ? err.stack : err
      );
      // Return a generic, stable message to the client. The full error
      // (with stack) is logged above for Cloud Logging, so the root cause is
      // still diagnosable internally. We deliberately do NOT echo the upstream
      // failure here: this route is unauthenticated and the internal message
      // could leak secret names, DB structure, or Secret Manager details.
      return res.status(500).json({
        error: 'Failed to resolve public link context',
      });
    }
  };
}

/**
 * Builds the restricted tenantContext object. Returns `null` if the slug
 * is unknown, or `{ __disabled: true }` if the row exists but is disabled
 * or its tenant is inactive.
 */
async function _loadPublicLinkContext(slug) {
  const link = await publicLinkDb.getPublicLinkBySlug(slug);
  if (!link) return null;
  if (!link.enabled || !link.client_active) return { __disabled: true };

  const clientId = link.client_id;

  // Load tenant data in parallel.
  // We deliberately DO NOT load client_permissions here — public sessions use
  // a fixed allow-list, not the tenant's role configuration.
  const [allStores, integrations, settings] = await Promise.all([
    tenantDb.getClientStores(clientId),
    tenantDb.getClientIntegrations(clientId),
    tenantDb.getClientSettings(clientId),
  ]);

  // Public sessions see ALL stores in result tables / size matrices, just
  // like authenticated users. The slug only restricts attribution: every
  // analytics event is recorded against `link.store_code` (enforced by
  // forcePublicStore.js), and the frontend hides the store selector so the
  // user cannot change the attribution target. The full store list is still
  // needed downstream by `legacyStockResponse` / `normalizeStock` to render
  // one row/column per branch in the result table.
  const stores = allStores;

  // Sanity-check that the linked store actually exists in the tenant. If not,
  // log a warning so operators notice the misconfiguration; the public link
  // still works, but its analytics will be attributed under the synthetic
  // store_code with no human-readable name.
  if (!allStores.some(s => String(s.store_code) === String(link.store_code))) {
    logger.warn(
      `[PUBLIC-LINK] Link "${link.slug}" points at store_code="${link.store_code}" ` +
      `but no active client_stores row matches. Analytics will lack store_name.`
    );
  }

  const resolvedIntegrations = await resolveIntegrationSecrets(integrations);

  return {
    client: {
      id:           link.client_id,
      slug:         link.client_slug,
      name:         link.client_name,
      logoUrl:      link.client_logo_url,
      logoUrlLight: link.client_logo_url_light,
      themeColor:   link.client_theme_color,
    },
    user: {
      // The synthetic public app_user. `app_user_id` may be null if the seed
      // wasn't run; in that case we attribute events anonymously and the
      // dashboard "top users" query simply groups them under "Usuario
      // desconocido".
      id:           link.app_user_id,
      firebaseUid:  null,
      email:        null,
      displayName:  link.actor_label,
      role:         'public',
    },
    stores,
    integrations: resolvedIntegrations,
    settings,
    permissions:  [...PUBLIC_PERMISSIONS],
    publicLink: {
      slug:       link.slug,
      storeCode:  link.store_code,
      actorLabel: link.actor_label,
    },
  };
}

module.exports = publicLinkContextMiddleware;
module.exports.PUBLIC_PERMISSIONS = PUBLIC_PERMISSIONS;
