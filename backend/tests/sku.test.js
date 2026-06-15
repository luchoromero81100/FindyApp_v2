'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { stripSizeFromSku, getSizeVariants, isKnownSizeValue } = require('../src/utils/sku');

test('stripSizeFromSku — alpha hyphen suffix', () => {
  assert.deepEqual(stripSizeFromSku('ABC123-XL'), { base: 'ABC123', size: 'XL' });
  assert.deepEqual(stripSizeFromSku('ABC123-S'), { base: 'ABC123', size: 'S' });
});

test('stripSizeFromSku — numeric hyphen suffix', () => {
  assert.deepEqual(stripSizeFromSku('SS25OTGKNFLO-30'), { base: 'SS25OTGKNFLO', size: '30' });
});

test('stripSizeFromSku — explicit U / OS', () => {
  assert.deepEqual(stripSizeFromSku('FOO-U'), { base: 'FOO', size: 'U' });
  assert.deepEqual(stripSizeFromSku('FOO-OS'), { base: 'FOO', size: 'OS' });
});

test('stripSizeFromSku — protects 12-13 digit barcodes', () => {
  assert.deepEqual(stripSizeFromSku('1234567890123'), { base: '1234567890123', size: null });
  assert.deepEqual(stripSizeFromSku('123456789012'), { base: '123456789012', size: null });
});

test('stripSizeFromSku — does NOT chop short numeric tails as sizes (no false positives)', () => {
  // "0D3HY28" — 28 is a known adult size but it has no hyphen and is part of
  // the model code. The parser should keep this whole.
  const { base, size } = stripSizeFromSku('0D3HY28');
  assert.equal(size, null);
  assert.equal(base, '0D3HY28');
});

test('stripSizeFromSku — compact "...NE30" pattern', () => {
  assert.deepEqual(stripSizeFromSku('104003682NE30'), { base: '104003682NE', size: '30' });
});

test('stripSizeFromSku — keeps color suffix intact (does not match as size)', () => {
  // "-WBL" or "-ATGR" must not be stripped as a size.
  const { base, size } = stripSizeFromSku('SS25OTGKNFLO-WBL');
  assert.equal(size, null);
  assert.equal(base, 'SS25OTGKNFLO-WBL');
});

test('getSizeVariants — adds trailing-zero variant for 2-digit numerics', () => {
  assert.deepEqual(getSizeVariants('30'), ['30', '300']);
  assert.deepEqual(getSizeVariants('XL'), ['XL']);
});

test('isKnownSizeValue — basics', () => {
  assert.equal(isKnownSizeValue('XL'), true);
  assert.equal(isKnownSizeValue('30'), true);
  assert.equal(isKnownSizeValue('U'), true);
  assert.equal(isKnownSizeValue('OS'), true);
  assert.equal(isKnownSizeValue('XYZ'), false);
});
