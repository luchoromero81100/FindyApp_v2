# Migración a Supabase — instalación limpia

Guía para mover Findy a Supabase **sin migrar datos** desde Cloud SQL.

> **Cuándo conviene este camino:** estás dispuesto a re-loguear los vendedores
> (Firebase los reautentica solo) y a perder el histórico de `usage_events`.
> A cambio: 0 proxy, 0 `pg_dump`, 0 conexión a Cloud SQL.
>
> **Tiempo estimado:** 30 min.
> **Downtime:** ~5 min, mientras Cloud Run repunta a Supabase.

---

## ¿Qué se preserva y qué se pierde?

| Cosa | ¿Se preserva? | Cómo |
|---|---|---|
| Tenant La Isla (logos, theme, integraciones, settings, permisos) | ✅ | `03-seed-la-isla.sql` lo recrea exactamente igual a hoy. |
| Sucursales | ✅ | Ídem. |
| Public links (`/laisla-arocena`, etc.) | ✅ | Ídem (mismas slugs y store codes). |
| Tu cuenta admin (`lucianoromero81100@gmail.com`) | ✅ | Te logueás 1 vez y corrés `04-link-users.sql`. |
| Vendedores Firebase | ✅ con paso manual | Cada vendedor entra a la app 1 vez, después agregás su email a `04-link-users.sql` y corrés. |
| `usage_events` (analytics histórico) | ❌ | Arranca vacío. El dashboard funciona pero sin histórico previo. |

Si necesitás preservar `usage_events` también, ahí sí hay que hacer la migración con `pg_dump` — avisame y te armo ese path.

---

## 0. Preparación local (5 min)

Necesitás `psql` para correr los scripts contra Supabase. En Windows:

```powershell
# Chocolatey
choco install postgresql
# o solo el instalador desde https://www.postgresql.org/download/windows/
```

Verificación:

```powershell
psql --version
```

> Alternativa sin instalar nada: pegar los `.sql` directamente en el **SQL editor** de Supabase.

---

## 1. Crear el proyecto en Supabase (5 min)

1. https://supabase.com → **New project**.
2. Región cercana (São Paulo si estás en Uruguay).
3. **Guardá la contraseña de la DB** (se ve UNA sola vez).
4. **Project Settings → Database → Connection string** → copiá los dos strings:

| Uso | Host | Puerto | Cuándo |
|---|---|---|---|
| Direct | `db.<ref>.supabase.co` | `5432` | `psql` y migraciones manuales |
| Pooler (transaction) | `aws-0-<region>.pooler.supabase.com` | `6543` | Cloud Run en producción |

> El pooler **no es para correr scripts SQL largos**; es para que Cloud Run abra/cierre conexiones rápido.

---

## 2. Aplicar los SQL en Supabase (5 min)

Desde tu máquina:

```powershell
$env:SUPABASE_CONN = "host=db.<ref>.supabase.co port=5432 dbname=postgres user=postgres password=<tu-pass> sslmode=require"

# 1. Esquema (tablas, índices, triggers, extensiones)
psql $env:SUPABASE_CONN -v ON_ERROR_STOP=1 -f .\database\supabase\01-schema-bundle.sql

# 2. Seed completo La Isla (tenant + stores + integraciones + permisos + public links)
psql $env:SUPABASE_CONN -v ON_ERROR_STOP=1 -f .\database\supabase\03-seed-la-isla.sql

# 3. Lockdown de RLS (cierra la API auto-generada de Supabase a anon/authenticated)
psql $env:SUPABASE_CONN -v ON_ERROR_STOP=1 -f .\database\supabase\02-rls-lockdown.sql
```

> O alternativamente: pegás el contenido de cada `.sql` en el **SQL editor** de Supabase y le das **Run**. El orden es el mismo.

Verificación rápida:

```powershell
psql $env:SUPABASE_CONN -c "SELECT slug, name, active FROM clients;"
psql $env:SUPABASE_CONN -c "SELECT store_code, store_name FROM client_stores ORDER BY sort_order;"
psql $env:SUPABASE_CONN -c "SELECT slug, actor_label FROM public_links ORDER BY slug;"
```

Deberías ver La Isla, sus 11 sucursales y los public links generados.

---

## 3. Repuntar Cloud Run a Supabase (5 min)

En el servicio de Cloud Run, **Edit & Deploy New Revision**:

### 3.1 Sacar el binding de Cloud SQL

Pestaña **Connections** → quitar la "Cloud SQL connection". Esto libera la IP que te cobran.

### 3.2 Variables de entorno

Quitar:

```
DB_SOCKET_PATH
```

Agregar / reemplazar:

```
DB_HOST=aws-0-<region>.pooler.supabase.com
DB_PORT=6543
DB_NAME=postgres
DB_USER=postgres.<project-ref>
DB_PASSWORD=<supabase-db-password>     # idealmente Secret Manager
DB_SSL=true
DB_POOL_MAX=3
```

> `DB_USER=postgres.<project-ref>` con el punto literal — es el formato que usa el pooler para enrutar a tu proyecto.
> `DB_POOL_MAX=3` es conservador para PgBouncer en transaction mode con varias instancias de Cloud Run; subilo solo si ves saturación.

### 3.3 Deploy

Click **Deploy**. Cloud Run arranca la nueva revisión y enruta tráfico.

---

## 4. Re-vincular usuarios (2 min por usuario)

### 4.1 Tu admin

1. Abrí la app y logueate con `lucianoromero81100@gmail.com`.
   - El backend crea automáticamente la fila en `app_users` con tu Firebase UID.
   - Vas a ver "no tenés acceso a ningún tenant" — es esperado.
2. Corrés:

```powershell
psql $env:SUPABASE_CONN -v ON_ERROR_STOP=1 -f .\database\supabase\04-link-users.sql
```

3. Refrescás la app. Sos admin de La Isla.

### 4.2 Vendedores

Para cada vendedor:

1. Le pedís que entre a la app y se loguee con su cuenta Firebase. Va a ver "sin acceso" — es esperado.
2. Agregás su email a la sección "Sellers" de `04-link-users.sql` (descomentá el bloque y editá la lista).
3. Corrés `psql ... -f 04-link-users.sql` de nuevo.

> **¿Cuántos vendedores tenés activos?** Si son 5–10, esto se hace en una sentada. Si son 50, igual conviene esto a montar el proxy.

---

## 5. Apagar Cloud SQL (después de que esté todo estable)

1. Esperá 24 h con tráfico normal en Supabase.
2. Cloud SQL → **Stop instance** (no Delete).
3. Esperá 1 semana mirando la app.
4. **Delete instance** cuando estés tranquilo.

---

## Rollback si algo falla

Las variables `DB_SOCKET_PATH` viejas están en revisiones anteriores de Cloud Run.

1. Revisión anterior → **Rollback**.
2. Re-bindear Cloud SQL en Connections.
3. Listo, todo vuelve a Cloud SQL.

(Cualquier `usage_event` que se haya escrito en Supabase entre el cutover y el rollback se pierde, pero el resto de los datos en Cloud SQL nunca se tocaron.)

---

## Notas y gotchas

- **RLS y rol `postgres`.** El backend conecta como `postgres` que ignora RLS por design. `02-rls-lockdown.sql` solo aplica al rol `anon`/`authenticated` (la API auto-generada de Supabase). El backend de Findy nunca usa esos roles para sus tablas internas.
- **Catálogo de productos vs DB de Findy.** Son dos proyectos Supabase distintos:
  - **Catálogo** (`supmmszzdlcggewyjaed.supabase.co`, tabla `laisla1`) → datos de productos de La Isla. **Ya estaba en Supabase, no se toca.**
  - **DB de Findy** (el nuevo proyecto que creás en este runbook) → tenants, users, stores, public links, settings, etc.
- **`unaccent`.** Supabase la trae instalada en `extensions`; el bundle hace `ALTER DATABASE ... SET search_path TO public, extensions` para que `unaccent(...)` funcione sin prefijo.
- **Backups.** Free guarda 7 días automáticamente. Si querés PITR + backups diarios, plan Pro ($25/mes).

---

## Si después decidís migrar `usage_events` también

Avisame y te armo el path con `pg_dump` solo para esa tabla (es 1 sola tabla, sin FKs externas que importen, así que es un script de 10 líneas).
