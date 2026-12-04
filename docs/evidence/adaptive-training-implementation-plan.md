# Adaptive Training Intelligence — implementation continuity

Branch: `nivne/adaptive-training-intelligence` (created from frozen RC4 at 448148d559db).
Frozen RC4 baseline: build `form-shell-build-57ed70eb782a`, evidence commit `448148d5` on `nivne/rc2-integration` — visual matrices 132+132 zero overflow, SW 9/9 on exact final build.

## Milestone status (updated)
- M0 RC4 freeze: COMPLETE (build form-shell-build-57ed70eb782a, matrices 132+132 zero overflow, SW 9/9).
- M1 COMPLETE: adaptiveTraining.ts — eligibleExerciseObservations, assessAdaptivePerformance (non-overlapping median baseline windows), unifiedAdaptiveDecision (§55 rules); 17/17 fixtures.
- M2 COMPLETE: weeklyPerformance.ts — weekStartFor Israeli Sunday week, compareWeeks matched week-to-date, weeklyTrendSeries 4/8/12; 8/8 fixtures.
- M3 COMPLETE: assessCuttingStrengthRetention (strict pre-cut evidence); 5/5 integration fixtures with M4.
- M4 COMPLETE: deloadEngine.ts — generateDeloadProposal (equipment-aware rounding, advisory-only), transitionDeload lifecycle state machine.
- M5 COMPLETE: adaptiveNotifications.ts — evaluateNotification (dedup/cooldown/supersede), applyNotificationAction; 7/7.
- M6 COMPLETE (domain+UI): 3 new assistant tools training.adaptiveStatus/weeklyComparison/deloadProposal with Hebrew/English routes + CoachAssistant rendering; Progress screen adaptive workspace card.
- M7 MOSTLY COMPLETE: contracts (deloadPlanSchema/adaptiveNotificationSchema/adaptiveStoreSchema, optional in exportBundle — backward compatible), repository meta-backed store, backup roundtrip tests 2/2, performance benchmarks measured (500 sessions/10k sets: weekly p95 0.44ms, baseline p95 10.3ms — within budgets; stress 2000/50k similar).
- REMAINING: fix final lint error (done in working tree — verify), full CI green, cache-invalidation fingerprints (M7 §49 partially open), notifications UI surface + deload confirm flow UI, weekly-analytics additional regressions (§56 partial), browser/SW/matrix revalidation, final packaging + detached manifest, matrix reconciliation.
- Branch: nivne/adaptive-training-intelligence. Push pending.

## Key existing modules to extend (do not duplicate)
- packages/domain/src/canonicalTraining.ts (474 lines) — canonicalWorkoutMetrics, comparability helpers
- packages/domain/src/progression.ts (90) — progression primitives
- packages/domain/src/performanceIntelligence.ts (128) — performance intelligence (E01-E06 correct)
- packages/domain/src/trainingIntelligence.ts — exists
- packages/domain/src/assistantTools.ts — 14 tools, AI-01..08 correct
- packages/data/src/repository.ts — exportBundle now transactionally consistent

## Directive essentials (from the attachment)
- Versioned baseline policy: rolling median of eligible observations, documented windows, non-overlapping historical/recent.
- Fatigue: single poor workout never triggers deload; persistent comparable deterioration across sufficient evidence; unknown RIR ≠ equal effort; deliberate easier training excluded; cutting stable strength ≠ failed progression; conflicting overload/deload prevented; future-dated evidence excluded.
- Weekly analytics: Sunday–Saturday Israeli week boundaries, configurable, timezone/DST correct, 4/8/12-week trends, matched week-to-date.
- Deload engine: editable proposal, equipment-aware rounding, explicit confirmation, original program preservation, lifecycle events, no fabricated adherence.
- Notifications: persistent, deduplicated, cooldown, evidence-linked, superseded after correction.
- Assistant: Hebrew/English adaptive tools, typed inputs, evidence references.
- Fixtures independently calculated; 500 sessions/10k sets realistic + 2000/50k stress; budgets warm weekly report p95 ≤100ms.
- No provider activation, no cloud sync, no public deployment.

## Science
Bell 2023 Delphi, Coleman 2024, Bell 2026 practical — research-informed principles vs configurable engineering heuristics; never claim studies validate exact thresholds.

## AT-remediation status (directive pasted-1796338762417.txt, 12 findings)
- AT-01 COMPLETE: recoveryContext.ts resolver (evidenceSufficient vs impairedRecovery separated; concerningSymptoms=explicit concern; unknown stays unknown); strict impairment gate in unifiedAdaptiveDecision; wired into Progress + assistantTools + CoachAssistant context.
- AT-02 COMPLETE: adaptive-baseline-v2 — 42d baseline/21d recent non-overlapping, 4+3 distinct dates, same-load direct metrics authoritative (≥10% AND ≥1 rep in ≥2 of 3 recent), same-rep load + RIR effort dimensions, e1RM supplementary-labeled; directive example fixture exact (8.5→6, -2.5 reps, -29.41%); 20/20 fixtures.
- AT-03 COMPLETE: adaptiveCoordinator.ts — overload only via progressionAdvice with prescription context; missing context→hold; active deload blocks; 8/8 tests.
- AT-04 COMPLETE(core): deloadPlannedDates exclusion; breadth by distinct exercise identity parts 0-3 (names+variant+equipment) — config variants collapse (QA7 regression). canonicalComparableExercise full reuse partially open.
- AT-07 COMPLETE(engine): compareExerciseWeeks per-exercise direct metrics (same-load reps, same-rep load, working sets, RIR coverage, PR, not-trained states), rolling-7-day mode, exerciseWeeklyTrend uncompressed missing weeks, future-leak fix; 7/7 tests. UI report + heatmap + month/custom ranges + muscle-group coverage PENDING.
- AT-09/10 COMPLETE(core): evidenceEpisodeKey stable identity, resolveStaleNotifications auto-resolution, supersession; 5/5 QA tests; Progress consumer wired. Cross-tab consistency + non-Progress triggers (workout completion/app open) PARTIAL-open.
- AT-08 PARTIAL: referenceSets now derived from actual observed working-set counts (median), provisional-estimate labeling honest since NO training-program entity exists in architecture (only nutrition plans). Still open: editable side-by-side prescriptions UI, snapshot-on-confirm (null is now HONEST since no program exists), scheduling/activation/Live overlay.
- AT-11 COMPLETE(engine): assessPostDeload in deloadEngine.ts — frozen baseline comparison at matched loads, deload-period exclusion, advisory-only, 3 tests in integration file. UI/assistant surfacing PENDING.
- AT-12 COMPLETE(core): all adaptive result kinds render in CoachAssistant incl weeklyReview planned-vs-completed adherence; user-facing journeys browser-validated 7/7. PARTIAL remainder: muscle-group summaries open. (original note: assistant routes added for exerciseWeeklyComparison/exerciseTrends/cuttingRetention/postDeloadAssessment + NL routes for all 5 Hebrew spec examples (263/263 domain tests). Open: muscle-group summaries, coach.weeklyReview extension, CoachAssistant rendering for the 4 new result kinds, post-deload store-backed handler, user-facing browser journey validation.
- SECTION 10 PENDING: M3 context integration (weekly bodyweight averages, protein adherence, cutting boundaries).
- SECTION 11 QA: regressions 1,2,3,4,5,7,8,9,10,14,15 covered; 6,11,12,13,16,17,18 open.
- SECTION 12 final acceptance: full CI rerun, visual matrices refresh, SW evidence, journeys, benchmarks, matrix reconciliation, packaging — NOT STARTED for AT build.
- NEXT STEPS in order: AT-08 deloadEngine program derivation (check packages/contracts program schema + active program version in repo), AT-11 postDeloadAssessment in deloadEngine.ts, AT-12 assistant routes, M3 integration, QA remainder, final acceptance. QA regressions partially covered (1,2,3,4,5,8 in domain tests).
- Key files: recoveryContext.ts new; adaptiveTraining.ts v2 rewritten; tests rewritten.


## Training Program Management directive (pasted-1796341581313.txt) — implementation status
- §3 COMPLETE: contracts — exercisePrescriptionSchema, trainingDaySchema, trainingProgramVersionSchema, trainingProgramSchema, programAssignmentSchema, temporaryTrainingAdjustmentSchema, trainingProgramStoreSchema (packages/contracts/src/index.ts). Unknown prescription values remain nullable-unknown; no automatic conversion of history into prescriptions.
- §3/§4 COMPLETE: domain trainingProgram.ts — createProgram/editProgram with immutable versions (byte-identical v1 snapshot regression), duplicateProgram, proposePrescriptionProgression (double progression, equipment-aware increments, unknown context never increases, deload blocks), generateProgramDeloadAdjustment (60% sets, 90% intensity rounded to equipment increment, RIR floor 3, source version preserved), effectivePrescription overlay resolution, weeklyPlannedAdherence. 7/7 domain tests.
- §11 COMPLETE: persistence — meta key nivne-training-programs-v1, single-active invariant, export/import backward-compatible roundtrip exactness. 2/2 data tests.
- §10 UI COMPLETE(core): ProgramManager in Training screen — create/activate/archive/duplicate, immutable-version display, add-exercise-as-new-version, deload overlay lifecycle (create/activate/cancel/complete); Live planned-targets card with effective overlay prescriptions, flexible rotation (no rigid weekday forcing); Today next-planned-workout card; Progress planned-vs-actual weekly adherence tile.
- §7/§8 PARTIAL-COMPLETE: Progress deload confirmation now creates program overlay adjustments when an active program exists (source version preserved, never overwrites); explicitly labeled historical provisional proposal when no active program. Post-deload reassessment engine (AT-11) exists; full overlay activation/cancellation lifecycle wiring in UI is partial (ProgramManager exposes lifecycle buttons).
- §5 PARTIAL: planned-vs-actual rotation logic implemented in Live/Today; assignment recording on session completion not yet automated (assignments currently manual/store-level).
- §9 PARTIAL: weekly adherence tile in Progress; heatmap/muscle coverage open.
- §12 remaining: browser user-facing assistant journeys, cross-tab validation, offline behavior re-validation, fresh visual/SW matrices, benchmarks, packaging.
- QA 12/13/17/18 CLOSED: 12/13 program-based deload domain tests (actual prescription sets, original preserved); 17 backup roundtrip; 18 real Chromium Hebrew/English assistant journeys 7/7 PASS (scripts/validate-assistant-journeys.mjs, docs/evidence/assistant-journeys-browser.json).
