import type { FormRepository } from '@form/data';
import { session } from './auth-client';

type SyncResult={pushed:number;conflicts:number;pulled:number;cursor:string;error?:string};
type RemoteRow={entity_type:string;entity_id:string;version:number;schema_version:number;payload:unknown;deleted_at:string|null;change_sequence:number};
export async function synchronizeOwnerData(repo:FormRepository):Promise<SyncResult>{
 const auth=await session();
 if(!auth?.accessToken||!auth.userId)throw new Error('יש להתחבר לחשבון הבעלים לפני סנכרון');
 const run=async():Promise<SyncResult>=>{
  const binding=await repo.ensureSyncAccountBinding(auth.userId);
  let pushed=0,conflicts=0,pulled=0,cursor=await repo.getSyncCursor(auth.userId);
  const syncFetch=(input:string,init:RequestInit={})=>fetch(input,{...init,headers:{authorization:`Bearer ${auth.accessToken}`,...(init.headers as Record<string,string>|undefined)}});
  const assertSameAccount=async()=>{
   const current=await session();
   if(!current?.userId||current.userId!==auth.userId)throw new Error('חשבון הסנכרון השתנה במהלך הפעולה; לא סומן דבר כנשלח');
  };
  for(let guard=0;guard<1000;guard+=1){
   const pending=await repo.listPendingSyncOperations(binding);
   const operation=pending[0];
   if(!operation)break;
   await assertSameAccount();
   let payload:unknown;
   try{payload=JSON.parse(operation.payloadJson) as unknown;}catch{throw new Error('פעולת סנכרון מקומית פגומה; לא בוצעה שליחה');}
   const response=await syncFetch('/api/sync?op=push',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operations:[{entityType:operation.entityType,entityId:operation.entityId,operation:operation.operation,baseVersion:operation.baseVersion,schemaVersion:operation.schemaVersion,payload,mutationId:operation.mutationId,localSequence:operation.localSequence}]})});
   const rows=await response.json().catch(()=>null) as Array<{action?:string;local_mutation_id?:string;entity_type?:string;entity_id?:string;base_version?:number;remote_version?:number|null}>|null;
   if(!response.ok||!Array.isArray(rows)||rows.length!==1)throw new Error('דחיפת סנכרון נכשלה; נשמרו נתונים מקומיים ולא סומן דבר כנשלח');
   const receipt=rows[0];
   if(!receipt)throw new Error('אישור הסנכרון אינו תואם לפעולה המקומית; לא סומן דבר כנשלח');
   if(receipt.local_mutation_id!==operation.mutationId||receipt.entity_type!==operation.entityType||receipt.entity_id!==operation.entityId||receipt.base_version!==operation.baseVersion)throw new Error('אישור הסנכרון אינו תואם לפעולה המקומית; לא סומן דבר כנשלח');
   if(receipt.action==='conflict'){conflicts+=1;break;}
   if(receipt.action!=='applied'&&receipt.action!=='no-op'&&receipt.action!=='duplicate')throw new Error('סוג אישור סנכרון אינו תקין; לא סומן דבר כנשלח');
   await assertSameAccount();
   await repo.markSyncOperationSent(operation.mutationId,binding,{action:receipt.action,remoteVersion:typeof receipt.remote_version==='number'?receipt.remote_version:null});
   pushed+=1;
  }
  for(let page=0;page<40;page+=1){
   await assertSameAccount();
   const response=await syncFetch(`/api/sync?op=pull&cursor=${encodeURIComponent(cursor)}`);
   const rows=await response.json().catch(()=>null) as RemoteRow[]|null;
   if(!response.ok||!Array.isArray(rows))throw new Error('שליפת סנכרון נכשלה; נקודת ההמשך לא קודמה');
   if(rows.length===0)break;
   const applied=await repo.applyPulledEntities(rows,auth.userId,binding);
   pulled+=applied.applied;conflicts+=applied.conflicts;if(applied.cursor)cursor=applied.cursor;
   if(rows.length<500)break;
  }
  return {pushed,conflicts,pulled,cursor};
 };
 const locks=(typeof navigator==='undefined'?undefined:(navigator as Navigator&{locks?:{request:(name:string,options:{ifAvailable:boolean},callback:(lock:unknown)=>Promise<SyncResult>)=>Promise<SyncResult>}}).locks);
 if(!locks)return run();
 return locks.request(`nivne-owner-sync-${auth.userId}`,{ifAvailable:true},async(lock)=>{
  if(!lock)throw new Error('סנכרון כבר פעיל בחלון אחר; נסו שוב לאחר שיסתיים');
  return run();
 });
}
