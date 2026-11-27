import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { workoutSessionSchema, type CanonicalWorkoutSession } from '@form/contracts';
import { canonicalWorkoutMetrics } from '@form/domain';
import { FormDatabase } from './db';
import { FormRepository } from './repository';

function repo(name:string){ return new FormRepository(new FormDatabase(name),()=>new Date('2026-01-02T10:00:00Z')); }
const legacy=workoutSessionSchema.parse({id:'7a000000-0000-4000-8000-000000000012',localDate:'2026-01-01',title:'Synthetic',phase:'cut',exercises:[{name:'Row',equipment:'machine',unit:'kg',multiplier:1,sets:[{kind:'working',segments:[{load:20,reps:8.5}]}]}]});
function liveSession(id:string): Omit<CanonicalWorkoutSession,'schemaVersion'|'revision'|'createdAt'|'updatedAt'> {
 return {id,legacySourceId:null,localDate:'2026-01-01',timezone:'Asia/Jerusalem',title:'לייב',phase:'unknown',status:'active',startedAt:'2026-01-01T08:00:00Z',completedAt:null,exercises:[],notes:'',provenance:{source:'live',sourceId:null,raw:null,confidence:'explicit'}};
}
describe('canonical workout repository',()=>{
 it('migrates legacy sessions once, preserves fractional reps and permits same-date distinct sessions',async()=>{
  const r=repo('canonical-migration-a');
  try{
   await r.mergeWorkouts([legacy]);
   expect(await r.migrateLegacyWorkoutsToCanonical()).toEqual({migrated:1,alreadyMigrated:false});
   expect(await r.migrateLegacyWorkoutsToCanonical()).toEqual({migrated:0,alreadyMigrated:true});
   const rows=await r.listCanonicalWorkouts();
   expect(rows).toHaveLength(1);
   expect(rows[0]!.exercises[0]!.sets[0]!.segments[0]!.fullReps).toBe(8);
   expect(rows[0]!.exercises[0]!.sets[0]!.segments[0]!.countedFractionalReps).toBe(0.5);
   await r.createCanonicalWorkout(liveSession('8a000000-0000-4000-8000-000000000001'));
   await r.createCanonicalWorkout(liveSession('8a000000-0000-4000-8000-000000000002'));
   expect((await r.listCanonicalWorkouts()).filter(s=>s.localDate==='2026-01-01')).toHaveLength(3);
  }finally{await r.db.delete();}
 });
 it('enforces expected revision atomically and survives reopen',async()=>{
  const name='canonical-revision-a';const r=repo(name);
  try{
   const created=await r.createCanonicalWorkout(liveSession('8a000000-0000-4000-8000-000000000003'));
   expect(created.revision).toBe(0);
   const changed={...created,notes:'committed'} as CanonicalWorkoutSession;
   const saved=await r.saveCanonicalWorkout(changed,0);
   expect(saved.revision).toBe(1);
   await expect(r.saveCanonicalWorkout(changed,0)).rejects.toMatchObject({code:'stale-workout-revision'});
   r.db.close();
   const reopened=repo(name);
   expect((await reopened.getCanonicalWorkout(created.id))?.notes).toBe('committed');
   expect((await reopened.getCanonicalWorkout(created.id))?.revision).toBe(1);
  }finally{try{await r.db.delete()}catch { /* best-effort test cleanup */ }}
 });
 it('persists live state separately from committed workout records',async()=>{
  const r=repo('canonical-live-state-a');
  try{
   await r.saveLiveState({format:'nivne-live-state',schemaVersion:1,activeSessionId:null,activeExerciseId:null,messages:[],pendingProposal:null,undoSnapshot:null,updatedAt:'2026-01-02T10:00:00Z'});
   expect((await r.getLiveState())?.messages).toEqual([]);
  }finally{await r.db.delete();}
 });
 it('canonical metrics expose incomplete values instead of exact zero',()=>{
  const metrics=canonicalWorkoutMetrics({...liveSession('8a000000-0000-4000-8000-000000000004'),schemaVersion:1,revision:0,createdAt:'x',updatedAt:'x',exercises:[{id:'9a000000-0000-4000-8000-000000000001',ordinal:1,displayNameHe:'x',displayNameEn:null,aliases:[],movementPattern:null,muscleTags:[],variant:null,equipment:'',equipmentConfirmed:false,loadBasis:'unknown',loadUnit:'kg',sets:[],provenance:{source:'test',sourceId:null,raw:null,confidence:'explicit'}}]} as CanonicalWorkoutSession);
  expect(metrics.countedVolumeKg).toBeNull();
  expect(metrics.complete).toBe(true);
 });
});

it('exports and restores canonical workouts with fractional truth and live state',async()=>{
 const r=repo('canonical-export');
 await r.mergeWorkouts([legacy]);
 await r.saveLiveState({format:'nivne-live-state',schemaVersion:1,activeSessionId:legacy.id,activeExerciseId:null,messages:[],pendingProposal:null,undoSnapshot:null,updatedAt:new Date().toISOString()});
 const exported=await r.exportBundle();
 expect(exported.canonicalWorkouts?.sessions).toHaveLength(1);
 expect(exported.liveState?.activeSessionId).toBe(legacy.id);
 const restore=repo('canonical-restore');
 await restore.importBundle(JSON.stringify(exported),'replace-all');
 const rows=await restore.listCanonicalWorkouts();
 expect(rows).toHaveLength(1);
 expect(rows[0]!.exercises[0]!.sets[0]!.segments[0]).toMatchObject({fullReps:8,countedFractionalReps:0.5});
 expect(await restore.getLiveState()).toMatchObject({activeSessionId:legacy.id});
});


it('rolls back workout and live state together when atomic commit fails',async()=>{
 const r=repo('canonical-atomic-rollback');
 const created=await r.createCanonicalWorkout(liveSession('8a000000-0000-4000-8000-000000000005'));
 const initialLive={format:'nivne-live-state' as const,schemaVersion:1 as const,activeSessionId:created.id,activeExerciseId:null,messages:[],pendingProposal:null,undoSnapshot:null,updatedAt:'2026-01-02T10:00:00Z'};
 await r.saveLiveState(initialLive);
 type MetaPut=(...args:Parameters<typeof r.db.meta.put>)=>ReturnType<typeof r.db.meta.put>;
 const mutableMeta=r.db.meta as unknown as {put:MetaPut};
 const originalPut=mutableMeta.put.bind(r.db.meta);
 let calls=0;
 mutableMeta.put=(...args)=>{calls+=1;if(calls===2)throw new Error('injected live-state write failure');return originalPut(...args);};
 await expect(r.saveCanonicalWorkoutAndLiveState({...created,notes:'must rollback'},created.revision,{...initialLive,messages:[{id:'8a000000-0000-4000-8000-000000000099',role:'assistant',text:'x',createdAt:'2026-01-02T10:00:00Z',proposalId:null,receipt:null}]})).rejects.toThrow('injected live-state write failure');
 mutableMeta.put=originalPut;
 expect((await r.getCanonicalWorkout(created.id))?.notes).toBe('');
 expect((await r.getCanonicalWorkout(created.id))?.revision).toBe(0);
 expect((await r.getLiveState())?.messages).toEqual([]);
});
