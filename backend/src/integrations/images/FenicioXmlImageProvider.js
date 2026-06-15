/**
 * FenicioXmlImageProvider.js
 *
 * Migrated from Find My Item's services/imageService.js.
 *
 * Changes vs original:
 *  - FEED_URL is no longer hardcoded — comes from tenant config.
 *  - imageCache and productFeedCache are instance-scoped per tenant.
 *  - Sync interface: getImage(sku) / getFeedInfo(sku) — no async needed since
 *    data is cached in-memory and refreshed in the background.
 *  - refresh() is called once on instantiation and then on a timer.
 *  - Does NOT start a timer automatically — the owning service calls startAutoRefresh().
 */

'use strict';

const fetch  = require('node-fetch');
const logger = require('../../utils/logger');
const { stripSizeFromSku } = require('../../utils/sku');

class FenicioXmlImageProvider {
  /**
   * @param {Object} config
   * @param {string} config.feedUrl            - Fenicio XML feed URL
   * @param {number} [config.refreshIntervalMs] - Default 60 min
   * @param {string} [config.skuField]          - Default "sku"
   * @param {string} [config.productCodeField]  - Default "productCode"
   */
  constructor(config) {
    this._feedUrl         = config.feedUrl;
    this._refreshInterval = config.refreshIntervalMs || 60 * 60 * 1000;

    if (!this._feedUrl) {
      throw new Error('FenicioXmlImageProvider: feedUrl is required');
    }

    this._imageCache       = new Map();
    this._productFeedCache = new Map();
    this._isUpdating       = false;
    this._refreshTimer     = null;
    this._ready            = false;
    this._loadPromise      = null;

    // Start initial load (deduped via ensureReady)
    this._loadPromise = this.refresh().catch(err => {
      logger.error('[FENICIO] Initial load failed:', err.message);
    });
  }

  /**
   * Waits until the first feed download completes (or fails), with an optional
   * timeout so a slow Fenicio response doesn't block end-user requests.
   *
   * If the timeout fires, the call resolves immediately and the route renders
   * a result without images/feed-info this once. The download keeps running in
   * the background so subsequent requests get the full data.
   *
   * @param {{ timeoutMs?: number }} [opts]
   */
  async ensureReady(opts = {}) {
    if (this._ready) return;
    const timeoutMs = Number.isFinite(opts.timeoutMs)
      ? opts.timeoutMs
      : Number(process.env.FENICIO_READY_TIMEOUT_MS || 1500);

    if (!this._loadPromise) {
      // No load in flight (e.g. previous one threw). Kick a new one off but
      // don't await it directly — fall through to the timeout race.
      this._loadPromise = this.refresh().catch(err => {
        logger.error('[FENICIO] Background load failed:', err.message);
      });
    }

    if (timeoutMs <= 0) {
      await this._loadPromise;
      return;
    }

    let timer;
    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => {
        logger.warn(
          `[FENICIO] ensureReady timed out after ${timeoutMs}ms; serving without feed (background load continues)`
        );
        resolve();
      }, timeoutMs);
    });
    try {
      await Promise.race([this._loadPromise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** @returns {string[]} Lookup keys for a SKU / productCode (FindMyItem parity). */
  _feedBaseKeys(sku, productCode) {
    const keys = new Set();
    if (sku) {
      const b = stripSizeFromSku(String(sku).trim().toUpperCase()).base;
      if (b) keys.add(b);
    }
    if (productCode) {
      const b = stripSizeFromSku(String(productCode).trim().toUpperCase()).base;
      if (b) keys.add(b);
    }
    return [...keys];
  }

  _lookupKeys(sku) {
    const keys = new Set();
    if (!sku) return [];
    const upper = String(sku).trim().toUpperCase();
    keys.add(upper);
    const { base } = stripSizeFromSku(upper);
    if (base) keys.add(base);
    const seg0 = upper.split('-')[0];
    if (seg0) keys.add(seg0);
    return [...keys];
  }

  // ── IImageProvider interface ───────────────────────────────────────────────

  /** @returns {boolean} */
  isReady() {
    return this._ready;
  }

  /**
   * Returns the image URL for a SKU (synchronous, from cache).
   * @param {string} sku
   * @returns {string|null}
   */
  getImage(sku) {
    if (!sku) return null;
    for (const key of this._lookupKeys(sku)) {
      const img = this._imageCache.get(key);
      if (img) return img;
    }
    return null;
  }

  /**
   * Returns pricing/promo metadata for a SKU base (synchronous, from cache).
   * @param {string} sku
   * @returns {Object|null}
   */
  getFeedInfo(sku) {
    if (!sku) return null;
    for (const key of this._lookupKeys(sku)) {
      const found = this._productFeedCache.get(key);
      if (found) {
        return { ...found, imagen: found.imagen || this.getImage(key) || null };
      }
    }
    return null;
  }

  /**
   * Starts the automatic background refresh timer.
   * Should be called once per provider instance.
   */
  startAutoRefresh() {
    if (this._refreshTimer) return;
    this._refreshTimer = setInterval(() => {
      this.refresh().catch(err => logger.error('[FENICIO] Auto-refresh failed:', err.message));
    }, this._refreshInterval);
    logger.info(`[FENICIO] Auto-refresh started (interval: ${this._refreshInterval}ms)`);
  }

  /** Stops the background timer. */
  stopAutoRefresh() {
    if (this._refreshTimer) {
      clearInterval(this._refreshTimer);
      this._refreshTimer = null;
    }
  }

  // ── Feed refresh ────────────────────────────────────────────────────────────

  async refresh() {
    if (this._isUpdating) {
      if (this._loadPromise) await this._loadPromise;
      return;
    }
    this._isUpdating = true;
    const start      = Date.now();

    try {
      logger.info(`[FENICIO] Downloading feed: ${this._feedUrl}`);
      const response = await fetch(this._feedUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const xml = await response.text();

      const newImageCache       = new Map();
      const newProductFeedCache = new Map();

      const itemRegex = /<item>([\s\S]*?)<\/item>/g;
      let match;

      while ((match = itemRegex.exec(xml)) !== null) {
        const itemXml = match[1];
        this._processItem(itemXml, newImageCache, newProductFeedCache);
      }

      this._imageCache       = newImageCache;
      this._productFeedCache = newProductFeedCache;
      this._ready            = true;

      logger.info(`[FENICIO] Feed processed in ${Date.now() - start}ms — ${newImageCache.size} images cached`);
    } catch (err) {
      logger.error('[FENICIO] Feed update error:', err.message);
    } finally {
      this._isUpdating = false;
    }
  }

  // ── Private XML parsing ──────────────────────────────────────────────────

  _processItem(itemXml, imageCache, feedCache) {
    const sku         = this._extractTag(itemXml, 'sku')?.trim().toUpperCase();
    const productCode = this._extractTag(itemXml, 'productCode')?.trim().toUpperCase();

    const imgMatch = itemXml.match(/<images>[\s\S]*?<link>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/link>/);
    const imageUrl = imgMatch?.[1]?.trim() ?? null;

    if (imageUrl) {
      if (sku)         imageCache.set(sku, imageUrl);
      if (productCode && !imageCache.has(productCode)) imageCache.set(productCode, imageUrl);
    }

    const baseKeys = this._feedBaseKeys(sku, productCode);
    if (baseKeys.length === 0) return;

    const name          = this._extractTag(itemXml, 'productName') || this._extractTag(itemXml, 'name') || '';
    const productUrl    = this._extractTag(itemXml, 'link');
    const priceRaw      = this._extractTag(itemXml, 'price');
    const salePriceRaw  = this._extractTag(itemXml, 'salePrice');
    const listPriceRaw  = this._extractTag(itemXml, 'listPrice');

    const priceNum     = this._parsePrice(priceRaw);
    const salePriceNum = this._parsePrice(salePriceRaw);
    const listPriceNum = this._parsePrice(listPriceRaw);
    const priceBase    = listPriceNum ?? priceNum ?? salePriceNum;
    const priceFinal   = salePriceNum ?? priceNum ?? listPriceNum;
    const onSale       = priceBase !== null && priceFinal !== null && priceFinal < priceBase;

    const promoTag  = this._extractPromoTag(itemXml);
    const promoName = this._pickPromoName(itemXml) || promoTag;
    const desc      = this._extractDescription(itemXml, name);

    const canonicalBase = stripSizeFromSku(String((sku || productCode || '')).trim().toUpperCase()).base;
    const candidate = {
      skuBase:             canonicalBase || baseKeys[0],
      nombre:              name,
      precioBase:          priceBase,
      precioFinal:         priceFinal,
      estaEnSale:          onSale || Boolean(promoTag),
      nombrePromo:         promoName || null,
      descripcionCorta:    desc,
      urlProducto:         productUrl || null,
      imagen:              imageUrl || null,
    };

    for (const kb of baseKeys) {
      const existing = feedCache.get(kb);
      if (!existing) {
        feedCache.set(kb, candidate);
      } else {
        const existingStrength  = (existing.estaEnSale ? 1 : 0) + (existing.nombrePromo ? 1 : 0);
        const candidateStrength = (candidate.estaEnSale ? 1 : 0) + (candidate.nombrePromo ? 1 : 0);
        if (candidateStrength > existingStrength) feedCache.set(kb, candidate);
      }
    }
  }

  _extractTag(xml, tag) {
    // Try CDATA-wrapped content first
    const cdataRegex = new RegExp(`<${tag}>\\s*<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>\\s*<\\/${tag}>`, 'i');
    const cdataMatch = xml.match(cdataRegex);
    if (cdataMatch) return cdataMatch[1]?.trim() ?? null;

    // Fallback: plain tag content
    const simpleRegex = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
    return xml.match(simpleRegex)?.[1]?.trim() ?? null;
  }

  _parsePrice(raw) {
    if (!raw) return null;
    const match = String(raw).replace(',', '.').match(/-?\d+(?:\.\d+)?/);
    if (!match) return null;
    const n = parseFloat(match[0]);
    return isFinite(n) ? n : null;
  }

  _extractPromoTag(xml) {
    const regex = /<group>\s*<code>([^<]+)<\/code>\s*<\/group>/ig;
    const tags  = [];
    let m;
    while ((m = regex.exec(xml)) !== null) {
      if (m[1]) tags.push(m[1].trim());
    }
    return tags.find(t => /(SALE|OFF|SANTANDER|PROMO)/i.test(t)) ?? null;
  }

  _pickPromoName(xml) {
    const featMatch = xml.match(/<featuredDiscounts>[\s\S]*?<discount>[\s\S]*?<text>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/text>/i);
    if (featMatch?.[1]) return featMatch[1].trim();
    const badgeMatch = xml.match(/<badges>[\s\S]*?<badge>[\s\S]*?<text>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/text>/i);
    return badgeMatch?.[1]?.trim() ?? null;
  }

  /**
   * Normalizes a string for placeholder comparison: trim + lowercase +
   * collapse internal whitespace. Returns '' for falsy input.
   */
  _normalizeForCompare(value) {
    return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  /**
   * Extracts the product description, filtering out Fenicio's positional
   * placeholder. Fenicio never leaves the description empty: when a product
   * has no real description loaded, it backfills the field with the product
   * NAME. So a description that merely echoes the name (or is too short to be
   * a real description) must be treated as absent.
   *
   * Returns null when the description is missing or looks like a placeholder:
   *   - normalized description === normalized name, OR
   *   - normalized description starts with the normalized name, OR
   *   - the description has fewer than 25 characters.
   * Otherwise returns the real (whitespace-normalized) description.
   *
   * @param {string} xml   - the <item> XML fragment
   * @param {string} name  - the product name (for placeholder detection)
   * @returns {string|null}
   */
  _extractDescription(xml, name = '') {
    const raw = (
      this._extractTag(xml, 'shortDescription') ||
      this._extractTag(xml, 'short_description') ||
      this._extractTag(xml, 'descriptionShort')  ||
      this._extractTag(xml, 'description')
    );
    if (!raw) return null;

    const normalized = raw.replace(/\s+/g, ' ').trim();
    if (!normalized || /^caracter[íi]sticas\b/i.test(normalized)) return null;

    // Placeholder detection (Fenicio backfills description with the name).
    const descCmp = this._normalizeForCompare(normalized);
    const nameCmp = this._normalizeForCompare(name);

    if (normalized.length < 25) return null;
    if (nameCmp && descCmp === nameCmp) return null;
    if (nameCmp && descCmp.startsWith(nameCmp)) return null;

    return normalized;
  }
}

module.exports = FenicioXmlImageProvider;
