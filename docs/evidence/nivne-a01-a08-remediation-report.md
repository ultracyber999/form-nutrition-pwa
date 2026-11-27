# NIVNE A01–A08 remediation evidence — interim engineering checkpoint

Baseline: `7560a1dc8cffe14c93930389588d9e572438fa04`. This report does **not** claim production readiness, live-provider verification, Supabase verification, or physical-device acceptance.

## Executable evidence in this checkpoint

- `scripts/validate-api.mjs`: 17/17 mocked server-boundary checks PASS, including absent/expired/cross-owner authentication before any provider call, exact `MiniMax-M3.1-Flash` entitlement, malformed provider output rejection, image magic-byte validation, and USDA authorization.
- `scripts/validate-live.mjs` (Chromium): 23/23 production-browser checks PASS, including explicit set-target correction, out-of-range RIR rejection, contradictory failure/RIR parser rejection, drop segments, unknown repetitions, concurrent idempotency, offline parser/query, templates, barcode consent and nutrition-label candidate confirmation.
- Domain regression tests cover strict parser corrections, finite progression inputs, independent recovery evidence, date-level sleep aggregation and monotonic sync coalescing/compare-and-swap semantics.
- Full CI output is stored at `docs/evidence/nivne-a01-a08-ci.log`: exit 0; 117 domain + 23 data + 18 web + 4 contracts + 3 design + 3 test-data tests PASS; production build fingerprint `form-shell-build-02ffb2ff8302`.

## Per-finding status

| Finding | Implemented correction | Evidence | Honest status |
|---|---|---|---|
| A01 auth/paid endpoints | Server endpoints now fail closed without configured Supabase auth, require verified bearer owner, check Origin host, validate request objects, bound payloads/responses, keep secrets server-side; client magic-link/session scaffolding added without fake login. USDA/search and MiniMax require owner auth. | Mocked API boundary tests 17/17; typecheck/lint. | **PARTIAL** — durable distributed per-owner quota and live Supabase token verification remain unverified. |
| A02 provider contract | Exact model-ID entitlement check; text mode constrained to `{normalizedText, uncertainty}` and fed back into deterministic local parser only; vision task-specific schema shape validated; bounded context includes only active exercise/revision; provider output cannot write directly. | Mocked malformed/exact-model tests; browser parser fallback retains offline behavior. | **PARTIAL** — live entitlement/capability smoke is credential-blocked. |
| A03 local mutation ordering | Outbox now assigns a monotonic local sequence inside the same IndexedDB transaction scope; planner coalesces by sequence and exact compare-and-swap; canonical workouts are outboxed with base revisions. | Domain sync regression tests; typecheck. | **PARTIAL** — remote apply/retry integration and cross-tab race evidence incomplete. |
| A04 server authority | SQL draft tightened: identity change sequence, server versions/timestamps, idempotency receipts, allowlisted entity/schema versions, CAS update, conflict dedup, revoked direct write privileges. | Static source and sync proxy typecheck. | **FAIL/BLOCKED** — no PostgreSQL/Supabase execution environment or credentials; RLS must not be represented as verified. |
| A05 pull application | Pull cursor changed to numeric monotonic `change_sequence` with ordered bounded page. | API static/typecheck evidence. | **FAIL** — transactionally applying pulled records into all local stores/checkpoint-after-commit is not yet implemented. |
| A06 corrections/parser | Explicit `תיקון סט N` targets stable ordinals; out-of-range RIR and RIR+failure contradictions reject without mutation; explicit adjacent English units supported. | 23/23 browser validation, parser regressions. | **PASS at implemented scope** — broader ambiguity clarification UX remains incomplete. |
| A07 progression/recovery | Invalid dates/nonfinite inputs/config rejected; distinct-date evidence required; RIR no longer substitutes for recovery; unknown phase conservative; duplicate same-day evidence conflict; sleep analysis date-aggregates observations, enforces independent observations/group counts and discloses sample sizes. | Progression/training-intelligence tests. | **PASS at implemented scope** — remains advisory only. |
| A08 image/label safety | Raw-image fallback removed; decode/re-encode required; EXIF not preserved through canvas path; server validates JPEG/PNG/WebP magic bytes and response size; unsupported/undecodable input fails closed. Label parser rejects ambiguous/multiple columns and unknown basis, scales per-serving explicitly, converts kJ only when explicit, preserves nulls; candidate fields editable before save. | Browser label flow, API magic-byte tests. | **PARTIAL** — malicious-file corpus/pixel-dimension fuzzing and live provider verification absent. |

## Additional implementation beyond baseline

- Owner cloud sign-in scaffolding is now real client code (`api/auth-config.ts`, `apps/web/src/lib/auth-client.ts`, Settings card), not a fake login. It uses Supabase magic-link redirect/session refresh semantics when server auth configuration exists and leaves local mode fully functional otherwise.
- Canonical workout mutations now enqueue sync operations; outbox records carry monotonic local sequences.
- Provider calls use authorization headers when a session exists.

## Remaining P0/P1 blockers

1. Execute the SQL migration against real PostgreSQL/Supabase with authenticated role tests, forged-owner tests, concurrent writes, retry/idempotency and rollback tests. **Credential/environment blocked.**
2. Implement and test pull application into every local entity table transactionally, cursor checkpoint after commit, tombstones, >500 same-sequence pagination, account-switch isolation and conflict-resolution UX.
3. Replace in-memory API quota with durable per-owner storage and run adversarial unauthenticated/expired/cross-user tests against a deployed server.
4. Verify live MiniMax entitlement/text/vision and live USDA/Open Food Facts only with approved credentials; all current provider evidence is mocked.
5. Meal-image multi-item drafts/conversational corrections, USDA bilingual search integration, licensed Israeli catalog ETL, barcode scanner camera UX, full sync UI and premium UX hardening remain incomplete.
6. Physical iPhone, VoiceOver, owner private import and real gym use remain owner acceptance gates.

## Release state

Local development only. Credentialed production: **NO-GO**. No production promotion, live credential enablement or external deployment occurred.
