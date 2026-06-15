-- =============================================================================
-- Findy V2 — 01 · Extensiones
-- =============================================================================
-- Corré esto PRIMERO en un proyecto Supabase nuevo (SQL editor o psql).
-- Idempotente.
--
-- pgcrypto  → gen_random_uuid()
-- unaccent  → búsqueda/slug sin tildes
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "unaccent" WITH SCHEMA extensions;

-- Hace resolubles las funciones de extensión desde el search_path por defecto,
-- así `gen_random_uuid()` y `unaccent(...)` funcionan sin prefijo.
ALTER DATABASE postgres SET search_path TO public, extensions;
