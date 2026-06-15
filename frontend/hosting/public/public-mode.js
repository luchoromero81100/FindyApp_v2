/**
 * public-mode.js — Detects no-login (public link) sessions.
 *
 * If the current URL path matches `/<slug>` (one segment, not a file, not the
 * Firebase-Auth-protected app root), this module marks the session as public
 * and exposes:
 *
 *   window.FindyPublic = {
 *     isActive: true,
 *     slug: '<slug>',
 *     // Rewrites authenticated endpoints to their public counterparts.
 *     rewriteEndpoint(endpoint) -> string,
 *   }
 *
 * Loaded before auth-gate.js so the auth gate can decide whether to skip
 * Firebase login entirely.
 *
 * NOTE: This does NOT validate the slug here. The backend is the source of
 * truth: if `/api/public/<slug>/bootstrap` returns 404/403, the app surfaces
 * an error and the user is shown the standard login screen.
 */

'use strict';

(function () {
  const path = (location.pathname || '').replace(/^\/+/, '').replace(/\/+$/, '');

  // Reserved paths that must NOT be treated as a public slug:
  //  - '' (root)                   → standard authenticated flow
  //  - 'index.html'                → standard authenticated flow
  //  - anything containing '/' or a dot (file extension) is excluded too
  const looksLikeSlug =
    path !== '' &&
    path !== 'index.html' &&
    !path.includes('/') &&
    !path.includes('.');

  if (!looksLikeSlug) {
    window.FindyPublic = { isActive: false };
    return;
  }

  const slug = path.toLowerCase();

  window.FindyPublic = {
    isActive: true,
    slug,
    /**
     * Rewrites an authenticated `/api/...` endpoint to its public equivalent
     * `/api/public/<slug>/...`. Endpoints not under `/api/` are returned
     * unchanged.
     *
     * Examples:
     *   /api/bootstrap            → /api/public/laisla-xxx/bootstrap
     *   /api/stock/ABC?store=121  → /api/public/laisla-xxx/stock/ABC?store=121
     *   /me                       → /me (untouched)
     */
    rewriteEndpoint(endpoint) {
      if (!endpoint || !endpoint.startsWith('/api/')) return endpoint;
      // Already public? leave it
      if (endpoint.startsWith('/api/public/')) return endpoint;
      const tail = endpoint.slice('/api/'.length);
      return `/api/public/${encodeURIComponent(slug)}/${tail}`;
    },
  };

  console.log('[PUBLIC] Public mode detected for slug:', slug);
})();
