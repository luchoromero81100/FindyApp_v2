/**
 * MockCatalogProvider.js
 *
 * Returns canned product data for the demo tenant.
 * Useful for local dev and integration testing without Supabase.
 */

'use strict';

const MOCK_PRODUCTS = [
  { intRef: 'DEMO-SHIRT-M',  name: 'Demo T-Shirt',  color: 'Black', brand: 'Demo',  category: 'Shirts',   size: 'M',  EAN13: '1234567890001' },
  { intRef: 'DEMO-SHIRT-L',  name: 'Demo T-Shirt',  color: 'Black', brand: 'Demo',  category: 'Shirts',   size: 'L',  EAN13: '1234567890002' },
  { intRef: 'DEMO-SHIRT-XL', name: 'Demo T-Shirt',  color: 'Black', brand: 'Demo',  category: 'Shirts',   size: 'XL', EAN13: '1234567890003' },
  { intRef: 'DEMO-PANT-30',  name: 'Demo Pants',    color: 'Navy',  brand: 'Demo',  category: 'Pants',    size: '30', EAN13: '1234567890004' },
  { intRef: 'DEMO-PANT-32',  name: 'Demo Pants',    color: 'Navy',  brand: 'Demo',  category: 'Pants',    size: '32', EAN13: '1234567890005' },
  { intRef: 'DEMO-JACKET-S', name: 'Demo Jacket',   color: 'Red',   brand: 'Demo',  category: 'Jackets',  size: 'S',  EAN13: '1234567890006' },
];

class MockCatalogProvider {
  constructor(config = {}) {
    this._scenario = config.scenario || 'default';
  }

  /** @param {string} code - SKU or EAN13 @returns {Promise<Object|null>} */
  async getProduct(code) {
    await _delay(30);
    const upper = String(code).toUpperCase();
    return MOCK_PRODUCTS.find(p => p.intRef === upper || p.EAN13 === upper) ?? null;
  }

  /** Base product row for prefix/color suggestion flows. */
  async getProductBaseDetails(code) {
    await _delay(20);
    const upper = String(code).toUpperCase();
    return MOCK_PRODUCTS.find(p => p.intRef.startsWith(upper)) ?? null;
  }

  /** @param {string} prefix @returns {Promise<Object[]>} All mock SKUs starting with prefix */
  async listByIntRefPrefix(prefix) {
    await _delay(30);
    const base = String(prefix || '').trim().toUpperCase();
    return MOCK_PRODUCTS.filter(p => p.intRef.toUpperCase().startsWith(base));
  }

  /** Full-text search over name, SKU, and color. */
  async search(query) {
    await _delay(40);
    const q = String(query).toLowerCase();
    return MOCK_PRODUCTS.filter(p =>
      p.name.toLowerCase().includes(q) ||
      p.intRef.toLowerCase().includes(q) ||
      p.color.toLowerCase().includes(q)
    );
  }

  /** SKU prefix search — matches SKUs that START WITH the query. */
  async searchBySkuPrefix(prefix) {
    await _delay(30);
    const base = String(prefix || '').trim().toUpperCase();
    if (!base) return [];
    return MOCK_PRODUCTS.filter(p => p.intRef.toUpperCase().startsWith(base));
  }

  /** Returns sibling SKUs sharing a computed prefix. */
  async getSuggestionsByPrefix(sku) {
    await _delay(40);
    const prefix = String(sku).slice(0, Math.ceil(sku.length / 2)).toUpperCase();
    const matches = MOCK_PRODUCTS.filter(p => p.intRef.startsWith(prefix));
    return { prefix, prefix_length: prefix.length, suggestions: matches };
  }

  /** Returns same category/color variants excluding the current SKU. */
  async getSuggestionsByColor(product) {
    await _delay(30);
    return MOCK_PRODUCTS.filter(p =>
      p.color === product.color && p.category === product.category && p.intRef !== product.intRef
    );
  }

  // New candidate-style API — what SuggestionsService prefers to call.

  async findSuggestionCandidatesByPrefix(sku) {
    await _delay(30);
    const prefix = String(sku).slice(0, Math.ceil(sku.length / 2)).toUpperCase();
    const parents = MOCK_PRODUCTS
      .filter(p => p.intRef.startsWith(prefix))
      .map(p => ({
        intRef: p.intRef,
        name: p.name,
        color: p.color,
        category: p.category,
        brand: p.brand,
        EAN13: p.EAN13,
        children: [p.intRef],
      }));
    return { prefix, prefix_length: prefix.length, parents };
  }

  async findSuggestionCandidatesByColor(product) {
    await _delay(20);
    return MOCK_PRODUCTS
      .filter(p => p.color === product.color && p.category === product.category && p.intRef !== product.intRef)
      .map(p => ({
        intRef: p.intRef,
        name: p.name,
        color: p.color,
        category: p.category,
        brand: p.brand,
        EAN13: p.EAN13,
        children: [p.intRef],
      }));
  }
}

/** Simulates network latency for realistic demo behavior. */
function _delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = MockCatalogProvider;
