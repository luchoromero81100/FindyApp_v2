# Variables de Entorno — Findy

Todas las variables de entorno que acepta el backend de Findy, con descripción y ejemplo.

## Servidor

| Variable | Default | Descripción |
|---|---|---|
| `PORT` | `8080` | Puerto del servidor |
| `NODE_ENV` | `development` | `development` o `production` |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

## PostgreSQL (Cloud SQL o Supabase)

| Variable | Default | Descripción |
|---|---|---|
| `DB_HOST` | `127.0.0.1` | Host TCP. Ej local: `127.0.0.1`. Ej Supabase pooler: `aws-0-<region>.pooler.supabase.com` |
| `DB_PORT` | `5432` | `5432` (host directo) o `6543` (pooler de Supabase, transaction mode) |
| `DB_NAME` | `findy` | Nombre de la DB. En Supabase: `postgres` |
| `DB_USER` | `postgres` | Usuario. En el pooler de Supabase: `postgres.<project-ref>` |
| `DB_PASSWORD` | — | Password de Postgres (idealmente via Secret Manager) |
| `DB_SOCKET_PATH` | — | Unix socket para Cloud Run + Cloud SQL. Ej: `/cloudsql/project:region:instance`. Vacío al usar Supabase. |
| `DB_SSL` | _(auto)_ | `true` fuerza TLS, `false` lo desactiva. Por default se autodetecta para hosts `*.supabase.co` / pooler. |
| `DB_POOL_MAX` | `10` | Máx conexiones del pool por instancia. Bajalo a `2-3` cuando uses el pooler de Supabase en transaction mode. |

> En Cloud Run con Cloud SQL: usar `DB_SOCKET_PATH` y dejar `DB_HOST`/`DB_PORT` vacíos.
> En Cloud Run con Supabase: dejar `DB_SOCKET_PATH` vacío y configurar `DB_HOST`/`DB_PORT`/`DB_SSL=true`/`DB_POOL_MAX=3`.
> Ver `docs/supabase-migration.md` para el procedimiento de migración.

## Firebase Admin SDK

| Variable | Descripción |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_PATH` | Path a JSON de service account (local dev) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | JSON completo como string (Cloud Run) |
| `FIREBASE_PROJECT_ID` | Firebase project ID |

> En Cloud Run con Workload Identity, podés dejar vacías las dos primeras y se usará Application Default Credentials automáticamente.

## Google Cloud Secret Manager

| Variable | Default | Descripción |
|---|---|---|
| `GCP_PROJECT_ID` | — | ID del proyecto GCP |
| `USE_SECRET_MANAGER` | `false` | Si es `true`, lee secretos de Secret Manager. Si `false`, los lee de env vars. |

## Secretos (cuando `USE_SECRET_MANAGER=false`)

Cuando `USE_SECRET_MANAGER=false`, los secretos se leen de variables de entorno.
La convención es: nombre del secreto con guiones → MAYÚSCULAS con guiones bajos.

| Secret name (en DB) | Env var equivalente |
|---|---|
| `la-isla-quanam-user` | `LA_ISLA_QUANAM_USER` |
| `la-isla-quanam-password` | `LA_ISLA_QUANAM_PASSWORD` |
| `la-isla-supabase-anon-key` | `LA_ISLA_SUPABASE_ANON_KEY` |

## TLS

| Variable | Default | Descripción |
|---|---|---|
| `ALLOW_INSECURE_TLS` | `false` | Solo para dev con certificados no confiables |

## CORS

| Variable | Default | Descripción |
|---|---|---|
| `CORS_ALLOWED_ORIGINS` | `https://findy-7c692.web.app,http://localhost:8080` | Lista de orígenes (separados por coma) permitidos para llamar a la API. Cada valor se trimea; los vacíos se ignoran. Si queda vacía, se usa el default. Requests sin header `Origin` (curl, health checks server-to-server) siempre se permiten. Orígenes fuera de la lista no reciben headers CORS (sin 500). |

> En producción con múltiples dominios de tenants, agregá cada origen separado
> por coma, ej: `CORS_ALLOWED_ORIGINS=https://findy-7c692.web.app,https://tienda1.com,https://tienda2.com`.
> No se habilita `credentials: true` porque el frontend usa Bearer token (no cookies).


## Rate limiting (rutas públicas)

Throttling por IP aplicado **solo** al router público (`/api/public/*`). Las
rutas autenticadas y `/health` no se ven afectadas. El limiter corre antes de
resolver el slug, así que el tráfico abusivo se rechaza sin gastar una query a
la DB. Los límites son por instancia de Cloud Run.

| Variable | Default | Descripción |
|---|---|---|
| `PUBLIC_RATE_LIMIT_WINDOW_MS` | `60000` | Ventana de tiempo (ms) sobre la que se cuenta el límite. |
| `PUBLIC_RATE_LIMIT_MAX` | `120` | Máximo de requests por IP por ventana. Al superarlo responde `429` con `{ "error": "..." }`. |

> Cloud Run está detrás del load balancer de Google (que termina TLS y agrega
> `X-Forwarded-For`). La app usa `app.set('trust proxy', 1)` para que el limiter
> tome la IP real del cliente y no la del proxy. Como el conteo es por instancia,
> el límite efectivo total escala con el número de instancias activas.


## Tenant cache (multi-tenant performance)

Findy keeps an in-process cache of resolved tenant snapshots so it doesn't hit
Postgres on every protected request. See `backend/src/services/TenantCache.js`.

| Variable | Default | Descripción |
|---|---|---|
| `TENANT_CACHE_TTL_MS` | `60000` | Tiempo de vida (ms) del snapshot por tenant en memoria. |
| `TENANT_CACHE_MAX_ENTRIES` | `500` | Máximo de entradas antes de aplicar evicción. |

> Cada instancia de Cloud Run mantiene su propio caché. Tras un cambio de
> configuración (integraciones, settings, permisos, stores) los cambios
> tardan hasta `TENANT_CACHE_TTL_MS` en propagarse a TODAS las instancias.
> Si necesitás propagación inmediata, llamá a
> `TenantService.invalidateProviders(clientId)` desde el código que escribe
> esa configuración. Más adelante este caché puede mover a Redis sin tocar
> el resto de la app (la API pública del módulo está pensada para eso).
