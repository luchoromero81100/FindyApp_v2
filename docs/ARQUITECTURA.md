# Arquitectura — Findy V2

## 1. Componentes

```
┌─────────────────────────────┐        ┌──────────────────────────────┐
│  Frontend (SPA vanilla JS)  │        │  Firebase Authentication     │
│  Firebase Hosting           │──login─▶│  (email/password)            │
│  frontend/hosting/public/   │        └──────────────────────────────┘
└───────────────┬─────────────┘                 │ ID token (JWT)
                │ fetch + Bearer <ID token>      ▼
                ▼                        ┌──────────────────────────────┐
┌─────────────────────────────┐         │  Backend Express (Cloud Run) │
│  Backend API                │─verify─▶│  valida el token con          │
│  Node 20 / Express 4        │         │  Firebase Admin SDK           │
│  backend/src/               │         └──────────────────────────────┘
└───┬───────────┬─────────────┘
    │           │
    │ pg pool   │ supabase-js (anon key)        ┌──────────────────────┐
    ▼           ▼                                │  Quanam POS (stock)  │◀── HTTP
┌────────────────────────────┐    ┌─────────────┤  pos.laisla.com.uy   │
│  Supabase Postgres         │    │  Catálogo   └──────────────────────┘
│  DB INTERNA de Findy       │    │  (tabla     ┌──────────────────────┐
│  (clients, users, stores,  │    │  laisla2)   │  Fenicio XML (imgs)  │◀── HTTP
│   settings, public_links,  │    │             │  laisla.com.uy/feeds │
│   usage_events, …)         │    └─────────────└──────────────────────┘
└────────────────────────────┘
```

- **Frontend:** HTML/CSS/JS vanilla (sin build step). Lo sirve Firebase Hosting.
  El backend Express también lo sirve como estático en dev local.
- **Backend:** Express en Cloud Run. Sin estado: cachea config de tenant en
  memoria (TTL).
- **DB interna de Findy:** Postgres en Supabase, accedida con el driver `pg`
  como rol `postgres` (saltea RLS por diseño).
- **Catálogo de productos:** tabla en Supabase (`laisla2`), leída con
  `@supabase/supabase-js` usando la **anon key** (capabilities `catalog`/`search`).
- **Integraciones externas:** Quanam (stock real del POS) y Fenicio (imágenes +
  precios vía feed XML).
- **Secretos:** Google Secret Manager (o env vars si `USE_SECRET_MANAGER=false`).

> **Importante:** la *DB interna de Findy* y la *tabla de catálogo* hoy viven en
> el **mismo** proyecto Supabase. Son cosas distintas: la primera la maneja este
> repo (SQL en `database/sql/`), la segunda es data de productos que se puebla
> aparte. Ver [`../database/sql/README.md`](../database/sql/README.md).

## 2. Flujos de request

### 2.1 Autenticado (vendedor / admin)
1. Login con Firebase (email/password) → ID token en el cliente.
2. Toda llamada a `/api/*` o `/me/*` manda `Authorization: Bearer <ID token>`.
3. `authMiddleware` valida el token con Firebase Admin → `req.firebaseUser`.
4. `tenantMiddleware` resuelve el tenant desde el UID:
   - upsert en `app_users`, busca membresías en `client_users`.
   - 1 membresía → se autoselecciona. Varias → header `X-Client-Slug` (si falta, 409).
   - carga stores, integraciones (con secretos resueltos), settings y permisos.
5. La ruta corre `requirePermission(...)` (o `requireRole('admin')`) y responde.

### 2.2 Link público (cliente final, sin login)
1. URL tipo `/<slug>` (ej. `/laisla-arocena`). `public-mode.js` detecta el slug.
2. El frontend reescribe `/api/...` → `/api/public/<slug>/...` y **no** manda token.
3. `publicLinkContext` resuelve el slug en `public_links` y arma un tenantContext
   restringido: rol `public`, allow-list fija de permisos, atribución a la
   sucursal del link.
4. `forcePublicStore` fuerza `store`/`localId` al store del link.
5. Mismas rutas (stock/product/search/suggestions) pero **solo lectura** y con
   **cantidades enmascaradas** (el cliente ve disponible/no, no el número exacto).
6. Rate limit por IP solo en este router (`/api/public/*`).

### 2.3 Endpoints
| Método | Ruta | Auth | Permiso |
|---|---|---|---|
| GET | `/health` | ❌ | — |
| GET/PATCH | `/me/preferences` | ✅ | — |
| GET | `/api/bootstrap` | ✅ | — |
| GET | `/api/stock/:sku` | ✅ | `view_stock` |
| GET | `/api/product/:code` | ✅ | `scan_items` |
| GET | `/api/search?q=` | ✅ | `search_products` |
| GET | `/api/suggestions/:sku` | ✅ | `scan_items` |
| POST | `/api/feedback` | ✅ | — (cualquier miembro) |
| GET | `/api/dashboard/stats` | ✅ | rol `admin` |
| * | `/api/public/:slug/…` | ❌ | allow-list pública (solo lectura) |

## 3. Modelo de datos (tablas internas)

| Tabla | Rol |
|---|---|
| `clients` | tenants (La Isla) |
| `app_users` | usuarios globales (1 por Firebase UID) |
| `client_users` | membresía usuario↔tenant (rol + default_store_code) |
| `client_stores` | sucursales por tenant |
| `client_integrations` | config de provider por capability (stock/catalog/search/images) |
| `client_settings` | feature flags + config (ej. `stores.warehouseCodes`) |
| `client_permissions` | permisos por rol |
| `public_links` | slugs de acceso sin login |
| `usage_events` | analítica (con retención de 7 meses) |
| `user_suggestions` | feedback in-app |

DDL canónico: [`../database/sql/02-schema.sql`](../database/sql/02-schema.sql).

## 4. Multi-tenant y resolución de tenant

- El frontend **no** sabe de dónde vienen los datos. El backend resuelve todo
  desde el Firebase UID → membresía → config del tenant.
- Aislamiento: un usuario solo accede a tenants donde tiene fila en
  `client_users` (si pide un slug ajeno → 403).
- Las integraciones se eligen por fila en `client_integrations`:
  `stock=quanam|mock`, `catalog=supabase|mock`, `images=fenicio_xml|mock`.

## 5. Modelo de permisos (corregido en V2)

El backend solo chequea **tres** permisos vía `requirePermission`:
`scan_items`, `view_stock`, `search_products`. El dashboard se restringe por
**rol** (`requireRole('admin')`), no por permiso. Los `admin` saltean los
chequeos de permiso en el código.

> En V1 el seed sembraba `view_suggestions`, `view_prices`, `view_dashboard` y
> `manage_users`, que **ningún endpoint ni el frontend consultaban** (cruft). En
> V2 el seed siembra solo los 3 reales. El precio se controla por el feature flag
> `features.priceDisplay`, no por permiso.

## 6. El depósito 180 ("Central") — ¿está bien?

**Sí, está bien.** Aclaración de tu duda: la clave `stores.warehouseCodes` con
valor `["180"]` vive en **`client_settings`**, no en `client_users` (es fácil
confundirlas mirando el dashboard de Supabase). Es un setting key-value del
tenant, no una propiedad de usuario.

Qué significa: el store_code **180** es el **depósito central** ("Central"). El
POS Quanam reporta su stock bajo el código 180. Marcarlo en
`stores.warehouseCodes` hace que:

- **se oculte del selector de tienda** (un vendedor no puede "estar" en el depósito);
- **siga apareciendo** (última fila) en las tablas de stock, para que el vendedor
  vea cuánto hay en el depósito central;
- **no tenga vendedor** asignado ni link público.

El backend (`bootstrap.routes.js`) lo filtra de la lista `stores` (el selector)
pero lo expone en `warehouseCodes` para que el frontend lo renderice distinto.
En V2 esto quedó integrado en [`10-seed-laisla.sql`](../database/sql/10-seed-laisla.sql)
(antes era una migración suelta, `08-central-warehouse.sql`).

**Cómo verificarlo en tu DB:**
```sql
SELECT key, value FROM client_settings WHERE key = 'stores.warehouseCodes';
-- esperado: stores.warehouseCodes | ["180"]
SELECT store_code, store_name, active FROM client_stores WHERE store_code = '180';
-- esperado: 180 | Central | true
```
Si ves `["180"]` repetido, con otro valor raro, o atado a un client_id que no es
La Isla, ahí sí habría algo para corregir; con lo de arriba está correcto.

## 7. Seguridad (resumen)

Estado tras el pen test de 2026-06 (ver
[`security-pentest-2026-06.md`](./security-pentest-2026-06.md)): postura sólida.

- Auth verificada server-side; CORS con allow-list; rate limit en rutas públicas.
- RLS de Supabase cierra las tablas internas a `anon`/`authenticated`.
- Inyección SQL/PostgREST mitigada (queries parametrizadas + escaping).
- Headers de seguridad: Helmet en el backend + CSP/X-Frame-Options en Hosting.
- Pendientes menores: ver `TAREAS.md` (checkRevoked, rate limit autenticado,
  alcance de links públicos).

## 8. Topología de despliegue V2 (dev + prod)

Un **único proyecto GCP/Firebase nuevo** cubre Hosting + Auth + Cloud Run +
Secret Manager + Cloud Build. Dentro:

| Recurso | dev | prod (main) |
|---|---|---|
| Hosting | canal preview `dev` (`<proj>--dev-<hash>.web.app`) | canal `live` |
| Backend Cloud Run | servicio `findyapp-dev` | servicio `findyapp` |
| Cloud Build trigger | rama `dev` → `cloudbuild-dev.yaml` | rama `main` → `cloudbuild.yaml` |
| DB Supabase | proyecto/branch de staging (o schema aparte) | proyecto Supabase de prod |
| Firebase Auth | el mismo proyecto (usuarios compartidos) | ídem |

Flujo: push a `dev` → deploy a preview + `findyapp-dev`. Verificás. Merge a
`main` → deploy a producción. Pasos exactos: [`../todosLucho.md`](../todosLucho.md).

> **Decisión a tomar:** ¿DB de dev separada de prod? Lo más prolijo es un
> proyecto Supabase para dev y otro para prod (datos aislados). Alternativa
> barata: un solo Supabase con la DB de prod y un dev que apunta ahí en
> sólo-lectura. Recomendado: separados. Ver `todosLucho.md` §2.
