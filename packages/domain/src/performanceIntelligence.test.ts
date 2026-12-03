import {describe,expect,it} from 'vitest';
import {canonicalPerformanceIntelligence} from './performanceIntelligence';
import {stableUuid} from './canonicalTraining';
import type {CanonicalSegment,CanonicalSet,CanonicalWorkoutSession} from '@form/contracts';
const prov={source:'test' as const,sourceId:null,raw:null,confidence:'explicit' as const};
type SegmentSpec={load:number|null;reps:number|null;role?:CanonicalSegment['role'];basis?:CanonicalSegment['loadBasis'];unit?:CanonicalSegment['loadUnit'];sides?:1|2|null;barMassKg?:number|null;barMassUnknown?:boolean;repStatus?:CanonicalSegment['repStatus'];loadApproximate?:boolean};
type SetSpec={ordinal:number;kind?:CanonicalSet['kind'];status?:CanonicalSet['status'];segments:SegmentSpec[]};
function segment(spec:SegmentSpec,id:string):CanonicalSegment{return{id:stableUuid(id),role:spec.role??'primary',loadValue:spec.load,loadUnit:spec.unit??'kg',loadBasis:spec.basis??'machine_stack',sidesPerformed:spec.sides??1,barMassKg:spec.barMassKg??null,loadApproximate:spec.loadApproximate??false,barMassUnknown:spec.barMassUnknown??false,basisDisputed:false,fullReps:spec.reps,countedFractionalReps:null,rawReportedReps:spec.reps===null?null:String(spec.reps),repStatus:spec.repStatus??(spec.reps===null?'unknown':'exact'),partialRepsCount:null,partialRepFraction:null,unquantifiedPartialReps:false,failure:false,rir:null,notes:'',provenance:prov};}
function session(date:string,sets:SetSpec[],options:{phase?:CanonicalWorkoutSession['phase'];status?:CanonicalWorkoutSession['status'];variant?:string|null;equipment?:string;loadBasis?:CanonicalSegment['loadBasis'];loadUnit?:CanonicalSegment['loadUnit'];id?:string}={}):CanonicalWorkoutSession{
 const id=options.id??stableUuid(`s:${date}:${JSON.stringify(sets)}:${options.phase??'pre-cut'}:${options.status??'completed'}`);
 return{schemaVersion:1,id,legacySourceId:null,localDate:date,timezone:'Asia/Jerusalem',title:'x',phase:options.phase??'pre-cut',status:options.status??'completed',revision:1,startedAt:null,completedAt:null,createdAt:`${date}T00:00:00Z`,updatedAt:`${date}T00:00:00Z`,notes:'',provenance:prov,exercises:[{id:stableUuid(`e:${id}`),ordinal:1,displayNameHe:'פולי עליון',displayNameEn:null,aliases:[],movementPattern:'vertical_pull',muscleTags:[],variant:options.variant===undefined?'אחיזה צרה':options.variant,equipment:options.equipment??'מכונה',equipmentConfirmed:true,loadBasis:options.loadBasis??'machine_stack',loadUnit:options.loadUnit??'kg',sets:sets.map(spec=>({id:stableUuid(`set:${id}:${spec.ordinal}`),ordinal:spec.ordinal,kind:spec.kind??'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:spec.status??'complete',segments:spec.segments.map((seg,index)=>segment(seg,`seg:${id}:${spec.ordinal}:${index}`)),notes:'',provenance:prov})),provenance:prov}]};
}
function working(load:number|null,reps:number|null,ordinal=1,extra:Partial<SegmentSpec>={}):SetSpec{return{ordinal,segments:[{load,reps,...extra}]};}
describe('canonical performance intelligence correctness',()=>{
 it('E01 uses authoritative canonical volume even when exercise configuration is unknown',()=>{
  const dropOnly=session('2026-01-01',[{ordinal:1,kind:'drop',segments:[{load:20,reps:6},{load:15,reps:4,role:'drop'}]}],{variant:null});
  const missing=session('2026-01-02',[working(null,null)],{variant:null,id:stableUuid('missing-volume')});
  const result=canonicalPerformanceIntelligence([dropOnly,missing],{referenceDate:'2026-01-31',days:31});
  expect(result.volume.fullRepKg).toBe(180);
  expect(result.volume.coverage).toBe('partial');
  expect(result.volume.incompleteSessions).toBe(1);
  expect(result.timelines).toHaveLength(0);
 });
 it('E02 separates actual segment basis, units and sides even when normalized loads or exercise metadata match',()=>{
  const kg=session('2026-01-01',[working(20,8)],{id:stableUuid('kg'),loadBasis:'machine_stack'});
  const lb=session('2026-01-02',[working(44.0924524,8,1,{basis:'machine_stack',unit:'lb'})],{id:stableUuid('lb'),loadBasis:'machine_stack',loadUnit:'lb'});
  const bilateral=session('2026-01-03',[working(10,8,1,{basis:'per_hand',sides:2})],{id:stableUuid('bilateral'),loadBasis:'machine_stack'});
  const result=canonicalPerformanceIntelligence([kg,lb,bilateral],{referenceDate:'2026-01-31',days:31});
  expect(result.timelines).toHaveLength(3);
  expect(result.timelines.every(row=>row.repetitionProgression===null)).toBe(true);
 });
 it('E03 uses only documented pre-cut evidence with chronological validity',()=>{
  const verified=[session('2026-01-01',[working(80,8)]),session('2026-01-20',[working(80,9)],{phase:'cut'})];
  expect(canonicalPerformanceIntelligence(verified,{referenceDate:'2026-01-31',days:31}).timelines[0]!.cutRetention).toMatchObject({baselineReps:8,cutReps:9,deltaReps:1});
  const maintenance=[session('2026-01-01',[working(80,8)],{phase:'maintenance'}),session('2026-01-20',[working(80,9)],{phase:'cut'})];
  expect(canonicalPerformanceIntelligence(maintenance,{referenceDate:'2026-01-31',days:31}).timelines[0]!.cutRetention).toBeNull();
  const reversed=[session('2026-01-20',[working(80,8)],{phase:'pre-cut'}),session('2026-01-01',[working(80,9)],{phase:'cut'})];
  expect(canonicalPerformanceIntelligence(reversed,{referenceDate:'2026-01-31',days:31}).timelines[0]!.cutRetention).toBeNull();
 });
 it('E04 compares deterministic best working sets rather than arbitrary first and last segments',()=>{
  const a=session('2026-01-01',[{ordinal:2,segments:[{load:80,reps:6}]},{ordinal:1,segments:[{load:80,reps:8}]}],{id:stableUuid('best-a')});
  const b=session('2026-01-08',[{ordinal:2,segments:[{load:80,reps:5}]},{ordinal:1,segments:[{load:80,reps:9}]}],{id:stableUuid('best-b')});
  const forward=canonicalPerformanceIntelligence([a,b],{referenceDate:'2026-01-31',days:31}).timelines[0]!;
  const reversed=canonicalPerformanceIntelligence([b,a],{referenceDate:'2026-01-31',days:31}).timelines[0]!;
  expect(forward.repetitionProgression).toMatchObject({loadKg:80,firstReps:8,latestReps:9,delta:1});
  expect(reversed.repetitionProgression).toEqual(forward.repetitionProgression);
 });
 it('E05 excludes unknown bar mass from exact strength evidence while preserving known-subtotal volume',()=>{
  const row=session('2026-01-01',[working(20,6,1,{basis:'barbell_plates_per_side',sides:2,barMassKg:null,barMassUnknown:true})],{loadBasis:'barbell_plates_per_side'});
  const result=canonicalPerformanceIntelligence([row],{referenceDate:'2026-01-31',days:31});
  expect(result.volume.fullRepKg).toBe(240);
  expect(result.volume.coverage).toBe('partial');
  expect(result.timelines).toHaveLength(0);
  expect(result.qualifiedPRs).toHaveLength(0);
 });
 it('E06 qualifies PRs only from completed sessions and complete working primary segments',()=>{
  const valid=session('2026-01-01',[working(80,8)],{id:stableUuid('valid-pr')});
  const active=session('2026-01-02',[working(100,20)],{id:stableUuid('active-pr'),status:'active'});
  const incomplete=session('2026-01-03',[{ordinal:1,status:'incomplete',segments:[{load:100,reps:20}]}],{id:stableUuid('incomplete-pr')});
  const drop=session('2026-01-04',[{ordinal:1,kind:'drop',segments:[{load:100,reps:20},{load:80,reps:10,role:'drop'}]}],{id:stableUuid('drop-pr')});
  const result=canonicalPerformanceIntelligence([valid,active,incomplete,drop],{referenceDate:'2026-01-31',days:31});
  expect(result.qualifiedPRs).toHaveLength(1);
  expect(result.qualifiedPRs[0]).toMatchObject({loadKg:80,reps:8});
 });
 it('derives load progression at equivalent repetitions without mixing configurations',()=>{
  const rows=[session('2026-01-01',[working(80,8)]),session('2026-01-08',[working(85,8)]),session('2026-01-09',[working(100,12)],{variant:'אחיזה רחבה'})];
  const narrow=canonicalPerformanceIntelligence(rows,{referenceDate:'2026-01-31',days:31}).timelines.find(row=>row.variant==='אחיזה צרה')!;
  expect(narrow.loadProgression).toMatchObject({reps:8,firstLoadKg:80,latestLoadKg:85,deltaKg:5});
 });
});
