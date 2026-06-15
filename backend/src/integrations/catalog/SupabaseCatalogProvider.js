/**
 * SupabaseCatalogProvider.js
 *
 * Catalog adapter for Supabase-backed product tables (originally migrated from
 * Find My Item / La Isla, but generalized through tenant-scoped config).
 *
 * Adapter responsibilities (thin):
 *   - exact lookup by intRef / EAN13
 *   - prefix lookup
 *   - text search
 *   - return *raw candidate parents* for prefix / color suggestions
 *
 * Adapter NON-responsibilities:
 *   - filtering candidates by stock (that belongs in SuggestionsService)
 *   - calling other providers
 *
 * Notes
 * -----
 * The Supabase column names this adapter expects (`intRef`, `EAN13`, `name`,
 * `color`, `category`, `brand`) are a tenant-shape convention shared by every
 * Findy tenant that stores its catalog in Supabase. Tenants whose Supabase
 * table uses different names should either rename columns at the DB level or
 * (future work) we expose `columnMap` in `config_json` so the adapter can
 * translate.
 */

'use strict';

const { createClient }   = require('@supabase/supabase-js');
const WebSocket          = require('ws');
const logger             = require('../../utils/logger');
const { stripSizeFromSku } = require('../../utils/sku');
const SuggestionsService = require('../../services/SuggestionsService');

class SupabaseCatalogProvider {
  /**
   * @param {Object} config
   * @param {string} config.url      - Supabase project URL
   * @param {string} config.anonKey  - Resolved anon key (from SecretService)
   * @param {string} [config.table]  - Products table name
   */
  constructor(config) {
    const url     = config.url     || config.supabaseUrl;
    const anonKey = config.anonKey || config.supabaseAnonKey || config.anonkey;
    const table   = config.table   || 'products';

    if (!url || !anonKey) {
      throw new Error('SupabaseCatalogProvider: url and anonKey are required');
    }

    this._supabase = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      // Realtime is unused; the explicit transport keeps Realtime from
      // initializing a WS client on Cloud Run where global WebSocket is missing.
      realtime: { transport: WebSocket },
    });
    this._table    = table;

    logger.debug(`[SUPABASE-CATALOG] Initialized — table: ${this._table}`);
  }

  // ── ICatalogProvider implementation ──────────────────────────────────────

  /**
   * Finds a product by exact SKU or EAN13.
   * @param {string} code
   * @returns {Promise<Object|null>}
   */
  async getProduct(code) {
    const trimmed = (code || '').trim();
    if (!trimmed) return null;

    logger.debug(`[SUPABASE-CATALOG] Exact lookup: "${trimmed}"`);

    if (/^\d{12,14}$/.test(trimmed)) {
      for (const ean of _eanLookupCandidates(trimmed)) {
        const { data: byEan, error: e2 } = await this._supabase
          .from(this._table)
          .select('*')
          .eq('EAN13', ean)
          .limit(1);
        if (!e2 && byEan?.length > 0) {
          logger.debug(`[SUPABASE-CATALOG] Found by EAN13: ${byEan[0].intRef}`);
          return byEan[0];
        }
      }
    }

    const { data: byRef, error: e1 } = await this._supabase
      .from(this._table)
      .select('*')
      .ilike('intRef', trimmed)
      .limit(1);

    if (!e1 && byRef?.length > 0) return byRef[0];
    return null;
  }

  /** Finds a product by prefix match (when exact match fails). */
  async getProductBaseDetails(code) {
    const { base } = stripSizeFromSku((code || '').trim());
    if (!base) return null;

    const { data } = await this._supabase
      .from(this._table)
      .select('*')
      .ilike('intRef', `${base}%`)
      .limit(1);

    return data?.[0] ?? null;
  }

  /** Lists products whose intRef starts with a prefix (size/color family). */
  async listByIntRefPrefix(prefix, opts = {}) {
    const base = String(prefix || '').trim().toUpperCase();
    if (!base) return [];

    const limit = Math.min(Math.max(Number(opts.limit) || 200, 1), 500);
    const { data, error } = await this._supabase
      .from(this._table)
      .select('*')
      .ilike('intRef', `${base}%`)
      .order('intRef', { ascending: true })
      .limit(limit);

    if (error) {
      logger.error('[SUPABASE-CATALOG] listByIntRefPrefix error:', error);
      throw new Error('Prefix lookup failed');
    }

    return data || [];
  }

  /** Text search by partial name match (AND across words). */
  async search(query, opts = {}) {
    const text = String(query || '').trim();
    if (!text) return [];

    const limit = Math.min(Math.max(Number(opts.limit) || 20, 1), 100);
    const words = text.split(/\s+/).filter(w => w.length > 0);

    let qBuilder = this._supabase.from(this._table).select('*');
    for (const word of words) {
      qBuilder = qBuilder.ilike('name', `%${word}%`);
    }

    const { data, error } = await qBuilder
      .order('name', { ascending: true })
      .limit(limit * 3);

    if (error) {
      logger.error('[SUPABASE-CATALOG] Search error:', error);
      throw new Error('Search failed');
    }

    return _deduplicateByBaseSku(data || [], limit);
  }

  /**
   * Search products whose SKU (intRef) STARTS WITH the given prefix.
   *
   * Prefix match anchored at the beginning, case-insensitive:
   *   "0D3HY" → 0D3HY28, 0D3HY30, …   (matches)
   *   "3HY"   → only SKUs that start with "3HY" (does NOT match 0D3HY*)
   *
   * Results are deduplicated by base SKU (one row per model), same shape as
   * `search()`, so the route can merge name + SKU results uniformly.
   *
   * @param {string} prefix
   * @param {{ limit?: number }} opts
   * @returns {Promise<Object[]>}
   */
  async searchBySkuPrefix(prefix, opts = {}) {
    const base = String(prefix || '').trim();
    if (!base) return [];

    const limit = Math.min(Math.max(Number(opts.limit) || 20, 1), 100);

    // Escape LIKE wildcards so a literal "%"/"_" in the query can't widen it.
    const escaped = base.replace(/[%_\\]/g, m => `\\${m}`);

    const { data, error } = await this._supabase
      .from(this._table)
      .select('*')
      .ilike('intRef', `${escaped}%`)
      .order('intRef', { ascending: true })
      .limit(limit * 3);

    if (error) {
      logger.error('[SUPABASE-CATALOG] searchBySkuPrefix error:', error);
      throw new Error('SKU prefix search failed');
    }

    return _deduplicateByBaseSku(data || [], limit);
  }

  // ── Suggestion CANDIDATE methods (no stockProvider involvement) ──────────

  /**
   * Returns raw candidate parents that share a prefix with `sku`.
   * Pure catalog data — no stock or media filtering.
   *
   * Caller (SuggestionsService) is responsible for size and stock filtering.
   *
   * @param {string} sku
   * @param {string} [originalSku] - kept for adapter parity, currently unused
   *                                 here; size detection happens in the service
   * @returns {Promise<{ prefix: string, prefix_length: number, parents: Array }>}
   */
  async findSuggestionCandidatesByPrefix(sku, originalSku = null) { // eslint-disable-line no-unused-vars
    const trimmed = (sku || '').trim();
    if (!trimmed) return { prefix: '', prefix_length: 0, parents: [] };

    const { base: baseSku } = stripSizeFromSku(trimmed);
    const prefixLength = Math.ceil(baseSku.length / 2);
    const prefix       = baseSku.slice(0, prefixLength);

    const { data, error } = await this._supabase
      .from(this._table)
      .select('*')
      .ilike('intRef', `${prefix}%`)
      .order('intRef', { ascending: true });

    if (error) throw new Error(`Prefix suggestions failed: ${error.message}`);

    const parents = _groupByParent(data || [], baseSku);
    return { prefix, prefix_length: prefixLength, parents };
  }

  /**
   * Returns raw candidate parents that share category + color with `product`.
   * Pure catalog data — no stock or media filtering.
   *
   * @param {Object} product
   * @returns {Promise<Array>}
   */
  async findSuggestionCandidatesByColor(product) {
    if (!product?.category || !product?.color) return [];

    const { base: baseSku } = stripSizeFromSku(product.intRef || '');
    const brand = product.brand;

    let qBuilder = this._supabase
      .from(this._table)
      .select('*')
      .eq('category', product.category)
      .or(_buildColorOrFilter(product.color));

    if (brand) qBuilder = qBuilder.eq('brand', brand);

    const { data, error } = await qBuilder.order('intRef', { ascending: true });
    if (error) throw new Error(`Color suggestions failed: ${error.message}`);

    return _groupByParent(data || [], baseSku);
  }

  // ── Backwards-compatible methods (delegate to SuggestionsService) ────────

  /**
   * @deprecated Use SuggestionsService.getSuggestionsByPrefix() instead.
   * Kept for callers that haven't migrated yet.
   */
  async getSuggestionsByPrefix(sku, originalSku = null, localId = null, stockProvider = null) {
    return SuggestionsService.getSuggestionsByPrefix({
      catalogProvider: this,
      stockProvider,
      sku,
      originalSku,
      localId,
    });
  }

  /**
   * @deprecated Use SuggestionsService.getSuggestionsByColor() instead.
   */
  async getSuggestionsByColor(product, originalSku = null, localId = null, stockProvider = null) {
    return SuggestionsService.getSuggestionsByColor({
      catalogProvider: this,
      stockProvider,
      product,
      originalSku,
      localId,
    });
  }
}

// ── Private helpers ──────────────────────────────────────────────────────────

/**
 * Builds the PostgREST `.or()` filter string for color suggestions.
 *
 * The `color` value is interpolated into a `.or()` filter where `,`, `(`, `)`
 * and `.` are part of the PostgREST grammar. To prevent a color containing any
 * of those characters from breaking the filter structure (silently widening or
 * voiding the query), the value is wrapped in double quotes so PostgREST treats
 * it as a single literal, and any double quotes inside the value are escaped by
 * duplication (`"` → `""`), per the PostgREST quoting rules.
 *
 * The result always contains exactly two clauses joined by `,`:
 *   `color.ilike."%<value>%",name.ilike."%<value>%"`
 * The only top-level comma is the one separating the two clauses; any commas in
 * the color value stay inside the quoted literal.
 *
 * @param {string} color - raw color value (may contain reserved characters)
 * @returns {string} the `.or()` filter string
 */
function _buildColorOrFilter(color) {
  const value = String(color || '').trim().replace(/"/g, '""');
  return `color.ilike."%${value}%",name.ilike."%${value}%"`;
}

/** EAN lookup variants (leading zeros, UPC-A 12-digit → EAN-13). */
function _eanLookupCandidates(code) {
  const raw = String(code || '').trim();
  if (!/^\d{12,14}$/.test(raw)) return [raw];

  const set = new Set([raw]);
  if (raw.length < 13) set.add(raw.padStart(13, '0'));
  if (raw.length === 13 && raw.startsWith('0')) set.add(raw.replace(/^0+/, '') || raw);
  if (raw.length === 12) set.add(`0${raw}`);
  return [...set];
}

function _deduplicateByBaseSku(rows, limit) {
  const seen = new Set();
  const out  = [];
  for (const item of rows) {
    if (!item?.intRef) continue;
    const { base } = stripSizeFromSku(item.intRef);
    if (seen.has(base)) continue;
    seen.add(base);
    out.push({ ...item, intRef: base });
    if (out.length >= limit) break;
  }
  return out;
}

function _isSameProductFamily(parentSku, baseSku) {
  if (!parentSku || !baseSku) return false;
  if (parentSku === baseSku) return true;
  if (parentSku.startsWith(baseSku + '-')) return true;
  if (baseSku.startsWith(parentSku + '-')) return true;
  const seg0 = baseSku.split('-')[0];
  return parentSku === seg0;
}

function _groupByParent(rows, excludeBaseSku) {
  const parents  = [];
  const seen     = new Set();

  for (const item of rows) {
    const code = (item.intRef || '').trim().toUpperCase();
    if (!code) continue;
    const { base: parentSku } = stripSizeFromSku(code);
    if (_isSameProductFamily(parentSku, excludeBaseSku)) continue;
    if (!seen.has(parentSku)) {
      seen.add(parentSku);
      parents.push({
        intRef: parentSku,
        name: item.name || '',
        color: item.color || '',
        category: item.category || '',
        brand: item.brand || '',
        EAN13: item.EAN13,
        children: [],
      });
    }
    const p = parents.find(x => x.intRef === parentSku);
    if (p && code !== parentSku && !p.children.includes(code)) p.children.push(code);
  }
  return parents;
}

module.exports = SupabaseCatalogProvider;
module.exports.SupabaseCatalogProvider = SupabaseCatalogProvider;
module.exports._buildColorOrFilter = _buildColorOrFilter;
