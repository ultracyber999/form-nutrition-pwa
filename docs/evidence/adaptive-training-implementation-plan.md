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
