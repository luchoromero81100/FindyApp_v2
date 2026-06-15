# Objetivos — Findy V2

## Qué es Findy

App web mobile-first para **consulta de stock en tienda**, multi-tenant (SaaS).
Un vendedor escanea/busca un producto y ve en qué sucursales hay stock y en qué
talles. Además expone **links públicos** (sin login) para que un cliente final
consulte disponibilidad desde un QR en la vidriera.

Tenant actual: **La Isla** (surfshop, Uruguay).

## Objetivo de esta versión (V2)

Re-desplegar Findy **en cuentas propias de Luciano**, dejando atrás la infra
heredada:

1. **Cloud Run → cuenta personal** (nuevo proyecto GCP).
2. **Supabase → cuenta personal** (nuevo proyecto: DB de Findy + catálogo).
3. **Firebase → proyecto propio** (Hosting + Auth).
4. **Repo de GitHub nuevo y separado**, con dos ambientes:
   - `dev` → canal de preview + backend `findyapp-dev`.
   - `main` → producción (Hosting live + backend `findyapp`).
5. **DB prolija desde cero**: scripts SQL ordenados e idempotentes, con los
   permisos corregidos y el depósito Central bien modelado.

## Criterios de éxito

- [ ] La app corre 100% en infra propia (sin dependencias del proyecto viejo).
- [ ] Ambiente `dev` y `main` separados, cada uno con su backend y su DB/datos.
- [ ] Login de vendedores y admin funciona; el admin ve el dashboard.
- [ ] Links públicos (`/laisla-arocena`, etc.) funcionan con cantidades enmascaradas.
- [ ] Escáner, búsqueda, matriz de talles y sugerencias funcionan.
- [ ] RLS verificado: la anon key no puede leer tablas internas.
- [ ] Sin credenciales reales en el repo.

## No-objetivos (por ahora)

- Migrar el histórico de `usage_events` (se arranca de cero; el dashboard
  funciona igual, sin datos previos).
- Onboarding de tenants nuevos además de La Isla.
- Refactors de producto (esto es una mudanza de infra + limpieza de DB).

## Documentos relacionados

- [`ARQUITECTURA.md`](./ARQUITECTURA.md) — cómo está hecho y cómo fluye.
- [`TAREAS.md`](./TAREAS.md) — backlog de tareas (código + DB).
- [`../todosLucho.md`](../todosLucho.md) — runbook operativo (lo que hace Lucho).
- [`../database/sql/README.md`](../database/sql/README.md) — orden de los SQL.
- [`security-pentest-2026-06.md`](./security-pentest-2026-06.md) — hallazgos de seguridad.
