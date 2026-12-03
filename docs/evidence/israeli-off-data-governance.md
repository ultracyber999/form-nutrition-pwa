# Israeli food-data and Open Food Facts governance gate

Date: 2026-12-03. Scope: production RC3. No external provider was activated.

## Israeli national nutrition dataset

Status: **blocked / not licensed**.

Automated access to the public Ministry of Health dataset page returned HTTP 403 in the implementation environment, so the exact downloadable artifact, schema, revision date, nutrient identifiers, portion data and redistribution/license terms could not be independently verified. The application therefore does **not** package, transform, relabel or infer Israeli national rows.

Required before integration:

1. Written or publicly posted license terms permitting local redistribution/transformation, or an explicit owner-approved use limitation.
2. Authoritative artifact URL and checksum/revision metadata.
3. Exact nutrient-unit and preparation-state mapping, including handling of unknown values.
4. Source row identifiers stable enough for immutable food-version provenance.
5. A reviewed Israeli concept layer that preserves official source values and does not present an American USDA row as an exact Israeli branded product.

Until those gates pass, Israeli-language retrieval may use concept aliases over authoritative USDA rows only as *approximate generic candidates*, with ambiguity retained where exact percent/product composition cannot be proven.

## Open Food Facts

Status: **contract prepared; redistribution/runtime integration disabled**.

Relevant obligations: the Open Food Facts database is ODbL-1.0; product images and some contributed content can have separate licensing/attribution requirements. A local redistributed snapshot or derived database may trigger attribution and share-alike obligations. The static beta therefore keeps the keyless barcode endpoint disabled and does not bundle OFF rows.

Prepared boundary:

- `packages/domain/src/foodIntegration.ts` exposes only a contract-level normalizer.
- `gtin` is validated and never inferred from FDC IDs.
- Every candidate is `requiresConfirmation: true`; remote values never write directly to diary facts.
- Raw provenance, retrieval time, license notice and source ID must remain attached.
- OFF rows must remain provider-separated from USDA and owner backup data.

Required before any future activation:

1. Owner-approved legal review of ODbL attribution/share-alike implications for the exact deployment form.
2. Separate snapshot import manifest with checksum, extraction date, license text and row-count/quality gates.
3. Quarantine for malformed/missing nutrient values; no fabricated product-specific nutrition.
4. Owner-visible source labeling and candidate confirmation.
5. A rollback artifact independent of personal diary rows.

## Curated Israeli concept-layer policy

The current implementation is intentionally a **concept/retrieval layer**, not a nutritional substitute database. Hebrew names and modifiers improve recall over authoritative source rows. Exact percent-specific dairy requests remain ambiguous when the catalog lacks a matching verified product. No exact Israeli branded product nutrition is invented.
