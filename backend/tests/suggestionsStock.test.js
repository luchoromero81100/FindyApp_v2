'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildStockCandidatesForSize,
  filterParentsByStock,
} = require('../src/services/SuggestionsService');

// ── buildStockCandidatesForSize ──────────────────────────────────────────────

test('uses catalog children as source of truth (no guessing) when available', () => {
  const parent = { intRef: '0D3HY', children: ['0D3HY28', '0D3HY30', '0D3HY32'] };
  // Size 30 → only the real child that ends in 30, NOT 4 synthesized variants.
  const candidates = buildStockCandidatesForSize(parent, '30');
  assert.deepEqual(candidates, ['0D3HY30']);
});

test('catalog children — matches both hyphen and no-hyphen encodings', () => {
  const parent = { intRef: 'ABC', children: ['ABC-XL', 'ABC-L', 'ABC-M'] };
  assert.deepEqual(buildStockCandidatesForSize(parent, 'XL'), ['ABC-XL']);
});

test('catalog children — trailing-zero encoding (Quanam-style) handled via getSizeVariants', () => {
  // Catalog stores the footwear size as "300"; user asks for "30".
  const parent = { intRef: 'SHOE', children: ['SHOE300', 'SHOE320'] };
  assert.deepEqual(buildStockCandidatesForSize(parent, '30'), ['SHOE300']);
});

test('catalog children present but size not offered → NO phantom candidates', () => {
  // The product genuinely doesn't come in size 99. We must not fabricate SKUs.
  const parent = { intRef: '0D3HY', children: ['0D3HY28', '0D3HY30'] };
  assert.deepEqual(buildStockCandidatesForSize(parent, '99'), []);
});

test('FALLBACK: no children (article not in catalog) → synthesize candidate forms', () => {
  const parent = { intRef: 'NOCAT' }; // no children
  const candidates = buildStockCandidatesForSize(parent, '30');
  // Generic encodings, both hyphen/no-hyphen and trailing-zero variant.
  assert.deepEqual(candidates.sort(), ['NOCAT-30', 'NOCAT-300', 'NOCAT30', 'NOCAT300'].sort());
});

test('FALLBACK: empty children array also synthesizes', () => {
  const parent = { intRef: 'EMPTY', children: [] };
  const candidates = buildStockCandidatesForSize(parent, 'XL');
  assert.deepEqual(candidates.sort(), ['EMPTY-XL', 'EMPTYXL'].sort());
});

// ── filterParentsByStock (integration with a fake stock provider) ────────────

function fakeStockProvider(stockBySku) {
  return {
    async getStockMultiple(skus) {
      const out = [];
      for (const sku of skus) {
        const entry = stockBySku[sku.toUpperCase()];
        if (entry) out.push({ sku, storeCode: entry.storeCode, quantity: entry.quantity });
      }
      return out;
    },
  };
}

test('filterParentsByStock — keeps only parents with stock, using real child SKUs', async () => {
  const parents = [
    { intRef: '0D3HY', children: ['0D3HY28', '0D3HY30'] }, // has 30 in stock
    { intRef: '0D3HB', children: ['0D3HB28', '0D3HB30'] }, // no 30 stock
  ];
  const provider = fakeStockProvider({
    '0D3HY30': { storeCode: '121', quantity: 5 },
    // 0D3HB30 absent → no stock
  });

  const result = await filterParentsByStock(parents, '30', null, provider);
  assert.equal(result.length, 1);
  assert.equal(result[0].intRef, '0D3HY');
  assert.equal(result[0].hasLocalStock, true);
});

test('filterParentsByStock — hasLocalStock reflects the requested store', async () => {
  const parents = [{ intRef: 'ABC', children: ['ABC-30'] }];
  const provider = fakeStockProvider({
    'ABC-30': { storeCode: '999', quantity: 3 }, // stock only in store 999
  });

  // Asking for store 121 → has stock somewhere, but not in 121.
  const result = await filterParentsByStock(parents, '30', 121, provider);
  assert.equal(result.length, 1);
  assert.equal(result[0].hasLocalStock, false);
});

test('filterParentsByStock — fallback parent (no children) still queryable', async () => {
  const parents = [{ intRef: 'NOCAT' }]; // not in catalog
  const provider = fakeStockProvider({
    'NOCAT-30': { storeCode: '121', quantity: 2 },
  });
  const result = await filterParentsByStock(parents, '30', null, provider);
  assert.equal(result.length, 1);
  assert.equal(result[0].intRef, 'NOCAT');
});

test('filterParentsByStock — no candidates → returns empty (no upstream call)', async () => {
  const parents = [{ intRef: 'X', children: ['X-28'] }]; // only size 28
  let called = false;
  const provider = {
    async getStockMultiple() { called = true; return []; },
  };
  const result = await filterParentsByStock(parents, '40', null, provider);
  assert.deepEqual(result, []);
  assert.equal(called, false, 'should not call stock provider when no real candidates');
});
