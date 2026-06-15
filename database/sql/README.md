# Base de datos Findy V2 — orden de ejecución

SQL canónico para levantar una DB de Findy **desde cero** en un proyecto Supabase
nuevo. Idempotente: todos los scripts se pueden re-correr.

## Orden

Correr en este orden, en el **SQL editor de Supabase** o con `psql`:

| Orden | Archivo | Qué hace | ¿Cuándo? |
|---|---|---|---|
| 1 | `01-extensions.sql` | Extensiones (pgcrypto, unaccent) + search_path | Una vez, primero |
| 2 | `02-schema.sql` | Todas las tablas internas + índices + triggers | Después de 01 |
| 3 | `03-rls-lockdown.sql` | Cierra la API PostgREST (anon/authenticated) sobre las tablas internas | Después de 02 |
| 4 | `04-retention.sql` | (Opcional) limpieza semanal de `usage_events` vía pg_cron | Después de 02 |
| 5 | `10-seed-laisla.sql` | Tenant La Isla: stores, integraciones, settings, permisos, public links | Después de 02. **Editar antes** (ver abajo) |
| 6 | `11-link-users.sql` | Vincula admin + vendedores | Después de que cada user entró 1 vez a la app |
| 7 | `12-seller-default-stores.sql` | Default store por vendedor | Después de 11 |

> Numeración: `0x` = estructura (corre siempre), `1x` = datos/seed (editable por tenant).

## Antes de correr `10-seed-laisla.sql`

Editá los marcadores `<<< CAMBIAR >>>` en la sección 3 (Integraciones):

- **catalog** y **search** → `url` y `table` de **tu** proyecto Supabase nuevo.

Lo demás (Quanam, Fenicio) es de La Isla y no cambia. Los **valores** de los
secretos (`la-isla-quanam-*`, `la-isla-supabase-anon-key`) se cargan en Secret
Manager / env vars, no en el SQL. Ver `../../todosLucho.md`.

## ⚠️ Catálogo de productos (tabla `laisla2`) — aparte

El SQL de acá crea solo las tablas **internas** de Findy (tenants, users, stores,
settings, public links, analítica). **NO** crea ni puebla la tabla de **catálogo
de productos** (`laisla2`), que es lo que el backend lee con `supabase-js` (anon
key) para `catalog`/`search`.

Hoy en producción esa tabla vive en el **mismo** proyecto Supabase que la DB de
Findy. Al mudarte a tu Supabase personal tenés que:

1. Crear/migrar la tabla de catálogo con sus columnas:
   `intRef`, `EAN13`, `name`, `color`, `category`, `brand`.
2. Poblarla con los productos (export/import desde el Supabase actual, o el
   proceso de sync que uses hoy).
3. Darle una política de **RLS que permita `SELECT` a `anon` SOLO sobre esa
   tabla** (el backend la consulta con la anon key). El resto de las tablas
   quedan cerradas por `03-rls-lockdown.sql`.

Detalle paso a paso en `../../todosLucho.md`.

## Verificación rápida

```sql
SELECT slug, name, active FROM clients;
SELECT store_code, store_name FROM client_stores ORDER BY sort_order;
SELECT slug, actor_label FROM public_links ORDER BY slug;
SELECT role, permission FROM client_permissions ORDER BY role, permission;
```
