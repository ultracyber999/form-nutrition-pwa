import { describe, expect, it } from 'vitest';
import { canonicalFromLegacyWorkout, canonicalWorkoutMetrics, parseLiveInput, quantifySegment, canonicalRecordedPRs, canonicalComparableExercise, canonicalComparableSegment, repairCanonicalSegmentInvariants, selectComparableHistoricalExercise, stableUuid } from './canonicalTraining';
import type { CanonicalExercise, CanonicalSegment, CanonicalWorkoutSession, WorkoutSession } from '@form/contracts';
import type { LiveParseResult } from './canonicalTraining';

function segment(patch: Partial<CanonicalSegment>): CanonicalSegment {
  return {
    id: stableUuid('test'), role: 'primary', loadValue: null, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
    barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: null, countedFractionalReps: null, rawReportedReps: null,
    repStatus: 'unknown', partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false,
    failure: false, rir: null, notes: '', provenance: { source: 'test', sourceId: null, raw: null, confidence: 'explicit' }, ...patch
  };
}

describe('canonical nominal volume', () => {
  it('normalizes per-hand pounds without rounding intermediates', () => {
    const q = quantifySegment(segment({ loadValue: 20, loadUnit: 'lb', loadBasis: 'per_hand', sidesPerformed: 2, fullReps: 8, repStatus: 'exact' }));
    expect(q.knownLoadKg).toBeCloseTo(20 * 0.45359237 * 2, 10);
    expect(q.countedVolumeKg).toBeCloseTo(20 * 0.45359237 * 2 * 8, 8);
    expect(q.status).toBe('exact');
  });
  it('separates six full reps plus four half reps from eight full reps', () => {
    const q = quantifySegment(segment({ loadValue: 10, fullReps: 6, countedFractionalReps: 2, partialRepsCount: 4, partialRepFraction: 0.5, repStatus: 'exact' }));
    expect(q.countedRepEquivalent).toBe(8);
    expect(q.fullVolumeKg).toBe(60);
    expect(q.countedVolumeKg).toBe(80);
  });
  it('never treats unknown load or reps as zero exact work', () => {
    expect(quantifySegment(segment({ loadValue: null, fullReps: 8, repStatus: 'exact' })).status).toBe('known-subtotal');
    expect(quantifySegment(segment({ loadValue: 20, fullReps: null })).status).toBe('known-subtotal');
    expect(quantifySegment(segment({ loadValue: null })).status).toBe('unavailable');
  });
  it('rejects unknown cable basis and disputed basis from comparable load', () => {
    expect(quantifySegment(segment({ loadValue: 60, loadUnit: 'lb', loadBasis: 'unknown_cable_basis', fullReps: 9, repStatus: 'exact' })).knownLoadKg).toBeNull();
    expect(quantifySegment(segment({ loadValue: 60, loadBasis: 'machine_stack', basisDisputed: true, fullReps: 9, repStatus: 'exact' })).status).toBe('ambiguous');
  });
});


it('derives verified canonical PRs only from exact quantified source facts',()=>{
 const first=parseLiveInput('20 קילו בכל יד 8 חזרות');
 const second=parseLiveInput('20 קילו בכל יד כ-9 חזרות');
 if(first.kind!=='set'||second.kind!=='set')throw Error('parse failed');
 const make=(parsed:Extract<LiveParseResult,{kind:'set'}>,date:string):CanonicalWorkoutSession=>({
  schemaVersion:1,id:stableUuid(`session:${date}`),legacySourceId:null,localDate:date,timezone:'Asia/Jerusalem',title:'test',phase:'neutral',status:'completed',revision:1,startedAt:null,completedAt:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',notes:'',
  exercises:[{id:stableUuid(`exercise:${date}`),ordinal:1,displayNameHe:'תרגיל',displayNameEn:null,aliases:[],movementPattern:null,muscleTags:[],variant:'standard',equipment:'dumbbell',equipmentConfirmed:true,loadBasis:'per_hand',loadUnit:'kg',
   sets:[{id:stableUuid(`set:${date}`),ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'complete',
    segments:[{id:stableUuid(`segment:${date}`),role:'primary',loadValue:parsed.loadValue,loadUnit:parsed.loadUnit,loadBasis:parsed.loadBasis,sidesPerformed:parsed.sidesPerformed,barMassKg:null,loadApproximate:parsed.loadApproximate,barMassUnknown:false,basisDisputed:false,fullReps:parsed.fullReps,countedFractionalReps:null,rawReportedReps:parsed.fullReps===null?null:String(parsed.fullReps),repStatus:parsed.repStatus,partialRepsCount:null,partialRepFraction:null,unquantifiedPartialReps:false,failure:null,rir:null,notes:'',provenance:{source:'test',sourceId:null,raw:parsed.raw,confidence:'explicit'}}],notes:'',provenance:{source:'test',sourceId:null,raw:'',confidence:'explicit'}}],provenance:{source:'test',sourceId:null,raw:'',confidence:'explicit'}}],provenance:{source:'test',sourceId:null,raw:'',confidence:'explicit'}});
 const prs=canonicalRecordedPRs([make(first,'2026-01-01'),make(second,'2026-01-02')]);
 expect(prs).toHaveLength(1);expect(prs[0]?.reps).toBe(8);
});




it('separates approximate volume from exact counted volume',()=>{
 const q=quantifySegment(segment({loadValue:15,fullReps:8,repStatus:'approximate'}));
 expect(q.countedVolumeKg).toBeNull();
 expect(q.estimatedVolumeKg).toBe(120);
 expect(q.status).toBe('estimated');
});


it('keeps approximate loads out of exact counted volume',()=>{
 const q=quantifySegment(segment({loadValue:20,loadApproximate:true,fullReps:8,repStatus:'exact'}));
 expect(q.countedVolumeKg).toBeNull();
 expect(q.estimatedVolumeKg).toBe(160);
 expect(q.status).toBe('estimated');
 expect(q.reasons).toContain('approximate_load');
});

describe('legacy conversion', () => {
  it('converts legacy half-rep shorthand into full plus counted fractional reps', () => {
    const legacy: WorkoutSession = {
      id: '11111111-1111-4111-8111-111111111111', localDate: '2026-01-01', title: 'test', phase: 'other', notes: '',
      exercises: [{ name: 'לחיצה', equipment: 'דאמבלים', unit: 'kg', multiplier: 2, sets: [{ kind: 'working', segments: [{ load: 40, reps: 7.5 }] }] }]
    };
    const converted = canonicalFromLegacyWorkout(legacy);
    const s = converted.exercises[0]!.sets[0]!.segments[0]!;
    expect(s.fullReps).toBe(7);
    expect(s.countedFractionalReps).toBe(0.5);
    expect(s.loadBasis).toBe('per_hand');
    expect(s.sidesPerformed).toBe(2);
    expect(canonicalWorkoutMetrics(converted).countedVolumeKg).toBe(600);
  });
});

describe('deterministic live parser', () => {
  it('parses explicit Hebrew per-hand kg reports', () => {
    const r = parseLiveInput('20 קילו בכל יד 8 חזרות');
    expect(r).toMatchObject({ kind: 'set', loadValue: 20, loadUnit: 'kg', loadBasis: 'per_hand', sidesPerformed: 2, fullReps: 8, inheritedLoad: false });
  });
  it('parses compact multiplication syntax', () => {
    expect(parseLiveInput('20×8')).toMatchObject({ kind: 'unsupported', reason: 'unit_required_or_context_missing' });
    expect(parseLiveInput('20×8', { loadValue:20, loadUnit:'kg', loadBasis:'external_load', sidesPerformed:1 })).toMatchObject({ kind: 'set', loadValue: 20, fullReps: 8, loadUnit:'kg' });
  });
  it('inherits load only for explicit contextual shorthand', () => {
    const r = parseLiveInput('עוד 7', { loadValue: 20, loadUnit: 'kg', loadBasis: 'per_hand', sidesPerformed: 2 });
    expect(r).toMatchObject({ kind: 'set', loadValue: 20, fullReps: 7, inheritedLoad: true, loadBasis: 'per_hand' });
    expect(parseLiveInput('עוד 7').kind).toBe('unsupported');
  });
  it('parses full plus half repetitions without turning them into full reps', () => {
    const r = parseLiveInput('20 קילו 6 מלאות ועוד 4 חצאים');
    expect(r).toMatchObject({ kind: 'set', fullReps: 6, partialRepsCount: 4, partialRepFraction: 0.5, countedFractionalReps: 2 });
  });
  it('parses drop groups and failure at final segment', () => {
    const r = parseLiveInput('20 קילו ל-6 ואז דרופ 15 קילו ל-4 הגעתי לכשל בסוף');
    expect(r.kind).toBe('drop');
    if (r.kind === 'drop') {
      expect(r.segments).toEqual([{ loadValue: 20, fullReps: 6, unitExplicit:true, repStatus:'exact' }, { loadValue: 15, fullReps: 4, unitExplicit:true, repStatus:'exact' }]);
      expect(r.failure).toBe(true);
    }
  });

  it('enforces explicit unit precedence and refuses silent unit changes',()=>{
    const context={loadValue:20,loadUnit:'lb' as const,loadBasis:'external_load' as const,sidesPerformed:1 as const};
    expect(parseLiveInput('20 קילו 8 חזרות',context)).toMatchObject({kind:'set',loadUnit:'kg',unitExplicit:true,inheritedLoad:false});
    expect(parseLiveInput('20 kg 8 reps',context)).toMatchObject({kind:'set',loadUnit:'kg'});
    expect(parseLiveInput('22 8 חזרות',context)).toMatchObject({kind:'unsupported',reason:'numeric_load_without_unit_cannot_reinterpret_context'});
  });
  it('preserves unknown repetitions approximations negation and explicit set targets',()=>{
    expect(parseLiveInput('סט 3: 20 קילו חזרות לא ידוע')).toMatchObject({kind:'set',targetSetOrdinal:3,fullReps:null,repStatus:'unknown'});
    expect(parseLiveInput('20 קילו חזרות לא ידוע')).toMatchObject({kind:'set',fullReps:null,repStatus:'unknown'});
    expect(parseLiveInput('20 קילו בערך 8 חזרות')).toMatchObject({kind:'set',repStatus:'approximate',loadApproximate:true});
    expect(parseLiveInput('20 קילו 8 חזרות לא כשל')).toMatchObject({kind:'set',failure:false});
  });
  it('rejects ascending unexplained drops mixed units and unassigned numbers',()=>{
    expect(parseLiveInput('15 קילו ל-4 ואז דרופ 20 קילו ל-6')).toMatchObject({kind:'unsupported',reason:'ascending_drop_load_requires_explanation'});
    expect(parseLiveInput('20 קילו ל-6 ואז דרופ 15 lb ל-4')).toMatchObject({kind:'unsupported',reason:'mixed_units_in_drop_require_manual_confirmation'});
    expect(parseLiveInput('20 קילו ל-6 ואז דרופ 15 קילו ל-4 7')).toMatchObject({kind:'unsupported',reason:'unassigned_number_in_drop_report'});
  });
  it('parses corrections and finish without inventing data', () => {
    expect(parseLiveInput('רגע בסט הקודם היה 7 לא 8')).toEqual({ kind: 'correction', reps: 7, target: 'last', targetSetOrdinal: null });
    expect(parseLiveInput('סיימתי')).toEqual({ kind: 'finish' });
    expect(parseLiveInput('דרופ 15 עד כשל').kind).toBe('unsupported');
  });
});


describe('live parser commands',()=>{
 it('parses conversational exercise selection without committing it',()=>{
  expect(parseLiveInput('תרגיל פולי עליון במכונה')).toEqual({kind:'select_exercise',exerciseName:'פולי עליון',equipment:'מכונה'});
 });
 it('captures RIR without treating it as repetitions',()=>{
  const parsed=parseLiveInput('20 קילו בכל יד 8 חזרות RIR 2');
  expect(parsed).toMatchObject({kind:'set',loadValue:20,fullReps:8,rir:2});
 });
});


it('preserves legacy group-level failure/RIR without fabricating segment-level values',()=>{
 const legacy: WorkoutSession = {
  id:'11111111-1111-4111-8111-111111111112',localDate:'2026-01-01',title:'test',phase:'other',notes:'',
  exercises:[{name:'לחיצה',equipment:'מכונה',unit:'kg',multiplier:1,sets:[{kind:'working',segments:[{load:80,reps:8}],failure:true,rir:null}]}]
 };
 const converted=canonicalFromLegacyWorkout(legacy);
 const set=converted.exercises[0]!.sets[0]!;
 expect(set.groupFailure).toBe(true);
 expect(set.segments[0]!.failure).toBeNull();
});


it('rejects mixed group-level and segment-level failure granularity',async()=>{
 const legacy: WorkoutSession = {id:'11111111-1111-4111-8111-111111111113',localDate:'2026-01-01',title:'test',phase:'other',notes:'',exercises:[{name:'x',equipment:'x',unit:'kg',multiplier:1,sets:[{kind:'working',segments:[{load:1,reps:1}],failure:true}]}]};
 const converted=canonicalFromLegacyWorkout(legacy);
 const mixed={...converted,exercises:[{...converted.exercises[0]!,sets:[{...converted.exercises[0]!.sets[0]!,segments:[{...converted.exercises[0]!.sets[0]!.segments[0]!,failure:true}]}]}]};
 const {canonicalWorkoutSessionSchema}=await import('@form/contracts');
 expect(canonicalWorkoutSessionSchema.safeParse(mixed).success).toBe(false);
});

it('A06 correction keeps explicit target and invalid contradictions are rejected',()=>{
 const correction=parseLiveInput('תיקון סט 1 היה 7 לא 8');
 expect(correction).toMatchObject({kind:'correction',reps:7,targetSetOrdinal:1});
 expect(parseLiveInput('20 קילו 8 חזרות RIR 99').kind).toBe('unsupported');
 expect(parseLiveInput('20 קילו 8 חזרות RIR 2 עד כשל').kind).toBe('unsupported');
 expect(parseLiveInput('40kg x 8',{loadValue:20,loadUnit:'lb',loadBasis:'per_hand'})).toMatchObject({kind:'set',loadUnit:'kg',loadValue:40,fullReps:8});
});


describe('canonical comparable exercise identity',()=>{
 const base={displayNameHe:'פולי עליון',displayNameEn:null,variant:'אחיזה צרה',equipment:'מכונה',equipmentConfirmed:true,loadBasis:'machine_stack' as const,loadUnit:'kg' as const};
 it('requires confirmed equipment, configuration identity, load basis and units',()=>{
  expect(canonicalComparableExercise(base,{...base})).toBe(true);
  expect(canonicalComparableExercise(base,{...base,equipment:'מכונה אחרת'})).toBe(false);
  expect(canonicalComparableExercise(base,{...base,variant:null})).toBe(false);
  expect(canonicalComparableExercise(base,{...base,loadBasis:'external_load' as const})).toBe(false);
  expect(canonicalComparableExercise(base,{...base,loadUnit:'lb' as const})).toBe(false);
 });
 it('treats unresolved equipment or load basis as not comparable rather than matching by name',()=>{
  expect(canonicalComparableExercise(base,{...base,equipmentConfirmed:false})).toBe(false);
  expect(canonicalComparableExercise({...base,loadBasis:'unknown' as const},{...base,loadBasis:'unknown' as const})).toBe(false);
 });
});


describe('canonical comparability adversarial regressions',()=>{
 const base={displayNameHe:'לחיצת חזה',displayNameEn:null,variant:'שיפוע 30 מעלות',equipment:'מכונה',equipmentConfirmed:true,loadBasis:'machine_stack' as const,loadUnit:'kg' as const};
 it('rejects differing incline angles, units, unilateral execution basis and unknown configuration',()=>{
  expect(canonicalComparableExercise(base,{...base,variant:'שיפוע 45 מעלות'})).toBe(false);
  expect(canonicalComparableExercise(base,{...base,loadUnit:'lb' as const})).toBe(false);
  expect(canonicalComparableExercise(base,{...base,loadBasis:'per_side' as const})).toBe(false);
  expect(canonicalComparableExercise({...base,variant:null},{...base,variant:null})).toBe(false);
 });
});

describe('E02 segment-level comparability adversarial regressions',()=>{
 const base=segment({loadValue:20,loadBasis:'machine_stack',loadUnit:'kg',sidesPerformed:1,fullReps:8,repStatus:'exact'});
 it('rejects different basis, units, sides, unknown configuration and ambiguous bar mass',()=>{
  expect(canonicalComparableSegment(base,base)).toBe(true);
  expect(canonicalComparableSegment(base,{...base,loadBasis:'per_hand',sidesPerformed:2})).toBe(false);
  expect(canonicalComparableSegment(base,{...base,loadUnit:'lb'})).toBe(false);
  expect(canonicalComparableSegment(base,{...base,sidesPerformed:2})).toBe(false);
  expect(canonicalComparableSegment(base,{...base,sidesPerformed:null})).toBe(false);
  expect(canonicalComparableSegment({...base,loadBasis:'unknown'}, {...base,loadBasis:'unknown'})).toBe(false);
  expect(canonicalComparableSegment({...base,barMassUnknown:true},{...base,barMassUnknown:true})).toBe(false);
 });
 it('requires known matching bar mass for plate-per-side barbell evidence',()=>{
  const unknown=segment({loadBasis:'barbell_plates_per_side',sidesPerformed:2,barMassKg:null});
  const twenty=segment({loadBasis:'barbell_plates_per_side',sidesPerformed:2,barMassKg:20});
  const fifteen=segment({loadBasis:'barbell_plates_per_side',sidesPerformed:2,barMassKg:15});
  expect(canonicalComparableSegment(unknown,unknown)).toBe(false);
  expect(canonicalComparableSegment(twenty,twenty)).toBe(true);
  expect(canonicalComparableSegment(twenty,fifteen)).toBe(false);
 });
});

describe('missing bar-mass invariant calculation boundary',()=>{
 it('preserves plate subtotal but marks malformed missing bar mass incomplete',()=>{
  const malformed=segment({loadValue:20,loadBasis:'barbell_plates_per_side',sidesPerformed:2,barMassKg:null,barMassUnknown:false,fullReps:6,repStatus:'exact'});
  const q=quantifySegment(malformed);
  expect(q.fullVolumeKg).toBe(240);
  expect(q.status).toBe('known-subtotal');
  expect(q.incomplete).toBe(true);
  expect(q.reasons).toContain('bar_mass_missing_invariant');
  const repaired=repairCanonicalSegmentInvariants(malformed);
  expect(repaired.barMassUnknown).toBe(true);
 });
});

describe('Live historical comparison eligibility',()=>{
 function exercise(id:string,segmentPatch:Partial<CanonicalSegment>):CanonicalExercise{
  const prov={source:'test' as const,sourceId:null,raw:null,confidence:'explicit' as const};
  return{id,ordinal:1,displayNameHe:'לחיצה',displayNameEn:null,aliases:[],movementPattern:null,muscleTags:[],variant:'flat',equipment:'dumbbell',equipmentConfirmed:true,loadBasis:'per_hand',loadUnit:'kg',sets:[{id:`${id}-set`,ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'complete',segments:[segment({id:`${id}-segment`,loadValue:20,fullReps:8,repStatus:'exact',loadBasis:'per_hand',sidesPerformed:2,...segmentPatch})],notes:'',provenance:prov}],provenance:prov};
 }
 function history(date:string,ex:CanonicalExercise):CanonicalWorkoutSession{return{schemaVersion:1,id:`history-${date}`,legacySourceId:null,localDate:date,timezone:'Asia/Jerusalem',title:'',phase:'unknown',status:'completed',revision:1,startedAt:null,completedAt:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',notes:'',exercises:[ex],provenance:{source:'test',sourceId:null,raw:null,confidence:'explicit'}};}
 it('requires actual segment semantics rather than exercise metadata alone',()=>{
  const active=exercise('active',{loadBasis:'per_hand',loadUnit:'kg',sidesPerformed:2});
  const matching=exercise('matching',{loadBasis:'per_hand',loadUnit:'kg',sidesPerformed:2});
  const mixedUnit=exercise('mixed-unit',{loadBasis:'per_hand',loadUnit:'lb',sidesPerformed:2});
  const bilateral=exercise('bilateral',{loadBasis:'per_hand',loadUnit:'kg',sidesPerformed:1});
  const unknownBar=exercise('unknown-bar',{loadBasis:'barbell_plates_per_side',loadUnit:'kg',sidesPerformed:2,barMassUnknown:true});
  expect(selectComparableHistoricalExercise(active,'current',[history('2026-01-03',matching)])?.date).toBe('2026-01-03');
  expect(selectComparableHistoricalExercise(active,'current',[history('2026-01-03',mixedUnit)])).toBeNull();
  expect(selectComparableHistoricalExercise(active,'current',[history('2026-01-03',bilateral)])).toBeNull();
  expect(selectComparableHistoricalExercise(active,'current',[history('2026-01-03',unknownBar)])).toBeNull();
 });
 it('does not use active or ambiguous current evidence as a comparison reference',()=>{
  const active=exercise('active',{loadBasis:'per_hand',repStatus:'approximate'});
  const matching=exercise('matching',{loadBasis:'per_hand',sidesPerformed:2});
  expect(selectComparableHistoricalExercise(active,'current',[history('2026-01-03',matching)])).toBeNull();
 });
});

describe('strict historical exact-evidence eligibility',()=>{
 it('rejects approximate or missing historical load/repetition facts even when semantics match',()=>{
  const prov={source:'test' as const,sourceId:null,raw:null,confidence:'explicit' as const};
  const makeSegment=(patch:Partial<CanonicalSegment>)=>segment({id:stableUuid(`strict-${JSON.stringify(patch)}`),loadValue:20,loadBasis:'per_hand',loadUnit:'kg',sidesPerformed:2,fullReps:8,repStatus:'exact',...patch});
  const exerciseWith=(id:string,seg:CanonicalSegment):CanonicalExercise=>({id,ordinal:1,displayNameHe:'לחיצה',displayNameEn:null,aliases:[],movementPattern:null,muscleTags:[],variant:'flat',equipment:'dumbbell',equipmentConfirmed:true,loadBasis:'per_hand',loadUnit:'kg',sets:[{id:`${id}-set`,ordinal:1,kind:'working',performedAt:null,groupFailure:null,groupRir:null,restAfterSeconds:null,status:'complete',segments:[seg],notes:'',provenance:prov}],provenance:prov});
  const active=exerciseWith('active-strict',makeSegment({id:'active-strict-segment'}));
  const historical=(id:string,seg:CanonicalSegment):CanonicalWorkoutSession=>({schemaVersion:1,id:`hist-${id}`,legacySourceId:null,localDate:'2026-01-01',timezone:'Asia/Jerusalem',title:'',phase:'unknown',status:'completed',revision:1,startedAt:null,completedAt:null,createdAt:'2026-01-01T00:00:00Z',updatedAt:'2026-01-01T00:00:00Z',notes:'',exercises:[exerciseWith(id,seg)],provenance:prov});
  expect(selectComparableHistoricalExercise(active,'current',[historical('approx',makeSegment({repStatus:'approximate'}))])).toBeNull();
  expect(selectComparableHistoricalExercise(active,'current',[historical('missing-load',makeSegment({loadValue:null}))])).toBeNull();
  expect(selectComparableHistoricalExercise(active,'current',[historical('missing-reps',makeSegment({fullReps:null}))])).toBeNull();
  expect(selectComparableHistoricalExercise(active,'current',[historical('valid',makeSegment({}))])?.exercise.sets).toHaveLength(1);
 });
});

// PE-01 regression: independent fixture — 40 kg plates per side + 20 kg bar × 8 repetitions
// must equal 800 kg·reps through authoritative domain quantification.
it('pe01 barbell plates per side volume is authoritative 800 kg·reps', () => {
  const seg = segment({ loadBasis: 'barbell_plates_per_side', loadValue: 40, sidesPerformed: 2, barMassKg: 20, fullReps: 8, repStatus: 'exact' });
  const q = quantifySegment(seg);
  expect(q.fullVolumeKg).toBe(800);
});
