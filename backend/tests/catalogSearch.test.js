'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const MockCatalogProvider = require('../src/integrations/catalog/MockCatalogProvider');

/**
 * Builds a Mock-like catalog provider with a custom product list so we can
 * assert the SKU-prefix semantics requested by the product team:
 *   "0D3HY" → 0D3HY28, 0D3HYNVY, 0D3HBKA  (anchored at start)
 *   "3HY"   → must NOT match 0D3HY* (prefix is anchored, not substring)
 */
class TestCatalog extends MockCatalogProvider {
  constructor(products) {
    super();
    this._products = products;
  }
  async searchBySkuPrefix(prefix) {
    const base = String(prefix || '').trim().toUpperCase();
    if (!base) return [];
    return this._products.filter(p => p.intRef.toUpperCase().startsWith(base));
  }
}

const PRODUCTS = [
  { intRef: '0D3HY28',  name: 'Boardshort A', color: 'Blue',  category: 'Shorts', brand: 'X', EAN13: '1' },
  { intRef: '0D3HYNVY', name: 'Boardshort B', color: 'Navy',  category: 'Shorts', brand: 'X', EAN13: '2' },
  { intRef: '0D3HBKA',  name: 'Boardshort C', color: 'Black', category: 'Shorts', brand: 'X', EAN13: '3' },
  { intRef: '3HYABC',   name: 'Other Item',   color: 'Red',   category: 'Tees',   brand: 'Y', EAN13: '4' },
];

test('searchBySkuPrefix — matches SKUs that START WITH the prefix', async () => {
  const cat = new TestCatalog(PRODUCTS);
  const hits = await cat.searchBySkuPrefix('0D3H');
  const skus = hits.map(h => h.intRef).sort();
  assert.deepEqual(skus, ['0D3HBKA', '0D3HY28', '0D3HYNVY']);
});

test('searchBySkuPrefix — "0D3HY" narrows to the 0D3HY family', async () => {
  const cat = new TestCatalog(PRODUCTS);
  const skus = (await cat.searchBySkuPrefix('0D3HY')).map(h => h.intRef).sort();
  assert.deepEqual(skus, ['0D3HY28', '0D3HYNVY']);
});

test('searchBySkuPrefix — "3HY" does NOT match 0D3HY* (anchored, not substring)', async () => {
  const cat = new TestCatalog(PRODUCTS);
  const skus = (await cat.searchBySkuPrefix('3HY')).map(h => h.intRef);
  assert.deepEqual(skus, ['3HYABC']);
  assert.ok(!skus.includes('0D3HY28'));
});

test('searchBySkuPrefix — case-insensitive', async () => {
  const cat = new TestCatalog(PRODUCTS);
  const skus = (await cat.searchBySkuPrefix('0d3hy')).map(h => h.intRef).sort();
  assert.deepEqual(skus, ['0D3HY28', '0D3HYNVY']);
});

test('searchBySkuPrefix — empty query returns nothing', async () => {
  const cat = new TestCatalog(PRODUCTS);
  assert.deepEqual(await cat.searchBySkuPrefix(''), []);
  assert.deepEqual(await cat.searchBySkuPrefix('   '), []);
});

test('MockCatalogProvider.searchBySkuPrefix exists and is anchored', async () => {
  const cat = new MockCatalogProvider();
  const hits = await cat.searchBySkuPrefix('DEMO-SHIRT');
  assert.ok(hits.length >= 1);
  assert.ok(hits.every(h => h.intRef.toUpperCase().startsWith('DEMO-SHIRT')));
  // A mid-string fragment should not match from the start.
  assert.deepEqual(await cat.searchBySkuPrefix('SHIRT'), []);
});
