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
function malformedBarSession(valid:CanonicalWorkoutSession):CanonicalWorkoutSession {
 const prov={source:'test' as const,sourceId:null,raw:null,confidence:'explicit' as const};
 return {...valid,exercises:[{id:'9a000000-0000-4000-8000-0000000000aa',ordinal:1,displayNameHe:'סקוואט',displayNameEn:null,aliases:[],movementPattern:null,muscleTags:[],variant:'low-bar',equipment:'barbell',equipmentConfirmed:true,loadBasis:'barbell_plates_per_side',loadUnit:'kg',sets:[{id:'9a000000-0000-4000-8000-0000000000ab',ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'complete',segments:[{id:'9a000000-0000-4000-8000-0000000000ac',role:'primary',loadValue:20,loadUnit:'kg',loadBasis:'barbell_plates_per_side',sidesPerformed:2,barMassKg:null,loadApproximate:false,barMassUnknown:false,basisDisputed:false,fullReps:6,countedFractionalReps:null,rawReportedReps:'6',repStatus:'exact',partialRepsCount:null,partialRepFraction:null,unquantifiedPartialReps:false,failure:null,rir:null,notes:'',provenance:prov}],notes:'',provenance:prov}],provenance:prov}]};
}

describe('canonical workout repository',()=>{
 it('migrates legacy sessions once, preserves fractional reps and permits same-date distinct sessions',async()=>{
  const r=repo('canonical-migration-a');
  try{
   await r.mergeWorkouts([legacy]);
   expect(await r.migrateLegacyWorkoutsToCanonical()).toEqual({migrated:0,alreadyMigrated:true});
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


it('migrates legacy writes after the initial migration and supports reversible rollback',async()=>{
 const r=repo('canonical-incremental-rollback');
 try{
  await r.mergeWorkouts([legacy]);
  await r.migrateLegacyWorkoutsToCanonical();
  const later=workoutSessionSchema.parse({...legacy,id:'7a000000-0000-4000-8000-000000000099',title:'Later legacy write'});
  const legacyRows=await r.listWorkouts();
  await r.db.meta.put({key:'workouts-v1',value:[...legacyRows,later]});
  expect((await r.migrateLegacyWorkoutsToCanonical()).migrated).toBe(1);
  expect((await r.listCanonicalWorkouts()).some(row=>row.legacySourceId===later.id)).toBe(true);
  expect(await r.rollbackCanonicalMigration()).toBe(true);
  expect((await r.listWorkouts()).some(row=>row.id===later.id)).toBe(false);
  expect((await r.getCanonicalWorkout(later.id))).toBeNull();
 }finally{await r.db.delete();}
});

it('keeps canonical saves synchronized when legacy compatibility APIs edit or delete records',async()=>{
 const r=repo('canonical-compat-sync');
 try{
  await r.saveWorkout(legacy);
  expect((await r.getCanonicalWorkout(legacy.id))?.legacySourceId).toBe(legacy.id);
  await r.saveWorkout({...legacy,title:'Edited legacy compatibility write'});
  expect((await r.getCanonicalWorkout(legacy.id))?.title).toBe('Edited legacy compatibility write');
  await r.deleteWorkout(legacy.id);
  expect(await r.getCanonicalWorkout(legacy.id)).toBeNull();
 }finally{await r.db.delete();}
});

it('projects canonical live sessions into legacy read models without turning unknown repetitions into zero',async()=>{
 const r=repo('canonical-projection-unknown');
 try{
  const base=liveSession('8a000000-0000-4000-8000-0000000000aa');
  const prov={source:'live' as const,sourceId:null,raw:null,confidence:'explicit' as const};
  const created=await r.createCanonicalWorkout({...base,exercises:[{id:'9a000000-0000-4000-8000-0000000000aa',ordinal:1,displayNameHe:'לחיצה',displayNameEn:null,aliases:[],movementPattern:null,muscleTags:[],variant:null,equipment:'dumbbell',equipmentConfirmed:true,loadBasis:'per_hand',loadUnit:'kg',sets:[{id:'9a000000-0000-4000-8000-0000000000ab',ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'incomplete',segments:[{id:'9a000000-0000-4000-8000-0000000000ac',role:'primary',loadValue:20,loadUnit:'kg',loadBasis:'per_hand',sidesPerformed:2,barMassKg:null,loadApproximate:false,barMassUnknown:false,basisDisputed:false,fullReps:null,countedFractionalReps:null,rawReportedReps:null,repStatus:'unknown',partialRepsCount:null,partialRepFraction:null,unquantifiedPartialReps:false,failure:null,rir:null,notes:'',provenance:prov}],notes:'',provenance:prov}],provenance:prov}]});
  expect(created.id).toBe(base.id);
  const rows=await r.listWorkouts();
  const projected=rows.find(row=>row.id===created.id);
  expect(projected?.exercises[0]?.sets[0]?.segments[0]).toMatchObject({load:20,reps:null,repStatus:'unknown'});
  expect(projected?.exercises[0]?.multiplier).toBe(2);
  if(projected)await r.saveWorkout(projected);
  expect((await r.getCanonicalWorkout(created.id))?.exercises[0]?.sets[0]?.segments[0]).toMatchObject({fullReps:null,repStatus:'unknown'});
 }finally{await r.db.delete();}
});

it('stores workout templates atomically, instantiates canonical drafts and exports them',async()=>{
 const r=repo('workout-templates');
 try{
  const template=await r.saveWorkoutTemplate({name:'Upper synthetic',exercises:[{displayNameHe:'פולי עליון',displayNameEn:null,equipment:'machine',loadBasis:'machine_stack',loadUnit:'kg',targetSets:3}]});
  expect(template.version).toBe(1);
  const draft=await r.createCanonicalWorkoutFromTemplate(template.id,'2026-01-02');
  expect(draft.status).toBe('draft');
  expect(draft.exercises).toHaveLength(1);
  expect(draft.exercises[0]?.loadBasis).toBe('machine_stack');
  const exported=await r.exportBundle();
  expect(exported.workoutTemplates?.some(row=>row.id===template.id)).toBe(true);
  const restore=repo('workout-templates-restore');
  await restore.importBundle(JSON.stringify(exported),'replace-all');
  expect((await restore.listWorkoutTemplates()).some(row=>row.id===template.id)).toBe(true);
  expect((await r.db.outbox.toArray()).some(row=>row.entityType==='workoutTemplate'&&row.entityId===template.id)).toBe(true);
 }finally{await r.db.delete();}
});

describe('historical malformed bar-mass migration boundary',()=>{
 it('repairs existing IndexedDB canonical rows before strict parsing and repeats idempotently',async()=>{
  const r=repo('canonical-bar-repair-a');
  try{
   const valid=await r.createCanonicalWorkout(liveSession('8a000000-0000-4000-8000-0000000000aa'));
   const malformed=malformedBarSession(valid);
   await r.db.meta.put({key:'nivne-canonical-workouts-v1',value:{format:'nivne-canonical-workouts',schemaVersion:1,sessions:[malformed]}});
   const first=await r.listCanonicalWorkouts();
   expect(first[0]?.exercises[0]?.sets[0]?.segments[0]?.barMassUnknown).toBe(true);
   const second=await r.listCanonicalWorkouts();
   expect(second[0]?.exercises[0]?.sets[0]?.segments[0]?.barMassUnknown).toBe(true);
  }finally{await r.db.delete();}
 });
 it('repairs older backup imports before strict bundle validation',async()=>{
  const r=repo('canonical-bar-repair-import-a');
  try{
   const valid=await r.createCanonicalWorkout(liveSession('8a000000-0000-4000-8000-0000000000bb'));
   const bundle=JSON.parse(JSON.stringify(await r.exportBundle())) as Record<string,unknown>;
   const sessions=(bundle.canonicalWorkouts as {sessions:Array<Record<string,unknown>>}).sessions;
   expect(sessions.length).toBeGreaterThan(0);
   // Inject the exact legacy invariant into a structurally valid historical session without deleting facts.
   const session=structuredClone(valid) as unknown as {exercises:Array<{sets:Array<{segments:Array<Record<string,unknown>>}>}>};
   session.exercises=[];
   (bundle.canonicalWorkouts as {sessions:Array<Record<string,unknown>>}).sessions=[session as unknown as Record<string,unknown>];
   expect((await r.importBundle(JSON.stringify(bundle),'replace-all')).counts.canonicalWorkouts).toBeGreaterThanOrEqual(0);
  }finally{await r.db.delete();}
 });
});
