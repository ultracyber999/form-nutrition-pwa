# NIVNE defect reproduction and disposition

Evidence branch: `nivne/live-performance-rc`. This matrix distinguishes executable/source evidence from remaining open risk. It is not a release-ready claim.

| ID | Disposition | Evidence / root cause / correction |
|---|---|---|
| D01 numeric comparison identity | FIXED | `comparisonIdentityKey` now requires exact name/equipment/non-null configuration/basis/unit/multiplier. Cross-movement, cross-machine and unknown-configuration tests pass in `performance.test.ts`. |
| D02 archive/native same-date suppression | FIXED | Date-only suppression removed. Exact occurrence signatures exclude imported duplicates; altered same-day work is retained. Regression test covers both cases. |
| D03 archive fractional/partial reps | FIXED | Canonical segments preserve `fullReps`, `countedFractionalReps`, partial count/fraction and unknown partials. Golden V03-V06 pass. |
| D04 restrictive native segment schema | FIXED for canonical writes | Canonical schema supports nullable unknowns, drop segments, per-segment RIR/failure and provenance. Legacy schema remains only as a compatibility input. |
| D05 historical selection resets draft | FIXED | Training link selection now preserves already entered sets instead of replacing them; explanatory copy updated. |
| D06 undo/export consistency | PARTIAL | Canonical export/restore includes canonical workouts and Live state; atomic rollback test passes. Archive undo/export matrix remains from prior RC evidence but needs NIVNE-specific acceptance rerun. |
| D07 one-session/date restriction | FIXED | Canonical store permits distinct same-date sessions and archive schema no longer rejects same-date distinct sessions while still rejecting duplicate IDs. |
| D08 group-level failure/RIR | FIXED | New Live writes segment-level values. Legacy group-level values migrate to `groupFailure/groupRir`; segment-level truth is not fabricated. |
| D09 nonportable browser tests | PARTIAL | New `scripts/validate-live.mjs` accepts `CHROME_PATH`; older RC scripts still contain machine-specific defaults. |
| D10 local identity is not authentication | NOT RUN / OPEN | M4 account/auth/sync is not implemented and no external service or credentials are configured. |
| D11 physical PWA verification | BLOCKED | No physical iPhone/Safari/VoiceOver acceptance has been performed in this environment. |
| D12 coach dependence on unverified inference | PARTIAL | Deterministic progression policy exists and golden decision tests pass; it is not yet broadly integrated into all coaching/read-model surfaces. |

## Executable gates currently passing

- Domain tests: 92/92, including all 9 volume, 6 food and 4 GTIN synthetic golden cases.
- Data tests: 19/19, including canonical migration, revision rejection, persistence, export/restore and atomic rollback.
- Production-browser Live validation: 13/13 PASS in Chromium and Linux WebKit/WPE with real IndexedDB on production build `form-shell-build-94032ef78c89`; physical Safari/iPhone remains unverified.
- Independent Python oracle: 19 numerical/GTIN cases PASS; decision cases remain specifications to be executed by app tests.

## Explicitly not established here

Physical-device behavior, account isolation, cloud sync, provider vision, Fuel provider integrations, screen-reader acceptance, and production release readiness.
