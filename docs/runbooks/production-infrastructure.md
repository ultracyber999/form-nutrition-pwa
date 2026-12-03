# NIVNE connected operations

Use synthetic records and disposable accounts for staging and recovery exercises. This runbook accompanies the RC2 infrastructure change. All operations below involving a hosting project, an identity provider, live APIs or real backups require separate authorization.

## Build and verify locally

Use Node 24 and the workspace-pinned pnpm from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm run ci
node scripts/package-infrastructure-artifact.mjs static-local
node scripts/package-infrastructure-artifact.mjs connected
node scripts/validate-deployment-config.mjs
pnpm audit --prod
pnpm audit
```

Pre-load the PostgreSQL image pinned by the exercise from an approved registry. Then run:

```sh
bash supabase/tests/exercise.sh
```

The exercise uses a PostgreSQL container with networking disabled and disposable auth-claim fixtures. It checks RC1 data and receipt compatibility, anonymous and non-owner access, conflicting writes, durable quotas, erasure after recent authentication, and restoration into a second database. It compares table counts and row digests for entities, conflicts, receipts, quotas and enrollment, plus the sequence's last value. It deletes the container and test dump on exit. The Auth fixtures exercise database policies and claims, while the mocked API suite covers the proxy. Hosted token issuance, mail delivery, deployment routing and cloud backup recovery require separate verification.

The complete dependency audit is a release gate. The RC2 audit found 24 advisories in the full workspace (4 critical, 5 high, 14 moderate, 1 low). The production dependency audit returned zero. Remediate or formally triage the full audit before connected promotion. Serve web assets from the packaged output and keep development and test servers private.

## Artifact selection

- **Static-local** uses only the contents of `.tmp/static-local-site`. Host it on an isolated origin with no API handler or upstream routes. Serve unknown application paths from the SPA shell and return 404 for `/api/*`. Use the same CSP, browser and cache headers as the connected manifest. Browser data and user-initiated exports remain local to that origin.
- **Connected** uses the repository-root Vercel manifest. It packages the static shell in `.tmp/connected-site` and the hosting platform builds the `api/` functions separately. The manifest reserves API routes, keeps same-origin CSP and prevents API response caching. A protected host, separate database, and explicit enrollment are required to enable connected features.
- Keep each `.tmp/*-integrity.json` alongside internal release records. Neither web output contains function sources, test helpers or source maps. If comparing hosts, use separate browser profiles or install origins to keep IndexedDB and service workers isolated.

## Credential-dependent gate — environment and migration

1. Allocate independent, protected staging and production projects and HTTPS origins. Stage and production must have separate Auth users, public keys, DB backups and storage project boundaries. Scope Vercel preview to staging and Vercel production to production. Turn off public signup at the identity provider, set the exact permitted site/callback to the origin root, and enforce protected access on all aliases and Auth rate controls. Permit requests only from the canonical origin. Keep outbound credentials and runtime values in the host secret manager.
2. Keep the API disabled during upgrades. Take a verified backup, inspect current owners and schema history, and apply migrations through `202611270002` in a transaction to the selected project. The migration leaves existing business rows in place. Audit any legacy rows belonging to accounts other than the selected owner before moving a restored copy across environments. This application has no cloud object bucket. Inspect the isolated project for old buckets or object grants before enabling the boundary.
3. Using the restricted operator DB role, insert the pre-existing Auth user's immutable ID and environment into `public.nivne_owner_enrollment`. It accepts one row. Leave `disabled_at` null for the initial enrollment. Treat changing the owner ID as a recovery operation, with the service disabled and the plan reviewed.
4. Set `NIVNE_API_ENV` to `staging` or `production`, `NIVNE_APP_ORIGIN` to the exact canonical HTTPS origin without a trailing slash, and `NIVNE_OWNER_USER_ID` and `NIVNE_OWNER_EMAIL` to the enrolled Auth account. Set `SUPABASE_URL` to the HTTPS origin of that environment's project and `SUPABASE_ANON_KEY` to its publishable key or legacy `anon` JWT. Use no service role in the API process. Keep the optional `NIVNE_ENABLE_MINIMAX`, `NIVNE_ENABLE_MINIMAX_VISION`, `NIVNE_ENABLE_USDA_FDC` and `NIVNE_ENABLE_OPEN_FOOD_FACTS` unset. Each feature needs its own authorization and provider, privacy and entitlement checks before enablement.
5. In protected staging, verify the manifest routing and headers with a synthetic account. `GET /api/health` reports process liveness without Auth or database traffic. `GET /api/health?probe=ready` requires an owner bearer and checks Auth plus matching database enrollment. Verify rejection of a second account, anonymous access, a mismatched environment and all alternate origins. Check `/api/unknown` receives a 404, `/api/*` is never cached, `/sw.js` is revalidated, and the static-local artifact provides no connected endpoints.

## Credential-dependent gate — sessions and isolation

- First login accepts the enrolled address, requests OTP for an existing account and sends the browser to the canonical origin root. The API returns a generic accepted response and logs only a fixed event if delivery fails. The identity provider and host are responsible for pre-authentication throttling. Verify a wrong account receives no mail and verify sign-in through the configured Auth email templates.
- Confirm access-token expiration and refresh-token rotation, including two tabs attempting refresh, interruption during refresh, a changed owner enrollment, and a replayed old refresh token. The API returns only validated owner sessions. Keep the access-token TTL short and configure the provider's refresh reuse window. An unexpired JWT may remain usable until its expiry after Auth global sign-out. Disable enrollment immediately for cloud containment, then revoke remote sessions via the operator path. During delivery or rotation failure, preserve local records and outbox, sign out locally and send a fresh magic link from the canonical origin. If a device changes ownership, use a clean browser profile or explicitly export then clear local data first. The existing browser client stores its Cloud Auth session in browser storage. Treat browser or same-origin script compromise as access-token exposure.
- Verify same-origin isolation with two browser profiles. Test a newly signed-in non-owner directly against Auth, PostgREST and app endpoints. Review restrictive DB grants, provider signup controls, redirection, host protection, and absence of any app buckets or object writes.

## Sync and diagnostics

- The push RPC serializes mutations through the database transaction and checks exact base versions. Successful and no-op mutations create durable receipts. Idempotent retries keep the original applied version. Existing RC1 receipts lacked request digests, so the first matching retry supplies the digest. A conflicted operation can be rebased explicitly against the remote version. Tombstones retain monotonic sequence values, and owner pulls page in sequence order. Test an offline edit, second-device conflict, explicit rebase, deletion, interrupted pull, and retry without discarding a pending outbox. Staging acceptance should exercise the hosting platform's response-size limits with large and representative sync datasets.
- Quotas reset at UTC midnight. Daily limits are 100 MiniMax, 200 USDA, 300 Open Food Facts, 2,000 sync-pull API calls and 4,000 sync-push RPC calls. An exhausted quota stops the downstream call. Pull quota governs API requests, and the enrolled owner retains RLS-based database reads. Configure host-level request ceilings and Auth's own mail/refresh limits for abuse before authentication. Restrict operator quota cleanup to historical rows according to approved retention.
- Monitor fixed API events `auth_unavailable`, `readiness_unavailable`, `quota_unavailable`, `sync_unavailable`, `account_unavailable` and `login_delivery_failed` and aggregate 429/5xx by route. Pair liveness with an approved synthetic readiness check. Review host, Auth and DB platform log settings independently. Exclude request bodies, authorization, cookies, URL query strings, email, entity identifiers and upstream error bodies from retained telemetry. Application diagnostics contain component and event only.

## Credential-dependent gate — backups, recovery and rollback

1. Export the owner's portable browser backup separately from the cloud database. Obtain an encrypted provider backup or an approved database archive covering schema, Auth identity mapping, enrollment, entities, tombstones, conflicts, receipts, quotas and sequences. Back up provider Auth settings, host bindings and secrets through their approved facilities. Determine retention, expected data loss and recovery time with the owner. Protect access to backup dumps, data digests and recovery keys.
2. Compute a SHA-256 digest of each encrypted backup and record its timestamp, application revision and database migration version in a separately protected manifest. Verify the digest before restoring. Restore into an isolated, access-restricted project with outbound email and live providers disabled. Compare table counts and row digests, verify that the sequence is at or above the maximum entity cursor, and run synthetic owner/cross-owner checks. Record elapsed restore time and backup age. Destroy the exercise copy per retention policy.
3. For a web regression, remove traffic from the connected deployment and verify a known-good artifact. Do not pair the RC1 proxy with the RC2 database: the quota protocol and auth boundary changed. Prefer rolling forward or serving the static-local artifact while keeping connected access disabled.
4. For a database disaster, freeze connected writes and preserve an independent copy of the incident database. Rehearse recovery in isolation before any restore cutover. A point-in-time restoration can leave clients ahead of the restored cursor. Export each device's pending work and its portable backup before clearing and re-binding sync state from a clean profile. Diff data against the restored baseline and reconcile outbox changes manually before enabling ongoing sync. Keep the restored sequence at or above its restored maximum, and record devices requiring recovery. Resume writes only after authorization, receipts, tombstones and the current enrollment have been verified. Use the existing local restore flow for browser-only data recovery.

## Credential-dependent gate — export and erasure

- The operator or owner can call `GET /api/account` on the canonical origin with a verified owner bearer. Store the no-cache JSON attachment in the approved encrypted destination. It contains the cloud sync snapshot and conflict history. It has a roughly 3 MB database-side size limit. Use the controlled DB export path for larger accounts. The application Settings portable backup handles local data and has its own import format.
- For approved cloud erasure, stop sync on every device, confirm recovery intent and complete a fresh sign-in. Call `DELETE /api/account` with `{"confirmation":"DELETE_CLOUD_DATA"}` and the owner's bearer. The database requires a recent authentication method claim and atomically deletes cloud entities, receipts, conflict history and quotas while disabling enrollment. Confirm the owner readiness probe now fails and stale clients cannot write. The endpoint has no browser UI. Do not paste tokens into shell history, logs or tickets.
- Complete the scope of the request with the owner: revoke and, when applicable, delete the Auth identity using the provider's operator process. Clear each browser's local data using Settings if authorized. Confirm object storage absence, identify copies of exports, and apply the backup retention and deletion policy. Restores from snapshots taken before erasure must repeat the erasure before any connection is allowed.
- Verify actual hosted Auth method timestamp claims for fresh and refreshed sessions before enabling operational erasure. Verify that disabling enrollment still allows the owner to revoke remote sessions.
