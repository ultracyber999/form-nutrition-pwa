import type { FormRepository } from '@form/data';
import { authFetch, session } from './auth-client';

type SyncResult={pushed:number;conflicts:number;pulled:number;cursor:string;error?:string};
type RemoteRow={entity_type:string;entity_id:string;version:number;schema_version:number;payload:unknown;deleted_at:string|null;change_sequence:number};
export async function synchronizeOwnerData(repo:FormRepository):Promise<SyncResult>{
 const auth=await session();
 if(!auth?.accessToken||!auth.userId)throw new Error('יש להתחבר לחשבון הבעלים לפני סנכרון');
 let pushed=0,conflicts=0,pulled=0,cursor=await repo.getSyncCursor(auth.userId);
 const pending=await repo.listPendingSyncOperations();
 for(const batch of chunk(pending,50)){
  const response=await authFetch('/api/sync?op=push',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operations:batch.map((row)=>({entityType:row.entityType,entityId:row.entityId,operation:row.operation,baseVersion:row.baseVersion,schemaVersion:row.schemaVersion,payload:JSON.parse(row.payloadJson) as unknown,mutationId:row.mutationId,localSequence:row.localSequence}))})});
  const rows=await response.json() as Array<{action?:string;local_mutation_id?:string}>;
  if(!response.ok||!Array.isArray(rows))throw new Error('דחיפת סנכרון נכשלה; נשמרו נתונים מקומיים ולא סומן דבר כנשלח');
  for(const row of rows){
   if((row.action==='applied'||row.action==='no-op'||row.action==='duplicate')&&row.local_mutation_id){await repo.markSyncOperationSent(row.local_mutation_id);pushed+=1;}
   if(row.action==='conflict')conflicts+=1;
  }
 }
 for(let page=0;page<40;page+=1){
  const response=await authFetch(`/api/sync?op=pull&cursor=${encodeURIComponent(cursor)}`);
  const rows=await response.json() as RemoteRow[];
  if(!response.ok||!Array.isArray(rows))throw new Error('שליפת סנכרון נכשלה; נקודת ההמשך לא קודמה');
  if(rows.length===0)break;
  const applied=await repo.applyPulledEntities(rows,auth.userId);
  pulled+=applied.applied;conflicts+=applied.conflicts;if(applied.cursor)cursor=applied.cursor;
  if(rows.length<500)break;
 }
 return {pushed,conflicts,pulled,cursor};
}
function chunk<T>(rows:T[],size:number):T[][]{const out:T[][]=[];for(let index=0;index<rows.length;index+=size)out.push(rows.slice(index,index+size));return out;}
