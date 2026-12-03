#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

image=${NIVNE_TEST_POSTGRES_IMAGE:-mirror.gcr.io/library/postgres@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a}
artifact=$(mktemp -d)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null; fi
  rm -rf -- "$artifact"
}
trap cleanup EXIT

# Require an existing image and isolate even the container from network access.
container=$(docker run --pull=never --detach --rm --network none --env POSTGRES_HOST_AUTH_METHOD=trust "$image")
for (( attempt=0; attempt<60; attempt++ )); do
  # The default entrypoint starts a temporary socket-only server while initializing.
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null
psql_local() {
  docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -U postgres "$@"
}

psql_local -q < supabase/tests/bootstrap.sql
psql_local -q -1 < supabase/migrations/202611270001_nivne_sync.sql
psql_local -q <<'SQL'
set role authenticated;
set request.jwt.claim.sub = '92000000-0000-4000-a000-000000000001';
do $$
begin
  assert (select action from public.nivne_apply_sync_operations(
    '[{"entityType":"foodEntry","entityId":"fixture-row","operation":"create","baseVersion":0,"schemaVersion":1,"mutationId":"rc1-receipt","payload":{"fixture":1}}]'
  )) = 'applied';
end;
$$;
SQL
psql_local -q -1 < supabase/migrations/202611270002_nivne_production_boundary.sql
psql_local -q <<'SQL'
insert into public.nivne_owner_enrollment(owner_id, environment)
values ('92000000-0000-4000-a000-000000000001', 'staging');
SQL
psql_local -q < supabase/tests/verify.sql
printf '%s\n' 'Owner-only grants, migration compatibility, receipts, conflict rebase, atomic rollback and quota checks passed.'

race() {
  psql_local -Atq -v mutation="$1" <<'SQL'
set role authenticated;
set request.jwt.claim.sub = '92000000-0000-4000-a000-000000000001';
select action from public.nivne_apply_sync_operations(jsonb_build_array(jsonb_build_object(
  'entityType', 'foodEntry', 'entityId', 'concurrent-row', 'operation', 'create',
  'baseVersion', 0, 'schemaVersion', 1, 'mutationId', :'mutation', 'payload', jsonb_build_object('fixture', :'mutation')
)));
SQL
}
race concurrent-a > "$artifact/race-a" &
first=$!
race concurrent-b > "$artifact/race-b" &
second=$!
wait "$first"
wait "$second"
test "$(sort "$artifact/race-a" "$artifact/race-b")" = $'applied\nconflict'
printf '%s\n' 'Concurrent writers produced one applied result and one conflict.'

snapshot() {
  psql_local -Atq -d "$1" <<'SQL'
select 'entities', count(*), sha256(convert_to(string_agg(to_jsonb(e)::text, E'\n' order by change_sequence), 'UTF8')) from public.nivne_entities e
union all
select 'conflicts', count(*), sha256(convert_to(string_agg(to_jsonb(c)::text, E'\n' order by id), 'UTF8')) from public.nivne_sync_conflicts c
union all
select 'receipts', count(*), sha256(convert_to(string_agg(to_jsonb(r)::text, E'\n' order by owner_id, mutation_id), 'UTF8')) from public.nivne_sync_receipts r
union all
select 'quotas', count(*), sha256(convert_to(string_agg(to_jsonb(q)::text, E'\n' order by owner_id, quota_day, quota_key), 'UTF8')) from public.nivne_api_quotas q
union all
select 'enrollment', count(*), sha256(convert_to(string_agg(to_jsonb(o)::text, E'\n' order by singleton), 'UTF8')) from public.nivne_owner_enrollment o
union all
select 'sequence', last_value, null from public.nivne_change_sequence;
SQL
}
docker exec "$container" pg_dump -U postgres --format=custom postgres > "$artifact/nivne.dump"
(cd "$artifact" && sha256sum nivne.dump > nivne.dump.sha256 && sha256sum --check nivne.dump.sha256)
cp "$artifact/nivne.dump" "$artifact/corrupted.dump"
printf '\ncorruption fixture\n' >> "$artifact/corrupted.dump"
test "$(sha256sum < "$artifact/corrupted.dump" | cut -d ' ' -f1)" != "$(cut -d ' ' -f1 "$artifact/nivne.dump.sha256")"
docker exec "$container" createdb -U postgres recovery
docker exec -i "$container" pg_restore -U postgres --exit-on-error --single-transaction -d recovery < "$artifact/nivne.dump"
snapshot postgres > "$artifact/original.snapshot"
snapshot recovery > "$artifact/recovery.snapshot"
diff -u "$artifact/original.snapshot" "$artifact/recovery.snapshot"
printf '%s\n' 'Backup checksum, corruption detection, restore, and data plus sequence comparison passed.'

psql_local -q -d recovery < supabase/tests/verify-erasure.sql
snapshot postgres > "$artifact/original-after-erasure.snapshot"
diff -u "$artifact/original.snapshot" "$artifact/original-after-erasure.snapshot"
printf '%s\n' 'Recent-auth erasure passed on the restored database. The source database was unchanged.'
