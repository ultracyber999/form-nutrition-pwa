# Security review and credential activation runbook

## Current controls implemented in source

- Provider secrets remain server-only; browser code receives no MiniMax/USDA/Supabase service-role secret.
- MiniMax/USDA endpoints require a verified Supabase owner token and fail closed when authentication/quota storage is unavailable.
- Origin host validation, bounded request/response sizes, explicit consent flags, exact model-ID entitlement checks, output shape validation and image magic-byte checks are implemented.
- Image inputs are re-encoded through canvas before upload; undecodable images and decoded images over 20MP/10000px dimension fail closed.
- Sync SQL revokes direct mutating table access, uses security-definer RPCs, server versions/timestamps, receipts, CAS conflicts, owner RLS, durable quotas and transaction-level writer serialization.
- Local mode remains operational without cloud authentication.

## Local PostgreSQL evidence

Docker PostgreSQL 16 execution evidence:
- `docs/evidence/sql-adversarial-results.log`
- `docs/evidence/sql-pagination-results.log`
- `docs/evidence/sql-concurrency-results.log`

Raw scripts are preserved beside them as `docs/evidence/sql-*.sql`.

Validated locally: idempotent migration, RPC apply, idempotency receipt, CAS conflict, direct-write denial, owner isolation, unauthenticated rejection, durable quota limit, 600-record ordered sequence without gaps, tombstone application, 2-writer concurrent batch execution without duplicate sequences.

## Remaining security gaps

1. Local PostgreSQL is not Supabase: exact Supabase JWT claim behavior, storage limits, edge runtime behavior and production RLS must still be verified live.
2. Pull pagination beyond 500 and conflict resolution are locally implemented/tested, but live remote browser synchronization remains unverified.
3. Durable quota migration is locally validated but not deployed.
4. Malicious-file coverage now includes malformed JSON, invalid magic bytes, oversized image payloads and oversized provider responses, but it is not a substitute for a dedicated media sandbox.
5. Multi-owner production deletion/revocation workflows require live Supabase verification.

## Credential activation runbook

Do not paste secrets into chat/source/logs. Configure them only in the approved deployment secret store:

1. Create/choose a private Supabase project and owner user.
2. Apply `supabase/migrations/202611270001_nivne_sync.sql` through the Supabase SQL editor or migration pipeline.
3. Set server environment variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `NIVNE_OWNER_USER_ID`, optionally `MINIMAX_API_KEY`, `MINIMAX_API_BASE_URL`, `USDA_FDC_API_KEY`.
4. Deploy edge/server endpoints to the approved preview environment.
5. Sign in as owner through the app magic-link flow; verify unauthenticated, expired-token and second-user requests return 401/403 and produce zero provider calls.
6. Run SQL adversarial statements against the live project using owner and second-user JWT contexts; compare expected results with the local raw logs.
7. Run provider synthetic smoke using non-personal fixtures only; verify exact `MiniMax-M3.1-Flash` model entitlement and structured output validation.
8. Only after independent approval consider production promotion.

Expected result: all negative tests fail closed, owner-only synthetic tests pass, no provider calls occur before authentication/quota success, and no personal data is uploaded.
