/**
 * MockStockProvider.js
 *
 * Returns realistic-looking but fake stock data.
 * Used for: the "demo" tenant, local development, and integration tests.
 *
 * Implements the same IStockProvider interface as QuanamStockProvider.
 */

'use strict';

const MOCK_STORES = [
  { storeCode: 'STORE-A', storeName: 'Demo Store A' },
  { storeCode: 'STORE-B', storeName: 'Demo Store B' },
  { storeCode: 'ONLINE',  storeName: 'Online' },
];

const MOCK_PRODUCTS = {
  'DEMO-SHIRT-M':  { name: 'Demo T-Shirt', size: 'M' },
  'DEMO-SHIRT-L':  { name: 'Demo T-Shirt', size: 'L' },
  'DEMO-SHIRT-XL': { name: 'Demo T-Shirt', size: 'XL' },
  'DEMO-PANT-30':  { name: 'Demo Pants',   size: '30' },
  'DEMO-PANT-32':  { name: 'Demo Pants',   size: '32' },
};

class MockStockProvider {
  constructor(config = {}) {
    this._scenario = config.scenario || 'default';
  }

  /**
   * Returns mock stock for a single SKU.
   * @param {string} sku
   * @returns {Promise<Array>}
   */
  async getStock(sku) {
    await _delay(50); // Simulate network latency
    const upperSku = String(sku).toUpperCase();

    if (upperSku.includes('NOSTOCK')) {
      return MOCK_STORES.map(s => ({ ...s, sku: upperSku, quantity: 0 }));
    }

    return MOCK_STORES.map((store, i) => ({
      ...store,
      sku:      upperSku,
      quantity: i === 0 ? 3 : i === 1 ? 1 : 0, // Store A has 3, B has 1, Online 0
    }));
  }

  /**
   * Returns mock stock for multiple SKUs.
   * @param {string[]} skus
   * @returns {Promise<Array>}
   */
  async getStockMultiple(skus) {
    await _delay(80);
    const records = [];
    for (const sku of skus) {
      const stockForSku = await this.getStock(sku);
      records.push(...stockForSku.map(r => ({ ...r, sku })));
    }
    return records;
  }
}

function _delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = MockStockProvider;
