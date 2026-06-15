-- =============================================================================
-- Findy V2 — 10 · Seed del tenant La Isla
-- =============================================================================
-- Recrea el tenant La Isla: branding, sucursales (incluido el depósito Central),
-- integraciones, settings, permisos (LIMPIOS) y public links.
--
-- Correr DESPUÉS de 02-schema.sql.
--
-- ⚠️⚠️ EDITAR ANTES DE CORRER ⚠️⚠️
--   En la sección 3 (Integraciones) hay valores que dependen de TUS cuentas
--   nuevas. Buscá los marcadores  <<< CAMBIAR >>>  y reemplazalos:
--     - catalog/search → url y table de TU Supabase nuevo
--   Los nombres de secretos (la-isla-*) podés dejarlos; lo que cambia es el
--   VALOR que cargás en Secret Manager / env vars (ver todosLucho.md).
--   Quanam (POS de La Isla) y el feed Fenicio NO cambian.
-- =============================================================================

BEGIN;

-- ── 1. Tenant ────────────────────────────────────────────────────────────────
INSERT INTO clients (id, slug, name, logo_url, logo_url_light, theme_color, active)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'la-isla',
  'La Isla',
  '/Logo/tenants/la-isla-dark.png',
  '/Logo/tenants/la-isla-light.png',
  '#0a0a14',
  TRUE
)
ON CONFLICT (slug) DO UPDATE SET
  name           = EXCLUDED.name,
  logo_url       = EXCLUDED.logo_url,
  logo_url_light = EXCLUDED.logo_url_light,
  theme_color    = EXCLUDED.theme_color,
  updated_at     = NOW();

-- ── 2. Sucursales ────────────────────────────────────────────────────────────
-- store_code = código tal cual lo reporta Quanam.
-- 180 "Central" es el DEPÓSITO: activo (su stock aparece en las tablas) pero NO
-- vendible — se oculta del selector de tienda vía el setting
-- stores.warehouseCodes (sección 4) y no tiene vendedor asignado.
INSERT INTO client_stores (client_id, store_code, store_name, sort_order, active) VALUES
  ('00000000-0000-0000-0000-000000000001', '121', 'Arocena',             1,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '115', '21 de setiembre',     2,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '91',  'Montevideo Shopping', 3,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '127', 'Punta Carretas',      4,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '133', 'Portones',            5,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '139', 'Nuevocentro',         6,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '103', 'Tres Cruces',         7,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '244', 'La Barra',            8,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '250', 'Calle 20',            9,  TRUE),
  ('00000000-0000-0000-0000-000000000001', '258', 'Punta Shopping',      10, TRUE),
  ('00000000-0000-0000-0000-000000000001', '180', 'Central',             99, TRUE)
ON CONFLICT (client_id, store_code) DO UPDATE SET
  store_name = EXCLUDED.store_name,
  sort_order = EXCLUDED.sort_order,
  active     = EXCLUDED.active;

-- ── 3. Integraciones ─────────────────────────────────────────────────────────

-- Stock: Quanam POS (NO cambia — es el POS de La Isla)
INSERT INTO client_integrations (client_id, capability, provider, config_json, active)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'stock',
  'quanam',
  '{
    "baseUrl":          "https://pos.laisla.com.uy",
    "database":         "laisla",
    "usernameSecret":   "la-isla-quanam-user",
    "passwordSecret":   "la-isla-quanam-password",
    "sessionTtlMs":     1800000,
    "allowInsecureTls": false
  }'::jsonb,
  TRUE
)
ON CONFLICT (client_id, capability) DO UPDATE SET
  provider = EXCLUDED.provider, config_json = EXCLUDED.config_json, active = TRUE, updated_at = NOW();

-- Catalog: Supabase  <<< CAMBIAR url y table por TU proyecto nuevo >>>
INSERT INTO client_integrations (client_id, capability, provider, config_json, active)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'catalog',
  'supabase',
  '{
    "url":           "https://TU-PROJECT-REF.supabase.co",
    "table":         "laisla2",
    "anonKeySecret": "la-isla-supabase-anon-key"
  }'::jsonb,
  TRUE
)
ON CONFLICT (client_id, capability) DO UPDATE SET
  provider = EXCLUDED.provider, config_json = EXCLUDED.config_json, active = TRUE, updated_at = NOW();

-- Search: mismo Supabase/table que catalog  <<< CAMBIAR igual que catalog >>>
INSERT INTO client_integrations (client_id, capability, provider, config_json, active)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'search',
  'supabase',
  '{
    "url":           "https://TU-PROJECT-REF.supabase.co",
    "table":         "laisla2",
    "anonKeySecret": "la-isla-supabase-anon-key"
  }'::jsonb,
  TRUE
)
ON CONFLICT (client_id, capability) DO UPDATE SET
  provider = EXCLUDED.provider, config_json = EXCLUDED.config_json, active = TRUE, updated_at = NOW();

-- Images: feed XML de Fenicio (NO cambia)
INSERT INTO client_integrations (client_id, capability, provider, config_json, active)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'images',
  'fenicio_xml',
  '{
    "feedUrl":           "https://laisla.com.uy/feeds/productos/isl/fenicio",
    "refreshIntervalMs": 3600000,
    "skuField":          "sku",
    "productCodeField":  "productCode",
    "imageField":        "images.link",
    "priceField":        "price",
    "salePriceField":    "salePrice"
  }'::jsonb,
  TRUE
)
ON CONFLICT (client_id, capability) DO UPDATE SET
  provider = EXCLUDED.provider, config_json = EXCLUDED.config_json, active = TRUE, updated_at = NOW();

-- ── 4. Settings (feature flags + config) ─────────────────────────────────────
INSERT INTO client_settings (client_id, key, value) VALUES
  ('00000000-0000-0000-0000-000000000001', 'features.scanner',          'true'),
  ('00000000-0000-0000-0000-000000000001', 'features.suggestions',      'true'),
  ('00000000-0000-0000-0000-000000000001', 'features.colorSuggestions', 'true'),
  ('00000000-0000-0000-0000-000000000001', 'features.sizeMatrix',       'true'),
  ('00000000-0000-0000-0000-000000000001', 'features.priceDisplay',     'true'),
  ('00000000-0000-0000-0000-000000000001', 'sku.strategy',              'laisla'),
  -- Códigos de tienda que son DEPÓSITOS (no vendibles). Se ocultan del selector
  -- pero su stock aparece (último) en las tablas. JSON array de store_code.
  ('00000000-0000-0000-0000-000000000001', 'stores.warehouseCodes',     '["180"]')
ON CONFLICT (client_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();

-- ── 5. Permisos por rol (LIMPIO) ─────────────────────────────────────────────
-- Solo los permisos que el backend chequea de verdad (requirePermission):
--   scan_items · view_stock · search_products
-- El dashboard NO usa permiso: lo gatea requireRole('admin'). Los admin
-- saltean todo chequeo de permiso en el código, pero los listamos por claridad.
-- (Se removieron view_suggestions / view_prices / view_dashboard / manage_users:
--  eran permisos que ningún endpoint ni el frontend consultaban.)
INSERT INTO client_permissions (client_id, role, permission) VALUES
  ('00000000-0000-0000-0000-000000000001', 'seller', 'scan_items'),
  ('00000000-0000-0000-0000-000000000001', 'seller', 'view_stock'),
  ('00000000-0000-0000-0000-000000000001', 'seller', 'search_products'),

  ('00000000-0000-0000-0000-000000000001', 'admin',  'scan_items'),
  ('00000000-0000-0000-0000-000000000001', 'admin',  'view_stock'),
  ('00000000-0000-0000-0000-000000000001', 'admin',  'search_products')
ON CONFLICT (client_id, role, permission) DO NOTHING;

-- ── 6. Public links (un slug por sucursal vendible) ──────────────────────────
CREATE OR REPLACE FUNCTION pg_temp.findy_slug_from_store_name(s text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT 'laisla-' || regexp_replace(lower(unaccent(s)), '[^a-z0-9]+', '', 'g')
$$;

-- app_users sintéticos para que el dashboard "top users" muestre "Clientes <Sucursal>".
INSERT INTO app_users (firebase_uid, email, display_name)
SELECT
  'public:' || pg_temp.findy_slug_from_store_name(cs.store_name),
  NULL,
  'Clientes ' || cs.store_name
FROM clients c
JOIN client_stores cs ON cs.client_id = c.id AND cs.active = TRUE
WHERE c.slug = 'la-isla' AND c.active = TRUE
  AND cs.store_code <> '180'  -- el depósito no tiene link público
ON CONFLICT (firebase_uid) DO UPDATE SET display_name = EXCLUDED.display_name, updated_at = NOW();

INSERT INTO public_links (slug, client_id, store_code, actor_label, app_user_id, enabled)
SELECT
  pg_temp.findy_slug_from_store_name(cs.store_name),
  c.id,
  cs.store_code,
  'Clientes ' || cs.store_name,
  au.id,
  TRUE
FROM clients c
JOIN client_stores cs ON cs.client_id = c.id AND cs.active = TRUE
JOIN app_users    au ON au.firebase_uid = 'public:' || pg_temp.findy_slug_from_store_name(cs.store_name)
WHERE c.slug = 'la-isla' AND c.active = TRUE
  AND cs.store_code <> '180'
ON CONFLICT (slug) DO UPDATE SET
  client_id   = EXCLUDED.client_id,
  store_code  = EXCLUDED.store_code,
  actor_label = EXCLUDED.actor_label,
  app_user_id = EXCLUDED.app_user_id,
  enabled     = EXCLUDED.enabled,
  updated_at  = NOW();

COMMIT;

-- Chequeo: listar los public links generados.
SELECT pl.slug, pl.actor_label, pl.store_code, cs.store_name
FROM public_links pl
JOIN clients c ON c.id = pl.client_id
LEFT JOIN client_stores cs ON cs.client_id = pl.client_id AND cs.store_code = pl.store_code
WHERE c.slug = 'la-isla'
ORDER BY pl.actor_label;
