# NIVNE Local Beta — protected synthetic-only staging configuration

## Frozen scope

Feature development is frozen. This configuration packages the production static application only. It does not deploy anything, modify the production origin, enable cloud synchronization, upload personal records or activate external providers.

## Static artifact

- Artifact: `.tmp/nivne-local-beta-static.tar.gz`
- Artifact SHA-256: `454b9e08c43c739df28d275f477819b2ba0fbb792d2324b792478733c825ab70`
- Build fingerprint embedded in `sw.js`: `form-shell-build-b738ffedb9b3`
- Contents: static `index.html`, hashed assets, icons, manifest and service worker only.
- Excluded: `/api/*` serverless endpoints, `test-utils.js`, browser-test bundles, source maps, secrets and personal records.
- Service-worker exclusion verified: `test-utils.js` is neither present nor cached.

## Required isolation controls

Deploy only to a new, owner-approved, isolated staging project/origin. Do not reuse the production Vercel project, production domain, production Supabase project, production storage bucket or any real provider account.

Required protection before sharing the URL:

1. Vercel Deployment Protection or equivalent SSO/password protection enabled for every deployment alias.
2. No public indexing: `x-robots-tag: noindex, nofollow` should be configured at the hosting layer when available.
3. No production DNS record or production rewrites.
4. No automatic promotion to production.
5. Access limited to the owner and named independent reviewers.

## Environment configuration

The static artifact must be deployed without serverless functions. If the hosting platform requires environment variables, use exactly these empty/disabled values:

```text
NIVNE_ENABLE_MINIMAX_VISION=false
NIVNE_ENABLE_OPEN_FOOD_FACTS=false
MINIMAX_API_KEY=
MINIMAX_API_BASE_URL=
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_OWNER_USER_ID=
USDA_FDC_API_KEY=
```

Do not provide real provider keys. Open Food Facts is explicitly disabled even though that endpoint does not require a provider key. The serverless implementation now fails closed with `external_food_lookup_disabled` unless `NIVNE_ENABLE_OPEN_FOOD_FACTS=true`; for this Local Beta that variable must remain false/absent and the static artifact must omit the endpoint entirely.

## Required security behavior

The static host must preserve the validated headers:

```text
content-security-policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
permissions-policy: camera=(self), microphone=(), geolocation=(), payment=(), usb=()
```

`connect-src 'self'` prevents browser-origin cloud/provider calls. The executable server-side default-deny vision gate remains in source; vision is disabled in this beta.

## Deployment commands

After the owner approves the exact isolated target:

```bash
mkdir /tmp/nivne-local-beta-review
tar -xzf .tmp/nivne-local-beta-static.tar.gz -C /tmp/nivne-local-beta-review
sha256sum .tmp/nivne-local-beta-static.tar.gz
# verify: 454b9e08c43c739df28d275f477819b2ba0fbb792d2324b792478733c825ab70
# deploy /tmp/nivne-local-beta-review as a static-only artifact to the approved protected target
```

Do not run `vercel --prod`. Do not attach production environment variables. Do not import real backups or personal records.

## Owner acceptance checklist

Owner/reviewer must verify on the protected staging URL:

1. URL is access-protected and not publicly indexed or publicly reachable.
2. Fresh first visit reaches onboarding; no real personal data is present.
3. Create a synthetic profile, synthetic goal and synthetic nutrition plan only.
4. Add a synthetic food entry; close the browser tab; reopen and confirm it remains.
5. Disable network access in browser devtools; navigate directly to Today, Nutrition, Training, Live, Progress and Settings; confirm the shell and existing synthetic nutrition state render offline.
6. Re-enable network; export a backup; clear local data in Settings; confirm empty state; import backup; confirm restoration.
7. Confirm barcode/provider lookup is unavailable/disabled rather than silently calling Open Food Facts.
8. Confirm AI/vision controls explain that the capability is disabled; no provider request appears in devtools.
9. Confirm no `/api/*` endpoint exists on the static staging origin.
10. Confirm service-worker upgrade and rollback using the separately supplied distinct-build evidence; do not mutate cache names manually.
11. Confirm security headers in devtools match the required policy above.
12. Confirm no cloud synchronization consent is enabled and no real records are uploaded.
13. Record device/browser/version, exact build fingerprint and pass/fail notes before approving any later cloud-enabled phase.

## Evidence boundary

Chromium and WebKit validation used two distinct local production builds (`form-shell-build-e2ca96c19d5a` and `form-shell-build-b738ffedb9b3`) and synthetic data only. They do not constitute physical-device acceptance or live-provider verification.
