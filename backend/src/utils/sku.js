/**
 * sku.js — Generic SKU parsing and size detection utilities.
 * Migrated from Find My Item — logic is tenant-agnostic.
 */

'use strict';

const ALPHA_SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'SM', 'LXL'];

const ADULT_NUMERIC_SIZES = [
  '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29',
  '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41',
  '42', '43', '44', '45', '46', '47', '48',
];

const KIDS_NUMERIC_SIZES = ['1', '2', '3', '4', '5', '6', '7', '8', '10', '12', '14', '16'];

const KNOWN_EXTRA_ZERO_SIZES = [
  '285', '305', '315', '335', '355', '365', '375', '385',
  '395', '405', '415', '425', '435', '445', '455', '465', '475', '485',
];

/** Returns true if a SKU suffix is a recognized apparel/shoe size token. */
function isKnownSizeValue(value) {
  if (!value) return false;
  const upper = String(value).toUpperCase();
  if (ALPHA_SIZES.includes(upper)) return true;
  if (ADULT_NUMERIC_SIZES.includes(upper)) return true;
  if (KIDS_NUMERIC_SIZES.includes(upper)) return true;
  if (KNOWN_EXTRA_ZERO_SIZES.includes(upper)) return true;
  if (upper === 'U' || upper === 'OS') return true;
  if (/^\d+$/.test(upper) && upper.endsWith('0') && upper.length >= 2) {
    const stripped = upper.slice(0, -1);
    if (ADULT_NUMERIC_SIZES.includes(stripped) || KIDS_NUMERIC_SIZES.includes(stripped)) return true;
  }
  return false;
}

/**
 * Strips the size suffix from a SKU, returning { base, size }.
 * @param {string} sku
 * @returns {{ base: string, size: string|null }}
 */
function stripSizeFromSku(sku) {
  if (!sku) return { base: sku, size: null };
  const normalized = String(sku).trim().toUpperCase();

  // EAN-13/14 — no size to strip
  if (/^\d{12,14}$/.test(normalized)) return { base: normalized, size: null };

  // Explicit suffixes
  if (normalized.endsWith('-U'))  return { base: normalized.slice(0, -2), size: 'U' };
  if (normalized.endsWith('-OS')) return { base: normalized.slice(0, -3), size: 'OS' };

  // Hyphen-separated size suffix
  const lastHyphen = normalized.lastIndexOf('-');
  if (lastHyphen !== -1) {
    const suffix = normalized.substring(lastHyphen + 1);
    if (isKnownSizeValue(suffix)) {
      return { base: normalized.substring(0, lastHyphen), size: suffix };
    }
  }

  // Compact numeric: "104003682NE30"
  const compactMatch = normalized.match(/^(\d{6,}[A-Z]{1,5})(\d{1,3})$/);
  if (compactMatch) {
    const [, baseCandidate, sizeCandidate] = compactMatch;
    if (isKnownSizeValue(sizeCandidate)) return { base: baseCandidate, size: sizeCandidate };
  }

  // Alpha size glued without hyphen (e.g. "ABCXL")
  //
  // Care: this branch must NOT strip a single-letter alpha size (S/M/L) when
  // it is the trailing letter of a hyphenated suffix that is actually a color
  // code, e.g. "SS25OTGKNFLO-WBL" must stay intact (the "L" in "WBL" is the
  // tail of a color, not a size). This guard mirrors the logic from the
  // legacy FindMyItem parser; without it, color-suffix SKUs get mis-parsed.
  const sorted = [...ALPHA_SIZES].sort((a, b) => b.length - a.length);
  for (const size of sorted) {
    if (!(normalized.endsWith(size) && normalized.length - size.length >= 4)) continue;

    if (size.length === 1 && (size === 'S' || size === 'M' || size === 'L')) {
      const lh = normalized.lastIndexOf('-');
      if (lh !== -1) {
        const lastSeg = normalized.substring(lh + 1);
        if (lastSeg.length > 1 && lastSeg.endsWith(size) && lastSeg !== size) {
          continue;
        }
      }
    }

    return { base: normalized.slice(0, -size.length), size };
  }

  return { base: normalized, size: null };
}

/**
 * Returns the size display variants (e.g. "30" → ["30", "300"]).
 * Useful for querying Quanam which sometimes appends a trailing zero.
 * @param {string} displaySize
 * @returns {string[]}
 */
function getSizeVariants(displaySize) {
  if (!displaySize) return [];
  const normalized = String(displaySize).trim().toUpperCase();
  const variants = [normalized];
  if (/^\d{2}$/.test(normalized)) variants.push(normalized + '0');
  return variants;
}

module.exports = {
  ALPHA_SIZES,
  ADULT_NUMERIC_SIZES,
  KIDS_NUMERIC_SIZES,
  KNOWN_EXTRA_ZERO_SIZES,
  isKnownSizeValue,
  stripSizeFromSku,
  getSizeVariants,
};
