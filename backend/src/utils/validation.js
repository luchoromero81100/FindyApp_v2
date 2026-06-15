/**
 * validation.js — Input validation helpers.
 * Migrated from Find My Item — tenant-agnostic.
 */

'use strict';

const SKU_CODE_REGEX = /^[A-Za-z0-9.\-]+$/;
const LOCAL_ID_REGEX = /^\d{1,6}$/;

/**
 * Validates and normalizes a SKU-like string (SKU, barcode, product code).
 * @param {string} value
 * @param {{ minLength?: number, maxLength?: number }} opts
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
function normalizeSkuLike(value, { minLength = 1, maxLength = 30 } = {}) {
  const raw = String(value ?? '').trim().toUpperCase();
  if (!raw) return { ok: false, error: 'Valor requerido' };
  if (raw.length < minLength) return { ok: false, error: `Debe tener al menos ${minLength} caracteres` };
  if (raw.length > maxLength) return { ok: false, error: `No puede tener más de ${maxLength} caracteres` };
  if (!SKU_CODE_REGEX.test(raw)) return { ok: false, error: 'Solo se permiten letras, números, guiones y puntos' };
  return { ok: true, value: raw };
}

/**
 * Parses a store/local ID (numeric string or number).
 * Allows null/undefined/empty (means "all stores").
 * @param {string|number|null|undefined} value
 * @returns {{ ok: true, value: number|null } | { ok: false, error: string }}
 */
function parseLocalId(value) {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const text = String(value).trim();
  if (!LOCAL_ID_REGEX.test(text)) return { ok: false, error: 'localId inválido' };
  return { ok: true, value: Number(text) };
}

/**
 * Validates a free-text search query.
 * @param {string} value
 * @param {{ min?: number, max?: number }} opts
 * @returns {{ ok: true, value: string } | { ok: false, error: string }}
 */
function validateSearchQuery(value, { min = 2, max = 80 } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: false, error: 'La búsqueda no puede estar vacía' };
  if (raw.length < min) return { ok: false, error: `La búsqueda requiere al menos ${min} caracteres` };
  if (raw.length > max) return { ok: false, error: `La búsqueda no puede superar ${max} caracteres` };
  return { ok: true, value: raw };
}

module.exports = {
  normalizeSkuLike,
  parseLocalId,
  validateSearchQuery,
};
