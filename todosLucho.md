# todosLucho.md — Runbook para desplegar Findy V2 en tus cuentas

Todo lo que tenés que hacer **vos**, en orden, para levantar Findy V2 en tu
Cloud Run + Supabase + Firebase + un repo de GitHub nuevo, con **dev** y **main**.

> Cómo leer esto: cada `[ ]` es un paso. Hacé dev primero, verificá, y recién
> después prod. Lo técnico de la app está en [`docs/ARQUITECTURA.md`](./docs/ARQUITECTURA.md).

Leyenda: 🔴 bloqueante · 🟢 cuando puedas.

---

## 0. Antes de empezar (cuentas y herramientas)

- [ ] Cuenta de Google con **Firebase** y **Google Cloud** (mismo proyecto sirve para ambos).
- [ ] Cuenta de **Supabase**.
- [ ] Cuenta de **GitHub**.
- [ ] Tener instalado: `git`, `node 20+`, `gcloud` CLI, `firebase` CLI, y `psql` (o usar el SQL editor de Supabase).
- [ ] Tener a mano las credenciales de **Quanam** (usuario/password del POS de La Isla) — esas NO cambian, las vas a cargar como secreto.

> **Decisión clave — ¿una o dos DB?** Recomendado: **dos proyectos Supabase**
> (uno dev, uno prod) para aislar datos. Más barato: un solo Supabase de prod y
> que dev apunte ahí. El runbook asume **dos** (hacé la sección 2 dos veces).

---

## 1. 🔴 Repo de GitHub nuevo

- [ ] Crear un repo nuevo y vacío en GitHub (ej. `findy-v2`), privado.
- [ ] En tu máquina, dentro de `FindyAppV2/`:
  ```powershell
  cd "C:\Users\lucia\Ubicadores de Stock\FindyAppV2"
  git init
  git add .
  git commit -m "Findy V2 — initial import"
  git branch -M main
  git remote add origin https://github.com/<tu-usuario>/findy-v2.git
  git push -u origin main
  git checkout -b dev
  git push -u origin dev
  ```
- [ ] Verificá que `.gitignore` excluye `.env`, `node_modules/`, service accounts.
      (Ya viene configurado; confirmá que `backend/.env` no se subió.)

---

## 2. 🔴 Supabase (repetir para dev y prod)

### 2.1 Crear el proyecto
- [ ] Supabase → **New project**. Región São Paulo (sa-east-1).
- [ ] **Guardar la contraseña de la DB** (se muestra una sola vez) → va a ser `DB_PASSWORD`.
- [ ] **Project Settings → Database → Connection string**, anotá:
  - Direct: `db.<ref>.supabase.co:5432` (para correr los SQL).
  - Pooler (transaction): `aws-0-<region>.pooler.supabase.com:6543` (para Cloud Run).
- [ ] Anotá el **project ref** (`<ref>`) y, en **API**, la **anon key** y la URL `https://<ref>.supabase.co`.

### 2.2 Correr los SQL (en orden)
Desde `database/sql/`, en el SQL editor o con psql, **en este orden**:
- [ ] `01-extensions.sql`
- [ ] `02-schema.sql`
- [ ] `03-rls-lockdown.sql`
- [ ] `04-retention.sql` (opcional)
- [ ] **Editar** `10-seed-laisla.sql`: reemplazar `<<< CAMBIAR >>>` → `url` =
      `https://<ref>.supabase.co` y `table` = nombre de tu tabla de catálogo. Luego correrlo.
- [ ] `11-link-users.sql` y `12-seller-default-stores.sql` → **más tarde** (después de que los usuarios entren a la app; ver §3.3 y §8 deploy).

> Detalle y verificación: [`database/sql/README.md`](./database/sql/README.md).

### 2.3 🔴 Tabla de CATÁLOGO de productos (`laisla2`) — aparte
La DB de Findy NO incluye los productos. Tenés que migrar esa tabla:
- [ ] Exportar la tabla de catálogo del Supabase actual (`supmmszzdlcggewyjaed`,
      tabla `laisla2`) → CSV o `pg_dump` de esa tabla.
- [ ] Crear la tabla en tu Supabase nuevo con columnas:
      `intRef, EAN13, name, color, category, brand` (las que usa el backend).
- [ ] Importar los datos.
- [ ] **RLS del catálogo:** habilitar RLS en esa tabla y crear una política que
      permita **SELECT a `anon`** SOLO sobre ella (el backend la lee con la anon key):
  ```sql
  ALTER TABLE public.laisla2 ENABLE ROW LEVEL SECURITY;
  CREATE POLICY anon_select_catalog ON public.laisla2 FOR SELECT TO anon USING (true);
  GRANT SELECT ON public.laisla2 TO anon;
  ```
- [ ] Pensar cómo se **mantiene actualizada** (cómo se poblaba hoy: sync desde
      Fenicio/Quanam, carga manual, etc.). Replicar ese proceso apuntando al nuevo Supabase.

---

## 3. 🔴 Firebase (Hosting + Auth)

### 3.1 Crear el proyecto
- [ ] Firebase console → **Add project** (ej. `findy-v2`). Anotá el **Project ID**.
- [ ] **Build → Authentication → Get started → Email/Password → Enable**.
- [ ] **Project Settings → General → Your apps → Web app** → registrá una web app y
      copiá el **firebaseConfig** (apiKey, authDomain, projectId, storageBucket,
      messagingSenderId, appId, measurementId). Lo necesitás en §8.

### 3.2 Crear usuarios
- [ ] **Authentication → Users → Add user** para tu admin (`lucianoromero81100@gmail.com`) y cada vendedor.
- [ ] (Opcional) Migrar los usuarios del Firebase viejo con
      `firebase auth:export users.json --project <proyecto-viejo>` y
      `firebase auth:import users.json --project <proyecto-nuevo>` (preserva passwords
      si exportás los hashes; si no, los vendedores resetean contraseña).

### 3.3 Vincular usuarios en la DB
- [ ] Después de que cada usuario **entre a la app al menos una vez** (eso crea su
      fila en `app_users`), correr `11-link-users.sql` y `12-seller-default-stores.sql`
      en el Supabase correspondiente. (Editá las listas de emails primero.)

### 3.4 Hosting
- [ ] El deploy de Hosting lo hace GitHub Actions (§6). Para el primer deploy manual:
      `firebase use <project-id>` y `firebase deploy --only hosting`.

---

## 4. 🔴 Google Cloud — Secret Manager + Cloud Run

> Firebase y GCP comparten proyecto: el Project ID de Firebase ES tu proyecto GCP.

### 4.1 Habilitar APIs
- [ ] Cloud Run, Cloud Build, Secret Manager, Artifact/Container Registry:
  ```
  gcloud services enable run.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com containerregistry.googleapis.com --project <PROJECT_ID>
  ```

### 4.2 Crear secretos
Crear estos secretos (Secret Manager → Create secret). Valores entre `<>`:
- [ ] `la-isla-quanam-user` = `<usuario Quanam>`
- [ ] `la-isla-quanam-password` = `<password Quanam>`
- [ ] `la-isla-supabase-anon-key` = `<anon key de tu Supabase nuevo>`
- [ ] `db-password` = `<password de la DB de Supabase>`  *(o pasala como env var directa)*
- [ ] (Opcional) `firebase-service-account-json` = `<JSON completo de la service account>`
      — **solo si NO usás ADC**. Recomendado: usar ADC y saltear esto (ver 4.4).

> En dev podés usar los mismos secretos o sufijarlos `-dev` si querés separar.

### 4.3 Permisos de la service account de Cloud Run
La service account con la que corre Cloud Run necesita:
- [ ] `roles/secretmanager.secretAccessor` (leer los secretos).
- [ ] `roles/firebaseauth.admin` **o** que el Admin SDK use ADC del proyecto
      (con `FIREBASE_PROJECT_ID` seteado alcanza para verificar ID tokens).

### 4.4 Crear los servicios Cloud Run (prod y dev)
El primer deploy lo puede crear Cloud Build (§5). Pero las **env vars** hay que
setearlas (Cloud Run → servicio → Edit & Deploy New Revision → Variables & Secrets):

**Servicio `findyapp` (prod) — env vars:**
```
NODE_ENV=production
LOG_LEVEL=info
DB_HOST=aws-0-<region>.pooler.supabase.com
DB_PORT=6543
DB_NAME=postgres
DB_USER=postgres.<ref-prod>
DB_SSL=true
DB_POOL_MAX=3
FIREBASE_PROJECT_ID=<tu-firebase-project-id>
GCP_PROJECT_ID=<tu-gcp-project-id>
USE_SECRET_MANAGER=true
CORS_ALLOWED_ORIGINS=https://<tu-project-id>.web.app
```
**Secrets montados como env var (Cloud Run → Variables & Secrets → Reference a secret):**
```
DB_PASSWORD            ← secret db-password
# (los secretos de tenant los lee el backend por nombre vía Secret Manager;
#  con USE_SECRET_MANAGER=true y GCP_PROJECT_ID alcanza, no hace falta montarlos)
# FIREBASE_SERVICE_ACCOUNT_JSON ← secret firebase-service-account-json (solo si no usás ADC)
```

**Servicio `findyapp-dev` (dev):** igual pero con `DB_*` apuntando al Supabase
de dev y:
```
CORS_ALLOWED_ORIGINS=https://<tu-project-id>--dev-<hash>.web.app,https://<tu-project-id>.web.app
```
(la URL del canal preview la ves después del primer deploy de Hosting dev; podés
agregarla con comodín no — Cloud Run no soporta wildcard en CORS, así que poné la
URL concreta del canal `dev`).

- [ ] Permitir invocaciones sin auth (la API es pública detrás de su propia auth):
      en cada servicio, **Allow unauthenticated invocations**.
- [ ] Región: `southamerica-east1` (o la que prefieras; si cambiás, actualizá
      `cloudbuild*.yaml`).

---

## 5. 🔴 Cloud Build triggers

- [ ] Conectar el repo de GitHub a Cloud Build (Cloud Build → Triggers → Connect repository).
- [ ] Trigger **prod**: rama `main`, archivo de config `cloudbuild.yaml` → deploya `findyapp`.
- [ ] Trigger **dev**: rama `dev`, archivo `cloudbuild-dev.yaml` → deploya `findyapp-dev`.
- [ ] Dar a la service account de Cloud Build los roles: `Cloud Run Admin`,
      `Service Account User`, y acceso a Container/Artifact Registry.

> Los dos pipelines corren `npm ci && npm test` antes de deployar: si los tests
> fallan, no se deploya.

---

## 6. 🔴 GitHub Actions (Firebase Hosting)

Los workflows ya están en `.github/workflows/`. Necesitan:
- [ ] Generar una service account de Firebase Hosting:
      `firebase init hosting:github` (o crear la SA y su JSON a mano).
- [ ] En GitHub → repo → Settings → Secrets and variables → Actions → **New secret**:
      crear el secret con el JSON de la service account.
- [ ] **Ojo con el nombre del secret:** los workflows referencian
      `FIREBASE_SERVICE_ACCOUNT_FINDY_7C692`. Cambialo en los 3 workflows por el
      nombre de tu secret (ej. `FIREBASE_SERVICE_ACCOUNT_FINDY_V2`), y cambiá
      `projectId: findy-7c692` por tu Project ID. (Ver §8.)

---

## 7. 🔴 Verificación de RLS (post-migración)

- [ ] Confirmar que la anon key NO lee las tablas internas (debe dar permission denied):
  ```
  curl -s -H "apikey: <anon-key>" -H "Authorization: Bearer <anon-key>" \
    "https://<ref>.supabase.co/rest/v1/clients?select=*&limit=1"
  ```
  Esperado: `{"code":"42501","message":"permission denied for table clients"}`.
- [ ] Confirmar que la anon key SÍ lee el catálogo:
  ```
  curl -s -H "apikey: <anon-key>" -H "Authorization: Bearer <anon-key>" \
    "https://<ref>.supabase.co/rest/v1/<tabla-catalogo>?select=*&limit=1"
  ```
  Esperado: una fila de producto.

---

## 8. 🔴 Valores hardcodeados a cambiar en el código

Hacé find-replace de los valores del proyecto viejo por los tuyos. Mapa exacto:

| Archivo | Línea | Viejo | Nuevo |
|---|---|---|---|
| `frontend/hosting/public/auth-gate.js` | 14-22 | `firebaseConfig` de `findy-7c692` | tu firebaseConfig (§3.1) |
| `frontend/hosting/public/app.js` | 47 | `https://findyapp-dev-1057885519977.southamerica-east1.run.app` | URL de tu Cloud Run `findyapp-dev` |
| `frontend/hosting/public/app.js` | 49 | `https://findyapp-1057885519977.southamerica-east1.run.app` | URL de tu Cloud Run `findyapp` |
| `frontend/hosting/public/app.js` | 21-22, 44-46 | detección de preview `findy-7c692--*` | tu patrón `<tu-project-id>--*` |
| `.firebaserc` | 3 | `findy-7c692` | tu Project ID |
| `.github/workflows/firebase-hosting-deploy.yml` | 22, 24 | secret + `findy-7c692` | tu secret + Project ID |
| `.github/workflows/firebase-hosting-dev.yml` | 31, 32 | secret + `findy-7c692` | tu secret + Project ID |
| `.github/workflows/firebase-hosting-pull-request.yml` | 19, 20 | secret + `findy-7c692` | tu secret + Project ID |
| `backend/src/config/env.js` | 33-36 | `https://findy-7c692.web.app` (CORS default) | tu URL de Hosting |
| `cloudbuild.yaml` / `cloudbuild-dev.yaml` | región/servicios | `southamerica-east1`, `findyapp`/`findyapp-dev` | tu región (nombres podés dejarlos) |
| `database/sql/10-seed-laisla.sql` | sección 3 | `https://TU-PROJECT-REF.supabase.co`, `laisla2` | url/tabla de tu Supabase |

> Los tests (`backend/tests/cors.integration.test.js`, `backend/tests/helpers/app.js`)
> usan `findy-7c692.web.app` como fixture — **no hace falta tocarlos** (cada test
> setea su propio `CORS_ALLOWED_ORIGINS`).
>
> 💡 Si querés un solo lugar para esto, pedime la mejora "centralizar config del
> frontend" (ver `docs/TAREAS.md`).

---

## 9. 🔴 Orden de despliegue end-to-end

1. [ ] Repo creado y pusheado (§1).
2. [ ] Supabase **dev** listo: SQL `01`→`10` + catálogo + RLS (§2).
3. [ ] Firebase: Auth on, usuarios creados, web config copiada (§3).
4. [ ] Secretos en Secret Manager (§4.2) y env vars del servicio **dev** (§4.4).
5. [ ] Cambiar valores hardcodeados (§8) en la rama `dev`.
6. [ ] Trigger de Cloud Build **dev** + GitHub Actions configurados (§5, §6).
7. [ ] `git push origin dev` → se deploya `findyapp-dev` + canal preview.
8. [ ] Entrar a la app (canal preview), loguearte 1 vez, correr `11`/`12` SQL (§3.3).
9. [ ] **Verificar dev** (§10).
10. [ ] Repetir 2/4/8 para **prod** (Supabase prod, env vars de `findyapp`).
11. [ ] `merge dev → main` → se deploya producción.
12. [ ] **Verificar prod** (§10).

---

## 10. ✅ Checklist de verificación (por ambiente)

- [ ] `GET /health` del backend responde `{"status":"ok"}`.
- [ ] `GET /api/bootstrap` sin token → 401.
- [ ] Login de admin funciona; ves el menú **Dashboard**.
- [ ] Escanear/buscar un SKU trae stock por sucursal.
- [ ] El depósito **Central (180)** aparece último en la tabla y **no** en el selector.
- [ ] Matriz de talles y sugerencias funcionan.
- [ ] Un link público (`/laisla-arocena`) carga con cantidades enmascaradas.
- [ ] CSP sin errores en la consola del navegador.
- [ ] RLS: anon key no lee `clients` (§7).

---

## 11. 🟢 Limpieza post-migración (cuando esté estable)

- [ ] Bajar el proyecto/infra viejo (Cloud Run viejo, etc.) cuando lleves días estable.
- [ ] Confirmar y, si corresponde, **rotar** el `DB_PASSWORD` viejo
      (`Santa3474mil500`) — ver pentest Task 1 en `docs/security-pentest-2026-06.md`.
- [ ] Decidir las tareas 🟡 de `docs/TAREAS.md` (checkRevoked, rate limit auth, alcance público).

---

## Apéndice A — Secretos (resumen)

| Nombre del secreto | Para qué | Dónde se usa |
|---|---|---|
| `la-isla-quanam-user` | usuario del POS Quanam | integración `stock` |
| `la-isla-quanam-password` | password del POS Quanam | integración `stock` |
| `la-isla-supabase-anon-key` | anon key del Supabase (catálogo) | integraciones `catalog`/`search` |
| `db-password` | password de la DB de Supabase | `DB_PASSWORD` del pool `pg` |
| `firebase-service-account-json` | (opcional) credencial Admin SDK | solo si no usás ADC |

## Apéndice B — Env vars de Cloud Run (resumen)

`NODE_ENV`, `LOG_LEVEL`, `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`,
`DB_PASSWORD`, `DB_SSL`, `DB_POOL_MAX`, `FIREBASE_PROJECT_ID`, `GCP_PROJECT_ID`,
`USE_SECRET_MANAGER`, `CORS_ALLOWED_ORIGINS`, (opcional) `PUBLIC_RATE_LIMIT_WINDOW_MS`,
`PUBLIC_RATE_LIMIT_MAX`, `TENANT_CACHE_TTL_MS`. Detalle: [`docs/env-vars.md`](./docs/env-vars.md).
