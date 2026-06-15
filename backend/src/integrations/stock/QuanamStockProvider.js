/**
 * QuanamStockProvider.js
 *
 * Migrated and refactored from Find My Item's api/_lib/quanam.js.
 *
 * Changes vs original:
 *  - No longer reads from process.env directly — all config comes from the
 *    tenant's client_integrations record (with secrets already resolved).
 *  - Session cookie is instance-scoped (no global state), so multiple
 *    tenants with different Quanam instances don't share auth.
 *  - Returns normalized { storeCode, storeName, quantity } records.
 *  - Implements IStockProvider: getStock(sku), getStockMultiple(skus[])
 */

'use strict';

const fetch  = require('node-fetch');
const https  = require('https');
const logger = require('../../utils/logger');

class QuanamStockProvider {
  /**
   * @param {Object} config
   * @param {string} config.baseUrl           - e.g. "https://pos.laisla.com.uy"
   * @param {string} config.database          - e.g. "laisla"
   * @param {string} config.username          - Resolved from secret
   * @param {string} config.password          - Resolved from secret
   * @param {number} [config.sessionTtlMs]    - Default 30 min
   * @param {boolean} [config.allowInsecureTls]
   */
  constructor(config) {
    this._baseUrl        = (config.baseUrl || '').replace(/\/$/, '');
    this._database       = config.database || '';
    this._username       = config.username || '';
    this._password       = config.password || '';
    this._sessionTtlMs   = config.sessionTtlMs || 30 * 60 * 1000;
    this._allowInsecure  = Boolean(config.allowInsecureTls);

    this._httpsAgent     = new https.Agent({ rejectUnauthorized: !this._allowInsecure });
    this._sessionCookie  = null;
    this._sessionTs      = null;
    this._authPromise    = null;

    if (this._allowInsecure) {
      logger.warn('[QUANAM] allowInsecureTls=true — TLS validation disabled');
    }
  }

  // ── Public interface ───────────────────────────────────────────────────────

  /**
   * Returns stock for a single SKU across all branches.
   * @param {string} sku
   * @returns {Promise<Array<{storeCode:string, storeName:string, quantity:number}>>}
   */
  async getStock(sku) {
    await this._ensureAuthenticated();
    const raw = await this._queryStock([sku]);
    return this._extractStockRecords(raw);
  }

  /**
   * Returns stock for multiple SKUs in a single API call.
   * @param {string[]} skus
   * @returns {Promise<Array<{sku:string, storeCode:string, storeName:string, quantity:number}>>}
   */
  async getStockMultiple(skus) {
    if (!skus || skus.length === 0) return [];
    await this._ensureAuthenticated();
    const raw = await this._queryStock(skus);
    return this._extractStockRecordsMulti(raw);
  }

  // ── Private methods ────────────────────────────────────────────────────────

  /** Reuses session cookie until TTL expires, then re-authenticates. */
  async _ensureAuthenticated() {
    const now = Date.now();
    if (this._sessionCookie && this._sessionTs && (now - this._sessionTs) < this._sessionTtlMs) {
      return;
    }
    await this._authenticate();
  }

  /** POST /api/auth and stores session cookie for subsequent stock calls. */
  async _authenticate() {
    if (this._authPromise) return this._authPromise;

    this._authPromise = (async () => {
      try {
        if (!this._username || !this._password) {
          throw new Error('QuanamStockProvider: username/password not configured');
        }

        const res = await fetch(`${this._baseUrl}/api/auth`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body:    `login=${encodeURIComponent(this._username)}&password=${encodeURIComponent(this._password)}&db=${encodeURIComponent(this._database)}`,
          agent:   this._httpsAgent,
        });

        const setCookie = res.headers.raw()['set-cookie'];
        if (setCookie?.length > 0) {
          this._sessionCookie = setCookie.map(c => c.split(';')[0]).join('; ');
        }

        const body = await res.json();
        if (body.uid && this._sessionCookie) {
          this._sessionTs = Date.now();
          logger.info(`[QUANAM] Authenticated (uid: ${body.uid})`);
          return;
        }

        throw new Error('QuanamStockProvider: Auth failed — no uid in response');
      } catch (err) {
        logger.error('[QUANAM] Auth error:', err.message);
        this._sessionCookie = null;
        this._sessionTs     = null;
        throw err;
      } finally {
        this._authPromise = null;
      }
    })();

    return this._authPromise;
  }

  /** Calls Quanam consultar.stock.ubicacion for one or more SKUs. */
  async _queryStock(skus) {
    const skuList = skus.map(s => `'${this._quoteSku(s)}'`).join(',');
    const domain  = `[('skus','in',[${skuList}])]`;
    const url     = `${this._baseUrl}/api/consultar.stock.ubicacion?domain=${encodeURIComponent(domain)}`;

    const fetchRes = await fetch(url, {
      method:  'GET',
      headers: { 'Cookie': this._sessionCookie },
      agent:   this._httpsAgent,
    });

    if (fetchRes.status === 401 || fetchRes.status === 403) {
      // Session expired — re-auth once and retry
      logger.warn('[QUANAM] Session expired, re-authenticating...');
      this._sessionCookie = null;
      this._sessionTs     = null;
      await this._authenticate();

      const retryRes = await fetch(url, {
        method:  'GET',
        headers: { 'Cookie': this._sessionCookie },
        agent:   this._httpsAgent,
      });
      return this._parseResponse(await retryRes.text());
    }

    const text = await fetchRes.text();
    if (text.trim().startsWith('<')) {
      // HTML response = session expired redirect
      this._sessionCookie = null;
      this._sessionTs     = null;
      throw new Error('QuanamStockProvider: Got HTML response (session expired)');
    }

    return this._parseResponse(text);
  }

  _parseResponse(text) {
    const body = JSON.parse(text);
    if (body.error) {
      throw new Error(`QuanamStockProvider: API error — ${body.error.message || JSON.stringify(body.error)}`);
    }
    return body;
  }

  /**
   * Extracts stock records from a Quanam response for a single SKU.
   * Returns flat array: [{ storeCode, storeName, quantity }]
   */
  _extractStockRecords(raw) {
    const records = [];
    for (const item of (raw?.ubicarEnTienda || [])) {
      const localId = String(item.local ?? '');
      for (const p of (item.presentacionesDisponibles || [])) {
        records.push({
          storeCode: localId,
          storeName: String(item.nombreLocal || localId),
          quantity:  Math.max(0, Number(p.stock || 0)),
          sku:       String(p.codigo || '').toUpperCase(),
        });
      }
    }
    return records;
  }

  /**
   * Extracts stock records from a Quanam multi-SKU response.
   * Returns flat array with sku field: [{ sku, storeCode, storeName, quantity }]
   */
  _extractStockRecordsMulti(raw) {
    return this._extractStockRecords(raw); // Same structure in Quanam API
  }

  _quoteSku(sku) {
    return String(sku).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }
}

module.exports = QuanamStockProvider;
