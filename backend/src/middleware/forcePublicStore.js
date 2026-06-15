/**
 * forcePublicStore.js — Locks `?store=` / `?localId=` to the public link's
 * configured store_code.
 *
 * Public sessions must not be able to attribute traffic to other stores.
 * This middleware overwrites those query params *after* the public link
 * context is resolved but *before* the route handlers (which read them)
 * execute.
 *
 * Note on Express internals: Express `req.query` is a plain object that
 * can be mutated freely. We deliberately don't touch the original URL.
 */

'use strict';

function forcePublicStoreMiddleware(req, _res, next) {
  if (!req.publicLink) return next();

  const code = String(req.publicLink.storeCode);
  // Existing route handlers read both `store` and `localId` (legacy compat).
  // Force both so attribution and any future filtering both align.
  // `localId` is validated as 1–6 digits by the route handlers, so we only
  // set it when the store_code is numeric. Non-numeric store_codes still get
  // attributed correctly via `store` (used by usageService).
  req.query = req.query || {};
  req.query.store = code;
  if (/^\d{1,6}$/.test(code)) {
    req.query.localId = code;
  } else {
    delete req.query.localId;
  }

  next();
}

module.exports = forcePublicStoreMiddleware;
