# Production Engineering RC1 — USDA data-integrity remediation

Date: 2026-12-03. Branch: `nivne/production-engineering-rc1`. Final validated build fingerprint: `form-shell-build-83cdc32cdcc2`.

This pass corrects the independently rejected USDA catalog rather than activating the defective original artifact. It is a data-engineering checkpoint, not completion of the complete production program.

## PE closure summary

| Gate | Disposition | Evidence |
|---|---|---|
| PE-01 nutrient mapping | PASS | Adapters use FDC nutrient IDs 1003/1004/1005/1008/1079 and preserve Atwater IDs 2047/2048. Hummus FDC 321358 reconciles exactly to 229 kcal, 7.35g protein, 14.9g carbohydrate, 17.1g fat and 5.4g fiber per 100g. |
| PE-02 reproducible ETL | PASS | Bounded-memory adapters, deterministic ETL, compressed source-to-normalized evidence and pinned manifests cover Foundation, SR Legacy and FNDDS. |
| PE-03 preparation classification | PASS | Conservative classification is evidence-based; 7,554 of 13,649 rows remain explicit `unknown` rather than being assumed raw. |
| PE-04 GTIN identity | PASS | Runtime indexing uses only the explicit validated `gtin` field. Current USDA package has zero GTIN rows and zero collisions; FDC IDs are never treated as GTINs. |
| PE-05 migration ordering | PASS | Historical malformed bar-mass rows are deeply repaired before strict parsing at IndexedDB, live-state and import boundaries. |
| PE-06 exact historical evidence | PASS | Comparable-history selection rejects approximate/missing facts and incompatible segment semantics. |
| PE-07 invalid negative source values | PASS | Ten Foundation rows preserve negative carbohydrate source values in provenance; runtime carbohydrate is null and quality issues are explicit. None becomes a usable macro. |
| PE-08 Hebrew localization | PARTIAL | 45 exact reviewed localizations plus curated Hebrew concept aliases cover 8,427 rows. Golden-query and browser search regressions pass, but exact Hebrew display localization is not comprehensive. |
| PE-09 immutable nutrition versioning | PASS | Deterministic semantic identity includes micronutrients, quality issues, portions, localization, energy provenance and source version. |
| PE-10 acceptance governance | PASS | Matrix uniqueness validation passes over 116 unique rows. |

## Expanded real catalog

Components:

- USDA Foundation Foods `2026-10-29`: 424 adapted / 424 normalized / 0 rejected.
- USDA SR Legacy `2018-04`: 7,793 adapted / 7,793 normalized / 0 rejected.
- USDA FNDDS Survey `2024-10-31`: 5,432 adapted / 5,432 normalized / 0 rejected.
- Combined compact runtime package: 13,649 rows, gzip SHA-256 `de0f8d4187c0bda7846b6e2389a220a20497a766bbbc031444df59503a739925`, uncompressed normalized SHA-256 `5d01ada625cd96724b0fc0a354de18916231f31a5a641cd9f2344d29a8942ffe`.

Macro availability in the normalized package:

- kcal 13,598
- protein 13,631
- carbohydrate 13,588
- fat 13,617
- fiber 12,896

These are source-backed availability counts, not fabricated completeness. Missing values remain unknown.

Energy-selection counts: traditional FDC energy 1008 in 13,319 rows, Atwater specific 2048 in 200 rows, Atwater general 2047 in 79 rows. Missing energy remains missing.

## Data-quality release gate

`python3 scripts/validate_usda_core_quality.py` passes over committed compressed artifacts and reports:

- zero macro mismatches between adapter output and normalized rows;
- zero catastrophic macro loss;
- zero GTIN collisions;
- 786 rows with explicit quality issues;
- negative-carbohydrate provenance preserved without usable negative macros;
- preparation, Hebrew coverage and energy-selection distributions.

The validator independently caught and was corrected for a normalized external-ID lookup defect; current output is `docs/evidence/real-food-catalog/usda-core-2026-01-quality-report.json`.

## Runtime import, persistence and catastrophic-loss evidence

`docs/evidence/usda-browser-catalog-validation.json` uses Chromium, production build `form-shell-build-83cdc32cdcc2` and real browser IndexedDB:

- exact activation of 13,649 rows with zero quarantines;
- activation measured at approximately 1.515s in this VM browser run;
- Hebrew and English searches operational;
- catalog plus a synthetic personal food entry persist across reload;
- rollback does not delete the personal entry or its referenced immutable food version.

This is browser IndexedDB evidence on this VM, not physical-device performance evidence.

## Search/performance measurements

`docs/evidence/real-food-search-benchmark.json` records fake-IndexedDB activation/index measurements. Browser validation separately records real-browser activation/search timings. These are single VM measurements, not device distributions.

## Release evidence

- Full CI: PASS, exit 0; raw log `docs/evidence/production-rc1-data-ci.log`.
- Browser catalog validation: 4/4 PASS.
- Distinct-build service-worker validation: 9/9 PASS in Chromium and 9/9 PASS in WebKit.
- Clean static artifact SHA-256: `9775f7285058601f9e40550e2cd69c18298356ca017a6e4edef2fe22e01fc45e`.
- Private source-map artifact SHA-256: `39349181e0807a85d7799ad2473b658b36fcbb12183ac943d115dfec9ba1c442`.
- The clean static artifact has no source maps, test utilities, source files, serverless functions or credentials; the USDA package is included and service-worker precached.

## Remaining non-completion

This checkpoint does not complete the full master production scope. Israeli redistribution remains blocked pending access/licensing verification; Open Food Facts remains unbundled pending ODbL/content governance; recipes/yield analytics, complete micronutrient intelligence, AI orchestration, production auth/cloud/security/backup/DR, physical-device benchmarks and owner acceptance remain open. No external provider, cloud sync, vision, personal data transfer, public deployment or production promotion was enabled.
