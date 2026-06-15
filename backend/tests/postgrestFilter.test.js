'use strict';

/**
 * postgrestFilter.test.js
 *
 * Unit tests for the pure PostgREST `.or()` filter builder used by
 * SupabaseCatalogProvider.findSuggestionCandidatesByColor. Since there is no
 * real Supabase client in tests, we test the filter-string construction
 * directly, asserting that reserved characters in the color value (commas,
 * parentheses, double quotes) do not break the two-clause `.or()` structure.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { _buildColorOrFilter } = require('../src/integrations/catalog/SupabaseCatalogProvider');

/**
 * Splits a `.or()` filter string into its TOP-LEVEL clauses, i.e. only commas
 * that are NOT inside a double-quoted literal count as separators. This mirrors
 * how PostgREST parses the filter, so the test validates the real structure
 * rather than a naive string split.
 */
function topLevelClauses(filter) {
  const clauses = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < filter.length; i++) {
    const ch = filter[i];
    if (ch === '"') {
      // A doubled quote ("") is an escaped quote inside a literal.
      if (inQuotes && filter[i + 1] === '"') {
        current += '""';
        i++;
        continue;
      }
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ',' && !inQuotes) {
      clauses.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  clauses.push(current);
  return clauses;
}

test('_buildColorOrFilter — simple color builds two quoted clauses', () => {
  const filter = _buildColorOrFilter('rojo');
  assert.equal(filter, 'color.ilike."%rojo%",name.ilike."%rojo%"');

  const clauses = topLevelClauses(filter);
  assert.equal(clauses.length, 2);
  assert.ok(filter.startsWith('color.ilike.'));
  assert.ok(filter.includes(',name.ilike.'));
});

test('_buildColorOrFilter — comma stays inside the quoted value (still 2 clauses)', () => {
  const filter = _buildColorOrFilter('rojo, negro');

  // The only top-level comma is the clause separator; the comma in the color
  // value lives inside the quoted literal.
  const clauses = topLevelClauses(filter);
  assert.equal(clauses.length, 2);
  assert.equal(clauses[0], 'color.ilike."%rojo, negro%"');
  assert.equal(clauses[1], 'name.ilike."%rojo, negro%"');
});

test('_buildColorOrFilter — double quotes are escaped by duplication', () => {
  const filter = _buildColorOrFilter('rojo "intenso"');

  // Inner quotes become "" inside the literal.
  assert.ok(filter.includes('%rojo ""intenso""%'));

  const clauses = topLevelClauses(filter);
  assert.equal(clauses.length, 2);
  assert.equal(clauses[0], 'color.ilike."%rojo ""intenso""%"');
  assert.equal(clauses[1], 'name.ilike."%rojo ""intenso""%"');
});

test('_buildColorOrFilter — parentheses do not break the structure', () => {
  const filter = _buildColorOrFilter('rojo (mate)');

  const clauses = topLevelClauses(filter);
  assert.equal(clauses.length, 2);
  assert.equal(clauses[0], 'color.ilike."%rojo (mate)%"');
  assert.equal(clauses[1], 'name.ilike."%rojo (mate)%"');
});

test('_buildColorOrFilter — trims surrounding whitespace', () => {
  const filter = _buildColorOrFilter('  azul  ');
  assert.equal(filter, 'color.ilike."%azul%",name.ilike."%azul%"');
});

test('_buildColorOrFilter — null/undefined yields empty value, valid structure', () => {
  for (const input of [null, undefined, '']) {
    const filter = _buildColorOrFilter(input);
    assert.equal(filter, 'color.ilike."%%",name.ilike."%%"');
    assert.equal(topLevelClauses(filter).length, 2);
  }
});
