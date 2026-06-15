/**
 * app.js — Express application setup.
 * Registers middleware and routes. No server.listen() here (that's in server.js).
 */

'use strict';

const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const path      = require('path');
const rateLimit = require('express-rate-limit');
const logger    = require('./utils/logger');
const env       = require('./config/env');

const authMiddleware       = require('./middleware/auth');
const tenantMiddleware     = require('./middleware/tenantContext');
const publicLinkContext    = require('./middleware/publicLinkContext');
const forcePublicStore     = require('./middleware/forcePublicStore');

const healthRoutes          = require('./routes/health.routes');
const meRoutes              = require('./routes/me.routes');
const bootstrapRoutes       = require('./routes/bootstrap.routes');
const stockRoutes           = require('./routes/stock.routes');
const productRoutes         = require('./routes/product.routes');
const searchRoutes          = require('./routes/search.routes');
const suggestionsRoutes     = require('./routes/suggestions.routes');
const dashboardRoutes       = require('./routes/dashboard.routes');
const feedbackRoutes        = require('./routes/feedback.routes');
const publicBootstrapRoutes = require('./routes/publicBootstrap.routes');

const app = express();

// Cloud Run sits behind Google's HTTPS load balancer, which terminates TLS and
// forwards the request adding an X-Forwarded-For header with the real client
// IP. Trusting the first proxy hop lets express-rate-limit key on the actual
// client IP (req.ip) instead of the load balancer's address — otherwise every
// request would share one IP and the limiter would be useless (or block all).
app.set('trust proxy', 1);

// ── Global middleware ────────────────────────────────────────────────────────

// Security headers. This service is primarily a cross-origin JSON API consumed
// by the Firebase Hosting frontend, so:
//   - x-powered-by is removed (don't advertise the stack).
//   - CSP is disabled HERE and owned by the Hosting layer (see firebase.json):
//     a CSP on JSON responses adds nothing, and the SPA fallback HTML is only a
//     dev/standalone convenience — the real frontend ships from Hosting.
//   - Cross-Origin-Resource-Policy is set to cross-origin because the API is
//     called from a different origin (findy-7c692.web.app → *.run.app).
// Everything else helmet enables (nosniff, frameguard, HSTS, referrer-policy …)
// is kept.
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// CORS restricted to an allow-list (env.CORS_ALLOWED_ORIGINS). Requests without
// an Origin header (curl, server-to-server, health checks) are allowed. Origins
// not in the allow-list are rejected by simply NOT setting the CORS headers —
// callback(null, false) avoids throwing a 500. Credentials are intentionally
// disabled: the frontend authenticates with a Bearer token, not cookies.
const _corsAllowList = new Set(env.CORS_ALLOWED_ORIGINS);
app.use(cors({
  origin(origin, callback) {
    if (!origin || _corsAllowList.has(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logger (dev only or debug level)
app.use((req, _res, next) => {
  logger.debug(`[HTTP] ${req.method} ${req.url}`);
  next();
});

// ── Public routes (no auth) ──────────────────────────────────────────────────

app.use('/health', healthRoutes);

// Public no-login API (per-slug). The publicLinkContext middleware builds a
// restricted tenantContext and the forcePublicStore middleware locks the
// store_code so existing handlers (stock/product/search/suggestions) work
// unchanged but cannot be misused to query other stores.
//
// IMPORTANT: this is mounted BEFORE the protected router so that
// `/api/public/...` never reaches `authMiddleware`.
//
// The per-IP rate limiter runs as the FIRST middleware on this router so that
// abusive traffic is rejected with 429 BEFORE we spend a DB query resolving the
// slug in publicLinkContext. Only the public router is throttled; protected and
// /health routes are untouched.
const publicRateLimiter = rateLimit({
  windowMs: env.PUBLIC_RATE_LIMIT_WINDOW_MS,
  max: env.PUBLIC_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ error: 'Demasiadas solicitudes. Intentá de nuevo más tarde.' });
  },
});

const publicRouter = express.Router({ mergeParams: true });
publicRouter.use(publicRateLimiter);
publicRouter.use('/:slug', publicLinkContext(), forcePublicStore, (() => {
  const slugRouter = express.Router({ mergeParams: true });
  slugRouter.use('/bootstrap',   publicBootstrapRoutes);
  slugRouter.use('/stock',       stockRoutes);
  slugRouter.use('/product',     productRoutes);
  slugRouter.use('/search',      searchRoutes);
  slugRouter.use('/suggestions', suggestionsRoutes);
  return slugRouter;
})());
app.use('/api/public', publicRouter);

// ── Protected routes (auth + tenant resolution required) ─────────────────────

const protectedRouter = express.Router();
protectedRouter.use(authMiddleware);
protectedRouter.use(tenantMiddleware);

protectedRouter.use('/me',          meRoutes);
protectedRouter.use('/api/bootstrap',   bootstrapRoutes);
protectedRouter.use('/api/stock',       stockRoutes);
protectedRouter.use('/api/product',     productRoutes);
protectedRouter.use('/api/search',      searchRoutes);
protectedRouter.use('/api/suggestions', suggestionsRoutes);
protectedRouter.use('/api/dashboard',   dashboardRoutes);
protectedRouter.use('/api/feedback',    feedbackRoutes);

app.use('/', protectedRouter);

// ── Static frontend ───────────────────────────────────────────────────────────

app.use(express.static(path.join(__dirname, '..', '..', 'frontend', 'hosting', 'public')));

// API 404 fallback
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found' });
});

// SPA fallback
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, '..', '..', 'frontend', 'hosting', 'public', 'index.html'));
});

// ── Error handler ─────────────────────────────────────────────────────────────

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  logger.error('[APP] Unhandled error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
