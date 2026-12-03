# RC3 implementation checkpoint — Israeli intelligence, nutrient registry and activation durability

Date: 2026-12-03. Branch baseline: `edf0a93c77c691c1d0e92df9e4c178ce5bde9471`.

## Closed in this checkpoint

- Israeli food concept retrieval: development corpus 66/66 and independent holdout corpus 108/108 pass top1/top5, preparation, status/ambiguity and forbidden-candidate gates. Corpora contain realistic bilingual Israeli daily-food queries and multi-item conversational browser regressions.
- The reproduced percent/modifier cases are handled without fabricating exact Israeli products. Numeric and Hebrew word percent forms preserve ambiguity when exact verified composition is unavailable. Unrelated/ambiguous behavior remains fail-closed.
- Multi-item conversational splitting supports Hebrew `עם`/attached `ו` and English `with`/`and`; unresolved quantity or ambiguity blocks commit.
- Shared nutrient registry added at `packages/contracts/src/nutrient-registry.json`; runtime analytics now include zinc, vitamin D, vitamin C and vitamin B12 with exact USDA FDC IDs. Rebuilt compact catalog coverage: vitamin C 12,881 rows; B12 12,620; vitamin D 10,694; zinc 13,233.
- Official USDA manifest SHA-256 is generated into the web build and verified before archive use.
- Verified same-package activation is idempotent: exact hash/package metadata short-circuits without rewriting rows or rollback snapshots, with repository regression coverage.
- Catalog cache invalidation now uses BroadcastChannel and passes real Chromium cross-tab validation: a tab with a stale 32-row cache observes all 13,649 activated USDA rows.
- Full CI passes with browser validation 5/5, including exact activation, Hebrew/English search, persistence, rollback and cross-tab invalidation.
- Israeli/OFF licensing boundary documented in `docs/evidence/israeli-off-data-governance.md`; neither source was activated.

## Evidence files

- Raw CI: `docs/evidence/rc3-ci-raw.txt` — exit 0.
- Israeli evaluations: `docs/evidence/israeli-development-evaluation.json`, `docs/evidence/israeli-holdout-evaluation.json`.
- Browser catalog validation: `docs/evidence/usda-browser-catalog-validation.json` — 5/5 PASS.
- Acceptance matrix: `docs/evidence/nivne-remediation-acceptance-matrix.csv` — 133 unique IDs.
- Static packaging: `docs/evidence/static-packaging-report.json`.

## Honest incomplete RC3 scope

This is not the complete production RC3 program. Repeated benchmark evidence exists for Chromium at 13,649/25,000/100,000 rows and WebKit at 25,000 rows. WebKit crashed in the 13,649 and 100,000-row trials, so those rows are explicitly incomplete rather than extrapolated. Chromium warm-search p95 remained 0.5–0.6ms, but activation/reactivation and memory remain major product responsiveness costs; worker comparison evidence remains incomplete. Interrupted import/storage-exhaustion durability, persisted/incremental index evaluation, complete recipe/yield analytics, assistant tool expansion, production infrastructure/DR, physical-device measurements, visual matrix refresh and owner acceptance remain open. No external provider, cloud sync, vision, personal data, public deployment or production promotion was enabled.
