# NIVNE RC3.1 — Performance Correctness Defect Closure

Baseline: `78b8e56a263f5bd67b2b3acde0e575148657a9ed`  
Final build fingerprint: `form-shell-build-9fe85e4830fd`  
Clean static artifact SHA-256: `47c81e2e08d937b170af1c4b50b7822fd4ecd4503346cefd1c0918e82f588803`  
Private source-map artifact SHA-256: `5ea6cc4167c801360b3e7c6ed134e0effb061b5449668213e053f995d6e106c5`

No external providers, cloud synchronization, vision, private records, production promotion or broad feature expansion were enabled.

## E01 — authoritative volume calculation — closed

`canonicalPerformanceIntelligence` now uses `canonicalWorkoutMetrics(session).fullVolumeKg` as the authoritative full-repetition volume source. Comparable-strength eligibility no longer removes otherwise quantifiable volume. Unknown or incomplete coverage is reported separately rather than converted to zero.

Executable regression: primary `20kg × 6` plus drop `15kg × 4` yields `180 kg-reps` even when exercise configuration is unknown; adding an unavailable-volume session preserves the `180` known subtotal and marks coverage partial.

## E02 — segment-level comparability — closed

Added `canonicalComparableSegment`, `canonicalComparableExerciseSegment` and `canonicalSegmentSemanticsKey`. Exact performance evidence now requires matching actual segment load basis, units, sides performed, equipment identity/configuration and relevant bar-mass semantics. Equal normalized load alone is insufficient.

Adversarial regressions cover unilateral/bilateral execution, differing segment basis, mixed units, differing equipment/configuration, unknown basis/configuration and unknown or mismatched bar mass.

## E03 — cutting baseline eligibility — closed

Only explicit `pre-cut` phase evidence is eligible as a verified pre-cut baseline, and it must precede the compared `cut` observation chronologically. `unknown`, `neutral`, `maintenance` and `other` do not implicitly qualify. The policy is displayed in Progress.

## E04 — consistent performance observation policy — closed

Observations are aggregated deterministically at session/date level. At the same load the best eligible working set is maximum repetitions; at the same repetition count it is maximum load, with deterministic ordinal/session tie-breaks. Progression candidate selection uses greatest distinct-date coverage, then earliest date and numeric value rather than favorable outcome.

Executable regression: Session A `80kg × 8,6` and Session B `80kg × 9,5` now compares `8 → 9`, not `8 → 5`, independent of input array ordering.

## E05 — unknown bar mass and incomplete evidence — closed

Unknown, mismatched or missing required bar mass is not exact strength evidence and cannot qualify a timeline or PR. `canonicalWorkoutMetrics` still preserves valid known-subtotal volume and marks coverage incomplete/partial.

## E06 — qualified PR integrity — closed

`canonicalRecordedPRs` now requires completed sessions, complete working sets, primary segments and exact comparable segment semantics. Active, incomplete, cancelled/non-complete, drop-group and materially ambiguous records do not qualify.

## E07 — exact drop-set presentation — closed

`parsedFactLines` and persistence now share the same segment-effort mapping. Failure/RIR are displayed only on the final drop segment, exactly where persistence writes them. The browser regression inspects each individual proposal segment and the actual committed canonical record rather than merely searching for text presence.

## Final UX refinement

Mobile Progress now uses exercise-specific cards with compact load trend visualizations and expandable point evidence; desktop keeps the comparison table. Exclusions, uncertainty, observation policy, progression-selection policy, cutting-baseline policy and effort limitations are disclosed. Long drop proposals remain independently scrollable while confirmation controls stay visible; a scrolled proposal screenshot is included.

## Executable evidence

- Full CI: exit 0; raw log committed at `docs/evidence/rc31-ci-raw.log`.
- Domain: 129 tests passed, including E01–E06 regressions.
- UX browser regression: PASS, including E07 committed-record verification.
- UX workflow measurement: PASS.
- Accessibility validation: exit 0; VoiceOver remains not run.
- Chromium visual matrix: 132 captures; WebKit visual matrix: 132 captures.
- Service-worker validation on the clean static artifact: 9/9 Chromium and 9/9 WebKit, including offline state restoration, backup/restore, upgrade and rollback between distinct builds.
- Static packaging report: clean=true; no source maps, test utilities, source files, serverless APIs or credentials.

## Remaining limitations

Linux WebKit is not physical iOS Safari. Browser keyboard evidence is emulation/focus evidence, not a physical iPhone keyboard. Legacy provider-oriented validation scripts are not evidence of static-beta failure because barcode/meal-image/provider actions are intentionally disabled; mocked provider boundary tests remain separate. No live provider or cloud verification is claimed.
