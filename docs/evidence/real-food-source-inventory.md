# Real food-data source inventory and licensing gate

Date: 2026-12-03. Scope: production-engineering RC1 data-integrity remediation.

## Implemented USDA CC0 sources

### Foundation Foods 2026-10-29

- Source: `https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip`
- ZIP SHA-256: `dd414cc9f1a132626bad354ef6655972c78b44aff14f16114dc899708663c579`
- Rows adapted/normalized: 424/424.
- Adapter: `scripts/adapt-usda-foundation.mjs`.

### SR Legacy 2018-04

- Source: `https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_json_2018-04.zip`
- ZIP SHA-256: `0fe8ae486a2c8eb42cb96413f058deb51863a46c8fb8eeb4b1fb45006dd338ef`
- Rows adapted: 7,793 using bounded-memory object streaming.
- Adapter: `scripts/adapt_usda_fdc_json.py`.

### FNDDS Survey 2024-10-31

- Source: `https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_json_2024-10-31.zip`
- ZIP SHA-256: `dfb06ae7ddc397ccd570b91c14b75438ab2ba39f64f22d321f61d4a52a77f3eb`
- Rows adapted: 5,432 using bounded-memory object streaming.
- Adapter: `scripts/adapt_usda_fdc_json.py`.

USDA/FDC data is used as the initial CC0-style unrestricted data foundation, with attribution and source provenance preserved rather than removed.

## Verified nutrient identity mapping

The adapters use FDC nutrient IDs, not nutrient numbers. The compact projection is governed by `packages/contracts/src/nutrient-registry.json`; analytics keys currently cover calcium, iron, magnesium, potassium, sodium, zinc, vitamin D, vitamin C and vitamin B12:

| Nutrient | ID | Number |
|---|---:|---:|
| Protein | 1003 | 203 |
| Total lipid/fat | 1004 | 204 |
| Carbohydrate by difference | 1005 | 205 |
| Traditional energy | 1008 | 208 |
| Fiber, total dietary | 1079 | 291 |
| Atwater general energy | 2047 | 957 |
| Atwater specific energy | 2048 | 958 |
| Zinc | 1095 | 309 |
| Vitamin D (D2 + D3) | 1114 | 328 |
| Vitamin C, total ascorbic acid | 1162 | 401 |
| Vitamin B-12 | 1178 | 418 |

Energy selection is explicit: prefer traditional FDC energy 1008; fall back to Atwater specific 2048, then Atwater general 2047. Missing energy is never invented. Both Atwater values are preserved when present.


## Exact source-to-runtime field mapping

| USDA source field | Runtime field | Policy |
|---|---|---|
| `fdcId` | `source.externalId` plus deterministic version identity | Preserved as source identity only; never treated as a GTIN. |
| `description` | `name` | Official text is preserved up to the runtime 220-character bound; no cosmetic rewrite. |
| `foodNutrients[].nutrient.id` | nutrient detail key `fdc-<id>` and macro selector | FDC nutrient ID is authoritative. |
| `foodNutrients[].nutrient.number` | `micronutrients.fdc-<id>.sourceNumber` | Preserved as provenance but never used for macro selection. |
| `foodNutrients[].amount` | `nutrients.<macro>` for validated nonnegative macros; otherwise null | Missing or analytically invalid negative source values are not invented. |
| `foodNutrients[].nutrient.unitName` | `micronutrients.fdc-<id>.unit` | Preserved per nutrient detail. |
| `foodNutrients[].foodNutrientDerivation` | `micronutrients.fdc-<id>.derivation/measured` | Preserved when present. |
| energy nutrient IDs 1008/2048/2047 | `nutrients.kcal` and `energySelection` | Prefer 1008, then 2048, then 2047; selected source is explicit. |
| `foodPortions[]` | `householdServings[]`; first positive bounded gram weight also seeds `servingGrams` | Nonpositive or out-of-runtime-bound portions are omitted rather than coerced. |
| `publicationDate` | `sourcePublicationDate` | Source metadata only. |
| `foodCategory.description` / `wweiaFoodCategory` | `category` | Source metadata only. |
| input archive bytes | manifest `zipSha256` | Release-gate checksum. |
| adapter JSONL bytes | manifest `inputSha256` | Separated from ZIP checksum. |
| curated exact/concept Hebrew maps | `localizedNames.he` / Hebrew aliases | Exact rows are curated by FDC ID; concept aliases improve recall without replacing the official English display name. |

## Reproducible commands

```bash
node scripts/adapt-usda-foundation.mjs --input .tmp/real-food-sources/foundation-2026-10-29.zip --output .tmp/usda-foundation-raw.jsonl --manifest .tmp/usda-foundation-manifest.json
python3 scripts/adapt_usda_fdc_json.py --input .tmp/real-food-sources/sr-legacy-2018-04.zip --output .tmp/usda-sr-legacy-raw.jsonl --manifest .tmp/usda-sr-legacy-manifest.json --release 2018-04 --source-url https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_json_2018-04.zip
python3 scripts/adapt_usda_fdc_json.py --input .tmp/real-food-sources/fndds-survey-2024-10-31.zip --output .tmp/usda-fndds-raw.jsonl --manifest .tmp/usda-fndds-manifest.json --release 2024-10-31 --source-url https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_survey_food_json_2024-10-31.zip
node scripts/food-catalog-etl.mjs --input .tmp/usda-foundation-raw.jsonl --output .tmp/usda-foundation-normalized.jsonl --report .tmp/usda-foundation-etl-report.json --manifest .tmp/usda-foundation-manifest.json --timestamp 2026-10-29T00:00:00.000Z
node scripts/food-catalog-etl.mjs --input .tmp/usda-sr-legacy-raw.jsonl --output .tmp/usda-sr-legacy-normalized.jsonl --report .tmp/usda-sr-legacy-etl-report.json --manifest .tmp/usda-sr-legacy-manifest.json --timestamp 2019-04-01T00:00:00.000Z
node scripts/food-catalog-etl.mjs --input .tmp/usda-fndds-raw.jsonl --output .tmp/usda-fndds-normalized.jsonl --report .tmp/usda-fndds-etl-report.json --manifest .tmp/usda-fndds-manifest.json --timestamp 2024-10-31T00:00:00.000Z
python3 scripts/build_usda_core_catalog.py --foundation .tmp/usda-foundation-normalized.jsonl --sr-legacy .tmp/usda-sr-legacy-normalized.jsonl --fndds .tmp/usda-fndds-normalized.jsonl --output .tmp/usda-combined-compact.jsonl --gzip-output apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz --manifest apps/web/public/catalog/usda-fdc-core-2026-01-manifest.json
python3 scripts/validate_usda_core_quality.py
```

## Licensing gates not yet cleared

- Israeli National Nutrition Database: the public page returned HTTP 403 to automated inspection in this environment, so actual files, schema, update date and redistribution permission remain unverified. No rows are packaged.
- Open Food Facts: ODbL and separate content/image licensing require explicit governance. No OFF snapshot is bundled and the keyless runtime barcode endpoint remains disabled in the static beta.

## Artifact policy

- Full compressed adapter and normalized evidence artifacts live under `docs/evidence/real-food-catalog/`.
- The browser-installable compact package is `apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz`; it retains macro details plus registry-selected micronutrient/provenance fields for runtime size control. Full evidence artifacts remain separate.
- Synthetic catalog rows remain fixtures/benchmarks only and are not represented as real source data.
