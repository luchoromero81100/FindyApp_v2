# Tareas — Findy V2

Backlog técnico (código + DB). Lo **operativo** (cuentas, secretos, env vars,
migraciones, deploy) está en [`../todosLucho.md`](../todosLucho.md).

Estados: ✅ hecho en V2 · 🔧 código pendiente · 🟡 decisión pendiente.

## Ya hecho en V2

- ✅ **DB consolidada y prolija.** SQL reescrito en `database/sql/` ordenado
  (`01`→`12`), idempotente. Se fusionaron el bundle de esquema, la migración de
  `default_store_code` y la de `user_suggestions` en un solo `02-schema.sql`.
- ✅ **Permisos corregidos.** El seed siembra solo los 3 permisos que el código
  chequea (`scan_items`, `view_stock`, `search_products`). Se removió el cruft
  (`view_suggestions`, `view_prices`, `view_dashboard`, `manage_users`).
- ✅ **Depósito Central (180) integrado al seed** (antes era una migración suelta).
- ✅ **Hardening de seguridad heredado** (venía del fix en la rama dev de V1):
  Helmet + `x-powered-by` off en el backend, CSP + `X-Frame-Options` +
  `X-Content-Type-Options` en `firebase.json`, y el fix de XSS de DOM en
  `app.js` (nombre de sucursal por `textContent`).
- ✅ **Sin credenciales en el repo.** El `.env` con secretos reales NO se copió;
  solo `.env.example`.

## Código pendiente (decisiones tuyas)

- 🟡 **Task 5 (pentest) — `checkRevoked` en el token.** `verifyIdToken(token, true)`
  en `backend/src/middleware/auth.js` para invalidar tokens al desloguear/banear.
  Cuesta un round-trip extra por request. Para consulta de stock, riesgo bajo.
- 🟡 **Task 6 (pentest) — rate limit en rutas autenticadas.** Hoy solo `/api/public`
  tiene limiter. Agregar uno por uid en el `protectedRouter` evita abuso/costo
  contra Quanam/Supabase desde una cuenta válida.
- 🟡 **Task 7 (pentest) — alcance del link público.** Un link público muestra el
  stock de **todas** las sucursales del tenant (documentado como intencional).
  Confirmar si es lo deseado; si no, filtrar por la sucursal del link.
- 🟡 **Slugs públicos adivinables.** Si querés que sean semi-privados, agregar un
  sufijo aleatorio al generar `public_links.slug`.

## Mejora opcional de DX (recomendada para 2 ambientes)

- 🔧 **Centralizar la config del frontend.** Hoy los valores de cuenta están en
  dos archivos (`auth-gate.js` y `app.js`). Para manejar dev/prod cómodo, conviene
  extraerlos a un único `frontend/hosting/public/findy-env.js` cargado primero en
  `index.html`, con un solo lugar para editar Firebase config + API_BASE. No es
  obligatorio, pero simplifica las dos mudanzas. (No se hizo para mantener "la
  misma app"; decímelo y lo armo.)

## Valores hardcodeados a cambiar por cuenta

El mapa exacto (archivo:línea, viejo → nuevo) está en
[`../todosLucho.md`](../todosLucho.md) §8. Resumen de archivos:

- `frontend/hosting/public/auth-gate.js` — Firebase web config.
- `frontend/hosting/public/app.js` — URLs de Cloud Run (prod/dev) + detección de preview.
- `.firebaserc` — projectId default.
- `.github/workflows/*.yml` — projectId + nombre del secret de service account.
- `backend/src/config/env.js` — CORS por defecto.
- `cloudbuild.yaml` / `cloudbuild-dev.yaml` — región (y nombres de servicio si querés).
- `database/sql/10-seed-laisla.sql` — url/table del catálogo Supabase.

> Los tests (`backend/tests/cors.integration.test.js`, `helpers/app.js`) usan
> `findy-7c692.web.app` como origen de prueba: es un fixture, **no hace falta
> cambiarlo** (cada test setea su propio `CORS_ALLOWED_ORIGINS`).
