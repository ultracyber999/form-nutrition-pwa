# Backup, Restore and Rollback Runbook (owner-operated, local-first)

## Backup export
1. Open Settings → Export backup. The application produces a schemaVersion-2 JSON bundle containing every owner record, every referenced immutable food version with full micronutrient provenance, and catalog restoration requirements — never unreferenced official catalog rows.
2. Store the file offline. The bundle is the complete recovery point: every record committed before export is recoverable (RPO zero at the export commit point). Records committed after export are not covered — export after meaningful logging sessions.
3. Verify the export is valid JSON before relying on it. Corrupt input is rejected and never replaces valid state (executable evidence: `real-food-catalog.test.ts` portable backup test).

## Restore into a clean environment
1. Install the application artifact whose build fingerprint is recorded with the backup.
2. Import the bundle (Settings → Import, replace-all). Owner records restore exactly: diary entries with nutrient/micronutrient snapshots, immutable recipe versions, templates, measurements, check-ins, profile/goal/plan and canonical workouts.
3. The official catalog is initially absent or degraded — this is correct and expected. Immutable references still resolve because referenced versions travel inside the bundle.
4. Reinstall the verified catalog package (`catalog/usda-fdc-core-2026-01.jsonl.gz` with its pinned manifest). Reactivation is idempotent: zero row writes when the verified package is already active.
5. Validate: entries for a known date, one recipe portion, measurements and workouts. Measured recovery time in the deterministic DR exercise: 10 ms owner bundle + 1,649 ms catalog reinstall (`docs/evidence/rc4-dr-exercise.json`).

## Catalog rollback
1. Rollback restores the exact rows and active-version mappings captured before the replacing activation; personal entries referencing retained versions are never lost (browser evidence: `rollbackPreservesPersonalCatalogEntryAndDoesNotLoseReferencedVersion` PASS).
2. After a failed or interrupted activation the database is atomic — either fully inactive or fully active. Retry the activation; quota-injection and reload-interruption evidence confirm exact recovery.
3. Never manually edit IndexedDB rows. If metadata is inconsistent, the reconciliation path degrades catalog status rather than falsely claiming completeness; reinstalling the verified package recovers exact state.

## Service worker upgrade/rollback
- Distinct builds carry distinct cache names (`form-shell-build-*`); upgrade activates the new shell, rollback restores the previous one, and unrelated caches are preserved. Evidence: 9/9 Chromium checks for the final build.
