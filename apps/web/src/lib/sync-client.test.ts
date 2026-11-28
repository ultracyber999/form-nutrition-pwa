import 'fake-indexeddb/auto';
/* eslint-disable @typescript-eslint/require-await */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FormDatabase, FormRepository } from '@form/data';
import { cookedChicken100g } from '@form/test-data';
import { synchronizeOwnerData } from './sync-client';
import { storeSession } from './auth-client';

const accountA='11111111-1111-4111-8111-111111111111';
const accountB='33333333-3333-4333-8333-333333333333';
let dbSequence=0;
const memory=new Map<string,string>();
Object.defineProperty(globalThis,'localStorage',{value:{getItem:(key:string)=>memory.get(key)??null,setItem:(key:string,value:string)=>void memory.set(key,value),removeItem:(key:string)=>void memory.delete(key),clear:()=>memory.clear()},configurable:true});

function repository(){return new FormRepository(new FormDatabase(`web-sync-test-${++dbSequence}`),()=>new Date('2026-11-28T08:00:00.000Z'));}
function signIn(account=accountA){storeSession({accessToken:`token-${account}`,refreshToken:'refresh',expiresAt:Date.now()+600_000,userId:account,email:null});}
async function repoWithThreePendingOperations(){
 const repo=repository();await repo.db.foodVersions.put(cookedChicken100g);
 const entry=await repo.addFoodEntry({localDate:'2026-11-28',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:100,unit:'g'});
 await repo.updateFoodEntry(entry.id,{quantity:180});
 await repo.deleteFoodEntry(entry.id);
 return {repo,entry};
}
function jsonResponse(value:unknown,status=200){return new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});}
function installServer(behavior:{loseFirstAck?:boolean;mismatchReceipt?:boolean;switchAccountDuringPush?:boolean}={}){
 const versions=new Map<string,number>(),receipts=new Map<string,number>(),seen:Array<{operation:string;baseVersion:number;mutationId:string}>=[];
 let lost=false;
 const mock=vi.fn(async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if(url.includes('op=pull'))return jsonResponse([]);
  const body=JSON.parse(typeof init?.body==='string'?init.body:'') as {operations:Array<{entityType:string;entityId:string;operation:string;baseVersion:number;mutationId:string}>};
  const op=body.operations[0]!;seen.push({operation:op.operation,baseVersion:op.baseVersion,mutationId:op.mutationId});
  const key=`${op.entityType}:${op.entityId}`;
  const receipt=receipts.get(op.mutationId);
  if(receipt!==undefined)return jsonResponse([{action:'duplicate',remote_version:receipt,local_mutation_id:op.mutationId,entity_type:op.entityType,entity_id:op.entityId,base_version:op.baseVersion}]);
  const current=versions.get(key)??0;
  if(op.baseVersion!==current)return jsonResponse([{action:'conflict',remote_version:current,local_mutation_id:op.mutationId,entity_type:op.entityType,entity_id:op.entityId,base_version:op.baseVersion}]);
  const next=current+1;versions.set(key,next);receipts.set(op.mutationId,next);
  if(behavior.loseFirstAck&&!lost){lost=true;throw new TypeError('simulated lost acknowledgement');}
  if(behavior.switchAccountDuringPush)signIn(accountB);
  return jsonResponse([{action:'applied',remote_version:next,local_mutation_id:behavior.mismatchReceipt?'mismatched-mutation':op.mutationId,entity_type:op.entityType,entity_id:op.entityId,base_version:op.baseVersion}]);
 });
 vi.stubGlobal('fetch',mock);
 return{versions,seen,mock};
}

beforeEach(()=>{memory.clear();vi.unstubAllGlobals();});

describe('owner synchronization transport orchestration',()=>{
 it('binds the account and sequentially rebases create update delete operations onto server revisions',async()=>{
  signIn();const {repo}=await repoWithThreePendingOperations();const server=installServer();
  const result=await synchronizeOwnerData(repo);
  expect(result.pushed).toBe(3);
  expect(server.seen.map((row)=>row.operation)).toEqual(['create','update','delete']);
  expect(server.seen.map((row)=>row.baseVersion)).toEqual([0,1,2]);
  expect((await repo.listPendingSyncOperations())).toHaveLength(0);
 });
 it('retries a lost acknowledgement idempotently without advancing the server twice',async()=>{
  signIn();const {repo}=await repoWithThreePendingOperations();const server=installServer({loseFirstAck:true});
  await expect(synchronizeOwnerData(repo)).rejects.toThrow();
  expect((await repo.listPendingSyncOperations())).toHaveLength(3);
  const result=await synchronizeOwnerData(repo);
  expect(result.pushed).toBe(3);
  expect(server.versions.size).toBe(1);
  expect([...server.versions.values()][0]).toBe(3);
 });
 it('rejects a different account before any outbound push or acknowledgement',async()=>{
  signIn();const {repo,entry}=await repoWithThreePendingOperations();installServer();
  await synchronizeOwnerData(repo);
  await repo.undoDeleteFoodEntry(entry.id);
  signIn(accountB);const server=installServer();
  await expect(synchronizeOwnerData(repo)).rejects.toThrow();
  expect(server.mock).not.toHaveBeenCalled();
  expect((await repo.listPendingSyncOperations())).toHaveLength(1);
 });
 it('does not acknowledge when the account switches while a push is in flight',async()=>{
  signIn();const {repo}=await repoWithThreePendingOperations();installServer({switchAccountDuringPush:true});
  await expect(synchronizeOwnerData(repo)).rejects.toThrow('השתנה');
  expect((await repo.listPendingSyncOperations())).toHaveLength(3);
 });
 it('rejects mismatched receipts without marking local intent as sent',async()=>{
  signIn();const {repo}=await repoWithThreePendingOperations();installServer({mismatchReceipt:true});
  await expect(synchronizeOwnerData(repo)).rejects.toThrow('אינו תואם');
  expect((await repo.listPendingSyncOperations())).toHaveLength(3);
 });
});
