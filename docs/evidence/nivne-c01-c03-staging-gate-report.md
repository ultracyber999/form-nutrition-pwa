# NIVNE C01–C03 Narrow Staging-Gate Report

Baseline: `e5ef6018d1f153d170dc103d4427ef1b8eb36c71`.

## Implemented narrowly

- C01: pulled entities now update an atomic per-entity server-version/content ledger. Older pages cannot overwrite newer accepted state; conflicting same-version content is rejected. Conflict application can force the exact validated row after validation. Push receipts now require matching mutation ID, entity type, entity ID and base version. Added fresh-device regression: pulled v5 then local edit queues baseVersion 5.
- C02: catalog source identity now uses provider + nonempty external ID where present. Conflicting same external IDs are quarantined. Immutable row IDs include content/source-version digest while food identity remains stable. Reactivation uses idempotent `bulkPut`; rollback preserves rows referenced by food entries instead of physically deleting them.
- C03: token refresh is single-flight and cannot write after logout/session replacement. Sign-out clears the local token before remote revocation and returns honest revocation status. Settings displays remote-revocation failure honestly. Exact receipts are tested in the synchronization transport suite.
- B06 remains partial: no full decoded-pixel/decompression validator exists. Therefore image capability must remain disabled on any staging deployment until a maintained bounded decoder validation path is implemented. Existing 32/32 mocked API boundary checks still pass.

## Evidence

- Repository suite: 42 passed / 2 benchmark-mode skipped, including new pulled-v5 edit base regression.
- Web suite: 27 passed, including exact receipt/account-switch/lost-ack transport regressions.
- ETL validation: 8/8 pass.
- C02 independent external-ID regression output: `docs/evidence/c02-external-id-regression.json` — accepted 1, rejected 1, `conflicting_external_id`.
- API boundary validation: 32/32 pass.
- Acceptance matrix: 70 rows; 43 PASS / 20 PARTIAL / 7 BLOCKED.

## Staging deployment status

No protected staging deployment was created. There is no Vercel/deployment credential or approved isolated project in this environment. Creating an unauthenticated public preview is prohibited, so deployment is a genuine access/approval blocker rather than unfinished local engineering. The approval-gated plan remains `docs/evidence/protected-synthetic-staging-plan.md`.

Required before deployment: exact approved target project/origin, platform access credential configured outside chat/repo, protection enabled before exposure, synthetic-only empty services, image provider capability disabled, and no production alias/project modification.

## Remaining narrow gaps

- Exact multi-version conflict selection/reconfirmation and coordination with in-flight push are not fully proven.
- Active-version index/search separation is incomplete; current catalog implementation preserves immutable rows but does not yet implement the complete active-version model.
- Dedicated auth-client out-of-order refresh/signout unit tests remain incomplete.
- Full decoded-pixel image validation absent; image capability must remain disabled.
- Service-worker-enabled offline/update/rollback browser validation and actual protected deployment remain outstanding.
