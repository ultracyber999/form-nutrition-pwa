-- Operators enroll exactly one pre-existing auth user after applying this migration.
create table public.nivne_owner_enrollment (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null references auth.users(id) on delete cascade,
  environment text not null check (environment in ('staging', 'production')),
  disabled_at timestamptz
);
alter table public.nivne_owner_enrollment enable row level security;
revoke all on public.nivne_owner_enrollment from public, anon, authenticated;

create function public.nivne_is_owner()
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists (
    select 1 from public.nivne_owner_enrollment
    where owner_id = auth.uid() and disabled_at is null
  );
$$;

create function public.nivne_owner_ready(expected_environment text)
returns boolean language sql stable security definer set search_path = pg_catalog as $$
  select exists (
    select 1 from public.nivne_owner_enrollment
    where owner_id = auth.uid() and disabled_at is null and environment = expected_environment
  );
$$;
revoke all on function public.nivne_is_owner(), public.nivne_owner_ready(text) from public, anon;
grant execute on function public.nivne_is_owner(), public.nivne_owner_ready(text) to authenticated;

revoke all on public.nivne_entities, public.nivne_sync_conflicts,
  public.nivne_sync_receipts, public.nivne_api_quotas from public, anon, authenticated;
grant select on public.nivne_entities to authenticated;
create policy nivne_entities_enrollment_gate on public.nivne_entities
  as restrictive for select to authenticated using ((select public.nivne_is_owner()));

create or replace function public.nivne_consume_task_quota(task text)
returns integer language plpgsql security definer set search_path = pg_catalog as $$
declare
  used_now integer;
  selected_key text := task || '_daily';
  quota_limit integer;
begin
  -- Use the same lock as sync writes and erasure so no old request recreates data after deletion.
  perform pg_advisory_xact_lock(hashtext('nivne_sync_write_order'));
  if not public.nivne_is_owner() then
    raise exception 'owner_required' using errcode = '42501';
  end if;
  quota_limit := case task
    when 'minimax' then 100
    when 'usda_food_search' then 200
    when 'food_lookup' then 300
    when 'sync_pull' then 2000
    when 'sync_push' then 4000
  end;
  if quota_limit is null then
    raise exception 'quota_task_not_allowed' using errcode = '22023';
  end if;
  insert into public.nivne_api_quotas as quota(owner_id, quota_day, quota_key, used, updated_at)
  values(auth.uid(), (statement_timestamp() at time zone 'UTC')::date, selected_key, 1, now())
  on conflict on constraint nivne_api_quotas_pkey
  do update set used = quota.used + 1, updated_at = now()
  where quota.used < quota_limit
  returning used into used_now;
  return coalesce(used_now, -1);
end;
$$;
revoke all on function public.nivne_consume_task_quota(text) from public, anon;
grant execute on function public.nivne_consume_task_quota(text) to authenticated;

alter table public.nivne_sync_receipts add column request_digest bytea;
alter function public.nivne_apply_sync_operations(jsonb) rename to nivne_apply_sync_v1_internal;
alter function public.nivne_apply_sync_v1_internal(jsonb) set search_path = pg_catalog;
revoke all on function public.nivne_apply_sync_v1_internal(jsonb) from public, anon, authenticated, service_role;

create function public.nivne_apply_sync_operations(ops jsonb)
returns table(entity_type text, entity_id text, action text, remote_version integer, base_version integer, local_mutation_id text)
language plpgsql security definer set search_path = pg_catalog as $$
declare
  op jsonb;
  receipt public.nivne_sync_receipts%rowtype;
  outcome record;
  digest bytea;
  uid uuid := auth.uid();
begin
  if jsonb_typeof(ops) is distinct from 'array' then
    raise exception 'invalid_operation_batch' using errcode = '22023';
  end if;
  if jsonb_array_length(ops) not between 1 and 100 or octet_length(ops::text) > 300000 then
    raise exception 'invalid_operation_batch' using errcode = '22023';
  end if;
  if public.nivne_consume_task_quota('sync_push') = -1 then
    raise exception 'quota_exceeded' using errcode = 'P0001';
  end if;

  for op in select value from jsonb_array_elements(ops) loop
    if jsonb_typeof(op) is distinct from 'object'
       or jsonb_typeof(op->'entityType') is distinct from 'string'
       or coalesce(op->>'entityType', '') not in (
         'profile','goal','nutritionPlan','foodVersion','foodEntry','diaryDay','measurement',
         'dailyCheckin','mealTemplate','workoutTemplate','recipe','coachReview','canonicalWorkout','liveState')
       or jsonb_typeof(op->'entityId') is distinct from 'string'
       or char_length(op->>'entityId') not between 1 and 120
       or jsonb_typeof(op->'mutationId') is distinct from 'string'
       or char_length(op->>'mutationId') not between 1 and 120
       or op->'schemaVersion' is distinct from '1'::jsonb
       or coalesce(op->>'operation', '') not in ('create','update','delete')
       or jsonb_typeof(op->'baseVersion') is distinct from 'number'
       or coalesce(op->>'baseVersion', '') !~ '^(0|[1-9][0-9]{0,9})$'
       or jsonb_typeof(op->'payload') is distinct from 'object' then
      raise exception 'invalid_operation' using errcode = '22023';
    end if;
    if (op->>'baseVersion')::bigint >= 2147483647 then
      raise exception 'invalid_operation' using errcode = '22023';
    end if;

    digest := sha256(convert_to(jsonb_build_array(
      op->'entityType', op->'entityId', op->'operation', op->'baseVersion', op->'schemaVersion', op->'payload'
    )::text, 'UTF8'));
    select * into receipt from public.nivne_sync_receipts r
    where r.owner_id = uid and r.mutation_id = op->>'mutationId';
    if found and (receipt.entity_type <> op->>'entityType' or receipt.entity_id <> op->>'entityId'
      or (receipt.request_digest is not null and receipt.request_digest <> digest)) then
      raise exception 'mutation_receipt_mismatch' using errcode = '22023';
    end if;

    select * into strict outcome from public.nivne_apply_sync_v1_internal(jsonb_build_array(op));
    if outcome.action <> 'conflict' then
      insert into public.nivne_sync_receipts as r(owner_id, mutation_id, entity_type, entity_id, applied_version, request_digest)
      values(uid, op->>'mutationId', op->>'entityType', op->>'entityId', outcome.remote_version, digest)
      on conflict on constraint nivne_sync_receipts_pkey
      do update set request_digest = excluded.request_digest where r.request_digest is null;
      update public.nivne_sync_conflicts c set resolved_at = now()
      where c.owner_id = uid and c.entity_type = op->>'entityType' and c.entity_id = op->>'entityId'
        and c.local_mutation_id = op->>'mutationId' and c.resolved_at is null;
    else
      -- A deliberate rebase may reuse a still-conflicted mutation ID. Keep its latest unresolved version.
      update public.nivne_sync_conflicts c
      set base_version = outcome.base_version, remote_version = outcome.remote_version,
          local_payload = op->'payload',
          remote_payload = coalesce((select e.payload from public.nivne_entities e
            where e.owner_id = uid and e.entity_type = op->>'entityType' and e.entity_id = op->>'entityId'), 'null'::jsonb)
      where c.owner_id = uid and c.entity_type = op->>'entityType' and c.entity_id = op->>'entityId'
        and c.local_mutation_id = op->>'mutationId' and c.resolved_at is null
        and (c.base_version, c.remote_version, c.local_payload)
          is distinct from (outcome.base_version, outcome.remote_version, op->'payload');
    end if;
    entity_type := outcome.entity_type;
    entity_id := outcome.entity_id;
    action := outcome.action;
    remote_version := outcome.remote_version;
    base_version := outcome.base_version;
    local_mutation_id := outcome.local_mutation_id;
    return next;
  end loop;
end;
$$;
revoke all on function public.nivne_apply_sync_operations(jsonb) from public, anon;
grant execute on function public.nivne_apply_sync_operations(jsonb) to authenticated;

create function public.nivne_export_owner_data()
returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  uid uuid := auth.uid();
  entity_bytes bigint;
  conflict_bytes bigint;
begin
  perform pg_advisory_xact_lock(hashtext('nivne_sync_write_order'));
  if not public.nivne_is_owner() then raise exception 'owner_required' using errcode = '42501'; end if;
  select coalesce(sum(octet_length(to_jsonb(e)::text) + 2), 0) into entity_bytes
    from public.nivne_entities e where e.owner_id = uid;
  select coalesce(sum(octet_length(to_jsonb(c)::text) + 2), 0) into conflict_bytes
    from public.nivne_sync_conflicts c where c.owner_id = uid;
  if entity_bytes + conflict_bytes > 3000000 then
    raise exception 'export_exceeds_online_limit' using errcode = '54000';
  end if;
  return jsonb_build_object(
    'format', 'nivne-cloud-export-v1',
    'exportedAt', statement_timestamp(),
    'entities', (select coalesce(jsonb_agg(to_jsonb(e) - 'owner_id' order by e.change_sequence), '[]'::jsonb)
      from public.nivne_entities e where e.owner_id = uid),
    'conflicts', (select coalesce(jsonb_agg(to_jsonb(c) - 'owner_id' order by c.id), '[]'::jsonb)
      from public.nivne_sync_conflicts c where c.owner_id = uid)
  );
end;
$$;

create function public.nivne_delete_owner_data(confirmation text)
returns boolean language plpgsql security definer set search_path = pg_catalog as $$
declare
  uid uuid := auth.uid();
  auth_methods jsonb := auth.jwt()->'amr';
begin
  perform pg_advisory_xact_lock(hashtext('nivne_sync_write_order'));
  if not public.nivne_is_owner() then raise exception 'owner_required' using errcode = '42501'; end if;
  if confirmation is distinct from 'DELETE_CLOUD_DATA' then
    raise exception 'explicit_confirmation_required' using errcode = '22023';
  end if;
  if jsonb_typeof(auth_methods) is distinct from 'array' then
    raise exception 'recent_authentication_required' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(auth_methods) amr
    where amr->>'method' in ('otp', 'magiclink', 'password', 'totp')
      and case when amr->>'timestamp' ~ '^[0-9]{1,12}$'
        then (amr->>'timestamp')::bigint between extract(epoch from statement_timestamp()) - 300
          and extract(epoch from statement_timestamp()) + 5
        else false end
  ) then
    raise exception 'recent_authentication_required' using errcode = 'P0001';
  end if;
  update public.nivne_owner_enrollment set disabled_at = now() where owner_id = uid;
  delete from public.nivne_sync_receipts where owner_id = uid;
  delete from public.nivne_sync_conflicts where owner_id = uid;
  delete from public.nivne_api_quotas where owner_id = uid;
  delete from public.nivne_entities where owner_id = uid;
  return true;
end;
$$;
revoke all on function public.nivne_export_owner_data(), public.nivne_delete_owner_data(text) from public, anon;
grant execute on function public.nivne_export_owner_data(), public.nivne_delete_owner_data(text) to authenticated;
