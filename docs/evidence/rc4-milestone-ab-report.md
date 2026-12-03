# RC4 Milestones A/B Evidence Report

Continuation of `ec8dba63ae52b53f2958b2a33da5f7d1a411a982` per the RC4 continuation directive. Sequential implementation (parallel workflow remains quota-blocked).

## RC4-R03 — acceptance matrix structure: PASS
- 11 malformed rows repaired to the 8-column schema; 147 unique IDs validated.
- Validator now enforces exact header schema, column counts, legal statuses (PASS/PARTIAL/BLOCKED/FAIL), non-empty acceptance/required_evidence, PASS-requires-actual-evidence, unique IDs.

## RC4-R01 — restore versus catalog metadata consistency: PASS
Defect reproduced and remediated: replace-all import cleared unreferenced catalog rows while `catalog-active-*` metadata survived, falsely indicating complete activation.
- `reconcileCatalogMetadataAfterReplaceImport` runs atomically inside the import transaction: any active catalog whose mapped rows are incomplete becomes `degraded` with exact missing-row count; stale rollback snapshots are discarded.
- `verifiedActiveCatalogPackage` rejects degraded catalogs, so the loader reinstalls the official package.
- Executable test: same-database replace-all restore → degraded with exactly 13,648 missing rows → reinstall restores exact 13,649 rows, exact mapping (hummus foodId→version id), exact nutrient snapshots, active status with valid fingerprint. 72/72 data tests pass.

## RC4-R02 — strengthened concurrency evidence: PASS
Chromium validation extended beyond row counts:
- exact fingerprint equality (recomputed SHA-256 of stable-stringified mapping vs stored);
- every active mapping references a physically existing immutable row (zero missing);
- exact personal-record nutrient-snapshot equality;
- no writes during second identical activation: sample rows byte-identical, fingerprint unchanged, rollback snapshot createdAt unchanged.
- New interruption check: reload during activation must leave either fully inactive or fully active consistent state, and activation recovery must succeed (executed in CI validation).

## Milestone B — memory and streaming
- `parseAndValidateCatalogPackage`: single-pass streaming scan, no intermediate lines array; jsonl string scoped to the parse function so it becomes garbage-collectible before the database transaction.
- Loader early verified reactivation skips decompression entirely for an already-active verified package.

### Measured worker/main comparison (real 13,649 rows, Chromium, 3 trials each)
| phase | main p50 | worker p50 | main maxTimerDelay | worker maxTimerDelay |
|---|---|---|---|---|
| activation | 2060.7ms | 3162.9ms | 473.7ms | 1.6ms |
| reactivation | 444.0ms | 112.9ms | 400.6ms | 0.1ms |
| cold search | 919.0ms | 1072.8ms | 108.3ms | 123.8ms |

Worker activation keeps the main thread responsive (zero long tasks, ~6MB main-page heap during activation) at the cost of wall-clock time. Main-thread activation blocks the event loop with up to 509ms long tasks.

### WebKit investigation
Before the memory refactor WebKit crashed (`Target page, context or browser has been closed`) at 13,649 and 100,000 rows. After the streaming-parse/compact-memory refactor: 3/3 trials pass at 13,649 rows (activation p50 3376ms, reactivation p50 358ms) and a 100,000-row trial passes. Consistent with memory-pressure termination as the crash mechanism; WebKit exposes no heap instrumentation, so the mechanism is inferential, not proven. No crashes were suppressed — the workload genuinely completes.

## Honest remainder
- Worker termination mid-activation and quota-failure injection evidence not yet implemented.
- Main-thread harness decode still accumulates the 59MB string (harness artifact; production loader streams chunks, though it still joins them — further chunk-wise activation is future work).
- Milestones C (recipes/nutrition/assistant), D (infrastructure), E (integration packaging) not yet complete.
