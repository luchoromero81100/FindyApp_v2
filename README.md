# Findy V2

**App web mobile-first para consulta de stock en tienda — multi-tenant (SaaS).**

V2 = misma app que Findy, preparada para re-desplegarse en infraestructura propia
(Cloud Run, Supabase, Firebase y repo de GitHub nuevos) con ambientes **dev** y
**main** separados. Tenant actual: **La Isla**.

> 📖 La documentación vive en [`docs/`](./docs/). Empezá por
> [`docs/OBJETIVOS.md`](./docs/OBJETIVOS.md) y
> [`docs/ARQUITECTURA.md`](./docs/ARQUITECTURA.md).
> Para **desplegar**, seguí [`todosLucho.md`](./todosLucho.md) paso a paso.

---

## Infraestructura (resumen)

- **Frontend:** HTML/CSS/JS vanilla servido por **Firebase Hosting**. Carpeta
  canónica: `frontend/hosting/public/`.
- **Backend:** Express 4 (Node 20+) en **Cloud Run**.
- **DB:** **Supabase** (PostgreSQL) vía driver `pg`. El catálogo de productos se
  lee con `@supabase/supabase-js` (anon key).
- **Auth:** Firebase Authentication (el backend valida el Bearer ID token con el Admin SDK).
- **Secrets:** Google Secret Manager.

---

## Estructura

```
FindyAppV2/
├── backend/                  # Express API (Cloud Run)
├── frontend/hosting/public/  # UI (Firebase Hosting)
├── database/
│   └── sql/                  # ← SQL canónico, correr en orden (ver README ahí)
├── docs/
│   ├── OBJETIVOS.md          # qué y por qué
│   ├── ARQUITECTURA.md       # cómo está hecho y cómo fluye (incl. depósito 180)
│   ├── TAREAS.md             # backlog técnico (código + DB)
│   ├── env-vars.md           # variables de entorno
│   ├── security-credentials.md
│   └── security-pentest-2026-06.md
├── todosLucho.md             # ← runbook operativo de despliegue (lo que hace Lucho)
├── cloudbuild.yaml           # Cloud Build (main → findyapp)
├── cloudbuild-dev.yaml       # Cloud Build (dev → findyapp-dev)
└── firebase.json / .firebaserc
```

---

## Base de datos

SQL canónico en [`database/sql/`](./database/sql/), idempotente, **en orden**:

| Orden | Archivo | Rol |
|---|---|---|
| 01 | `01-extensions.sql` | Extensiones |
| 02 | `02-schema.sql` | Esquema completo |
| 03 | `03-rls-lockdown.sql` | Cierra PostgREST sobre tablas internas |
| 04 | `04-retention.sql` | (Opcional) retención de `usage_events` |
| 10 | `10-seed-laisla.sql` | Seed del tenant La Isla (editar antes) |
| 11 | `11-link-users.sql` | Vincula admin + vendedores |
| 12 | `12-seller-default-stores.sql` | Default store por vendedor |

Ver [`database/sql/README.md`](./database/sql/README.md) (incluye el tema de la
tabla de **catálogo**, que se migra aparte).

---

## Setup local rápido

```bash
cd backend
npm install
cp .env.example .env   # editar con tus valores (ver docs/env-vars.md)
npm run dev            # http://localhost:8080
npm test               # suite de tests
```

---

## Deploy

- **Backend:** Cloud Build (push a `dev` → `findyapp-dev`; push a `main` → `findyapp`).
- **Frontend:** Firebase Hosting vía GitHub Actions (`.github/workflows/`).

Pasos completos en [`todosLucho.md`](./todosLucho.md).

---

## Seguridad

Pen test en [`docs/security-pentest-2026-06.md`](./docs/security-pentest-2026-06.md).
Los archivos de service account (claves Firebase Admin) y `.env` **nunca** se
commitean — ver [`docs/security-credentials.md`](./docs/security-credentials.md).
