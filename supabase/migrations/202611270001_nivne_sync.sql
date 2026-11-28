-- NIVNE owner-isolated synchronization schema. Run only in the owner's private Supabase project.
create table if not exists public.nivne_entities (
  owner_id uuid not null references auth.users(id) on delete cascade,
  entity_type text not null check (char_length(entity_type) between 1 and 80),
  entity_id text not null check (char_length(entity_id) between 1 and 120),
  version integer not null check (version >= 0),
  schema_version integer not null check (schema_version > 0),
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  change_sequence bigint generated always as identity,
  primary key (owner_id, entity_type, entity_id)
);
create unique index if not exists nivne_entities_owner_sequence_idx on public.nivne_entities(owner_id, change_sequence);
create index if not exists nivne_entities_owner_updated_idx on public.nivne_entities(owner_id, updated_at);


-- Per-owner durable API quota. The RPC is atomic and fails closed when the limit is reached.
create table if not exists public.nivne_api_quotas (
  owner_id uuid not null references auth.users(id) on delete cascade,
  quota_day date not null,
  quota_key text not null check (char_length(quota_key) between 1 and 80),
  used integer not null check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key(owner_id,quota_day,quota_key)
);
alter table public.nivne_api_quotas enable row level security;
drop policy if exists nivne_quotas_owner_select on public.nivne_api_quotas;
create policy nivne_quotas_owner_select on public.nivne_api_quotas for select using (auth.uid()=owner_id);
revoke insert,update,delete on public.nivne_api_quotas from authenticated;

create or replace function public.nivne_consume_api_quota(quota_key text,max_requests integer)
returns integer language plpgsql security definer set search_path=public as $$
declare used_now integer;
begin
  if auth.uid() is null or max_requests is null or max_requests<1 or max_requests>10000 or quota_key is null or char_length(quota_key)>80 then
    raise exception 'invalid_quota_request' using errcode='22023';
  end if;
  insert into public.nivne_api_quotas(owner_id,quota_day,quota_key,used,updated_at)
  values(auth.uid(),current_date,quota_key,1,now())
  on conflict on constraint nivne_api_quotas_pkey
  do update set used=public.nivne_api_quotas.used+1,updated_at=now()
  returning used into used_now;
  if used_now>max_requests then
    raise exception 'quota_exceeded' using errcode='P0001';
  end if;
  return used_now;
end;
$$;
revoke all on function public.nivne_consume_api_quota(text,integer) from public;
grant execute on function public.nivne_consume_api_quota(text,integer) to authenticated;

create table if not exists public.nivne_sync_conflicts (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  entity_type text not null,
  entity_id text not null,
  local_mutation_id text not null,
  base_version integer not null,
  remote_version integer not null,
  local_payload jsonb not null,
  remote_payload jsonb not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz null
);


create table if not exists public.nivne_sync_receipts (
  owner_id uuid not null references auth.users(id) on delete cascade,
  mutation_id text not null check (char_length(mutation_id) between 1 and 120),
  entity_type text not null,
  entity_id text not null,
  applied_version integer not null,
  created_at timestamptz not null default now(),
  primary key(owner_id, mutation_id)
);
alter table public.nivne_sync_receipts enable row level security;
drop policy if exists nivne_receipts_owner_select on public.nivne_sync_receipts;
create policy nivne_receipts_owner_select on public.nivne_sync_receipts for select using (auth.uid() = owner_id);

alter table public.nivne_entities enable row level security;
alter table public.nivne_sync_conflicts enable row level security;

drop policy if exists nivne_entities_owner_select on public.nivne_entities;
create policy nivne_entities_owner_select on public.nivne_entities for select using (auth.uid() = owner_id);
drop policy if exists nivne_entities_owner_insert on public.nivne_entities;
create policy nivne_entities_owner_insert on public.nivne_entities for insert with check (auth.uid() = owner_id);
drop policy if exists nivne_entities_owner_update on public.nivne_entities;
create policy nivne_entities_owner_update on public.nivne_entities for update using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
drop policy if exists nivne_entities_owner_delete on public.nivne_entities;
create policy nivne_entities_owner_delete on public.nivne_entities for delete using (auth.uid() = owner_id);

drop policy if exists nivne_conflicts_owner_select on public.nivne_sync_conflicts;
create policy nivne_conflicts_owner_select on public.nivne_sync_conflicts for select using (auth.uid() = owner_id);
drop policy if exists nivne_conflicts_owner_insert on public.nivne_sync_conflicts;
create unique index if not exists nivne_conflicts_unresolved_dedup on public.nivne_sync_conflicts(owner_id,entity_type,entity_id,local_mutation_id) where resolved_at is null;
drop policy if exists nivne_conflicts_owner_insert on public.nivne_sync_conflicts;
create policy nivne_conflicts_owner_insert on public.nivne_sync_conflicts for insert with check (auth.uid() = owner_id);

-- Atomic conservative batch application. Remote advancement beyond baseVersion is never overwritten;
-- it is recorded as a conflict and returned for explicit owner resolution.
create or replace function public.nivne_apply_sync_operations(ops jsonb)
returns table(entity_type text, entity_id text, action text, remote_version integer, base_version integer, local_mutation_id text)
language plpgsql
security definer
set search_path = public
as $$
declare
  op jsonb;
  existing record;
  next_version integer;
  inserted_count integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if jsonb_typeof(ops) <> 'array' or jsonb_array_length(ops) > 100 then
    raise exception 'invalid_operation_batch' using errcode = '22023';
  end if;
  -- Serialize mutating transactions. Because the lock is held through commit, committed change_sequence order cannot be inverted by concurrent writers.
  perform pg_advisory_xact_lock(hashtext('nivne_sync_write_order'));

  for op in select * from jsonb_array_elements(ops)
  loop
    if (op->>'entityType') not in ('profile','goal','nutritionPlan','foodVersion','foodEntry','diaryDay','measurement','dailyCheckin','mealTemplate','workoutTemplate','recipe','coachReview','canonicalWorkout','liveState')
       or (op->>'schemaVersion')::integer <> 1
       or jsonb_typeof(op->'payload') is null then
      raise exception 'entity_type_or_schema_not_allowed' using errcode = '22023';
    end if;

    if exists(select 1 from public.nivne_sync_receipts where owner_id=auth.uid() and mutation_id=op->>'mutationId') then
      return query select op->>'entityType',op->>'entityId','duplicate',null::integer,(op->>'baseVersion')::integer,op->>'mutationId';
      continue;
    end if;

    select * into existing
    from public.nivne_entities entity
    where entity.owner_id = auth.uid()
      and entity.entity_type = op->>'entityType'
      and entity.entity_id = op->>'entityId'
    for update;

    if existing.owner_id is not null and existing.version = (op->>'baseVersion')::integer
       and existing.payload = (op->'payload') and coalesce(existing.deleted_at is null,true) = coalesce((op->>'deletedAt') is null,true) then
      return query select op->>'entityType',op->>'entityId','no-op',existing.version,(op->>'baseVersion')::integer,op->>'mutationId';
      continue;
    end if;

    if (existing.owner_id is null and (op->>'baseVersion')::integer <> 0)
       or (existing.owner_id is not null and existing.version <> (op->>'baseVersion')::integer) then
      insert into public.nivne_sync_conflicts(owner_id,entity_type,entity_id,local_mutation_id,base_version,remote_version,local_payload,remote_payload)
      values(auth.uid(),op->>'entityType',op->>'entityId',op->>'mutationId',(op->>'baseVersion')::integer,coalesce(existing.version,0),op->'payload',coalesce(existing.payload,'null'::jsonb))
      on conflict do nothing;
      return query select op->>'entityType',op->>'entityId','conflict',coalesce(existing.version,0),(op->>'baseVersion')::integer,op->>'mutationId';
      continue;
    end if;

    next_version := coalesce(existing.version,0) + 1;
    if existing.owner_id is null then
      insert into public.nivne_entities(owner_id,entity_type,entity_id,version,schema_version,payload,updated_at,deleted_at)
      values(auth.uid(),op->>'entityType',op->>'entityId',next_version,(op->>'schemaVersion')::integer,op->'payload',now(),nullif(op->>'deletedAt','')::timestamptz)
      on conflict on constraint nivne_entities_pkey do nothing;
      get diagnostics inserted_count = row_count;
      if inserted_count = 0 then
        return query select op->>'entityType',op->>'entityId','conflict',0,(op->>'baseVersion')::integer,op->>'mutationId';
        continue;
      end if;
    else
      update public.nivne_entities entity
      set version=next_version,schema_version=(op->>'schemaVersion')::integer,payload=op->'payload',updated_at=now(),deleted_at=nullif(op->>'deletedAt','')::timestamptz
      where entity.owner_id=auth.uid() and entity.entity_type=op->>'entityType' and entity.entity_id=op->>'entityId' and entity.version=(op->>'baseVersion')::integer;
      get diagnostics inserted_count = row_count;
      if inserted_count = 0 then
        return query select op->>'entityType',op->>'entityId','conflict',existing.version,(op->>'baseVersion')::integer,op->>'mutationId';
        continue;
      end if;
    end if;
    insert into public.nivne_sync_receipts(owner_id,mutation_id,entity_type,entity_id,applied_version)
    values(auth.uid(),op->>'mutationId',op->>'entityType',op->>'entityId',next_version);
    return query select op->>'entityType',op->>'entityId','applied',next_version,(op->>'baseVersion')::integer,op->>'mutationId';
  end loop;
end;
$$;
revoke insert,update,delete on public.nivne_entities from authenticated;
revoke insert,update,delete on public.nivne_sync_conflicts from authenticated;
revoke insert,update,delete on public.nivne_sync_receipts from authenticated;
grant select on public.nivne_entities to authenticated;
grant select on public.nivne_sync_conflicts to authenticated;
grant select on public.nivne_sync_receipts to authenticated;
grant select on public.nivne_api_quotas to authenticated;
revoke all on function public.nivne_apply_sync_operations(jsonb) from public;
grant execute on function public.nivne_apply_sync_operations(jsonb) to authenticated;
