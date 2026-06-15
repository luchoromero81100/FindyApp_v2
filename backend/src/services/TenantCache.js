/**
 * TenantCache.js
 *
 * Small, in-process cache for tenant resolution data so we don't issue 5–6
 * Postgres queries on every protected request.
 *
 * Two layers:
 *
 *   1. Per-request memoization (`getOrLoadOnce`)
 *      — avoids repeated DB calls within a single request lifecycle
 *        (e.g. middleware + handler + service all needing the tenant).
 *      — keyed by a request-scoped object, so it disappears when the
 *        request ends; nothing to invalidate.
 *
 *   2. Per-instance TTL cache (`getOrLoad`)
 *      — caches the tenant snapshot in memory for `TENANT_CACHE_TTL_MS`
 *        (default 60s).
 *      — keyed by Firebase UID + tenant slug (when the user explicitly
 *        picked one) so multi-tenant users don't poison each other.
 *      — explicit `invalidateUser(uid)` and `invalidateClient(clientId)`
 *        for write paths that mutate tenant config or memberships.
 *
 * NOTE on Cloud Run: each container instance has its own copy of this cache.
 * That's intentional and safe — TTL is short and a config change becomes
 * fully visible to all instances within `TENANT_CACHE_TTL_MS`. Operators who
 * need stricter consistency can lower the TTL or call `invalidateAll()` on
 * deploy.
 *
 * TODO(future): if Findy ever needs cross-instance invalidation (e.g. when
 * a tenant updates an integration via an admin UI and the change must apply
 * everywhere within seconds), replace this module with a Redis-backed cache
 * or wire Postgres `LISTEN/NOTIFY` to flush on config changes. The public
 * API of this module is intentionally narrow so swapping implementations
 * is a one-file change.
 */

'use strict';

const logger = require('../utils/logger');

const DEFAULT_TTL_MS = parseInt(process.env.TENANT_CACHE_TTL_MS || '60000', 10);
const DEFAULT_MAX_ENTRIES = parseInt(process.env.TENANT_CACHE_MAX_ENTRIES || '500', 10);

// key -> { value, expiresAt, uid, clientId }
const _store = new Map();

let _hits = 0;
let _misses = 0;

/**
 * Returns a stable cache key for a (uid, slug) pair.
 *
 * @param {string}      uid
 * @param {string|null} slug - explicit tenant slug, or null when the user
 *                             only belongs to one tenant
 * @returns {string}
 */
function _key(uid, slug) {
  return slug ? `uid:${uid}|slug:${slug}` : `uid:${uid}`;
}

/**
 * Per-request memoization. `req` is used as the key, so the cache lives
 * exactly as long as the request. Safe for any kind of payload (no TTL).
 *
 * @template T
 * @param {object}            req      - Express request
 * @param {string}            cacheId  - logical key (e.g. 'tenantContext')
 * @param {() => Promise<T>}  loader
 * @returns {Promise<T>}
 */
async function getOrLoadOnce(req, cacheId, loader) {
  if (!req.__findyMemo) req.__findyMemo = new Map();
  const memo = req.__findyMemo;

  if (memo.has(cacheId)) {
    return memo.get(cacheId);
  }
  const promise = Promise.resolve().then(loader);
  memo.set(cacheId, promise);
  try {
    return await promise;
  } catch (err) {
    // Don't poison the memo with a rejected promise across awaiters
    // beyond the current request — but inside this request they should all
    // see the same failure.
    memo.delete(cacheId);
    throw err;
  }
}

/**
 * TTL cache for the *fully resolved* tenant snapshot.
 * Loader is only invoked on miss / expiry.
 *
 * @template T
 * @param {object} args
 * @param {string}                  args.uid
 * @param {string|null}             args.slug
 * @param {string|null}             [args.clientId] - filled in by the loader
 *                                                    via `setHint`
 * @param {() => Promise<T>}        args.loader
 * @param {number}                  [args.ttlMs]
 * @returns {Promise<T>}
 */
async function getOrLoad({ uid, slug = null, loader, ttlMs = DEFAULT_TTL_MS }) {
  const key = _key(uid, slug);
  const now = Date.now();
  const cached = _store.get(key);

  if (cached && cached.expiresAt > now) {
    _hits++;
    return cached.value;
  }

  _misses++;
  const value = await loader();

  // Store with the clientId derived from the loaded value so we can do
  // efficient `invalidateClient` lookups without a reverse index.
  const clientId =
    value && value.client && value.client.id ? value.client.id : null;

  _store.set(key, {
    value,
    expiresAt: now + ttlMs,
    uid,
    clientId,
  });

  if (_store.size > DEFAULT_MAX_ENTRIES) _evictOldest();

  return value;
}

/** Drops every entry for a given Firebase UID (e.g. on logout). */
function invalidateUser(uid) {
  let removed = 0;
  for (const [k, v] of _store) {
    if (v.uid === uid) {
      _store.delete(k);
      removed++;
    }
  }
  if (removed > 0) {
    logger.debug(`[TENANT-CACHE] Invalidated ${removed} entries for uid ${uid}`);
  }
  return removed;
}

/**
 * Drops every entry for a given client/tenant.
 * Call this when a tenant's integrations, settings, stores, or permissions
 * change — otherwise users on that tenant might see stale config for up to
 * `TENANT_CACHE_TTL_MS`.
 */
function invalidateClient(clientId) {
  let removed = 0;
  for (const [k, v] of _store) {
    if (v.clientId === clientId) {
      _store.delete(k);
      removed++;
    }
  }
  if (removed > 0) {
    logger.info(`[TENANT-CACHE] Invalidated ${removed} entries for client ${clientId}`);
  }
  return removed;
}

/** Drops everything. Useful in tests or on deploy. */
function invalidateAll() {
  const size = _store.size;
  _store.clear();
  if (size > 0) logger.info(`[TENANT-CACHE] Cleared all ${size} entries`);
  return size;
}

/** Internal: simple oldest-eviction when over the soft cap. */
function _evictOldest() {
  let oldestKey = null;
  let oldestExp = Infinity;
  for (const [k, v] of _store) {
    if (v.expiresAt < oldestExp) {
      oldestExp = v.expiresAt;
      oldestKey = k;
    }
  }
  if (oldestKey) _store.delete(oldestKey);
}

/** Diagnostics helper — useful for /health/cache style endpoints. */
function stats() {
  return {
    size: _store.size,
    hits: _hits,
    misses: _misses,
    ttlMs: DEFAULT_TTL_MS,
    maxEntries: DEFAULT_MAX_ENTRIES,
  };
}

module.exports = {
  getOrLoadOnce,
  getOrLoad,
  invalidateUser,
  invalidateClient,
  invalidateAll,
  stats,
};
