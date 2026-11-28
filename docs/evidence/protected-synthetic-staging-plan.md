# Protected Synthetic-Only Staging Deployment Plan

This is a proposal for independent approval only. No deployment has been performed.

## Purpose

Create a protected staging environment for independent review of the exact remediated implementation, using only synthetic data and with real personal-data synchronization disabled by policy.

## Preconditions before any deploy

1. Owner/independent reviewer explicitly approves the exact commit SHA and fingerprint.
2. A separate staging project is used; production project/env vars/domains are not modified.
3. Access protection is enabled at the platform level (for example Vercel Deployment Protection/SSO or password protection). No bypass token or unprotected preview link is committed or shared publicly.
4. The repository remains private. No personal records are imported.
5. Paid services are not enabled without explicit approval.

## Synthetic-only controls

- Seed only synthetic fixtures.
- No backup import from the owner's personal data.
- No production Supabase project or production MiniMax key.
- Auth may use a dedicated disposable staging Supabase project only after approval.
- MiniMax may be omitted initially; mock/offline mode remains available. If live provider smoke is later approved, use a dedicated staging key with low quota.
- Staging database must be empty or synthetic-only and independently disposable.
- Telemetry/logging must not record prompts, image payloads, nutrition/training content, access tokens or personal records.

## Proposed staged checks after deployment

1. Verify exact commit SHA and `form-shell-build-*` fingerprint.
2. Verify headers: CSP `connect-src 'self'`, `camera=(self)`, no wildcard connect-src, no cache for service worker.
3. Verify access protection blocks unauthenticated access.
4. Run smoke tests against synthetic data only.
5. Verify local-only mode works without signing in.
6. If staging Supabase is approved, apply migrations in staging and run auth/RLS/sync smoke with disposable synthetic users only.
7. If staging MiniMax is approved, run bounded text/vision capability smoke with synthetic images/text only.
8. Record raw results and screenshots tied to the deployed commit/fingerprint.
9. Do not promote production automatically.

## Explicit non-goals

- No production promotion.
- No real personal-data synchronization or upload.
- No public unprotected deployment.
- No credential disclosure in chat/source/logs.
- No change to any existing stable origin.

## Approval decision required

Deployment is blocked until the owner approves: target platform/project, access-protection mechanism, whether a disposable staging Supabase project may be created, and whether a low-quota staging MiniMax key may be configured.
