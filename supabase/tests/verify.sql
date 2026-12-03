set role anon;
do $$
begin
  assert not has_table_privilege(current_user, 'public.nivne_entities', 'SELECT');
  assert not has_function_privilege(current_user, 'public.nivne_apply_sync_operations(jsonb)', 'EXECUTE');
end;
$$;
set role authenticated;
set request.jwt.claim.sub = '92000000-0000-4000-a000-000000000002';
do $$
begin
  assert not public.nivne_owner_ready('staging');
  assert (select count(*) from public.nivne_entities) = 0;
  assert not has_function_privilege(current_user, 'public.nivne_apply_sync_v1_internal(jsonb)', 'EXECUTE');
  assert not has_table_privilege(current_user, 'public.nivne_entities', 'TRUNCATE');
  assert not has_table_privilege(current_user, 'public.nivne_sync_conflicts', 'SELECT');
  begin
    perform public.nivne_consume_task_quota('minimax');
    raise exception 'other account unexpectedly consumed quota';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.nivne_export_owner_data();
    raise exception 'other account unexpectedly exported data';
  exception when insufficient_privilege then null;
  end;
end;
$$;
set request.jwt.claim.sub = '92000000-0000-4000-a000-000000000001';
do $$
declare
  v0 jsonb := '{"entityType":"foodEntry","entityId":"fixture-row","operation":"create","baseVersion":0,"schemaVersion":1,"mutationId":"rc1-receipt","payload":{"fixture":1}}';
  v1 jsonb := '{"entityType":"foodEntry","entityId":"fixture-row","operation":"update","baseVersion":1,"schemaVersion":1,"mutationId":"no-op","payload":{"fixture":1}}';
  v2 jsonb := '{"entityType":"foodEntry","entityId":"fixture-row","operation":"update","baseVersion":1,"schemaVersion":1,"mutationId":"change","payload":{"fixture":2}}';
  deletion jsonb := '{"entityType":"foodEntry","entityId":"fixture-row","operation":"delete","baseVersion":1,"schemaVersion":1,"mutationId":"deletion","payload":{"fixture":3}}';
  later jsonb := '{"entityType":"foodEntry","entityId":"must-rollback","operation":"create","baseVersion":0,"schemaVersion":1,"mutationId":"rolled-back","payload":{"fixture":4}}';
  previous_sequence bigint;
begin
  assert public.nivne_owner_ready('staging') and not public.nivne_owner_ready('production');
  assert (select action from public.nivne_apply_sync_operations(jsonb_build_array(v0))) = 'duplicate';
  assert (select action from public.nivne_apply_sync_operations(jsonb_build_array(v1))) = 'no-op';
  assert (select action from public.nivne_apply_sync_operations(jsonb_build_array(v2))) = 'applied';
  assert (select remote_version from public.nivne_apply_sync_operations(jsonb_build_array(v1))) = 1;
  assert (select action from public.nivne_apply_sync_operations(jsonb_build_array(deletion))) = 'conflict';
  previous_sequence := (select change_sequence from public.nivne_entities where entity_id = 'fixture-row');
  deletion := jsonb_set(deletion, '{baseVersion}', '2');
  assert (select action from public.nivne_apply_sync_operations(jsonb_build_array(deletion))) = 'applied';
  assert (select deleted_at is not null and change_sequence > previous_sequence from public.nivne_entities where entity_id = 'fixture-row');
  assert (select count(*) from jsonb_array_elements(public.nivne_export_owner_data()->'conflicts') as c where c->>'resolved_at' is not null) = 1;
  begin
    perform public.nivne_apply_sync_operations(jsonb_build_array(later, jsonb_set(v2, '{payload}', '{"fixture":99}')));
    raise exception 'mutated replay unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  assert not exists (select 1 from public.nivne_entities where entity_id = 'must-rollback');
  begin
    perform public.nivne_apply_sync_operations('[{"entityType":"foodEntry"}]');
    raise exception 'malformed operation unexpectedly accepted';
  exception when invalid_parameter_value then null;
  end;
  for hit in 1..100 loop
    assert public.nivne_consume_task_quota('minimax') = hit;
  end loop;
  assert public.nivne_consume_task_quota('minimax') = -1;
end;
$$;
