-- NIVNE owner-isolated synchronization schema. Run only in the owner's private Supabase project.
create sequence if not exists public.nivne_change_sequence as bigint increment by 1 cache 1;
create table if not exists public.nivne_entities (
  owner_id uuid not null references auth.users(id) on delete cascade,
  entity_type text not null check (char_length(entity_type) between 1 and 80),
  entity_id text not null check (char_length(entity_id) between 1 and 120),
  version integer not null check (version >= 0),
  schema_version integer not null check (schema_version > 0),
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz null,
  change_sequence bigint not null default nextval('public.nivne_change_sequence'),
  primary key (owner_id, entity_type, entity_id)
);
create unique index if not exists nivne_entities_owner_sequence_idx on public.nivne_entities(owner_id, change_sequence);
create index if not exists nivne_entities_owner_updated_idx on public.nivne_entities(owner_id, updated_at);
-- Upgrade pre-sequence deployments: identity values are insert-only, so remove identity and use the explicit mutable sequence.
alter table public.nivne_entities alter column change_sequence drop identity if exists;
alter table public.nivne_entities alter column change_sequence set default nextval('public.nivne_change_sequence');
select setval('public.nivne_change_sequence',greatest((select coalesce(max(change_sequence),1) from public.nivne_entities),(select last_value from public.nivne_change_sequence)),true);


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

drop function if exists public.nivne_consume_api_quota(text,integer);
create or replace function public.nivne_consume_task_quota(task text)
returns integer language plpgsql security definer set search_path=public as $$
declare used_now integer; quota_key text; quota_limit integer;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode='28000'; end if;
  if task='minimax' then quota_key:='minimax_daily'; quota_limit:=100;
  elsif task='usda_food_search' then quota_key:='usda_food_search_daily'; quota_limit:=200;
  elsif task='food_lookup' then quota_key:='food_lookup_daily'; quota_limit:=300;
  else raise exception 'quota_task_not_allowed' using errcode='22023'; end if;
  insert into public.nivne_api_quotas(owner_id,quota_day,quota_key,used,updated_at)
  values(auth.uid(),current_date,quota_key,1,now())
  on conflict on constraint nivne_api_quotas_pkey
  do update set used=public.nivne_api_quotas.used+1,updated_at=now()
  returning used into used_now;
  if used_now>quota_limit then raise exception 'quota_exceeded' using errcode='P0001'; end if;
  return used_now;
end;
$$;
revoke all on function public.nivne_consume_task_quota(text) from public;
grant execute on function public.nivne_consume_task_quota(text) to authenticated;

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
  receipt_version integer;
  server_deleted_at timestamptz;
  receipt_entity_type text;
  receipt_entity_id text;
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
    receipt_version:=null;receipt_entity_type:=null;receipt_entity_id:=null;existing:=null;
    if (op->>'entityType') not in ('profile','goal','nutritionPlan','foodVersion','foodEntry','diaryDay','measurement','dailyCheckin','mealTemplate','workoutTemplate','recipe','coachReview','canonicalWorkout','liveState')
       or (op->>'schemaVersion')::integer <> 1
       or (op->>'operation') not in ('create','update','delete')
       or jsonb_typeof(op->'payload') is null then
      raise exception 'entity_type_or_schema_not_allowed' using errcode = '22023';
    end if;

    select receipt.applied_version,receipt.entity_type,receipt.entity_id into receipt_version,receipt_entity_type,receipt_entity_id from public.nivne_sync_receipts receipt where receipt.owner_id=auth.uid() and receipt.mutation_id=op->>'mutationId';
    if receipt_version is not null then
      if receipt_entity_type<>op->>'entityType' or receipt_entity_id<>op->>'entityId' then
        raise exception 'mutation_receipt_entity_mismatch' using errcode='22023';
      end if;
      return query select op->>'entityType',op->>'entityId','duplicate',receipt_version,(op->>'baseVersion')::integer,op->>'mutationId';
      continue;
    end if;

    select * into existing
    from public.nivne_entities entity
    where entity.owner_id = auth.uid()
      and entity.entity_type = op->>'entityType'
      and entity.entity_id = op->>'entityId'
    for update;

    if existing.owner_id is not null and existing.version = (op->>'baseVersion')::integer
       and existing.payload = (op->'payload') and (existing.deleted_at is null) = (op->>'operation' <> 'delete') then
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
    server_deleted_at := case when op->>'operation'='delete' then now() else null end;
    if existing.owner_id is null then
      insert into public.nivne_entities(owner_id,entity_type,entity_id,version,schema_version,payload,updated_at,deleted_at)
      values(auth.uid(),op->>'entityType',op->>'entityId',next_version,(op->>'schemaVersion')::integer,op->'payload',now(),server_deleted_at)
      on conflict on constraint nivne_entities_pkey do nothing;
      get diagnostics inserted_count = row_count;
      if inserted_count = 0 then
        return query select op->>'entityType',op->>'entityId','conflict',0,(op->>'baseVersion')::integer,op->>'mutationId';
        continue;
      end if;
    else
      update public.nivne_entities entity
      set version=next_version,schema_version=(op->>'schemaVersion')::integer,payload=op->'payload',updated_at=now(),deleted_at=server_deleted_at,change_sequence=nextval('public.nivne_change_sequence')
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
