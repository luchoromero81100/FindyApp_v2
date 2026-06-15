'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { looksLikeBarcode } = require('../src/domain/barcode');

test('looksLikeBarcode — accepts 12-14 digit numeric strings', () => {
  assert.equal(looksLikeBarcode('123456789012'),    true);  // UPC-A
  assert.equal(looksLikeBarcode('1234567890123'),   true);  // EAN-13
  assert.equal(looksLikeBarcode('12345678901234'),  true);  // GTIN-14
});

test('looksLikeBarcode — rejects shorter / longer / non-numeric', () => {
  assert.equal(looksLikeBarcode('1234567890'),   false);    // 10 digits
  assert.equal(looksLikeBarcode('123456789012345'), false); // 15 digits
  assert.equal(looksLikeBarcode('ABC12345'),     false);
  assert.equal(looksLikeBarcode(''),             false);
  assert.equal(looksLikeBarcode(null),           false);
  assert.equal(looksLikeBarcode(123456789012),   false);    // not a string
});

test('looksLikeBarcode — trims surrounding whitespace', () => {
  assert.equal(looksLikeBarcode('  1234567890123  '), true);
});
