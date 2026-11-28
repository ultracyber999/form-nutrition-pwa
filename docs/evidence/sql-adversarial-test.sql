\set ECHO queries
select 'setup' as phase;
\connect nivne tester
set app.user_id='11111111-1111-4111-8111-111111111111';
select 'apply_initial' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"entry-a","baseVersion":0,"schemaVersion":1,"operation":"create","payload":{"id":"entry-a","v":1},"mutationId":"m1"}]'::jsonb);
select 'retry_same_mutation_is_duplicate' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"entry-a","baseVersion":0,"schemaVersion":1,"operation":"create","payload":{"id":"entry-a","v":1},"mutationId":"m1"}]'::jsonb);
select 'stale_base_creates_conflict_not_overwrite' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"entry-a","baseVersion":0,"schemaVersion":1,"operation":"create","payload":{"id":"entry-a","v":2},"mutationId":"m2"}]'::jsonb);
select 'remote_row_unchanged_after_conflict' as phase;
select entity_id,version,payload,deleted_at is not null as deleted from public.nivne_entities where entity_id='entry-a';
select 'exact_base_applies_and_increments_server_version' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"entry-a","baseVersion":1,"schemaVersion":1,"operation":"update","payload":{"id":"entry-a","v":2},"mutationId":"m3"}]'::jsonb);
select 'direct_insert_bypass_denied' as phase;
insert into public.nivne_entities(owner_id,entity_type,entity_id,version,schema_version,payload) values(auth.uid(),'foodEntry','forged',1,1,'{}');
select 'cross_owner_select_isolated' as phase;
set app.user_id='22222222-2222-4222-8222-222222222222';
select count(*) as visible_rows from public.nivne_entities;
select 'unauthenticated_rpc_rejected' as phase;
reset app.user_id;
select * from public.nivne_apply_sync_operations('[]'::jsonb);
select 'legacy_caller_controlled_quota_absent' as phase;
set app.user_id='11111111-1111-4111-8111-111111111111';
select public.nivne_consume_api_quota('test',1);
select public.nivne_consume_api_quota('test',1);
