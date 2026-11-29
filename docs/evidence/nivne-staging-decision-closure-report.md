# NIVNE staging-decision targeted closure report

Baseline: `0ed2529a1854210ecc34b609337806f618c1f2df`  
Build fingerprint: `form-shell-build-e2ca96c19d5a`

## Scope boundary

Feature development remained frozen. Changes were limited to C01 synchronization correctness, C02 catalog identity/version durability, C03 auth lifecycle, the B06 default-deny vision gate, deployment-disabled configuration and executable service-worker validation. No external provider, production project, private record or secret was used.

## C01 — synchronization version/content ledger and exact conflict selection

Implemented:

- Acknowledgement revisions are separated from validated remote-content revisions.
- Acknowledgements cannot lower a newer acknowledged server revision.
- Same-version content comparison uses canonical key-order-independent serialization.
- A same-version first observation is applied and recorded rather than skipped.
- Accepted rows update version/content ledger atomically per row rather than deferred after the loop.
- Conflicts receive immutable version/sequence identities; multiple versions require exact selection.
- Selecting a superseded older conflict requires reconfirmation and fails closed.
- Only the exact selected conflict is marked resolved.
- UI passes the displayed exact remote version.

Executable regressions include pulled-v5 → local edit → baseVersion 5, acknowledgement-v6 → pull-v6 without stale-content conflict, repeated same-version pull idempotence, and v5/v6 exact conflict selection. Repository suite: 45 passed / 2 benchmark-mode skipped.

Remaining honest limitation: concurrent resolution/push and interrupted-pull adversarial coverage are not fully closed; cloud sync remains disabled pending live RLS verification.

## C02 — immutable catalog versions and active search

Implemented:

- Immutable content digest includes semantic name, brand, aliases, preparation, basis, serving size, nutrients, provenance/license and source version, excluding transient import timestamp.
- Stable provider/external-ID food identity is separate from immutable row version identity.
- Same immutable ID with different semantic content is rejected transactionally instead of overwritten.
- Exact semantic reactivation is idempotent.
- Active-version mapping is stored per provider/foodId.
- `listFoods`/`searchFoods` expose only active mapped catalog versions while old immutable rows remain physically resolvable.
- Rollback restores prior active mapping and preserves referenced immutable rows.

Regression: separate v1/v2 same-external-ID product keeps distinct row IDs and same foodId, exposes only v2 before rollback, preserves v1 referenced by diary, restores v1 active mapping after rollback, and preserves v2 after it becomes referenced. Independent transform probe: distinct version IDs true, same food ID true.

Remaining honest limitation: recipe/template reference durability and production-catalog migration are not fully proven; no licensed production data was activated.

## C03 — asynchronous auth lifecycle

Implemented:

- All asynchronous session writes are generation/token/account guarded.
- Initial user lookup cannot recreate a session after sign-out.
- Refresh is single-flight keyed to session identity and refuses superseded writes.
- Sign-out clears local token before remote revocation and reports revocation failure honestly.

Executable regression: two auth-client tests pass, including late initial lookup after signout and logout network failure with successful local clear. Web suite total is 29 passed.

## B06 — explicit default-deny vision gate

Implemented:

- `NIVNE_ENABLE_MINIMAX_VISION` must equal `true` before any vision credentials/auth/quota/model work.
- Default is deny. Direct configured-key vision requests return 503 `vision_capability_disabled`.
- `/api/auth-config` exposes only sanitized `visionEnabled` state.
- Live/Fuel image controls are disabled with an honest server-policy explanation when vision is disabled.
- Local barcode scanning remains distinct and is not an external image provider path.

Evidence: mocked API boundary suite expanded to 33/33 PASS, including direct configured-key vision denial. Full decoded-pixel validation remains absent, so vision stays disabled.

## Staging configuration

Deployment-ready synthetic-only policy is documented in `docs/deployment/staging-synthetic-only.md`. Required staging environment has provider/cloud credentials empty and `NIVNE_ENABLE_MINIMAX_VISION=false`. No deployment was created because no approved protected isolated project/origin or platform access credential exists.

## Fresh service-worker production-build evidence

`validate-sw.mjs` uses the production build with service workers enabled. Chromium and WebKit evidence covers:

- service-worker control
- synthetic 180g cooked chicken fact: 297 kcal / 55.8g protein
- warm restart persistence
- offline cold navigation through service-worker shell
- offline IndexedDB persistence across reload
- backup → clear → restore round trip
- service-worker upgrade preserving local data
- service-worker rollback preserving local data
- camera=(self), connect-src 'self'
- static staging cloud/provider route denial

Result: Chromium 11/11 PASS; WebKit 11/11 PASS.

## Full CI

`pnpm run ci` passed with exit 0. Raw log: `docs/evidence/full-ci-staging-decision.log`.

## Matrix status

70 rows: 44 PASS / 19 PARTIAL / 7 BLOCKED. Matrix counts are not production readiness. Local-only synthetic product validation is separated from credential-dependent cloud acceptance.
