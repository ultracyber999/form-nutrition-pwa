import {describe,expect,it} from 'vitest';
import {progressionAdvice,type ProgressionSessionEvidence} from './progression';
function session(date:string,reps:number[],rir=2):ProgressionSessionEvidence{return {date,exerciseIdentity:'bench|machine',identityConfirmed:true,comparable:true,sets:reps.map(fullReps=>({loadKg:80,fullReps,rir}))};}
const base={repRangeMin:6,repRangeMax:8,smallestIncrementKg:2.5,targetRir:1,phase:'neutral' as const,exerciseIdentity:'bench|machine',recoveryEvidenceSufficient:true,currentLoadKg:80};
describe('deterministic progression advice',()=>{
 it('proposes the smallest increment only after two comparable sessions at upper boundary with sufficient RIR',()=>{
  const r=progressionAdvice({...base,sessions:[session('2026-01-08',[8,8]),session('2026-01-01',[8,9])]});
  expect(r).toMatchObject({decision:'increase',proposedLoadKg:82.5,evidenceDates:['2026-01-01','2026-01-08'],confidence:'high'});
 });
 it('holds when exact lower-boundary work does not reach the upper boundary',()=>{
  expect(progressionAdvice({...base,sessions:[session('2026-01-08',[8,7]),session('2026-01-01',[8,8])]}).decision).toBe('hold');
 });
 it('does not increase with unknown RIR even when reps are high',()=>{
  const s=session('2026-01-01',[9,9]);s.sets.forEach(x=>x.rir=null);
  expect(progressionAdvice({...base,sessions:[s,session('2026-01-08',[9,9])]}).reasons).toContain('rir_unknown');
 });
 it('blocks increase on pain or recovery concern',()=>{
  const s=session('2026-01-01',[9,9]);s.sets[0]!.painOrRecoveryConcern=true;
  expect(progressionAdvice({...base,sessions:[s,session('2026-01-08',[9,9])]}).decision).toBe('blocked');
 });
 it('requires distinct comparable sessions and rejects estimated/incomplete data',()=>{
  expect(progressionAdvice({...base,sessions:[session('2026-01-01',[9,9])]}).decision).toBe('insufficient-evidence');
  const s=session('2026-01-01',[9,9]);s.sets[0]!.estimated=true;
  expect(progressionAdvice({...base,sessions:[s,session('2026-01-08',[9,9])]}).reasons).toContain('missing_estimated_or_incomplete_repetitions');
 });
 it('prioritizes consistency during cut instead of PR pressure',()=>{
  const r=progressionAdvice({...base,phase:'cut',sessions:[session('2026-01-08',[9,9]),session('2026-01-01',[9,9])]});
  expect(r).toMatchObject({decision:'hold',proposedLoadKg:80});
  expect(r.reasons).toContain('cut_phase_prioritizes_consistent_performance_not_pr_pressure');
 });
 it('is deterministic under input ordering and never mutates input',()=>{
  const sessions=[session('2026-01-08',[8,8]),session('2026-01-01',[8,8])];
  const copy=JSON.parse(JSON.stringify(sessions));
  const a=progressionAdvice({...base,sessions});
  const b=progressionAdvice({...base,sessions:sessions.slice().reverse()});
  expect(a).toEqual(b);expect(sessions).toEqual(copy);
 });
});

it('A07 rejects NaN loads, missing recovery evidence, unknown phase and same-day conflicts',()=>{
 expect(progressionAdvice({...base,currentLoadKg:Number.NaN,sessions:[session('2026-01-08',[8]),session('2026-01-01',[8])]}).decision).toBe('insufficient-evidence');
 expect(progressionAdvice({...base,recoveryEvidenceSufficient:false,sessions:[session('2026-01-08',[8]),session('2026-01-01',[8])]}).reasons).toContain('insufficient_independent_recovery_evidence');
 expect(progressionAdvice({...base,phase:'unknown',sessions:[session('2026-01-08',[8]),session('2026-01-01',[8])]}).decision).toBe('hold');
 expect(progressionAdvice({...base,sessions:[session('2026-01-08',[8]),session('2026-01-08',[8])]}).reasons).toContain('conflicting_same_day_evidence_requires_manual_resolution');
});
