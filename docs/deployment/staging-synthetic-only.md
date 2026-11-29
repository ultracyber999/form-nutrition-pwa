# Synthetic-only protected staging configuration

Deployment-ready policy configuration for an isolated preview. This file is not a deployment and contains no secrets.

## Required isolation

- Separate staging project/origin only; never modify production project, aliases, domains or existing personal-data origin.
- Platform access protection must be enabled before exposure. No bypass token may be committed or shared.
- Synthetic fixtures only. No private imports, backups or real personal records.
- Owner must approve exact commit SHA, fingerprint and target project outside chat before deployment.

## Environment policy

Required staging environment:

```text
NIVNE_ENABLE_MINIMAX_VISION=false
MINIMAX_API_KEY=
MINIMAX_API_BASE_URL=
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
USDA_FDC_API_KEY=
```

Intentionally absent/empty values make cloud authentication, synchronization, paid provider calls, USDA lookup and vision fail closed. Local-first nutrition/training, backup/restore, barcode camera capture/manual barcode entry and deterministic local parsing remain available. Barcode lookup to external services remains unavailable until separately approved.

## Required headers

The deployment must preserve `connect-src 'self'`, no wildcard external connect source, `camera=(self)`, no-cache service worker, no-store API responses and frame denial. Static previews must return explicit API-unavailable responses rather than falling through to `index.html` for `/api/*`.

## Fresh local production-build smoke evidence

`scripts/validate-sw.mjs` verifies service-worker-controlled warm/offline navigation, IndexedDB persistence, synthetic 180g cooked chicken (297 kcal/55.8g protein), backup/clear/restore, security headers, and denied static cloud/provider routes. Chromium and WebKit evidence is stored in `docs/evidence/sw-validation-*.json`.

## Explicitly not approved

- cloud sync or live Supabase
- MiniMax text or vision provider calls
- USDA/Open Food Facts live upstream calls
- personal data upload/import
- production promotion
- physical iPhone/VoiceOver acceptance claims
