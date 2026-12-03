import {describe,expect,it} from 'vitest';
import {canonicalPerformanceIntelligence} from './performanceIntelligence';
import {stableUuid} from './canonicalTraining';
import type {CanonicalWorkoutSession} from '@form/contracts';
const prov={source:'test' as const,sourceId:null,raw:null,confidence:'explicit' as const};
function session(date:string,phase:'cut'|'maintenance',load:number,reps:number,variant='אחיזה צרה'):CanonicalWorkoutSession{return{schemaVersion:1,id:stableUuid(`s:${date}:${load}:${variant}`),legacySourceId:null,localDate:date,timezone:'Asia/Jerusalem',title:'x',phase,status:'completed',revision:1,startedAt:null,completedAt:null,createdAt:`${date}T00:00:00Z`,updatedAt:`${date}T00:00:00Z`,notes:'',provenance:prov,exercises:[{id:stableUuid(`e:${date}:${load}:${variant}`),ordinal:1,displayNameHe:'פולי עליון',displayNameEn:null,aliases:[],movementPattern:'vertical_pull',muscleTags:[],variant,equipment:'מכונה',equipmentConfirmed:true,loadBasis:'machine_stack',loadUnit:'kg',sets:[{id:stableUuid(`set:${date}:${load}:${variant}`),ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'complete',segments:[{id:stableUuid(`seg:${date}:${load}:${variant}`),role:'primary',loadValue:load,loadUnit:'kg',loadBasis:'machine_stack',sidesPerformed:1,barMassKg:null,loadApproximate:false,barMassUnknown:false,basisDisputed:false,fullReps:reps,countedFractionalReps:null,rawReportedReps:String(reps),repStatus:'exact',partialRepsCount:null,partialRepFraction:null,unquantifiedPartialReps:false,failure:false,rir:null,notes:'',provenance:prov}],notes:'',provenance:prov}],provenance:prov}]};}
describe('canonical performance intelligence',()=>{
 it('derives repetition progression and cut retention only for exact comparable evidence',()=>{
  const rows=[session('2026-01-01','maintenance',80,8),session('2026-01-15','cut',80,7),session('2026-01-20','cut',80,9)];
  const result=canonicalPerformanceIntelligence(rows,{referenceDate:'2026-01-31',days:31});
  const timeline=result.timelines[0]!;
  expect(timeline.repetitionProgression).toMatchObject({loadKg:80,firstReps:8,latestReps:9,delta:1});
  expect(timeline.cutRetention).toMatchObject({baselineReps:8,cutReps:9,deltaReps:1});
  expect(result.qualifiedPRs[0]).toMatchObject({loadKg:80,reps:9});
 });
 it('excludes unknown configuration and approximate or ambiguous evidence',()=>{
  const unknown=session('2026-01-02','maintenance',80,8,'x');unknown.exercises[0]!.variant=null;
  const approximate=session('2026-01-03','maintenance',80,8);approximate.exercises[0]!.sets[0]!.segments[0]!.repStatus='approximate';
  const result=canonicalPerformanceIntelligence([unknown,approximate],{referenceDate:'2026-01-31',days:31});
  expect(result.timelines).toHaveLength(0);
  expect(result.exclusions.unknown_or_unconfirmed_configuration).toBeGreaterThan(0);
  expect(result.exclusions.unknown_or_approximate_repetitions).toBeGreaterThan(0);
 });
 it('derives load progression at equivalent repetitions without mixing different configurations',()=>{
  const rows=[session('2026-01-01','maintenance',80,8),session('2026-01-08','maintenance',85,8),session('2026-01-09','maintenance',100,12,'אחיזה רחבה')];
  const narrow=canonicalPerformanceIntelligence(rows,{referenceDate:'2026-01-31',days:31}).timelines.find(row=>row.variant==='אחיזה צרה')!;
  expect(narrow.loadProgression).toMatchObject({reps:8,firstLoadKg:80,latestLoadKg:85,deltaKg:5});
 });
});
