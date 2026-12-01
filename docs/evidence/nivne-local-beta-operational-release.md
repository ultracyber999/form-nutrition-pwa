# NIVNE Local Beta operational-release evidence

## Scope

Feature development remains frozen at the reviewed baseline. This pass implements only the requested operational corrections: auth refresh retry, external-provider disablement, browser-test artifact exclusion, genuine offline restoration and distinct-build upgrade/rollback validation.

## Final build and artifact

- Build fingerprint: `form-shell-build-b738ffedb9b3`
- Static artifact: `.tmp/nivne-local-beta-static.tar.gz`
- Artifact SHA-256: `454b9e08c43c739df28d275f477819b2ba0fbb792d2324b792478733c825ab70`
- Distinct prior build used for upgrade/rollback evidence: `form-shell-build-e2ca96c19d5a`

## Executable evidence

- Web unit tests: 31 passed, including transient refresh failure followed by successful retry and stale refresh response rejection.
- API/provider mocked boundary: 34/34 PASS, including default-disabled keyless Open Food Facts and default-deny vision.
- Chromium distinct-build validation: 9/9 PASS — `docs/evidence/staging-build-validation-chromium.json`.
- WebKit distinct-build validation: 9/9 PASS — `docs/evidence/staging-build-validation-webkit.json`.
- Both browser reports include offline navigation with restored profile/entry state, backup restore, distinct-build upgrade, distinct-build rollback, static `/api` absence, test-utility cache exclusion and security headers.
- Full raw CI log: `docs/evidence/nivne-local-beta-ci.log` after commit.

## Explicit non-claims

No public/protected deployment was performed. No production origin/project was modified. No external provider was activated. No cloud synchronization was enabled. No personal records were uploaded. Browser evidence is local synthetic evidence, not physical-device owner acceptance.
