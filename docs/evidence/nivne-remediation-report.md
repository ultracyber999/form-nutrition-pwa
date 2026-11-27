# NIVNE independent-audit remediation evidence

## Scope and exact baseline

Baseline mandated by owner: `12cc8dc007dadc8ebd723cd91874744ec5f25d4d` on `nivne/live-performance-rc`. This report covers only the remediation/integration work in the current working tree. It is not a production approval.

## Implemented remediation

- Replaced permissive free-number extraction with typed parser paths for explicit sets, contextual shorthand, partial repetitions, unknown repetitions, corrections, explicit set targets and drop groups.
- Explicit Hebrew/English kg/lb units override inherited context. Mixed or missing units are rejected/clarified rather than silently reinterpreted.
- Approximate loads/repetitions are preserved as estimates and excluded from exact counted volume. Unknown repetitions remain `null`, not zero.
- Drop groups preserve all explicit load/repetition pairs, reject unassigned numbers, mixed units and unexplained ascending loads.
- Canonical persistence is now the authoritative training store for application reads: legacy manual rows remain only as compatibility input/output, canonical sessions project back into legacy-shaped read models, and unknown/approximate facts survive the round trip. Migration supports incremental idempotency, legacy-write synchronization, deletion synchronization and reversible backup/rollback.
- Progression validation requires finite configuration, positive thresholds, distinct confirmed comparable sessions and exact recovery evidence.
- Sleep/performance analysis aggregates repeated same-session observations before pairing, skips same-date pseudo-pairs and discloses independent observation counts.
- Proposal contracts are discriminated by intent and payload type. Persistence validation checks owner confirmation, active session identity, exercise identity, revision and idempotency.
- Mobile navigation now has six columns for six destinations. Live is ordered chat-first, uses a sticky composer, exposes editable set/drop proposal values before confirmation, session metrics and rest timer.
- Training unit changes convert existing numeric loads explicitly after confirmation; load-basis changes require explicit confirmation.
- Added a server-only MiniMax proxy scaffold with consent, bounded context, timeout, per-instance rate limiting, owner-key enforcement and capability discovery. It is not verified because no credentials/entitlement were supplied.
- Added food-data contracts/adapters for GTIN validation, Open Food Facts candidate normalization, USDA credential gating and Israeli dataset licensing requirements. Implemented server-side barcode lookup plus an explicit-consent reviewed product-creation workflow; label/meal vision remains provider-blocked.

## Executable evidence

- `docs/evidence/nivne-remediation-ci.log` — full lint/typecheck/test/build output.
- `packages/domain/src/canonicalTraining.test.ts` — parser, unit precedence, approximations, unknowns, partials and drop regressions.
- `packages/domain/src/liveProvider.test.ts` — malformed/adversarial provider output, revision, identity, authorization and idempotency validation.
- `packages/domain/src/progression.test.ts` — progression policy regressions.
- `packages/domain/src/trainingIntelligence.test.ts` — recovery aggregation regressions.
- `packages/data/src/canonicalWorkouts.test.ts` — migration, legacy-write synchronization, canonical read-model projection, unknown-round-trip, rollback, revision and atomic persistence tests.
- `docs/evidence/provider-boundary-mock-results.json` — mocked server-only MiniMax/Open Food Facts boundary evidence, explicitly not live-provider evidence.
- `packages/domain/src/foodIntegration.test.ts` — food integration contract tests.
- `docs/evidence/nivne-live/validation-report-chromium.json` — Chromium production-browser Live/Fuel workflow evidence.
- `docs/evidence/visual-matrix/` — fresh exact-width Chromium dark/light screenshots: 6 core routes × 4 widths × 2 themes = 48 images.
- `docs/evidence/accessibility-validation-results.json` — fresh automated axe/keyboard/reflow/reduced-motion evidence; screen reader explicitly NOT RUN.
- `docs/evidence/nivne-remediation-acceptance-matrix.csv` — updated original 51-item matrix with honest PASS/FAIL/BLOCKED/NOT RUN statuses.

## Security and privacy review

- No provider secret is present in source, browser bundle or tests.
- `api/minimax-live.ts` reads secrets exclusively from server environment and returns `provider_not_configured` without them.
- The browser application does not send text/images to a provider; the local parser remains the default path.
- Provider output remains schema-validated and cannot write directly; owner confirmation and repository revision validation are required.
- Food remote candidates are explicitly `requiresConfirmation:true` and carry provenance/license fields.
- No real personal records were added to fixtures or evidence.
- No production deployment was performed.

Known limitation: the serverless proxy is a scaffold whose exact MiniMax endpoint/model entitlement could not be verified without credentials. Its in-memory rate limit is best-effort per serverless instance, not durable quota enforcement. Authentication, owner isolation and sync remain blocked rather than falsely claimed.

## Unresolved issues, blockers and untested paths

See the authoritative matrix. Major incomplete/blocked scope: templates and full M2 workflow integration, verified live MiniMax smoke, vision exercise/label/meal recognition, actual food catalog licensing/ETL, authentication/RLS/sync, manual VoiceOver/screen-reader verification, WebKit visual matrix coverage beyond Live workflow evidence, production serverless deployment verification, and owner physical-device acceptance. Barcode lookup is implemented with mocked browser/provider-boundary evidence but has no live upstream verification in this environment.

