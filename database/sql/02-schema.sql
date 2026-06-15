-- =============================================================================
-- Findy V2 — 02 · Esquema completo (limpio, desde cero)
-- =============================================================================
-- Reemplaza al viejo set 01-schema-bundle + 05 (default_store_code) + 07
-- (user_suggestions), todo consolidado en UN solo archivo idempotente.
--
-- Correr DESPUÉS de 01-extensions.sql.
-- Tablas internas de Findy (NO incluye la tabla de catálogo de productos, que
-- es responsabilidad de la integración 'catalog' — ver database/sql/README.md).
-- =============================================================================

-- =============================================================================
-- CLIENTS (tenants)
-- =============================================================================
CREATE TABLE IF NOT EXISTS clients (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            TEXT        NOT NULL UNIQUE,
  name            TEXT        NOT NULL,
  logo_url        TEXT,
  logo_url_light  TEXT,
  theme_color     TEXT,
  active          BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE  clients               IS 'Una fila por tenant/cliente.';
COMMENT ON COLUMN clients.logo_url       IS 'Logo del tenant — variante tema oscuro (default).';
COMMENT ON COLUMN clients.logo_url_light IS 'Logo del tenant — variante tema claro. Opcional; cae a logo_url si es null.';

-- =============================================================================
-- APP_USERS (usuarios vinculados a Firebase)
-- =============================================================================
CREATE TABLE IF NOT EXISTS app_users (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid      TEXT        NOT NULL UNIQUE,
  email             TEXT,
  display_name      TEXT,
  theme_preference  TEXT        NOT NULL DEFAULT 'dark'
                                CHECK (theme_preference IN ('light', 'dark')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE  app_users                  IS 'Tabla global de usuarios. Una fila por Firebase UID, independiente del tenant.';
COMMENT ON COLUMN app_users.theme_preference IS 'Tema de UI elegido por el usuario. Se persiste server-side para seguir al usuario entre dispositivos.';

CREATE INDEX IF NOT EXISTS idx_app_users_firebase_uid ON app_users (firebase_uid);

-- =============================================================================
-- CLIENT_USERS (membresía usuario ↔ tenant)
-- =============================================================================
-- default_store_code: tienda que la UI preselecciona para este usuario en ese
-- tenant. Es una pista (el vendedor puede cambiarla en el dropdown), no un lock.
-- (Antes se agregaba con la migración 05; acá va directo en el CREATE.)
CREATE TABLE IF NOT EXISTS client_users (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id           UUID        NOT NULL REFERENCES clients(id)   ON DELETE CASCADE,
  app_user_id         UUID        NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  role                TEXT        NOT NULL DEFAULT 'seller',
  default_store_code  TEXT,
  active              BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, app_user_id)
);
COMMENT ON COLUMN client_users.role               IS 'Rol del usuario en este tenant: seller | admin. (admin tiene todos los permisos y acceso al dashboard.)';
COMMENT ON COLUMN client_users.default_store_code IS 'Opcional: store_code de client_stores que la UI preselecciona para este usuario.';

CREATE INDEX IF NOT EXISTS idx_client_users_app_user ON client_users (app_user_id);
CREATE INDEX IF NOT EXISTS idx_client_users_client   ON client_users (client_id);

-- =============================================================================
-- CLIENT_STORES (sucursales por tenant)
-- =============================================================================
CREATE TABLE IF NOT EXISTS client_stores (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  store_code  TEXT        NOT NULL,
  store_name  TEXT        NOT NULL,
  address     TEXT,
  active      BOOLEAN     NOT NULL DEFAULT TRUE,
  sort_order  INTEGER     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, store_code)
);
COMMENT ON COLUMN client_stores.store_code IS 'Código de la sucursal tal como lo reporta el POS (ej. Quanam). Los depósitos/almacenes se marcan aparte en el setting stores.warehouseCodes.';

CREATE INDEX IF NOT EXISTS idx_client_stores_client ON client_stores (client_id);

-- =============================================================================
-- CLIENT_INTEGRATIONS (config de provider por capability por tenant)
-- =============================================================================
CREATE TABLE IF NOT EXISTS client_integrations (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  capability  TEXT        NOT NULL,   -- stock | catalog | search | images
  provider    TEXT        NOT NULL,   -- quanam | supabase | fenicio_xml | mock
  config_json JSONB       NOT NULL DEFAULT '{}',
  active      BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, capability)
);
COMMENT ON COLUMN client_integrations.config_json IS 'Config del provider. Las claves que terminan en "Secret" guardan el NOMBRE de un secreto (Secret Manager / env var), nunca el valor.';

CREATE INDEX IF NOT EXISTS idx_client_integrations_client ON client_integrations (client_id);

-- =============================================================================
-- CLIENT_SETTINGS (key-value libre por tenant)
-- =============================================================================
CREATE TABLE IF NOT EXISTS client_settings (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id  UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  key        TEXT        NOT NULL,
  value      TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, key)
);
COMMENT ON TABLE client_settings IS 'Feature flags y config varia. Ej: features.scanner=true, sku.strategy=laisla, stores.warehouseCodes=["180"].';

CREATE INDEX IF NOT EXISTS idx_client_settings_client ON client_settings (client_id);

-- =============================================================================
-- CLIENT_PERMISSIONS (permisos por rol por tenant)
-- =============================================================================
-- Permisos que el backend realmente chequea vía requirePermission:
--   scan_items · view_stock · search_products
-- El dashboard se restringe por ROL (requireRole 'admin'), no por permiso.
-- Los admin saltean todos los chequeos de permiso en el código.
CREATE TABLE IF NOT EXISTS client_permissions (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  role        TEXT        NOT NULL,
  permission  TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (client_id, role, permission)
);

CREATE INDEX IF NOT EXISTS idx_client_permissions_client ON client_permissions (client_id);

-- =============================================================================
-- PUBLIC_LINKS (acceso sin login por slug)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public_links (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          TEXT        NOT NULL UNIQUE,
  client_id     UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  store_code    TEXT        NOT NULL,
  actor_label   TEXT        NOT NULL,
  app_user_id   UUID        REFERENCES app_users(id) ON DELETE SET NULL,
  enabled       BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON COLUMN public_links.store_code IS 'Sucursal a la que se atribuye la analítica del link. La consulta de stock muestra TODAS las sucursales del tenant (las cantidades van enmascaradas en modo público).';

CREATE INDEX IF NOT EXISTS idx_public_links_slug   ON public_links (slug) WHERE enabled = TRUE;
CREATE INDEX IF NOT EXISTS idx_public_links_client ON public_links (client_id);

-- =============================================================================
-- USAGE_EVENTS (analítica)
-- =============================================================================
CREATE TABLE IF NOT EXISTS usage_events (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id     UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  app_user_id   UUID        REFERENCES app_users(id) ON DELETE SET NULL,
  store_code    TEXT,
  store_name    TEXT,
  sku_scanned   TEXT,
  sku_resolved  TEXT,
  detected_size TEXT,
  event_type    TEXT        NOT NULL DEFAULT 'stock_lookup',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_events_client_created
  ON usage_events (client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_events_client_store
  ON usage_events (client_id, store_code);
CREATE INDEX IF NOT EXISTS idx_usage_events_client_size
  ON usage_events (client_id, detected_size)
  WHERE detected_size IS NOT NULL AND detected_size <> '';
CREATE INDEX IF NOT EXISTS idx_usage_events_client_user
  ON usage_events (client_id, app_user_id);

-- =============================================================================
-- USER_SUGGESTIONS (feedback in-app de vendedores/admins)
-- =============================================================================
CREATE TABLE IF NOT EXISTS user_suggestions (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    UUID        NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  app_user_id  UUID        REFERENCES app_users(id) ON DELETE SET NULL,
  role         TEXT        NOT NULL,
  author_name  TEXT        NOT NULL,
  message      TEXT        NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE user_suggestions IS 'Sugerencias de texto libre enviadas desde el home (POST /api/feedback).';

CREATE INDEX IF NOT EXISTS idx_user_suggestions_client_created
  ON user_suggestions (client_id, created_at DESC);

-- =============================================================================
-- Trigger updated_at + bindings
-- =============================================================================
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_clients_updated_at') THEN
    CREATE TRIGGER trg_clients_updated_at
      BEFORE UPDATE ON clients FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_app_users_updated_at') THEN
    CREATE TRIGGER trg_app_users_updated_at
      BEFORE UPDATE ON app_users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_client_integrations_updated_at') THEN
    CREATE TRIGGER trg_client_integrations_updated_at
      BEFORE UPDATE ON client_integrations FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_client_settings_updated_at') THEN
    CREATE TRIGGER trg_client_settings_updated_at
      BEFORE UPDATE ON client_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_public_links_updated_at') THEN
    CREATE TRIGGER trg_public_links_updated_at
      BEFORE UPDATE ON public_links FOR EACH ROW EXECUTE FUNCTION set_updated_at();
  END IF;
END$$;
