/**
 * StockProviderFactory.js
 *
 * Returns the correct StockProvider instance based on the provider name
 * stored in the tenant's client_integrations record.
 *
 * Adding a new provider:
 *  1. Create MyNewStockProvider.js implementing the IStockProvider interface.
 *  2. Import it here and add a case to the switch.
 *  3. Add the provider name to client_integrations for the tenant.
 */

'use strict';

const logger = require('../../utils/logger');

/**
 * IStockProvider interface (for documentation):
 *
 *   async getStock(sku: string): Promise<RawStockRecord[]>
 *     Returns array of { storeCode, storeName, quantity }
 *
 *   async getStockMultiple(skus: string[]): Promise<Map<string, RawStockRecord[]>>
 *     Returns map of sku → stock records
 */

/**
 * @param {string} providerName - e.g. 'quanam', 'mock'
 * @param {Object} config       - Integration config (with secrets already resolved)
 * @returns {Object}            - Provider instance
 */
function StockProviderFactory(providerName, config = {}) {
  logger.debug(`[StockProviderFactory] Creating provider: ${providerName}`);

  // Lazy-load provider implementations to keep cold-start minimal.
  switch (providerName) {
    case 'quanam': {
      const QuanamStockProvider = require('./QuanamStockProvider');
      return new QuanamStockProvider(config);
    }
    case 'mock': {
      const MockStockProvider = require('./MockStockProvider');
      return new MockStockProvider(config);
    }
    default:
      throw new Error(
        `StockProviderFactory: Unknown provider "${providerName}". ` +
        `Supported: quanam, mock`
      );
  }
}

module.exports = StockProviderFactory;
