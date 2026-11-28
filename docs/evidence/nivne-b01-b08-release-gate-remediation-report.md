# NIVNE B01–B08 Release-Gate Remediation Report

Date: 2026-11-28 UTC  
Baseline commit: `0d2add6c516e35011da0d074438a92e836be1828`  
Implementation branch: `nivne/live-performance-rc`  
Build fingerprint: `form-shell-build-190645e3d34b`

## Scope and evidence boundaries

This report covers remediation of the independently reported release-gate defects B01–B08. Evidence is separated into implementation tests, local Docker PostgreSQL execution, mocked serverless/provider boundary validation, production-build browser execution, and live-provider verification. No live MiniMax, Supabase, USDA, deployed sync, production promotion, real personal-data synchronization, or credential use is claimed.

## B01 — committed change sequence lifecycle

Implemented:

- Replaced insert-only sequence behavior with a global `public.nivne_change_sequence` sequence assigned on every insert, update, delete and restore.
- Existing rows/backfill are protected by sequence initialization from the maximum existing cursor.
- The RPC serializes concurrent row writes through `for update` row locks and validates entity type/id/payload shape.
- Duplicate mutation receipts return the original server revision rather than fabricating a new mutation.
- The caller-controlled legacy quota function was removed.

Raw PostgreSQL evidence:

- `docs/evidence/sql-b01-sequence-test.sql`
- `docs/evidence/sql-b01-sequence-results.log`
- Insert produced version 1 / sequence 2.
- Update produced version 2 / sequence 3.
- Delete produced version 3 / sequence 4 with a tombstone.
- Restore/update produced version 4 / sequence 5 and cleared the tombstone.
- A rollback inserted no durable row/receipt.
- Duplicate owner sequences: 0.
- `docs/evidence/sql-pagination-results.log` covers 600 rows and a final tombstone.
- `docs/evidence/sql-concurrency-results.log` covers two concurrent writers, 100 rows, 100 distinct cursors, no duplicate owner sequences, and 100 receipts.

Important interpretation: PostgreSQL sequences may have gaps after rollback or interleaving. The release-critical invariant implemented here is monotonic unique cursor advancement for committed logical changes, not gaplessness.

## B02 — account binding and synchronization isolation

Implemented:

- Sync operations are bound to `{accountId,generation}` before push/pull.
- Outbox, inflight operations and acknowledgement handling are account-bound.
- Reset refuses silent metadata-only account mixing when local rows, canonical store or live state exist.
- Concurrent-tab synchronization uses Web Locks where available.
- Mid-flight account switches invalidate acknowledgement.
- Server revisions are captured before queueing so optimistic local mutations do not overwrite compare-and-swap state.
- Acknowledgement atomically marks one mutation sent and rebases the next pending operation.

Regression evidence: `apps/web/src/lib/sync-client.test.ts` covers sequential rebase, lost acknowledgement retry/idempotency, different-account zero outbound traffic, mid-flight account-switch acknowledgement rejection, and mismatched receipt rejection.

## B03 — canonical delete/restore contract

Implemented:

- Client push sends a canonical top-level `operation` enum and payload.
- SQL derives server tombstones only from canonical operation semantics.
- Restore clears the server tombstone and advances the sequence.
- Exact receipts are validated before acknowledgement.
- `api/sync.ts` rejects missing/invalid operation values.

Evidence: unit/API boundary tests plus raw SQL lifecycle logs above.

## B04 — atomic conflict resolution and cursor integrity

Implemented:

- Conflict resolution rereads the conflict inside a transaction.
- Keys, entity identity, versions and payload/envelope identity are validated.
- Remote resolution deletes pending mutations and applies the server row in one transaction.
- Local resolution rebases the earliest pending mutation atomically.
- Pulled rows are validated before application.
- Cursor advancement is monotonic and cannot regress.
- The diary-day schema now uses the actual schema rather than permissive object acceptance.

Evidence: `packages/data/src/repository.test.ts` and production-browser sync-conflict validation.

## B05 — deployed compatibility

Implemented:

- Browser bundles no longer require Supabase URL/anon keys.
- `/api/supabase-auth` provides a constrained same-origin proxy for user lookup, refresh-token exchange, magic-link request and global logout.
- Magic-link redirect hosts are validated.
- `connect-src 'self'` is preserved without weakening CSP.
- Camera permission changed to `camera=(self)` for intended barcode scanning while other sensitive permissions remain blocked.

Evidence: `scripts/validate-api.mjs` 32/32 pass. This is mocked serverless-boundary evidence, not deployed Vercel evidence.

## B06 — provider validation and image hardening

Implemented:

- Exact mode/task allowlists.
- Exact MiniMax model entitlement discovery before provider invocation.
- Strict recursive discriminated validation of workout text, exercise vision, nutrition-label and meal-image outputs.
- Finite numeric bounds, strict unknown-key semantics, candidate count limits and validated-only responses.
- Structural bounded PNG/JPEG/WebP validation, MIME/byte consistency, pixel dimensions, 20MP/10000px limits, body limits and bounded provider response size.
- Deterministic malformed-origin and `Origin: null` rejection.
- Request/provider timeouts and fail-closed quota behavior.
- Server responses no longer pass through untrusted upstream payloads directly.

Evidence: 32/32 mocked API/provider-boundary tests, including malformed nested output, signature-only PNG, corrupt/truncated/oversized image, unsupported task/mode, timeout, malformed origin/null origin and no-provider-invocation paths.

Remaining limitation: server-side image validation is structural container validation; it is not a complete decoded-pixel/decompression proof. This is why AUDIT-B06 remains PARTIAL rather than PASS in the acceptance matrix.

## B07 — catalog ETL, activation durability and rollback

Implemented:

- ETL rows are independently validated; malformed rows are quarantined without aborting the whole file.
- Duplicate source IDs are rejected.
- Manifest/provider/license/schema metadata must match row provenance.
- IDs are deterministic and source versions are preserved.
- Output/input hashes and report metadata are emitted.
- Activation transactionally validates the entire normalized package before replacing prior rows.
- Referenced immutable/user food versions are protected.
- Rollback requires a valid transactionally read snapshot and no longer deletes provider rows when the snapshot is absent/corrupt.
- Concurrent activation conflict behavior is covered.

Evidence:

- `scripts/validate-food-catalog-etl.mjs`: 8/8 pass.
- `docs/evidence/food-catalog-etl-benchmark.json`: synthetic 1k/10k/100k ETL, hashes, sizes and zero rejected rows.
- `docs/evidence/food-catalog-search-benchmark.json`: indexed search benchmark.
- `docs/evidence/food-catalog-activation-benchmark.json`: 100k synthetic activation in fake IndexedDB, approximately 18.97 seconds.
- Compact offline catalog decision is recorded in `docs/evidence/food-catalog-etl-benchmark.json`.

Boundary: synthetic/fake-IndexedDB evidence is not physical-device storage/power evidence and no licensed production food dataset was activated.

## B08 — fixed quota policy and auth lifecycle

Implemented:

- SQL quota function accepts only fixed task names and fixed server-side keys/limits.
- Arbitrary caller-controlled quota keys are rejected.
- Legacy caller-controlled quota function is absent.
- API boundary uses fixed task quotas.
- Same-origin logout invokes global server-side revocation and then clears local session.

Evidence: raw SQL logs and 32/32 API boundary tests. Live Supabase revocation is not verified.

## Fresh full verification

- Full CI (`pnpm run ci`): PASS, exit 0. Raw log: `docs/evidence/full-ci.log`.
- Package tests: domain 117 passed; data 41 passed / 2 skipped benchmark-mode tests; web 27 passed; contracts 4 passed; design 3 passed; test-data 3 passed.
- API/provider boundary: 32/32 PASS.
- Food catalog ETL validation: 8/8 PASS.
- Production build fingerprint: `form-shell-build-190645e3d34b`.
- Chromium production-browser validation: 27/27 PASS. Raw log/report: `docs/evidence/browser-validation-chromium-raw.log`, `docs/evidence/nivne-live-chromium/validation-report-chromium.json`.
- WebKit production-browser validation: 27/27 PASS. Raw log/report: `docs/evidence/browser-validation-webkit-raw.log`, `docs/evidence/nivne-live-webkit/validation-report-webkit.json`.
- Fresh visual matrices: 48 Chromium and 48 WebKit screenshots in `docs/evidence/visual-matrix-chromium/` and `docs/evidence/visual-matrix-webkit/` at 320/390/768/1440 widths and dark/light themes.

## Acceptance matrix

The updated matrix is `docs/evidence/nivne-remediation-acceptance-matrix.csv`. It preserves the original 59 rows and appends B01–B08 separately, for 67 rows total. Current counts: 43 PASS, 17 PARTIAL, 7 BLOCKED.

This is not final production acceptance. PASS means only that the specifically documented executable evidence supports that row; it does not imply live deployment, physical-device acceptance, licensed production-data completeness, or owner acceptance.

## Remaining blockers

Implementation:

- Full decoded-pixel/decompression validation for hostile images is not complete.
- Complete premium redesign/owner aesthetic acceptance and full correction-language coverage remain incomplete.
- Compact binary catalog format remains an optimization; JSONL+gzip is the current auditable package.
- Physical-device performance/storage/power measurements are absent.

Environment/deployment:

- No deployed Vercel staging or serverless runtime verification exists in this evidence pack.
- Docker PostgreSQL validates the SQL contract but is not live Supabase infrastructure.

Credentials:

- MiniMax M3.1 Flash live entitlement/text/vision verification unavailable.
- Supabase live auth/RLS/sync/session-revocation verification unavailable.
- USDA live upstream verification unavailable.

Owner acceptance:

- Physical iPhone/Safari/VoiceOver/offline install acceptance unavailable.
- Private real-data import/real-use acceptance unavailable.

## Security/privacy statement

No provider keys or personal records were embedded in source, tests, fixtures, screenshots, SQL logs, browser evidence or this report. All test records are synthetic. Production was not promoted. Real personal-data synchronization was not enabled.
