\set ECHO queries
\connect nivne tester
set app.user_id='11111111-1111-4111-8111-111111111111';
select 'b01_insert_initial' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"b01b-entry","baseVersion":0,"schemaVersion":1,"operation":"create","payload":{"id":"b01b-entry","v":1},"mutationId":"b01b-m1"}]'::jsonb);
select entity_id,version,change_sequence,deleted_at is null as active from public.nivne_entities where entity_id='b01b-entry';
select 'b01_client_pulls_through_insert_cursor' as phase;
select change_sequence as pulled_insert_cursor from public.nivne_entities where entity_id='b01b-entry';
select 'b01_update_exact_base_advances_sequence' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"b01b-entry","baseVersion":1,"schemaVersion":1,"operation":"update","payload":{"id":"b01b-entry","v":2},"mutationId":"b01b-m2"}]'::jsonb);
select version,change_sequence from public.nivne_entities where entity_id='b01b-entry';
select 'b01_client_beyond_insert_cursor_sees_update' as phase;
select count(*) as rows_after_insert_cursor from public.nivne_entities where owner_id=auth.uid() and change_sequence > (select change_sequence-1 from public.nivne_entities where entity_id='b01b-entry') and entity_id='b01b-entry';
select 'b01_delete_advances_sequence_and_preserves_tombstone' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"b01b-entry","baseVersion":2,"schemaVersion":1,"operation":"delete","payload":{"id":"b01b-entry","v":2},"deletedAt":"2026-11-29T00:00:00Z","mutationId":"b01b-m3"}]'::jsonb);
select version,change_sequence,deleted_at is not null as tombstone from public.nivne_entities where entity_id='b01b-entry';
select 'b01_restore_advances_sequence_again' as phase;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"b01b-entry","baseVersion":3,"schemaVersion":1,"operation":"update","payload":{"id":"b01b-entry","v":3},"mutationId":"b01b-m4"}]'::jsonb);
select version,change_sequence,deleted_at is null as restored_active from public.nivne_entities where entity_id='b01b-entry';
select 'b01_sequence_strictly_increased_each_logical_change' as phase;
select count(*) as logical_rows,max(change_sequence)-min(change_sequence)>=3 as sequence_advanced from public.nivne_entities where entity_id='b01b-entry';
select 'b01_rollback_leaves_no_partial_row_or_receipt' as phase;
begin;
select * from public.nivne_apply_sync_operations('[{"entityType":"foodEntry","entityId":"b01b-rollback","baseVersion":0,"schemaVersion":1,"operation":"create","payload":{"id":"b01b-rollback"},"mutationId":"b01b-rb"}]'::jsonb);
rollback;
select count(*) as rollback_rows from public.nivne_entities where entity_id='b01b-rollback';
select count(*) as rollback_receipts from public.nivne_sync_receipts where mutation_id='b01b-rb';
select 'b01_duplicate_cursors' as phase;
select count(*) as duplicate_owner_sequences from (select owner_id,change_sequence from public.nivne_entities group by owner_id,change_sequence having count(*)>1) duplicates;
select 'b08_fixed_quota_policy' as phase;
select public.nivne_consume_task_quota('minimax') as minimax_quota_used;
select public.nivne_consume_task_quota('attacker-controlled') as rejected_arbitrary_task;

select 'b08_caller_controlled_legacy_quota_function_removed' as phase;
select public.nivne_consume_api_quota('attacker',999999);
