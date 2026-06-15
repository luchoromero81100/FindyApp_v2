/**
 * MockImageProvider.js — Canned image/feed data for demo/testing.
 */

'use strict';

const MOCK_IMAGES = {
  'DEMO-SHIRT': 'https://placehold.co/400x400/1a1a2e/ffffff?text=Demo+Shirt',
  'DEMO-PANT':  'https://placehold.co/400x400/1a1a2e/ffffff?text=Demo+Pants',
  'DEMO-JACKET':'https://placehold.co/400x400/1a1a2e/ffffff?text=Demo+Jacket',
};

class MockImageProvider {
  constructor(config = {}) {
    this._scenario = config.scenario || 'default';
  }

  isReady() { return true; }
  startAutoRefresh() { /* no-op */ }
  stopAutoRefresh()  { /* no-op */ }

  getImage(sku) {
    if (!sku) return null;
    const upper = String(sku).toUpperCase();
    for (const [key, url] of Object.entries(MOCK_IMAGES)) {
      if (upper.startsWith(key)) return url;
    }
    return 'https://placehold.co/400x400/1a1a2e/ffffff?text=No+Image';
  }

  getFeedInfo(sku) {
    const image = this.getImage(sku);
    return {
      skuBase:          String(sku).toUpperCase(),
      nombre:           'Demo Product',
      precioBase:       1000,
      precioFinal:      800,
      estaEnSale:       true,
      nombrePromo:      'DEMO SALE',
      descripcionCorta: 'This is a demo product for testing Findy.',
      urlProducto:      null,
      imagen:           image,
    };
  }
}

module.exports = MockImageProvider;
