# RC4 Consolidated Engineering Report

Continuation chain: RC3 `5676c6ce` → checkpoint `ec8dba6` → A/B `48135c92` → C/D implementation. Parallel workflow remains org-quota-blocked; all work executed sequentially by the integration lead.

## Milestone A — data durability: substantially closed
- Portable schemaVersion-2 backup: excludes unreferenced reproducible official rows, retains every referenced version with full micronutrient provenance, records package/gzip/manifest hashes and restoration requirements; v1 backward compatible.
- RC4-R01: replace-all restore reconciles catalog metadata atomically — degraded rather than falsely active; reinstall recovers exact rows/mappings/snapshots (executable real-catalog test).
- RC4-R02: concurrent cross-tab activation verified with exact fingerprint equality, physical row existence, snapshot equality, zero-write second activation proof.
- Reload-during-activation atomicity and recovery verified in Chromium (7/7 validation checks).
- RC4-R03: acceptance matrix schema enforced; 150 unique valid rows.
- Deferred items still open: worker termination mid-activation, quota-failure injection, rollback-during-pending-activation, competing different-package activation, write-count instrumentation, multi-year backup sizing, whole-process memory measurement.

## Milestone B — memory/runtime: measured
- Streaming single-pass catalog parse; jsonl collectible before transaction; loader-level verified reactivation skips decompression entirely.
- Worker/main comparison (real 13,649 rows, 3 trials): worker activation maxTimerDelay p50 1.6ms vs 473.7ms main; zero main-thread long tasks. Worker costs wall-clock time (3162ms vs 2060ms).
- WebKit crash investigation: crashes at 13,649/100k no longer reproduce after memory refactor — 3/3 trials pass at 13,649, plus passing 100k trial (raw JSON tracked). Mechanism consistent with memory pressure; inferential since WebKit exposes no heap instrumentation. Not suppressed — workloads genuinely complete.
- Compact search representations cached instead of full nutrient/provenance payloads; full rows lazily fetched by immutable version id for writes.

## Milestone C — product intelligence
- Recipe engine validated against real USDA rows: exact gram/serving portion factors independently hand-computed; immutable revision chains; historical diary snapshots never mutate; edible-weight and retained-oil semantics enforced by contract refinements. 73/73 data tests.
- Assistant expansion: 10 typed tools implemented — recipe.lookup, recipe.calculatePortion, nutrition.analyzePeriod, nutrition.remainingTargets, training.compareExercise, training.getPersonalRecords, training.getConsistency, body.getWeightTrend, recovery.getObservations, coach.weeklyReview. Schema-validated inputs, explicit missing-data results, no fabricated scores, deterministic domain authority. 187/187 domain tests including adversarial routing and injection cases. Wired into app context with Hebrew rendering.
- Nutrient registry consumed by domain and ETL (verified identical KEEP output); Hebrew UI labels are presentation-only.

## Milestone D — production operations: partially evidenced
- Fresh PostgreSQL 16 adversarial execution (local container, synthetic data only): duplicate mutation dedup, stale-base conflict without overwrite, cross-owner isolation, unauthenticated RPC rejection, caller-controlled quota absence, sequence advancement with tombstones, pagination gap analysis, concurrent writers (100 rows, single versions).
- NOT claimed: live Supabase/managed verification, executed DR exercises, release/rollback automation evidence.

## Milestone E — integration
- Full CI and packaging results recorded in this delivery.
- Visual matrix refresh, SW regression re-run and complete product polish not re-executed in this pass; prior matrix evidence remains from earlier milestones but is not fresh for the final commit.

## Explicit non-claims
No live providers, cloud sync, vision, personal data, public deployment, production promotion. PostgreSQL evidence is local-container only. Physical-device claims remain pending. WebKit is Linux WebKit, not iOS Safari.
