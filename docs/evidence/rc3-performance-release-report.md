# NIVNE Premium RC3 — Performance Intelligence & Release Polish

## Scope and continuity

- RC1 baseline: `c38c31446caad202fc8f0fe2b3d2be23ae3a46c1`
- RC2 starting commit: `b3af1a97e28cf16f91fc622605b9f3e92e7d06fb`
- Final build fingerprint: `form-shell-build-1820fbfc95f4`
- External providers, cloud synchronization, vision and public deployment remain disabled.
- All fixtures and screenshots use synthetic/local test data only.

## Implemented correctness changes

1. Canonical comparability now requires confirmed equipment, exact configuration/variant, equipment identity, segment-level load basis and units. Null/unknown variant is treated as unknown configuration, never as proven equivalence.
2. Adversarial regressions cover differing incline angles, equipment/configuration, load units, unilateral/bilateral execution and unknown historical configuration.
3. Live proposal cards and historical set summaries expose load basis, units, repetition status, partial repetitions, RIR and failure. Drop-set proposals show the same semantics that will persist.
4. Live composer is fixed above the mobile navigation on small screens; proposals scroll independently without hiding confirmation controls.
5. Static-beta barcode/label/meal-image/provider actions are hidden unless explicit capability configuration exists.
6. Fuel repeat-food flows identify frequency, latest portion and meal destination. Quick-add confirmation states exact grams and meal before saving.
7. Intrinsic overflow is measured independently of document overflow and body-level `overflow-x` hiding. Final matrices have zero document and zero measured intrinsic overflow captures.

## Performance intelligence

`packages/domain/src/performanceIntelligence.ts` implements canonical-performance derivation over completed sessions only:

- measurement coverage and weight trend integration in Progress;
- exercise-specific comparable timelines;
- repetition progression at equivalent normalized loads;
- load progression at equivalent exact repetitions;
- cutting-phase strength-retention comparisons only when a compatible pre-cut baseline exists;
- full-repetition versus estimated/counted-partial volume separation;
- qualified personal records;
- training consistency and session completion;
- nutrition adherence through complete-day eligibility;
- recovery observations through the existing conservative sleep-performance algorithm;
- explicit uncertainty and exclusion counts for unknown configuration, approximate repetitions/load, ambiguous basis and incomplete/cancelled sets.

The UI does not create a parallel calculation engine; it consumes `canonicalPerformanceIntelligence`, `canonicalWorkoutMetrics`, `canonicalRecordedPRs`, `completeDayIntakes` and `sleepPerformanceCorrelation` from `@form/domain`. No strength score, muscle-gain estimate, recovery score or forecast is fabricated.

## Interaction refinement

- Live exercise creation now includes an exact configuration/variant field.
- Recently confirmed exercise configurations can be reused with one tap.
- Previous comparable performance remains hidden unless strict canonical comparability is established.
- Recent food prioritization uses frequency plus recency and displays previous portion/meal context.
- Hebrew technical failures map to recovery-oriented local guidance.

Machine-speed lower-bound journey measurements, not human time claims:

| Journey | Interactions | Seconds |
|---|---:|---:|
| Recent food at identified/default portion | 2 | 0.15 |
| Five consecutive sets | 15 | 0.76 |
| Correct a specific set | 3 | 0.15 |
| Switch exercise | 4 | 0.09 |
| Record a drop set | 3 | 0.16 |
| Complete workout journey | 33 | 1.62 |

## Release packaging and performance

- Route-level lazy loading is enabled for all application screens.
- Service-worker precaching includes lazy-loaded route chunks so offline navigation can load them.
- Clean static artifact excludes source maps, test utilities, source files, serverless API routes and credentials.
- Private source maps are packaged separately as optional review artifacts.
- Static artifact SHA-256: `702c4ec1530fab9b24b549502a20d5643d2e251fa2e92119a44122f6c32214ad`
- Private source-map artifact SHA-256: `4135582fb33368c02e4280abf627ae1e5e3c9500ea745c8748e053c189bc98c0`
- Clean artifact uncompressed total: 887,938 bytes; gzip estimate: 265,397 bytes.
- Initial core chunk remains 574,831 bytes / 176,441 gzip because the local-first repository, domain validation and React runtime are required before route rendering. Route chunks are split separately (for example Nutrition ≈38.2 kB, Live ≈28.0 kB, Progress ≈9.5 kB uncompressed).

Browser production performance measurements (10k synthetic entries, Chromium):

| Measurement | Result |
|---|---:|
| Initial cold Today load | 226 ms |
| Warm Today median | 148.5 ms |
| Progress first/repeat navigation | 939 / 927 ms |
| Coach first/repeat navigation | 137 / 928 ms |
| Settings first/repeat navigation | 139 / 139 ms |
| Food search UI response | 36 ms |
| Food-create confirmation interaction | 542 ms |
| Repository search / create / edit / date query | 2.8 / 7.7 / 5.5 / 0.8 ms |

These are machine-speed workflow/render proxies on Linux Chromium, not human timing or physical-device measurements.

## Evidence index

- Raw CI: `/tmp/rc3-ci.log`, `ci-exit:0`
- Domain: 123 tests passed
- Data: 45 passed / 2 benchmark-only skipped
- Web: 31 tests passed
- UX-P01–UX-P07 executable regression: `docs/evidence/ux-p0-regression-results.json`, PASS
- Chromium matrix: `docs/evidence/visual-matrix-chromium`, 132 captures, document overflow 0, intrinsic overflow captures 0
- WebKit matrix: `docs/evidence/visual-matrix-webkit`, 132 captures, document overflow 0, intrinsic overflow captures 0
- Before/after contact sheet: `docs/evidence/rc3-before-after-320-dark.png`
- Populated journeys: `docs/evidence/premium-journeys/`
- Interaction measurements: `docs/evidence/ux-workflow-results.json`
- Accessibility: `docs/evidence/accessibility-validation-results.json` — axe zero violations on six routes; VoiceOver NOT RUN
- SW validation: `docs/evidence/staging-build-validation-chromium.json` and `staging-build-validation-webkit.json`, 9/9 PASS each; offline navigation used a lazy route chunk, proving dynamically loaded chunks are precached
- Packaging: `docs/evidence/static-packaging-report.json`, clean=true
- Acceptance matrix: `docs/evidence/nivne-remediation-acceptance-matrix.csv`, now 99 rows

## Remaining limitations

- No live MiniMax, Supabase, USDA/Open Food Facts or vision verification is claimed.
- Chromium keyboard evidence is focus/emulation evidence, not physical iOS keyboard validation.
- WebKit is Linux WebKit/WPE, not Safari on iPhone.
- VoiceOver and physical-device acceptance remain owner/device gates.
- Service-worker validation is local browser evidence, not deployed-origin evidence.
- The initial core chunk remains large even though route-level splitting is implemented; deeper architectural splitting would require broader repository/context redesign and is intentionally outside this frozen release-polish pass.
