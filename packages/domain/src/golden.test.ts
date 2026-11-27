import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { CanonicalSegment, CanonicalWorkoutSession } from '@form/contracts';
import { canonicalWorkoutMetrics, stableUuid } from './canonicalTraining';
import { calculateLabelPortionNutrients, isValidGtin } from './nutrition';

type FixtureSegment={load:string|null;unit:string;sides:number;full:number|null;partialCount?:number;partialFraction?:string;unknownPartials?:boolean;approximate?:boolean;barMass?:string;barUnknown?:boolean;warmup?:boolean;disputed?:boolean};
type VolumeCase={id:string;segments:FixtureSegment[];expected:{fullKgReps:string|null;countedKgReps:string|null;estimatedKgReps:string;incomplete:boolean}};
type FoodCase={id:string;basis:'g'|'ml'|'serving';basisAmount:string;servingMassG?:string;qty:string;qtyUnit:'g'|'ml'|'serving';nutrients:Record<string,string|null>;expected:Record<string,string|null>|null};
const fixture=JSON.parse(readFileSync(new URL('../../../fixtures/golden-cases.json',import.meta.url),'utf8')) as {volumeCases:VolumeCase[];foodCases:FoodCase[];gtinCases:Array<{value:string;valid:boolean}>};
const prov={source:'test' as const,sourceId:null,raw:null,confidence:'explicit' as const};
function seg(s:FixtureSegment,index:number):CanonicalSegment{
 const full=s.full;
 const partialCounted=(s.partialCount??0)*(s.partialFraction?Number(s.partialFraction):0);
 return {id:stableUuid(`golden:${index}:${s.load}:${s.full}`),role:s.warmup?'warmup':'primary',loadValue:s.load===null?null:Number(s.load),loadUnit:s.unit==='lb'?'lb':s.unit==='bodyweight'?'bodyweight':'kg',loadBasis:s.unit==='bodyweight'?'bodyweight':s.sides===2?'per_side':'external_load',sidesPerformed:s.sides===2?2:1,barMassKg:s.barMass?Number(s.barMass):null,loadApproximate:false,barMassUnknown:Boolean(s.barUnknown),basisDisputed:Boolean(s.disputed),fullReps:full,countedFractionalReps:partialCounted||null,rawReportedReps:full===null?null:String(full),repStatus:s.approximate?'approximate':full===null?'unknown':'exact',partialRepsCount:s.partialCount??null,partialRepFraction:s.partialFraction?Number(s.partialFraction):null,unquantifiedPartialReps:Boolean(s.unknownPartials),failure:false,rir:null,notes:'',provenance:prov};
}
function metricsFor(c:VolumeCase){
 const segments=c.segments.map((s,i)=>seg(s,i));
 const session:CanonicalWorkoutSession={schemaVersion:1,id:stableUuid(`golden-session:${c.id}`),legacySourceId:null,localDate:'2026-01-01',timezone:'Asia/Jerusalem',title:c.id,phase:'unknown',status:'completed',revision:0,startedAt:null,completedAt:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',notes:'',provenance:prov,exercises:[{id:stableUuid(`golden-exercise:${c.id}`),ordinal:1,displayNameHe:'synthetic',displayNameEn:null,aliases:[],movementPattern:null,muscleTags:[],variant:null,equipment:'synthetic',equipmentConfirmed:true,loadBasis:'external_load',loadUnit:'kg',sets:[{id:stableUuid(`golden-set:${c.id}`),ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'complete',segments,notes:'',provenance:prov}],provenance:prov}]};
 return canonicalWorkoutMetrics(session);
}
function close(actual:number|null,expected:string|null){
 if(expected===null)return actual===null;
 return actual!==null&&Math.abs(actual-Number(expected))<0.000001;
}
describe('synthetic golden numerical oracle',()=>{
 it.each(fixture.volumeCases.map(c=>[c.id,c] as const))('volume %s matches independent oracle',(_id,c)=>{
  const m=metricsFor(c);
  expect(close(m.fullVolumeKg,c.expected.fullKgReps),`${c.id} full ${m.fullVolumeKg}`).toBe(true);
  expect(close(m.countedVolumeKg,c.expected.countedKgReps),`${c.id} counted ${m.countedVolumeKg}`).toBe(true);
  expect(close(m.estimatedVolumeKg,c.expected.estimatedKgReps),`${c.id} estimated ${m.estimatedVolumeKg}`).toBe(true);
  expect(!m.complete).toBe(c.expected.incomplete);
 });
 it.each(fixture.foodCases.map(c=>[c.id,c] as const))('food %s matches independent oracle',(_id,c)=>{
  const nutrients=Object.fromEntries(Object.entries(c.nutrients).map(([k,v])=>[k,v===null?null:Number(v)]));
  const actual=calculateLabelPortionNutrients({basis:c.basis,basisAmount:Number(c.basisAmount),servingMassG:c.servingMassG?Number(c.servingMassG):null,nutrients},Number(c.qty),c.qtyUnit);
  if(c.expected===null)expect(actual).toBeNull();
  else{
   expect(actual).not.toBeNull();
   for(const [key,value] of Object.entries(c.expected))expect((actual as Record<string,number|null>)[key]).toBeCloseTo(value===null?0:Number(value),8);
  }
 });
 it.each(fixture.gtinCases.map(c=>[c.value,c] as const))('GTIN %s validation matches oracle',(_value,c)=>{expect(isValidGtin(c.value)).toBe(c.valid);});
});
