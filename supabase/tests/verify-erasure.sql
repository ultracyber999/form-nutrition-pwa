set role authenticated;
set request.jwt.claim.sub = '92000000-0000-4000-a000-000000000001';
do $$
declare
  test_op jsonb := '[{"entityType":"foodEntry","entityId":"must-not-reappear","operation":"create","baseVersion":0,"schemaVersion":1,"mutationId":"stale-device","payload":{}}]';
begin
  perform set_config('request.jwt.claims', '{"amr":[]}', true);
  begin
    perform public.nivne_delete_owner_data('DELETE_CLOUD_DATA');
    raise exception 'stale authorization erased data';
  exception when raise_exception then
    if sqlerrm <> 'recent_authentication_required' then raise; end if;
  end;
  assert (select count(*) from public.nivne_entities) > 0;
  perform set_config('request.jwt.claims', jsonb_build_object('amr', jsonb_build_array(
    jsonb_build_object('method', 'otp', 'timestamp', floor(extract(epoch from statement_timestamp()))::bigint)
  ))::text, true);
  assert public.nivne_delete_owner_data('DELETE_CLOUD_DATA');
  assert not public.nivne_owner_ready('staging');
  assert (select count(*) from public.nivne_entities) = 0;
  begin
    perform public.nivne_apply_sync_operations(test_op);
    raise exception 'stale device repopulated cloud state';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
do $$
begin
  assert (select count(*) from public.nivne_entities) = 0;
  assert (select count(*) from public.nivne_sync_receipts) = 0;
  assert (select count(*) from public.nivne_sync_conflicts) = 0;
  assert (select count(*) from public.nivne_api_quotas) = 0;
  assert exists (select 1 from public.nivne_owner_enrollment where disabled_at is not null);
end;
$$;
