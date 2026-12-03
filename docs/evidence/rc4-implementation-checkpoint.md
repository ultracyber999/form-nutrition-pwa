# RC4 Implementation Checkpoint (partial — not production readiness)

Base commit: `5676c6cefb5d8766a6508c482bc29cc17461b4c9` (RC3), ancestry from `edf0a93c77c691c1d0e92df9e4c178ce5bde9471` verified. Parallel workflow `wfr-05078034e41e4bdca6a69eb4fcf32f08` failed with organization `out_of_quota`; implementation proceeded directly in this session.

## Implemented and evidenced

### A. Portable personal backup (partial)
- `schemaVersion: 2` export bundle with `catalogPackages` references recording provider, packageId, packageHash, normalized/gzip/manifest SHA-256, source versions and restoration requirement (`reinstall-verified-package`).
- Unreferenced reproducible official rows (`usda-fdc`) are excluded from the portable export; every official version referenced by diary entries, meal templates or recipes is retained with full nutrient/micronutrient provenance.
- Backward compatibility: schemaVersion 1 bundles still import (union schema).
- Executable evidence (`real-food-catalog.test.ts`): real 13,649-row activation, export < 20 MiB, exactly 1 referenced USDA row retained, fresh restore exact nutrient/micronutrient equality, templates/measurements/check-ins restored, duplicate replace-import idempotent, corrupted input rejected without replacing valid owner state.
- NOT yet evidenced: storage-exhaustion mid-transaction, worker termination during restore, restore-with-catalog-reinstall workflow.

### B. Catalog transactional safety (partial)
- Idempotency is now based on active-version identity fingerprints (`activeVersionFingerprint` = SHA-256 of stable-stringified active-version mapping), not total provider-row counts.
- Verified same-package reactivation is a transaction-internal no-op: no row rewrites, no rollback snapshot replacement. Concurrent identical activations both resolve because the second detects the first's committed fingerprint inside the transaction.
- Pre-parse fast path verifies mapping fingerprint before parsing JSONL.
- Chromium benchmark evidence: reactivation p50 457.6ms / p95 470.8ms vs RC3 p50 6431.2ms; no rewrite.
- Real Chromium cross-tab evidence (6/6 validation PASS): two tabs activating the identical package concurrently both fulfilled; exactly 13,649 stored rows, exact active-version mapping entries, fingerprint present, personal entry preserved — no duplication or rollback replacement.
- NOT yet evidenced: rollback during pending activation, worker termination, reload during import, quota failure injection.

### C. Memory/performance (partial)
- `listFoods()` now streams rows with `.each()` and caches compact search representations that drop full micronutrient/provenance payloads for catalog rows; full rows remain in IndexedDB and are fetched lazily by immutable version ID for diary/recipe writes.
- Loader-level early verified reactivation: exact verified package skips decompression/parsing entirely (gzip hash + stored fingerprint check).
- Benchmark (real 13,649 rows, Chromium, 3 trials): activation p50 2224.5ms, reactivation p50 457.6ms, cold search p50 948.2ms; warm search unchanged (p95 ≤1ms in RC3 harness).
- Heap remains high (~257MB high-water after cold search) because benchmark reactivation decodes the 59MB JSONL string in the harness; streaming incremental parsing is NOT implemented. Memory reduction is not yet demonstrated.
- WebKit crash investigation not performed.

### D. Context-aware segmentation (implemented for reproduced regressions)
- Attached Hebrew ו is no longer split blindly: `יוגורט וניל` stays one item, `וופל` stays one item, `וביצים`/`ו-2` still split when the vav-stripped remainder is a plausible catalog food or explicit quantity.
- `with/and/עם` only start a new item when the following segment carries its own quantity; `100g chicken breast with skin` stays one item.
- Generic `שמן` no longer resolves to almond oil: oil identity without type terms is ambiguous.
- Added `וניל`→vanilla modifier and waffle identity. Regression tests: 39/39 web tests pass including all four RC4-reproduced cases; RC3 multi-item scenarios still pass.

### E. Nutrition intelligence (partial)
- `trackedMicronutrients` in domain now derives IDs/units from the contracts `nutrient-registry.json` instead of duplicated literals. 180/180 domain tests pass.
- Registry consumption in ETL script, adapters, UI and assistant not yet unified; recipe/yield/retained-oil analytics not completed.

## Not implemented in this checkpoint
Assistant tool expansion (F), production infrastructure (G), product polish refresh (H), streaming/bounded parsing, worker-based indexing comparison, cross-tab concurrency browser tests, storage-exhaustion/interruption evidence, physical-device measurements.

No external providers, cloud sync, vision, personal data or deployment were enabled.
