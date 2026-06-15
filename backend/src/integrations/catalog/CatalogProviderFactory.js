/**
 * CatalogProviderFactory.js
 *
 * Returns the correct CatalogProvider based on tenant config.
 *
 * IcatalogProvider interface:
 *   async getProduct(code: string): Promise<RawProduct|null>
 *   async getProductBaseDetails(code: string): Promise<RawProduct|null>
 *   async search(query: string, opts): Promise<RawProduct[]>
 *   async getSuggestionsByPrefix(sku: string, originalSku, localId): Promise<Object>
 *   async getSuggestionsByColor(product: Object, originalSku, localId): Promise<RawProduct[]>
 */

'use strict';

// Provider implementations are lazy-loaded so cold-starting Cloud Run instances
// don't pay the ~100–200ms cost of `require('@supabase/supabase-js')` etc.
// when no request needs that provider yet (e.g. the bootstrap call).
const logger = require('../../utils/logger');

function CatalogProviderFactory(providerName, config = {}) {
  logger.debug(`[CatalogProviderFactory] Creating provider: ${providerName}`);

  switch (providerName) {
    case 'supabase': {
      const SupabaseCatalogProvider = require('./SupabaseCatalogProvider');
      return new SupabaseCatalogProvider(config);
    }
    case 'mock': {
      const MockCatalogProvider = require('./MockCatalogProvider');
      return new MockCatalogProvider(config);
    }
    default:
      throw new Error(
        `CatalogProviderFactory: Unknown provider "${providerName}". ` +
        `Supported: supabase, mock`
      );
  }
}

module.exports = CatalogProviderFactory;
