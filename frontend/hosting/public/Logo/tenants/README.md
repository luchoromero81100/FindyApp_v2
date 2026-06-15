# Tenant logos

Drop one PNG (or SVG) per tenant per theme variant in this folder.

## File naming

```
<tenant-slug>-dark.png    # required — used by default and dark theme
<tenant-slug>-light.png   # optional — used when the user enables light theme
```

The `tenant-slug` matches the `slug` column in the `clients` table (e.g.
`la-isla`, `nike`, `topshop`).

## Recommended specs

- **Format**: PNG with transparent background, or SVG.
- **Dark variant**: light/white-tinted artwork that reads on `#141218`.
- **Light variant**: dark-tinted artwork that reads on `#FEF7FF`.
- **Aspect ratio**: roughly 4:1 to 6:1 (landscape wordmark) works best.
  Square logos render fine too, the CSS uses `object-fit: contain`.
- **Resolution**: 2× the rendered size for crisp Retina output.
  - Home / login: rendered at 48px tall → export ≥ 96px tall.
  - Scanner header: rendered at 20px tall → export ≥ 40px tall.

## Wiring it up

After dropping the files, point the tenant row at them:

```sql
UPDATE clients
   SET logo_url       = '/Logo/tenants/<slug>-dark.png',
       logo_url_light = '/Logo/tenants/<slug>-light.png',
       updated_at     = NOW()
 WHERE slug = '<slug>';
```

For new tenants, prefer adding a seed file under `database/seed-<slug>.sql`
mirroring the pattern used in `seed-la-isla.sql`.

## Why two files instead of CSS filters?

`filter: invert(1)` works only for monochrome marks, breaks for branded
colours, and is fragile across browsers. Shipping both variants is
explicit, version-controlled, and respects the tenant's brand exactly.
