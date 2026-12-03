# Real food-data source inventory and licensing gate

Date: 2026-12-03. Implementation commit scope: production-engineering RC1 foundation.

## USDA FoodData Central Foundation Foods — implemented first package

- Source URL: `https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_foundation_food_json_2026-10-29.zip`
- Release inspected: `2026-10-29`; archive member `FoodData_Central_foundation_food_json_2026-10-29.json`.
- Downloaded archive SHA-256: `dd414cc9f1a132626bad354ef6655972c78b44aff14f16114dc899708663c579` (681 KiB).
- Records adapted: 424 Foundation foods; adapter rejects: 0; ETL accepted: 424; ETL quarantine: 0.
- License position used: USDA/FDC data is treated as CC0/public-domain style unrestricted data for this initial package. The adapter nevertheless preserves explicit attribution rather than removing provenance.
- Preserved in the raw adapter output: FDC external identity, publication date, category, serving gram weight when present, nutrient amounts per 100 g, nutrient units, derivation descriptions, data-point counts, measured/derived status where represented, source release and retrieval date.
- Artifact: `docs/evidence/real-food-catalog/usda-foundation-2026-10-29/` with manifest, adapter output, normalized catalog, ETL report and SHA-256 sums.

## Israeli National Nutrition Database — inspected, not redistributed

- Public dataset page: `https://data.gov.il/datasets/ministry-health/nutrition-database`.
- Direct automated inspection from this environment returned HTTP 403, so the actual files, schema, update date and reuse permission could not be verified here.
- Therefore no Israeli dataset rows are packaged or redistributed. This is an explicit licensing/provenance gate, not an implementation substitution.

## Open Food Facts — documented, not redistributed in this pass

- OFF data is subject to ODbL and product images/content may carry separate permissions. Namespace separation alone is not compliance.
- No OFF database snapshot is bundled in this pass. Runtime keyless barcode lookup remains disabled in the static beta.

## Non-substitution statement

Generated synthetic foods remain test fixtures and benchmark inputs only. They are not represented as real source data and are not part of the real normalized catalog artifact above.
