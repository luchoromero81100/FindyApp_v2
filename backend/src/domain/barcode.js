/**
 * barcode.js
 *
 * Tenant-agnostic helpers for distinguishing scanned barcodes from internal
 * SKUs. Centralizes the EAN/UPC regex that used to be duplicated in three
 * different files.
 *
 * Note: GTIN-8 (8-digit) is intentionally NOT treated as a barcode by default.
 * Most retail integrations Findy targets use 12-14 digit codes. If a future
 * tenant needs GTIN-8, expose this as a strategy similar to `sizeStrategies`.
 */

'use strict';

const BARCODE_REGEX = /^\d{12,14}$/;

/**
 * Returns true if `code` looks like a UPC-A / EAN-13 / GTIN-14 barcode
 * (12 to 14 digits, all numeric).
 *
 * @param {string} code
 * @returns {boolean}
 */
function looksLikeBarcode(code) {
  if (typeof code !== 'string') return false;
  return BARCODE_REGEX.test(code.trim());
}

module.exports = {
  BARCODE_REGEX,
  looksLikeBarcode,
};
