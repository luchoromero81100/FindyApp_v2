-- =============================================================================
-- Findy V2 — 03 · RLS lockdown
-- =============================================================================
-- El backend conecta como rol `postgres` y saltea RLS por diseño (toda query es
-- server-side y tenant-scoped en el código).
--
-- Pero todo proyecto Supabase expone PostgREST bajo los roles `anon` y
-- `authenticated` (la API REST autogenerada + supabase-js). Si esos roles
-- pudieran leer/escribir las tablas internas de Findy, una anon key filtrada
-- volcaría los datos de todos los tenants.
--
-- Este script:
--   1. Habilita + fuerza RLS en cada tabla interna (sin políticas = deny-all).
--   2. Revoca todos los privilegios PostgREST, así la API auto ni las lista.
--
-- Correr DESPUÉS de 02-schema.sql. Idempotente.
--
-- ⚠️ La tabla de CATÁLOGO de productos (ej. 'laisla2') NO está acá: esa la lee
--    el backend con la anon key (supabase-js) y debe tener su propia política
--    de RLS que permita SELECT a anon SOLO sobre esa tabla. Ver README.md.
-- =============================================================================

DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'clients',
    'app_users',
    'client_users',
    'client_stores',
    'client_integrations',
    'client_settings',
    'client_permissions',
    'public_links',
    'usage_events',
    'user_suggestions'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',  t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
  END LOOP;
END$$;

-- Chequeo: toda tabla interna debe reportar rls_enabled=t y rls_forced=t.
SELECT
  c.relname             AS tablename,
  c.relrowsecurity      AS rls_enabled,
  c.relforcerowsecurity AS rls_forced
FROM pg_class     c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind = 'r'
  AND n.nspname = 'public'
  AND c.relname IN (
    'clients','app_users','client_users','client_stores','client_integrations',
    'client_settings','client_permissions','public_links','usage_events','user_suggestions'
  )
ORDER BY c.relname;
