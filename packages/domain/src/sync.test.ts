import {describe,expect,it} from 'vitest';
import {planSyncBatch,stablePayloadEqual} from './sync';

describe('conservative sync planner',()=>{
 it('does not reorder object keys when comparing payloads',()=>{
  expect(stablePayloadEqual({a:1,b:{c:2,d:3}},{b:{d:3,c:2},a:1})).toBe(true);
  expect(stablePayloadEqual({a:1},{a:2})).toBe(false);
 });
 it('pushes local only when remote did not advance beyond the mutation base',()=>{
  const decisions=planSyncBatch([{entityType:'foodEntry',entityId:'a',baseVersion:2,payload:{version:3,x:1},mutationId:'m1',localSequence:1}],[{entityType:'foodEntry',entityId:'a',version:2,updatedAt:'2026-01-01T00:00:00Z',payload:{version:2,x:1}}]);
  expect(decisions[0]?.action).toBe('push-local');
 });
 it('pulls remote when no local pending operation exists',()=>{
  expect(planSyncBatch([],[{entityType:'foodEntry',entityId:'a',version:2,updatedAt:'2026-01-01T00:00:00Z',payload:{version:2}}])[0]?.action).toBe('pull-remote');
 });
 it('creates an explicit conflict instead of silently overwriting remote revisions',()=>{
  const decision=planSyncBatch([{entityType:'foodEntry',entityId:'a',baseVersion:2,payload:{version:3,x:1},mutationId:'m1',localSequence:1}],[{entityType:'foodEntry',entityId:'a',version:4,updatedAt:'2026-01-02T00:00:00Z',payload:{version:4,x:2}}])[0];
  expect(decision).toMatchObject({action:'conflict',reason:'remote-advanced-beyond-local-base',localMutationId:'m1',remoteVersion:4,baseVersion:2});
 });
 it('treats semantically identical concurrent writes as no-op',()=>{
  expect(planSyncBatch([{entityType:'foodEntry',entityId:'a',baseVersion:2,payload:{x:1,y:2},mutationId:'m1',localSequence:1}],[{entityType:'foodEntry',entityId:'a',version:4,updatedAt:'2026-01-02T00:00:00Z',payload:{y:2,x:1}}])[0]?.action).toBe('no-op');
 });
});

it('A03 coalesces by monotonic local sequence and rejects remote-version rollback orahead base',()=>{
 const decisions=planSyncBatch([
  {entityType:'foodEntry',entityId:'a',baseVersion:3,payload:{v:4},mutationId:'z-old',localSequence:1},
  {entityType:'foodEntry',entityId:'a',baseVersion:4,payload:{v:5},mutationId:'a-new',localSequence:2}
 ],[{entityType:'foodEntry',entityId:'a',version:4,updatedAt:'2026-01-01T00:00:00Z',payload:{v:4}}]);
 expect(decisions[0]?.action).toBe('push-local');
 const rollback=planSyncBatch([{entityType:'foodEntry',entityId:'a',baseVersion:99,payload:{v:100},mutationId:'m',localSequence:3}],[{entityType:'foodEntry',entityId:'a',version:1,updatedAt:'2026-01-01T00:00:00Z',payload:{v:1}}])[0];
 expect(rollback?.action).toBe('conflict');
});
