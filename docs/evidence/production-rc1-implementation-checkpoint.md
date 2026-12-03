# Production Engineering RC1 — implementation checkpoint

Baseline: `517b0194fc27950ec81914a653348b917e5c1552`, build `form-shell-build-9fe85e4830fd`, immutable rollback preserved.
Branch: `nivne/production-engineering-rc1`.

## Implemented in this pass

1. Bar-mass invariant closure: canonical schema rejects plate-per-side rows with neither explicit bar mass nor explicit unknown-bar-mass uncertainty. Calculation preserves the plate subtotal but marks malformed legacy rows incomplete. Repository boundaries repair historical malformed rows by explicit uncertainty rather than deleting evidence.
2. Live historical comparison closure: shared domain selection now requires a real exact current reference segment, completed historical sessions, exercise identity/configuration compatibility and exact segment-level load semantics. Mixed units, unilateral/bilateral mismatch and unknown bar mass are rejected.
3. Real USDA Foundation Foods data foundation: official `2026-10-29` JSON archive downloaded and inspected; executable adapter and reproducible ETL produce 424 real normalized rows with zero adapter/ETL rejects. Source manifest, normalized artifact, adapter output, quality report and checksums are committed.
4. Food model provenance: food versions can retain detailed micronutrient amount/unit/derivation/data-point provenance without conflating those details with authoritative macro arithmetic.
5. Search robustness: exact leading-zero barcode identity, exact/prefix matching, Hebrew aliases, simple transliteration, bounded typo tolerance and rejection of unrelated queries. Executable regression tests added.
6. Licensing gate: Israeli dataset was not redistributed because automated inspection was blocked and licensing could not be verified; Open Food Facts remains unbundled pending explicit ODbL/content-license handling.

## Explicit non-completion

This is not the complete production-engineering program. Real-data scale targets, full recipes/nutrition intelligence, performance distributions, AI provider activation, production auth/cloud topology, backup disaster recovery, deployed verification and physical owner acceptance remain open. No external provider, cloud sync, vision, production deployment or personal-data import was enabled.

## Evidence

- Contract/domain/data/web typecheck and targeted tests pass locally.
- Full CI output: `.tmp/production-rc1-ci.log` until committed as final evidence.
- Real-food inventory: `docs/evidence/real-food-source-inventory.md`.
- USDA artifact: `docs/evidence/real-food-catalog/usda-foundation-2026-10-29/`.
