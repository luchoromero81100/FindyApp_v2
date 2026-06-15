'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  defaultStrategy,
  laislaStrategy,
  getSizeStrategy,
  getSizeStrategyForTenant,
} = require('../src/domain/sizeStrategies');

test('defaultStrategy — uppercases and trims; never collapses 300 → 30', () => {
  assert.equal(defaultStrategy.normalizeKey('30'), '30');
  assert.equal(defaultStrategy.normalizeKey('300'), '300');
  assert.equal(defaultStrategy.normalizeKey('xl'), 'XL');
});

test('laislaStrategy — collapses 300 → 30 (Quanam quirk)', () => {
  assert.equal(laislaStrategy.normalizeKey('300'), '30');
  assert.equal(laislaStrategy.normalizeKey('320'), '32');
});

test('laislaStrategy — preserves real half-sizes ending in 5 (e.g. 285)', () => {
  assert.equal(laislaStrategy.normalizeKey('285'), '285');
  assert.equal(laislaStrategy.normalizeKey('305'), '305');
  assert.equal(laislaStrategy.normalizeKey('315'), '315');
});

test('laislaStrategy — leaves alpha sizes alone', () => {
  assert.equal(laislaStrategy.normalizeKey('XL'), 'XL');
  assert.equal(laislaStrategy.normalizeKey('S'),  'S');
});

test('getSizeStrategy — falls back to default for unknown names', () => {
  assert.equal(getSizeStrategy(undefined), defaultStrategy);
  assert.equal(getSizeStrategy(''), defaultStrategy);
  assert.equal(getSizeStrategy('does-not-exist'), defaultStrategy);
  assert.equal(getSizeStrategy('default'), defaultStrategy);
  assert.equal(getSizeStrategy('LAISLA'), laislaStrategy);
});

test('getSizeStrategyForTenant — reads sku.strategy from settings', () => {
  const ctx = { settings: { 'sku.strategy': 'laisla' } };
  assert.equal(getSizeStrategyForTenant(ctx), laislaStrategy);

  const ctx2 = { settings: {} };
  assert.equal(getSizeStrategyForTenant(ctx2), defaultStrategy);

  assert.equal(getSizeStrategyForTenant(null), defaultStrategy);
  assert.equal(getSizeStrategyForTenant({}), defaultStrategy);
});

test('isUnsized — recognises U and OS', () => {
  assert.equal(defaultStrategy.isUnsized('U'), true);
  assert.equal(defaultStrategy.isUnsized('os'), true);
  assert.equal(defaultStrategy.isUnsized('XL'), false);
});
