'use strict';

/**
 * stockColorVariant.integration.test.js
 *
 * Bugfix spec: stock-color-variant-mixing — TASK 3.4 (integration tests).
 *
 * Exercises the route-level flow that consumes stockQueryService.lookup():
 *   stock.routes.js  →  stockQueryService.lookup()  →  toLegacyStockPayload()
 *
 * Goal (design.md → Integration Tests):
 *   1. Full stock route flow with a color-WITHOUT-size code returns the legacy
 *      `family` payload broken down ONLY by the requested color.
 *   2. Suggestion-acceptance flow originating from the Fenicio feed
 *      (an EAN/intRef resolution → stock route) returns ONLY the suggested
 *      color.
 *   3. Switching between with-size and without-size queries of the SAME color
 *      yields coherent results (same color, same per-store breakdown).
 *
 * Why a minimal app instead of the full Express stack:
 *   The production routers sit behind authMiddleware (firebase-admin) +
 *   tenantMiddleware (Postgres-backed tenant resolution + Secret Manager). Those
 *   require live infrastructure that is not available in this environment. To
 *   exercise the REAL route handler, request validation, the REAL lookup()
 *   service and the REAL legacy payload adapter, we mount the actual
 *   `stock.routes.js` router on a bare Express app, inject a ready-made
 *   `req.tenantContext` (admin role → permission gate is satisfied) and inject
 *   test catalog/stock providers via `TenantService.getProviders`. This is the
 *   same provider-injection seam the unit tests use, applied end-to-end through
 *   the HTTP layer with supertest.
 *
 *   The auth + tenant-resolution middleware themselves are covered by the
 *   existing *.integration.test.js suites; they are intentionally out of scope
 *   here so this test stays hermetic.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');

const TenantService = require('../src/services/TenantService');
const stockRoutes = require('../src/routes/stock.routes');

// ── Test harness ─────────────────────────────────────────────────────────--

const STORES = [
  { store_code: 'S1', store_name: 'Store 1' },
  { store_code: 'S2', store_name: 'Store 2' },
];

const tenantContext = {
  client: { id: 'test-tenant', slug: 'test' },
  user: { id: 'u1', role: 'admin' }, // admin → requirePermission passes
  integrations: {},
  settings: {},
  stores: STORES,
  permissions: [],
};

/**
 * Builds catalog + stock providers backed by an explicit per-SKU/per-store
 * stock map (mirrors the unit-test harness contract).
 * @param {Object<string, Object<string, number>>} stockMap
 * @param {Object} [opts]
 * @param {Object<string,string>} [opts.barcodeMap] EAN → intRef map.
 */
function buildProviders(stockMap, opts = {}) {
  const familySkus = Object.keys(stockMap);

  const recordsFor = (sku) => {
    const upper = String(sku).toUpperCase();
    const cells = stockMap[upper] || {};
    return Object.entries(cells).map(([storeCode, quantity]) => ({
      storeCode, storeName: storeCode, sku: upper, quantity,
    }));
  };

  const catalog = {
    async getProduct(code) {
      const up = String(code || '').trim().toUpperCase();
      if (opts.barcodeMap && opts.barcodeMap[up]) return { intRef: opts.barcodeMap[up] };
      return null;
    },
    async listByIntRefPrefix(prefix) {
      const base = String(prefix || '').trim().toUpperCase();
      return familySkus.filter(s => s.startsWith(base)).map(intRef => ({ intRef }));
    },
  };

  const stock = {
    async getStock(sku) { return recordsFor(sku); },
    async getStockMultiple(skus) {
      const out = [];
      for (const sku of skus) out.push(...recordsFor(sku));
      return out;
    },
  };

  return { catalog, stock, image: {} };
}

/** Builds a minimal Express app that mounts the real stock router. */
function buildApp(providers) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.tenantContext = tenantContext; next(); });
  app.use('/api/stock', stockRoutes);
  TenantService.getProviders = () => providers;
  return app;
}

let _originalGetProviders;
beforeEach(() => { _originalGetProviders = TenantService.getProviders; });
afterEach(() => { TenantService.getProviders = _originalGetProviders; });

// Multicolor family — distinct quantities per color/size/store.
const MULTICOLOR_STOCK = {
  'RA249-BLU-U':  { S1: 5,  S2: 0 },
  'RA249-BLU-S':  { S1: 0,  S2: 2 },
  'RA249-BLU-XL': { S1: 1,  S2: 1 },
  'RA249-BLK-U':  { S1: 10, S2: 20 },
  'RA249-BLK-S':  { S1: 30, S2: 40 },
  'RA249-BLK-XL': { S1: 50, S2: 60 },
};

// Expected BLU-only matrix (size → store → qty).
const EXPECTED_BLU = {
  U:  { S1: 5, S2: 0 },
  S:  { S1: 0, S2: 2 },
  XL: { S1: 1, S2: 1 },
};

/** Extracts a { size: { store: qty } } matrix from the legacy `family` rows. */
function matrixFromFamily(family) {
  const out = {};
  for (const row of family) {
    const store = String(row.store);
    for (const [size, qty] of Object.entries(row.sizes || {})) {
      if (!out[size]) out[size] = {};
      out[size][store] = qty;
    }
  }
  return out;
}

/** Sums all quantities in a legacy `family` payload. */
function totalUnitsInFamily(family) {
  let total = 0;
  for (const row of family) {
    for (const qty of Object.values(row.sizes || {})) total += Number(qty) || 0;
  }
  return total;
}

// ── 1) Full stock route flow: color-without-size → family by requested color ─

describe('GET /api/stock/:sku — color-without-size returns legacy family for ONLY the requested color', () => {
  test('GET /api/stock/RA249-BLU → legacy family payload with BLU quantities only', async () => {
    const app = buildApp(buildProviders(MULTICOLOR_STOCK));

    const res = await request(app).get('/api/stock/RA249-BLU');

    assert.equal(res.status, 200);
    // Legacy family shape: rows keyed by store, sizes as columns.
    assert.ok(Array.isArray(res.body.family), 'response should use the legacy `family` shape');
    assert.equal(res.body.family.length, STORES.length);

    const matrix = matrixFromFamily(res.body.family);
    for (const [size, storeCells] of Object.entries(EXPECTED_BLU)) {
      for (const [store, qty] of Object.entries(storeCells)) {
        assert.equal(matrix[size]?.[store], qty,
          `family[${store}].sizes[${size}] should be ${qty} (BLU only), got ${matrix[size]?.[store]}`);
      }
    }
    // No BLK leak: the whole payload sums to the BLU-only total (9).
    assert.equal(totalUnitsInFamily(res.body.family), 9,
      'family payload must total BLU-only units (9); a larger value means BLK leaked in');
  });
});

// ── 2) Suggestion acceptance flow (Fenicio feed → intRef → stock route) ──────

describe('GET /api/stock/:ean — accepting a Fenicio suggestion returns ONLY the suggested color', () => {
  test('an EAN that resolves to intRef "RA249-BLU" yields a BLU-only family payload', async () => {
    // Models the acceptance flow: a suggestion from the Fenicio feed carries a
    // barcode/EAN; the stock route resolves it to its catalog intRef
    // ("RA249-BLU", a color WITHOUT size) before looking up stock. The fix must
    // keep the resolved color isolated end-to-end.
    const app = buildApp(buildProviders(MULTICOLOR_STOCK, {
      barcodeMap: { '7791234567890': 'RA249-BLU' },
    }));

    const res = await request(app).get('/api/stock/7791234567890');

    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.family), 'response should use the legacy `family` shape');

    const matrix = matrixFromFamily(res.body.family);
    for (const [size, storeCells] of Object.entries(EXPECTED_BLU)) {
      for (const [store, qty] of Object.entries(storeCells)) {
        assert.equal(matrix[size]?.[store], qty,
          `family[${store}].sizes[${size}] should be ${qty} (suggested BLU only)`);
      }
    }
    assert.equal(totalUnitsInFamily(res.body.family), 9,
      'suggested-color payload must total BLU-only units (9)');
  });
});

// ── 3) Switching between with-size and without-size of the same color ────────

describe('GET /api/stock/:sku — with-size and without-size queries of the same color are coherent', () => {
  test('RA249-BLU and RA249-BLU-XL yield the same per-store/size BLU breakdown', async () => {
    const app = buildApp(buildProviders(MULTICOLOR_STOCK));

    const withoutSize = await request(app).get('/api/stock/RA249-BLU');
    const withSize    = await request(app).get('/api/stock/RA249-BLU-XL');

    assert.equal(withoutSize.status, 200);
    assert.equal(withSize.status, 200);

    const m1 = matrixFromFamily(withoutSize.body.family);
    const m2 = matrixFromFamily(withSize.body.family);

    // Same color, same per-store breakdown for every BLU size.
    assert.deepEqual(m1, m2,
      'with-size and without-size queries of the same color must produce the same matrix');

    // And both equal the expected BLU matrix (no BLK leak in either).
    for (const [size, storeCells] of Object.entries(EXPECTED_BLU)) {
      for (const [store, qty] of Object.entries(storeCells)) {
        assert.equal(m1[size]?.[store], qty);
        assert.equal(m2[size]?.[store], qty);
      }
    }
  });
});
