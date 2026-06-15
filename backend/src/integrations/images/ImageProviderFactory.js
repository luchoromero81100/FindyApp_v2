/**
 * ImageProviderFactory.js
 *
 * Returns the correct ImageProvider based on tenant config.
 *
 * IImageProvider interface:
 *   getImage(sku: string): string|null
 *   getFeedInfo(sku: string): Object|null
 *   isReady(): boolean
 */

'use strict';

const logger = require('../../utils/logger');

function ImageProviderFactory(providerName, config = {}) {
  logger.debug(`[ImageProviderFactory] Creating provider: ${providerName}`);

  // Lazy-load provider implementations.
  switch (providerName) {
    case 'fenicio_xml': {
      const FenicioXmlImageProvider = require('./FenicioXmlImageProvider');
      return new FenicioXmlImageProvider(config);
    }
    case 'mock': {
      const MockImageProvider = require('./MockImageProvider');
      return new MockImageProvider(config);
    }
    default:
      throw new Error(
        `ImageProviderFactory: Unknown provider "${providerName}". ` +
        `Supported: fenicio_xml, mock`
      );
  }
}

module.exports = ImageProviderFactory;
