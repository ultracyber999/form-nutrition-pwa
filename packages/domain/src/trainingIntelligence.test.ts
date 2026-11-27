import {describe,expect,it} from 'vitest';
import type {CanonicalWorkoutSession,DailyCheckin} from '@form/contracts';
import {movementCoverageReport,sleepPerformanceCorrelation} from './trainingIntelligence';
const prov={source:'test' as const,sourceId:null,raw:null,confidence:'explicit' as const};
function session(date:string,pattern:string,reps=8):CanonicalWorkoutSession{return {schemaVersion:1,id:date.replaceAll('-','')+'-4000-8000-000000000001'.slice(0,36),legacySourceId:null,localDate:date,timezone:'Asia/Jerusalem',title:'x',phase:'unknown',status:'completed',revision:0,startedAt:null,completedAt:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',notes:'',provenance:prov,exercises:[{id:'11111111-1111-4111-8111-111111111111',ordinal:1,displayNameHe:'x',displayNameEn:null,aliases:[],movementPattern:pattern,muscleTags:[],variant:null,equipment:'machine',equipmentConfirmed:true,loadBasis:'machine_stack',loadUnit:'kg',sets:[{id:'11111111-1111-4111-8111-111111111112',ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'complete',segments:[{id:'11111111-1111-4111-8111-111111111113',role:'primary',loadValue:80,loadUnit:'kg',loadBasis:'machine_stack',sidesPerformed:1,barMassKg:null,loadApproximate:false,barMassUnknown:false,basisDisputed:false,fullReps:reps,countedFractionalReps:null,rawReportedReps:String(reps),repStatus:'exact',partialRepsCount:null,partialRepFraction:null,unquantifiedPartialReps:false,failure:false,rir:null,notes:'',provenance:prov}],notes:'',provenance:prov}],provenance:prov}]};}
describe('movement coverage report',()=>{
 it('requires minimum evidence before balance claims',()=>{expect(movementCoverageReport([session('2026-01-01','squat')],{referenceDate:'2026-01-28'}).status).toBe('insufficient-data');});
 it('reports imbalanced and balanced coverage deterministically',()=>{
  const dates=['2026-01-01','2026-01-08','2026-01-15'];
  const onlySquat=dates.map(date=>session(date,'squat'));
  expect(movementCoverageReport(onlySquat,{referenceDate:'2026-01-28',minSetsPerPattern:1})).toMatchObject({status:'imbalanced',sessionCount:3});
  const all=dates.flatMap(date=>['vertical_pull','horizontal_pull','horizontal_push','vertical_push','squat','hinge'].map(pattern=>session(date,pattern)));
  expect(movementCoverageReport(all,{referenceDate:'2026-01-28',minSetsPerPattern:1}).status).toBe('balanced');
 });
});
describe('sleep performance descriptive correlation',()=>{
 function checkin(date:string,sleepMinutes:number):DailyCheckin{return {id:date.replaceAll('-','')+'-4000-8000-000000000002'.slice(0,36),localDate:date,steps:null,waterMl:null,sleepMinutes,trainingStatus:'strength',hunger1to5:null,energy1to5:null,notes:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',version:1};}
 it('returns insufficient below minimum exact matched pairs',()=>{
  expect(sleepPerformanceCorrelation([checkin('2026-01-08',300)],[session('2026-01-01','squat',8),session('2026-01-08','squat',7)]).status).toBe('insufficient-data');
 });
 it('computes mean same-load rep deltas without causal claims',()=>{
  const sessions=[session('2026-01-01','squat',8),session('2026-01-08','squat',7),session('2026-01-15','squat',8),session('2026-01-22','squat',8),session('2026-01-29','squat',6),session('2026-02-05','squat',8)];
  const checkins=[checkin('2026-01-08',300),checkin('2026-01-15',480),checkin('2026-01-22',470),checkin('2026-01-29',300),checkin('2026-02-05',500)];
  const result=sleepPerformanceCorrelation(checkins,sessions);
  expect(result.status).toBe('descriptive-correlation');
  expect(result.lowSleepMeanRepDelta).toBeCloseTo(-1.5);
  expect(result.adequateSleepMeanRepDelta).toBeCloseTo(1,4);
  expect(result.caution).toContain('does not prove');
 });
});

it('A07 withholds comparison when multiple exercises pseudo-replicate only two independent dates',()=>{
 const sessions=['2026-01-01','2026-01-08'].flatMap(date=>['squat','hinge','vertical_pull'].map(pattern=>session(date,pattern,8)));
 const checkins=[{id:'22222222-2222-4222-8222-222222222222',localDate:'2026-01-08',steps:null,waterMl:null,sleepMinutes:300,trainingStatus:'strength' as const,hunger1to5:null,energy1to5:null,notes:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',version:1}];
 const result=sleepPerformanceCorrelation(checkins,sessions,{minPairs:2});
 expect(result.status).toBe('insufficient-data');
 expect(result.independentSessionCount).toBeLessThan(5);
});
