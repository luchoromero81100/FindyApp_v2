-- =============================================================================
-- Findy V2 — 12 · Default store por vendedor
-- =============================================================================
-- Setea la tienda que la UI preselecciona para cada vendedor. Correr DESPUÉS de
-- 11-link-users.sql (los vendedores ya tienen que existir en client_users).
-- Idempotente. Mapea email → nombre de sucursal y resuelve el store_code por join.
-- =============================================================================

BEGIN;

WITH seller_to_store AS (
  SELECT * FROM (VALUES
    ('arocena@laisla.com.uy',       'Arocena'),
    ('21@laisla.com.uy',            '21 de setiembre'),
    ('msclocal@laisla.com.uy',      'Montevideo Shopping'),
    ('pcarretas@laisla.com.uy',     'Punta Carretas'),
    ('portones@laisla.com.uy',      'Portones'),
    ('nuevocentro@laisla.com.uy',   'Nuevocentro'),
    ('3cruces@laisla.com.uy',       'Tres Cruces'),
    ('labarra@laisla.com.uy',       'La Barra'),
    ('punta20@laisla.com.uy',       'Calle 20'),
    ('puntashopping@laisla.com.uy', 'Punta Shopping')
  ) AS t(email, store_name)
)
UPDATE client_users cu
SET default_store_code = cs.store_code
FROM app_users au, client_stores cs, seller_to_store sts
WHERE cu.app_user_id  = au.id
  AND cu.client_id    = cs.client_id
  AND cu.client_id    = '00000000-0000-0000-0000-000000000001'
  AND LOWER(au.email) = LOWER(sts.email)
  AND cs.store_name   = sts.store_name
  AND cs.active       = TRUE;

-- Verificación
SELECT au.email, cu.role, cu.default_store_code, cs.store_name AS default_store_name
FROM client_users cu
JOIN app_users au ON au.id = cu.app_user_id
LEFT JOIN client_stores cs ON cs.client_id = cu.client_id AND cs.store_code = cu.default_store_code
WHERE cu.client_id = '00000000-0000-0000-0000-000000000001'
ORDER BY cu.role, au.email;

COMMIT;
