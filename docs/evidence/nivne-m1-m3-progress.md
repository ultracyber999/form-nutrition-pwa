# NIVNE M1-M3 implementation evidence

## Implemented vertical slice

- Canonical workout schema with nullable unknown load/repetitions, exact/counted/estimated volume separation, provenance, segment-level failure/RIR, group-level legacy uncertainty, drop segments and revisioned sessions.
- Deterministic legacy native/archive adapters with stable IDs and original provenance.
- Atomic revision-checked canonical writes and atomic workout+Live-state persistence.
- Canonical export/import/restore compatibility with legacy fields preserved for older backups.
- Deterministic Hebrew/English Live parser, proposal cards, clarification without mutation, contextual inherited-load labeling, correction, undo, finish, offline query, image disabled state and interruption recovery.
- Deterministic progression policy module; advisory only, no automatic target mutation.
- Time-stamped committed sets and a visible rest timer derived from the latest committed set.
- Golden numerical fixture/oracle copied into `fixtures/` and executed through application domain code.

## Current executable counts

- Domain: 92/92 tests PASS.
- Data: 19/19 tests PASS.
- Golden numerical cases: all 19 PASS in application tests and independently in `python3 fixtures/verify-golden.py`.
- Live browser validation: 13/13 PASS in Chromium production build `form-shell-build-f66306705af8` with real IndexedDB and synthetic data.

## Evidence artifacts

- `docs/evidence/nivne-live/validation-report.json`
- `docs/evidence/nivne-live/live-select-proposal.png`
- `docs/evidence/nivne-live/live-first-set-receipt.png`
- `docs/evidence/nivne-live/live-completed.png`
- `fixtures/golden-cases.json`
- `fixtures/verify-golden.py`
- `fixtures/oracle-results.txt`

## Full local CI

`pnpm run ci` PASS immediately before packaging: lint, strict typecheck, 139 tests, production build. Service-worker cache `form-shell-build-f66306705af8`.

## Open gaps

M4 account/auth/sync/provider integration, M4B provider-backed Fuel workflows, complete premium UX integration, WebKit/browser-engine matrix, physical-device acceptance, and release hardening remain unfinished or blocked as applicable. No personal data, credentials, cloud provider, or production deployment was used.
