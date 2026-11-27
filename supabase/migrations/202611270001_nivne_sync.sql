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
  primary key (owner_id, entity_type, entity_id)
);
create index if not exists nivne_entities_owner_updated_idx on public.nivne_entities(owner_id, updated_at);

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
create policy nivne_conflicts_owner_insert on public.nivne_sync_conflicts for insert with check (auth.uid() = owner_id);

-- Atomic conservative batch application. Remote advancement beyond baseVersion is never overwritten;
-- it is recorded as a conflict and returned for explicit owner resolution.
create or replace function public.nivne_apply_sync_operations(ops jsonb)
returns table(entity_type text, entity_id text, action text, remote_version integer, base_version integer, local_mutation_id text)
language plpgsql
security invoker
set search_path = public
as $$
declare
  op jsonb;
  existing record;
  next_version integer;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if jsonb_typeof(ops) <> 'array' or jsonb_array_length(ops) > 100 then
    raise exception 'invalid_operation_batch' using errcode = '22023';
  end if;

  for op in select * from jsonb_array_elements(ops)
  loop
    select * into existing
    from public.nivne_entities entity
    where entity.owner_id = auth.uid()
      and entity.entity_type = op->>'entityType'
      and entity.entity_id = op->>'entityId'
    for update;

    if existing.owner_id is not null
       and existing.version > (op->>'baseVersion')::integer
       and existing.payload is distinct from (op->'payload') then
      insert into public.nivne_sync_conflicts(owner_id,entity_type,entity_id,local_mutation_id,base_version,remote_version,local_payload,remote_payload)
      values(auth.uid(),op->>'entityType',op->>'entityId',op->>'mutationId',(op->>'baseVersion')::integer,existing.version,op->'payload',existing.payload);
      return query select op->>'entityType',op->>'entityId','conflict',existing.version,(op->>'baseVersion')::integer,op->>'mutationId';
    elsif existing.owner_id is not null and existing.payload = (op->'payload') then
      return query select op->>'entityType',op->>'entityId','no-op',existing.version,(op->>'baseVersion')::integer,op->>'mutationId';
    else
      next_version := coalesce((op->'payload'->>'version')::integer, coalesce(existing.version, (op->>'baseVersion')::integer) + 1);
      insert into public.nivne_entities(owner_id,entity_type,entity_id,version,schema_version,payload,updated_at,deleted_at)
      values(
        auth.uid(),op->>'entityType',op->>'entityId',next_version,(op->>'schemaVersion')::integer,op->'payload',coalesce(nullif(op->>'updatedAt','')::timestamptz,now()),nullif(op->>'deletedAt','')::timestamptz
      )
      on conflict (owner_id,entity_type,entity_id) do update set
        version=excluded.version,
        schema_version=excluded.schema_version,
        payload=excluded.payload,
        updated_at=excluded.updated_at,
        deleted_at=excluded.deleted_at;
      return query select op->>'entityType',op->>'entityId','applied',next_version,(op->>'baseVersion')::integer,op->>'mutationId';
    end if;
  end loop;
end;
$$;

revoke all on function public.nivne_apply_sync_operations(jsonb) from public;
grant execute on function public.nivne_apply_sync_operations(jsonb) to authenticated;
