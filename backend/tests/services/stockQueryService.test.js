'use strict';

/**
 * stockQueryService.test.js
 *
 * Bugfix spec: stock-color-variant-mixing
 *
 * TASK 1 — Bug Condition exploration test (Property 1).
 *
 * These tests encode the EXPECTED (correct) behavior described by Property 1:
 * a color-without-size query (e.g. "RA249-BLU") SHALL return ONLY the requested
 * color's stock, broken down by store and size — never units from a sibling
 * color of the same family.
 *
 * IMPORTANT (bugfix methodology): on the UNFIXED code these tests are EXPECTED
 * TO FAIL. The failure confirms the bug exists. The very same tests are reused
 * in task 3.2 and MUST PASS once the fix in lookup() preserves the color in the
 * family-resolution base.
 *
 * Root cause under test: in lookup(), when there is a hyphen-separated color
 * suffix and no recognized size, `colorVariantBase` is computed as
 * `upperSku.substring(0, lastHyphen)`, which DROPS the color and collapses the
 * family base to the colorless model ("RA249"). The family resolver then either
 * mixes colors by prefix or (with the current color-aware guard) fails to find
 * any children, so the requested color's matrix is never returned.
 */

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fc = require('fast-check');

const TenantService = require('../../src/services/TenantService');
const stockQueryService = require('../../src/services/stockQueryService');

// ── Test harness ────────────────────────────────────────────────────────────

const STORES = [
  { store_code: 'S1', store_name: 'Store 1' },
  { store_code: 'S2', store_name: 'Store 2' },
];
const STORE_CODES = STORES.map(s => s.store_code);

/**
 * Builds catalog + stock providers backed by an explicit per-SKU/per-store
 * stock map. Mirrors the real Supabase catalog shape (intRef = full variant
 * SKU including size, e.g. "RA249-BLU-U") and the stock provider contract
 * (getStock / getStockMultiple returning { storeCode, storeName, sku, quantity }).
 *
 * @param {Object<string, Object<string, number>>} stockMap
 *   e.g. { 'RA249-BLU-U': { S1: 5, S2: 0 }, ... }
 * @param {Object} [opts]
 * @param {string[]} [opts.calls] - array to record listByIntRefPrefix bases
 * @param {Object<string,string>} [opts.barcodeMap] - EAN/barcode → intRef map,
 *   used to exercise the barcode-resolution path (_resolveSkuForStock).
 */
function buildProviders(stockMap, opts = {}) {
  const familySkus = Object.keys(stockMap);

  const recordsFor = (sku) => {
    const upper = String(sku).toUpperCase();
    const cells = stockMap[upper] || {};
    return Object.entries(cells).map(([storeCode, quantity]) => ({
      storeCode,
      storeName: storeCode,
      sku: upper,
      quantity,
    }));
  };

  const catalog = {
    async getProduct(code) {
      const up = String(code || '').trim().toUpperCase();
      if (opts.barcodeMap && opts.barcodeMap[up]) {
        return { intRef: opts.barcodeMap[up] };
      }
      return null;
    },
    async listByIntRefPrefix(prefix) {
      const base = String(prefix || '').trim().toUpperCase();
      if (opts.calls) opts.calls.push(base);
      return familySkus.filter(s => s.startsWith(base)).map(intRef => ({ intRef }));
    },
  };

  const stock = {
    async getStock(sku) {
      return recordsFor(sku);
    },
    async getStockMultiple(skus) {
      const out = [];
      for (const sku of skus) out.push(...recordsFor(sku));
      return out;
    },
  };

  return { catalog, stock, image: {} };
}

const tenantContext = {
  client: { id: 'test-tenant', slug: 'test' },
  integrations: {},
  settings: {},
  stores: STORES,
};

let _originalGetProviders;

/** Injects test providers by overriding the per-tenant provider resolver. */
function useProviders(providers) {
  TenantService.getProviders = () => providers;
}

beforeEach(() => {
  _originalGetProviders = TenantService.getProviders;
});

afterEach(() => {
  TenantService.getProviders = _originalGetProviders;
});

// ── Fixtures ──────────────────────────────────────────────────────────────--

// Multicolor family with DISTINCT quantities per color/size/store.
const MULTICOLOR_STOCK = {
  'RA249-BLU-U':  { S1: 5,  S2: 0 },
  'RA249-BLU-S':  { S1: 0,  S2: 2 },
  'RA249-BLU-XL': { S1: 1,  S2: 1 },
  'RA249-BLK-U':  { S1: 10, S2: 20 },
  'RA249-BLK-S':  { S1: 30, S2: 40 },
  'RA249-BLK-XL': { S1: 50, S2: 60 },
};

// Expected matrix when querying ONLY the BLU color (size key → store → qty).
const EXPECTED_BLU = {
  U:  { S1: 5, S2: 0 },
  S:  { S1: 0, S2: 2 },
  XL: { S1: 1, S2: 1 },
};

/** Sums every quantity present in a family/size matrix result. */
function totalUnits(stockBySize) {
  let total = 0;
  for (const sizeCell of Object.values(stockBySize || {})) {
    for (const qty of Object.values(sizeCell || {})) total += Number(qty) || 0;
  }
  return total;
}

// ── Property 1: Bug Condition — only the requested color is returned ─────────

describe('stockQueryService.lookup — Property 1: color-without-size returns only the requested color', () => {
  test('lookup("RA249-BLU") returns a per-size/store matrix containing ONLY BLU units', async () => {
    useProviders(buildProviders(MULTICOLOR_STOCK));

    const result = await stockQueryService.lookup(tenantContext, 'RA249-BLU');

    // Expected behavior (Property 1): the response is a size-family breakdown
    // for the requested color.
    assert.equal(result.mode, 'family',
      `expected a family (per-size) breakdown for "RA249-BLU", got mode="${result.mode}"`);

    // Every size/store cell must equal the BLU quantity exactly — no BLK units.
    for (const [size, storeCells] of Object.entries(EXPECTED_BLU)) {
      for (const store of STORE_CODES) {
        const actual = result.stockBySize?.[size]?.[store] ?? 0;
        assert.equal(actual, storeCells[store],
          `stockBySize["${size}"]["${store}"] should be ${storeCells[store]} (BLU only), got ${actual}`);
      }
    }

    // The total must equal the BLU-only total (9), never BLU+BLK (which would
    // be inflated). This catches both the "sum" symptom and any cross-color leak.
    const bluTotal = totalUnits(EXPECTED_BLU); // 9
    assert.equal(totalUnits(result.stockBySize), bluTotal,
      `total units must equal BLU-only (${bluTotal}); a larger value means BLK leaked in`);
  });

  test('result for "RA249-BLU" is invariant to the OTHER color\'s quantities (scoped PBT)', async () => {
    // Scoped property-based test: for this deterministic bug, vary the BLK
    // (non-queried color) quantities arbitrarily while keeping BLU fixed. The
    // BLU query result MUST be independent of BLK and MUST equal the BLU stock.
    const qty = fc.integer({ min: 0, max: 999 });

    await fc.assert(
      fc.asyncProperty(
        fc.record({
          blkU_S1: qty, blkU_S2: qty,
          blkS_S1: qty, blkS_S2: qty,
          blkXL_S1: qty, blkXL_S2: qty,
        }),
        async (blk) => {
          const stockMap = {
            'RA249-BLU-U':  { S1: 5,  S2: 0 },
            'RA249-BLU-S':  { S1: 0,  S2: 2 },
            'RA249-BLU-XL': { S1: 1,  S2: 1 },
            'RA249-BLK-U':  { S1: blk.blkU_S1,  S2: blk.blkU_S2 },
            'RA249-BLK-S':  { S1: blk.blkS_S1,  S2: blk.blkS_S2 },
            'RA249-BLK-XL': { S1: blk.blkXL_S1, S2: blk.blkXL_S2 },
          };
          useProviders(buildProviders(stockMap));

          const result = await stockQueryService.lookup(tenantContext, 'RA249-BLU');

          // Must be a family breakdown equal to the fixed BLU stock, regardless
          // of the (random) BLK quantities.
          assert.equal(result.mode, 'family');
          for (const [size, storeCells] of Object.entries(EXPECTED_BLU)) {
            for (const store of STORE_CODES) {
              const actual = result.stockBySize?.[size]?.[store] ?? 0;
              assert.equal(actual, storeCells[store]);
            }
          }
        }
      ),
      { numRuns: 50 }
    );
  });
});

// ── Root cause: the family-resolution base must preserve the color ──────────

describe('stockQueryService.lookup — root cause: family base preserves the color', () => {
  test('the family base resolved for "RA249-BLU" preserves the color (expects "RA249-BLU", not "RA249")', async () => {
    const calls = [];
    useProviders(buildProviders(MULTICOLOR_STOCK, { calls }));

    await stockQueryService.lookup(tenantContext, 'RA249-BLU');

    // lookup() passes `targetBase` to _getChildrenByPrefix, which forwards it to
    // catalogProvider.listByIntRefPrefix. Capturing that base reveals the real
    // `colorVariantBase`/`targetBase` the production code computed.
    //
    // BUGGY behavior: base === "RA249" (color dropped).
    // CORRECT behavior (post-fix): base === "RA249-BLU" (color preserved).
    assert.ok(calls.length > 0, 'expected the family resolver to be queried');
    assert.equal(calls[0], 'RA249-BLU',
      `family-resolution base should preserve the color; got "${calls[0]}" (color dropped)`);
  });
});

// ── Edge case: color suffix ending in a size letter ─────────────────────────

describe('stockQueryService.lookup — edge case: color ending in a size letter (RA249-WBL)', () => {
  const WBL_STOCK = {
    'RA249-WBL-U':  { S1: 7, S2: 0 },
    'RA249-WBL-S':  { S1: 0, S2: 4 },
    'RA249-WBL-XL': { S1: 2, S2: 3 },
    'RA249-BLK-U':  { S1: 11, S2: 22 },
    'RA249-BLK-S':  { S1: 33, S2: 44 },
    'RA249-BLK-XL': { S1: 55, S2: 66 },
  };
  const EXPECTED_WBL = {
    U:  { S1: 7, S2: 0 },
    S:  { S1: 0, S2: 4 },
    XL: { S1: 2, S2: 3 },
  };

  test('the "WBL" color suffix is NOT interpreted as a size, and the family base preserves it', async () => {
    const calls = [];
    useProviders(buildProviders(WBL_STOCK, { calls }));

    const result = await stockQueryService.lookup(tenantContext, 'RA249-WBL');

    // The trailing "L" of "WBL" must not be treated as size L: the resolved
    // family base must preserve the full color segment.
    assert.equal(calls[0], 'RA249-WBL',
      `family-resolution base should be "RA249-WBL" (color preserved); got "${calls[0]}"`);

    // And the returned matrix must contain only WBL units.
    assert.equal(result.mode, 'family');
    for (const [size, storeCells] of Object.entries(EXPECTED_WBL)) {
      for (const store of STORE_CODES) {
        const actual = result.stockBySize?.[size]?.[store] ?? 0;
        assert.equal(actual, storeCells[store],
          `WBL stockBySize["${size}"]["${store}"] should be ${storeCells[store]}, got ${actual}`);
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────--
// TASK 2 — Preservation tests (Property 2). Observation-first.
//
// These tests capture the CURRENT behavior of the UNFIXED lookup() for inputs
// where isBugCondition(X) = false (no bug is triggered). They MUST PASS on the
// unfixed code, and are re-run after the fix (task 3.3) to confirm no
// regressions: lookup_original(X) = lookup_fixed(X).
//
// Non-bug input categories covered (design.md → Preservation Requirements /
// Preservation Checking):
//   - Full SKU with size: "RA249-BLU-U", "RA249-BLU-XL" (filtered by BLU)
//   - Recognized generic size: codes with -XL, -30 (color-less family by size)
//   - EAN/barcode: a code that resolves to its intRef
//   - Color-less family (identified only by size)
//
// The expected snapshots below were OBSERVED by running the unfixed lookup()
// against these fixtures (not hand-derived), so the baseline is accurate.
// ─────────────────────────────────────────────────────────────────────────--

// Color-less family identified only by size (numeric + alpha sizes).
const SIZEONLY_STOCK = {
  'ZAP100-30': { S1: 3, S2: 4 },
  'ZAP100-31': { S1: 0, S2: 7 },
  'ZAP100-XL': { S1: 2, S2: 0 },
};

// Observed family matrix for the ZAP100 size-only family.
const EXPECTED_ZAP = {
  '30': { S1: 3, S2: 4 },
  '31': { S1: 0, S2: 7 },
  XL:   { S1: 2, S2: 0 },
};

/**
 * Mirrors the service's family-matrix shaping (active-size filtering +
 * per-known-store zero fill) so expected snapshots can be derived from a raw
 * per-size/store matrix. Faithful to lookup()'s Step 2 + normalizeSizeMatrix.
 *
 * @param {Object<string, Object<string, number>>} familyStock - { size: { store: qty } }
 * @returns {{ sizes: string[], stockBySize: Object }}
 */
function expectedSizeFamily(familyStock) {
  const allSizes = Object.keys(familyStock);
  const active = allSizes.filter(sz =>
    Object.values(familyStock[sz] || {}).some(q => Number(q) > 0)
  );
  const sizes = active.length > 0 ? active : allSizes;
  const stockBySize = {};
  for (const sz of sizes) {
    stockBySize[sz] = {};
    for (const store of STORE_CODES) {
      stockBySize[sz][store] = familyStock[sz]?.[store] ?? 0;
    }
  }
  return { sizes, stockBySize };
}

describe('stockQueryService.lookup — Property 2: Preservation (non-bug inputs unchanged)', () => {
  // ── Full SKU with size (filtered by BLU) ──────────────────────────────────
  test('lookup("RA249-BLU-U") preserves the BLU family matrix (observed baseline)', async () => {
    useProviders(buildProviders(MULTICOLOR_STOCK));

    const result = await stockQueryService.lookup(tenantContext, 'RA249-BLU-U');

    assert.equal(result.mode, 'family');
    assert.equal(result.scannedSku, 'RA249-BLU-U');
    assert.equal(result.baseSku, 'RA249-BLU');
    assert.equal(result.detectedSize, 'U');
    assert.deepEqual(result.sizes, ['U', 'S', 'XL']);
    assert.deepEqual(result.stockBySize, EXPECTED_BLU);
    // No BLK leak: total equals BLU-only total.
    assert.equal(totalUnits(result.stockBySize), totalUnits(EXPECTED_BLU));
  });

  test('lookup("RA249-BLU-XL") preserves the BLU family matrix (observed baseline)', async () => {
    useProviders(buildProviders(MULTICOLOR_STOCK));

    const result = await stockQueryService.lookup(tenantContext, 'RA249-BLU-XL');

    assert.equal(result.mode, 'family');
    assert.equal(result.scannedSku, 'RA249-BLU-XL');
    assert.equal(result.baseSku, 'RA249-BLU');
    assert.equal(result.detectedSize, 'XL');
    assert.deepEqual(result.sizes, ['U', 'S', 'XL']);
    assert.deepEqual(result.stockBySize, EXPECTED_BLU);
    assert.equal(totalUnits(result.stockBySize), totalUnits(EXPECTED_BLU));
  });

  // ── Recognized generic size / color-less family by size ───────────────────
  test('lookup("ZAP100-30") preserves the size-only family matrix (observed baseline)', async () => {
    useProviders(buildProviders(SIZEONLY_STOCK));

    const result = await stockQueryService.lookup(tenantContext, 'ZAP100-30');

    assert.equal(result.mode, 'family');
    assert.equal(result.scannedSku, 'ZAP100-30');
    assert.equal(result.baseSku, 'ZAP100');
    assert.equal(result.detectedSize, '30');
    assert.deepEqual(result.sizes, ['30', '31', 'XL']);
    assert.deepEqual(result.stockBySize, EXPECTED_ZAP);
  });

  test('lookup("ZAP100-XL") preserves the size-only family matrix (observed baseline)', async () => {
    useProviders(buildProviders(SIZEONLY_STOCK));

    const result = await stockQueryService.lookup(tenantContext, 'ZAP100-XL');

    assert.equal(result.mode, 'family');
    assert.equal(result.scannedSku, 'ZAP100-XL');
    assert.equal(result.baseSku, 'ZAP100');
    assert.equal(result.detectedSize, 'XL');
    assert.deepEqual(result.sizes, ['30', '31', 'XL']);
    assert.deepEqual(result.stockBySize, EXPECTED_ZAP);
  });

  // ── EAN/barcode resolving to its intRef ───────────────────────────────────
  test('lookup(EAN) resolves to intRef and preserves the family matrix (observed baseline)', async () => {
    useProviders(buildProviders(SIZEONLY_STOCK, {
      barcodeMap: { '7791234567890': 'ZAP100-30' },
    }));

    const result = await stockQueryService.lookup(tenantContext, '7791234567890');

    assert.equal(result.mode, 'family');
    assert.equal(result.scannedSku, '7791234567890');
    assert.equal(result.baseSku, 'ZAP100');
    assert.equal(result.detectedSize, '30');
    assert.deepEqual(result.sizes, ['30', '31', 'XL']);
    assert.deepEqual(result.stockBySize, EXPECTED_ZAP);
  });
});

// ── Property 2 (PBT): cross-color invariance for non-bug inputs ─────────────
//
// **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
//
// For a full SKU that includes the color (with or without a recognized size),
// the result MUST equal the requested color's matrix and MUST be independent of
// the NON-queried colors' quantities. This is the preservation analogue of the
// cross-color invariance: varying BLK never changes a BLU-scoped query.

describe('stockQueryService.lookup — Property 2 (PBT): non-bug inputs are invariant to other colors', () => {
  const qty = fc.integer({ min: 0, max: 999 });

  test('full SKU with color+size ("RA249-BLU-XL") is invariant to BLK quantities', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          blkU_S1: qty, blkU_S2: qty,
          blkS_S1: qty, blkS_S2: qty,
          blkXL_S1: qty, blkXL_S2: qty,
        }),
        async (blk) => {
          const stockMap = {
            'RA249-BLU-U':  { S1: 5, S2: 0 },
            'RA249-BLU-S':  { S1: 0, S2: 2 },
            'RA249-BLU-XL': { S1: 1, S2: 1 },
            'RA249-BLK-U':  { S1: blk.blkU_S1,  S2: blk.blkU_S2 },
            'RA249-BLK-S':  { S1: blk.blkS_S1,  S2: blk.blkS_S2 },
            'RA249-BLK-XL': { S1: blk.blkXL_S1, S2: blk.blkXL_S2 },
          };
          useProviders(buildProviders(stockMap));

          const result = await stockQueryService.lookup(tenantContext, 'RA249-BLU-XL');

          assert.equal(result.mode, 'family');
          assert.equal(result.baseSku, 'RA249-BLU');
          assert.deepEqual(result.sizes, ['U', 'S', 'XL']);
          assert.deepEqual(result.stockBySize, EXPECTED_BLU);
        }
      ),
      { numRuns: 50 }
    );
  });

  test('full SKU with color+unsized token ("RA249-BLU-U") is invariant to BLK quantities', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          blkU_S1: qty, blkU_S2: qty,
          blkS_S1: qty, blkS_S2: qty,
          blkXL_S1: qty, blkXL_S2: qty,
        }),
        async (blk) => {
          const stockMap = {
            'RA249-BLU-U':  { S1: 5, S2: 0 },
            'RA249-BLU-S':  { S1: 0, S2: 2 },
            'RA249-BLU-XL': { S1: 1, S2: 1 },
            'RA249-BLK-U':  { S1: blk.blkU_S1,  S2: blk.blkU_S2 },
            'RA249-BLK-S':  { S1: blk.blkS_S1,  S2: blk.blkS_S2 },
            'RA249-BLK-XL': { S1: blk.blkXL_S1, S2: blk.blkXL_S2 },
          };
          useProviders(buildProviders(stockMap));

          const result = await stockQueryService.lookup(tenantContext, 'RA249-BLU-U');

          assert.equal(result.mode, 'family');
          assert.equal(result.baseSku, 'RA249-BLU');
          assert.deepEqual(result.sizes, ['U', 'S', 'XL']);
          assert.deepEqual(result.stockBySize, EXPECTED_BLU);
        }
      ),
      { numRuns: 50 }
    );
  });
});

// ── Property 2 (PBT): size-only family preserves the per-size/store matrix ──
//
// **Validates: Requirements 3.1, 3.2, 3.3, 3.4**
//
// For a color-less family identified only by size (and queried by a recognized
// size or via an EAN resolving to one), the returned matrix MUST equal the
// stock declared per size/store. Generating arbitrary quantities exercises the
// active-size filtering and per-store zero fill across the whole input domain.

describe('stockQueryService.lookup — Property 2 (PBT): size-only family matrix is preserved', () => {
  const qty = fc.integer({ min: 0, max: 999 });

  test('recognized-size query over a color-less family returns the declared matrix', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          s30_S1: qty, s30_S2: qty,
          s31_S1: qty, s31_S2: qty,
          sXL_S1: qty, sXL_S2: qty,
        }),
        // Query by any recognized size of the family; result must be the same
        // full-family matrix regardless of which size was scanned.
        fc.constantFrom('ZAP100-30', 'ZAP100-31', 'ZAP100-XL'),
        async (cells, query) => {
          const stockMap = {
            'ZAP100-30': { S1: cells.s30_S1, S2: cells.s30_S2 },
            'ZAP100-31': { S1: cells.s31_S1, S2: cells.s31_S2 },
            'ZAP100-XL': { S1: cells.sXL_S1, S2: cells.sXL_S2 },
          };
          useProviders(buildProviders(stockMap));

          const result = await stockQueryService.lookup(tenantContext, query);

          const expected = expectedSizeFamily({
            '30': { S1: cells.s30_S1, S2: cells.s30_S2 },
            '31': { S1: cells.s31_S1, S2: cells.s31_S2 },
            XL:   { S1: cells.sXL_S1, S2: cells.sXL_S2 },
          });

          assert.equal(result.mode, 'family');
          assert.equal(result.baseSku, 'ZAP100');
          assert.deepEqual(result.sizes, expected.sizes);
          assert.deepEqual(result.stockBySize, expected.stockBySize);
        }
      ),
      { numRuns: 60 }
    );
  });

  test('EAN resolving to a recognized-size intRef returns the declared family matrix', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({
          s30_S1: qty, s30_S2: qty,
          s31_S1: qty, s31_S2: qty,
          sXL_S1: qty, sXL_S2: qty,
        }),
        async (cells) => {
          const stockMap = {
            'ZAP100-30': { S1: cells.s30_S1, S2: cells.s30_S2 },
            'ZAP100-31': { S1: cells.s31_S1, S2: cells.s31_S2 },
            'ZAP100-XL': { S1: cells.sXL_S1, S2: cells.sXL_S2 },
          };
          useProviders(buildProviders(stockMap, {
            barcodeMap: { '7791234567890': 'ZAP100-30' },
          }));

          const result = await stockQueryService.lookup(tenantContext, '7791234567890');

          const expected = expectedSizeFamily({
            '30': { S1: cells.s30_S1, S2: cells.s30_S2 },
            '31': { S1: cells.s31_S1, S2: cells.s31_S2 },
            XL:   { S1: cells.sXL_S1, S2: cells.sXL_S2 },
          });

          assert.equal(result.mode, 'family');
          assert.equal(result.scannedSku, '7791234567890');
          assert.equal(result.baseSku, 'ZAP100');
          assert.deepEqual(result.sizes, expected.sizes);
          assert.deepEqual(result.stockBySize, expected.stockBySize);
        }
      ),
      { numRuns: 60 }
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────--
// TASK 3.4 — Complementary unit tests (post-fix).
//
// These build on top of the now-fixed lookup()/_getChildrenByPrefix and cover
// the design.md → Unit Tests checklist that the Property 1/2 tests don't assert
// directly:
//   - colorVariantBase/targetBase resolution for "RA249-BLU" and "RA249-BLU-U"
//     (asserted via the listByIntRefPrefix base spy already in this harness).
//   - _getChildrenByPrefix("RA249-BLU") returns ONLY RA249-BLU-* children and
//     excludes both a sibling color (RA249-BLK-*) AND a similar prefix
//     (RA249-BLUE-*) via the color-aware guard.
//   - Edge cases: color without hyphen (no color suffix), color ending in a
//     size letter, and a color-less family.
// ─────────────────────────────────────────────────────────────────────────--

const stockQueryServiceModule = require('../../src/services/stockQueryService');

// Family fixture that additionally includes a SIMILAR-PREFIX color (BLUE) whose
// intRef starts with "RA249-BLU" but is NOT the requested "RA249-BLU" color.
// Proves the color-aware guard (resolvedParent !== base) excludes over-matches
// of the ilike-style prefix.
const MULTICOLOR_WITH_BLUE_STOCK = {
  'RA249-BLU-U':   { S1: 5,  S2: 0 },
  'RA249-BLU-S':   { S1: 0,  S2: 2 },
  'RA249-BLU-XL':  { S1: 1,  S2: 1 },
  'RA249-BLK-U':   { S1: 10, S2: 20 },
  'RA249-BLK-S':   { S1: 30, S2: 40 },
  'RA249-BLUE-U':  { S1: 7,  S2: 8 },   // similar prefix, different color
  'RA249-BLUE-XL': { S1: 9,  S2: 9 },
};

describe('stockQueryService — Task 3.4: colorVariantBase/targetBase resolution (base spy)', () => {
  test('targetBase for "RA249-BLU" preserves the color → listByIntRefPrefix("RA249-BLU")', async () => {
    const calls = [];
    useProviders(buildProviders(MULTICOLOR_STOCK, { calls }));

    await stockQueryService.lookup(tenantContext, 'RA249-BLU');

    assert.equal(calls[0], 'RA249-BLU',
      `colorVariantBase/targetBase for "RA249-BLU" should be "RA249-BLU", got "${calls[0]}"`);
  });

  test('targetBase for "RA249-BLU-U" stays "RA249-BLU" (unsized -U stripped, color kept)', async () => {
    const calls = [];
    useProviders(buildProviders(MULTICOLOR_STOCK, { calls }));

    await stockQueryService.lookup(tenantContext, 'RA249-BLU-U');

    assert.equal(calls[0], 'RA249-BLU',
      `targetBase for "RA249-BLU-U" should strip the unsized "-U" and keep the color ("RA249-BLU"), got "${calls[0]}"`);
  });

  test('targetBase for "RA249-BLU-XL" (recognized size) is the colorful baseSku "RA249-BLU"', async () => {
    const calls = [];
    useProviders(buildProviders(MULTICOLOR_STOCK, { calls }));

    await stockQueryService.lookup(tenantContext, 'RA249-BLU-XL');

    assert.equal(calls[0], 'RA249-BLU',
      `targetBase for "RA249-BLU-XL" should be the color-preserving baseSku "RA249-BLU", got "${calls[0]}"`);
  });
});

describe('stockQueryService._getChildrenByPrefix — Task 3.4: color-aware family resolution', () => {
  test('returns ONLY RA249-BLU-* children, excluding RA249-BLK-* and similar RA249-BLUE-*', async () => {
    const { catalog } = buildProviders(MULTICOLOR_WITH_BLUE_STOCK);

    const children = await stockQueryServiceModule._getChildrenByPrefix('RA249-BLU', catalog);

    const sorted = [...children].sort();
    assert.deepEqual(sorted, ['RA249-BLU-S', 'RA249-BLU-U', 'RA249-BLU-XL'],
      `expected only RA249-BLU-* children, got ${JSON.stringify(sorted)}`);

    // Explicit exclusion assertions for the two distractor color families.
    assert.ok(!children.some(c => c.startsWith('RA249-BLK')),
      'RA249-BLK-* (sibling color) must be excluded');
    assert.ok(!children.some(c => c.startsWith('RA249-BLUE')),
      'RA249-BLUE-* (similar prefix) must be excluded by the color-aware guard');
  });

  test('full lookup("RA249-BLU") over a family containing RA249-BLUE-* returns ONLY BLU units', async () => {
    useProviders(buildProviders(MULTICOLOR_WITH_BLUE_STOCK));

    const result = await stockQueryService.lookup(tenantContext, 'RA249-BLU');

    assert.equal(result.mode, 'family');
    // Only the three BLU sizes, with the exact BLU quantities (no BLK/BLUE leak).
    for (const [size, storeCells] of Object.entries(EXPECTED_BLU)) {
      for (const store of STORE_CODES) {
        const actual = result.stockBySize?.[size]?.[store] ?? 0;
        assert.equal(actual, storeCells[store],
          `stockBySize["${size}"]["${store}"] should be ${storeCells[store]} (BLU only), got ${actual}`);
      }
    }
    assert.equal(totalUnits(result.stockBySize), totalUnits(EXPECTED_BLU),
      'total must equal BLU-only; any larger value means BLK/BLUE leaked in');
  });
});

describe('stockQueryService.lookup — Task 3.4: edge cases', () => {
  // Edge case 1: color WITHOUT a hyphen (no color suffix to preserve). The flat
  // model has no non-trailing hyphen, so colorVariantBase is null and the flow
  // falls through to the direct/family resolution on the full code.
  test('flat model with no hyphen ("RA249BLU") is not treated as a color suffix', async () => {
    const FLAT_STOCK = {
      'RA249BLU': { S1: 4, S2: 6 },
    };
    const calls = [];
    useProviders(buildProviders(FLAT_STOCK, { calls }));

    const result = await stockQueryService.lookup(tenantContext, 'RA249BLU');

    // Direct single-stock hit (no children, no color-suffix routing).
    assert.equal(result.mode, 'single');
    assert.equal(result.baseSku, 'RA249BLU');
    const byStore = Object.fromEntries(result.stockByStore.map(r => [r.storeCode, r.quantity]));
    assert.equal(byStore.S1, 4);
    assert.equal(byStore.S2, 6);
    // The family resolver must not have been queried with a color-dropped base.
    assert.ok(!calls.includes('RA249'), 'must not resolve a colorless "RA249" family for a flat code');
  });

  // Edge case 2: color ending in a size letter ("WBL" ends in "L"). The trailing
  // "L" must NOT be parsed as size L; the family base must preserve "RA249-WBL".
  test('color ending in a size letter ("RA249-WBL") preserves the full color base', async () => {
    const WBL_STOCK = {
      'RA249-WBL-U':  { S1: 7, S2: 0 },
      'RA249-WBL-S':  { S1: 0, S2: 4 },
      'RA249-BLK-U':  { S1: 11, S2: 22 },
    };
    const calls = [];
    useProviders(buildProviders(WBL_STOCK, { calls }));

    const result = await stockQueryService.lookup(tenantContext, 'RA249-WBL');

    assert.equal(calls[0], 'RA249-WBL',
      `family base should preserve "RA249-WBL" (the trailing "L" is not size L), got "${calls[0]}"`);
    assert.equal(result.mode, 'family');
    assert.equal(result.stockBySize?.U?.S1, 7);
    assert.equal(result.stockBySize?.S?.S2, 4);
    // No BLK leak.
    assert.ok(!('S1' in (result.stockBySize?.U ?? {}) ) || result.stockBySize.U.S1 === 7);
  });

  // Edge case 3: color-less family identified only by size — must keep building
  // the per-size matrix exactly as before (no color preservation involved).
  test('color-less family ("ZAP100-30") still resolves by size with the model base', async () => {
    const SIZEONLY = {
      'ZAP100-30': { S1: 3, S2: 4 },
      'ZAP100-31': { S1: 0, S2: 7 },
    };
    const calls = [];
    useProviders(buildProviders(SIZEONLY, { calls }));

    const result = await stockQueryService.lookup(tenantContext, 'ZAP100-30');

    assert.equal(calls[0], 'ZAP100',
      `size-only family base should be the colorless model "ZAP100", got "${calls[0]}"`);
    assert.equal(result.mode, 'family');
    assert.equal(result.baseSku, 'ZAP100');
    assert.equal(result.stockBySize?.['30']?.S1, 3);
    assert.equal(result.stockBySize?.['31']?.S2, 7);
  });
});
