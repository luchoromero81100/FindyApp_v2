-- =============================================================================
-- Findy V2 — 11 · Vincular usuarios reales de Firebase
-- =============================================================================
-- Correr DESPUÉS de que cada usuario haya entrado a la app AL MENOS UNA VEZ
-- (el primer login auto-crea su fila en app_users vía el middleware de auth).
--
-- Qué hace:   promueve a Luciano a admin de La Isla y vincula vendedores.
-- Qué NO hace: crear usuarios de Firebase (eso es en la consola de Firebase Auth)
--              ni tocar app_users.firebase_uid (lo provee el propio login).
--
-- Idempotente.
-- =============================================================================

BEGIN;

-- ── 1. Admin: Luciano Romero ─────────────────────────────────────────────────
INSERT INTO client_users (client_id, app_user_id, role, active)
SELECT '00000000-0000-0000-0000-000000000001', au.id, 'admin', TRUE
FROM app_users au
WHERE LOWER(au.email) = LOWER('lucianoromero81100@gmail.com')
ON CONFLICT (client_id, app_user_id) DO UPDATE SET role = 'admin', active = TRUE;

-- ── 2. Vendedores ────────────────────────────────────────────────────────────
-- Descomentá y editá la lista. Cada vendedor DEBE haber entrado a la app 1 vez.
/*
INSERT INTO client_users (client_id, app_user_id, role, active)
SELECT '00000000-0000-0000-0000-000000000001', au.id, 'seller', TRUE
FROM app_users au
WHERE LOWER(au.email) IN (
  LOWER('arocena@laisla.com.uy'),
  LOWER('pcarretas@laisla.com.uy')
  -- agregá los demás acá
)
ON CONFLICT (client_id, app_user_id) DO UPDATE SET role = 'seller', active = TRUE;
*/

-- ── 3. Verificación ──────────────────────────────────────────────────────────
SELECT au.email, au.firebase_uid, c.slug AS tenant, cu.role, cu.active
FROM app_users au
JOIN client_users cu ON cu.app_user_id = au.id
JOIN clients      c  ON c.id = cu.client_id
WHERE c.slug = 'la-isla'
ORDER BY cu.role, au.email;

COMMIT;
