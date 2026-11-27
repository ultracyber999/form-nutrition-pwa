import type { CanonicalWorkoutSession, DailyCheckin } from '@form/contracts';
import { normalizeLoadKg } from './canonicalTraining';

export type MovementCoverageReport = {
  status: 'insufficient-data' | 'imbalanced' | 'balanced';
  sessionCount: number;
  patternCounts: Record<string, number>;
  missingPatterns: string[];
  reasons: string[];
};
const defaultPatterns = ['vertical_pull','horizontal_pull','horizontal_push','vertical_push','squat','hinge'];
function dateDaysBefore(date:string,days:number){const d=new Date(`${date}T00:00:00Z`);d.setUTCDate(d.getUTCDate()-days);return d.toISOString().slice(0,10);}
/** Conservative movement coverage descriptive report; it does not prescribe or mutate training. */
export function movementCoverageReport(sessions:CanonicalWorkoutSession[],input:{referenceDate:string;days?:number;minSessions?:number;minSetsPerPattern?:number;requiredPatterns?:string[]}):MovementCoverageReport{
 const days=input.days??28,minSessions=input.minSessions??3,minSets=input.minSetsPerPattern??2,patterns=input.requiredPatterns??defaultPatterns;
 const from=dateDaysBefore(input.referenceDate,days);
 const relevant=sessions.filter(s=>s.status==='completed'&&s.localDate>=from&&s.localDate<=input.referenceDate);
 const counts:Record<string,number>=Object.fromEntries(patterns.map(p=>[p,0]));
 for(const session of relevant)for(const exercise of session.exercises){
  const pattern=exercise.movementPattern;
  if(!pattern||!(pattern in counts))continue;
  counts[pattern]=(counts[pattern]??0)+exercise.sets.filter(set=>set.kind!=='warmup'&&set.status==='complete').length;
 }
 const missing=patterns.filter(pattern=>(counts[pattern]??0)<minSets);
 if(relevant.length<minSessions)return {status:'insufficient-data',sessionCount:relevant.length,patternCounts:counts,missingPatterns:missing,reasons:['minimum_completed_session_threshold_not_met']};
 if(missing.length)return {status:'imbalanced',sessionCount:relevant.length,patternCounts:counts,missingPatterns:missing,reasons:['one_or_more_movement_patterns_below_configured_threshold']};
 return {status:'balanced',sessionCount:relevant.length,patternCounts:counts,missingPatterns:[],reasons:[]};
}

type StrengthObservation={date:string;key:string;fullReps:number};
function observations(session:CanonicalWorkoutSession):StrengthObservation[]{
 const grouped=new Map<string,{totalReps:number;count:number}>();
 for(const exercise of session.exercises)for(const set of exercise.sets){
  if(set.kind==='warmup'||set.status!=='complete')continue;
  for(const segment of set.segments){
   if(segment.role!=='primary'||segment.repStatus!=='exact'||segment.fullReps===null||segment.loadValue===null||segment.basisDisputed||segment.loadApproximate)continue;
   const loadKg=normalizeLoadKg(segment);
   if(loadKg===null)continue;
   const key=[exercise.displayNameHe,exercise.variant??'',exercise.equipment,segment.loadBasis,segment.loadUnit,segment.sidesPerformed??'',loadKg.toFixed(6)].join('|');
   const row=grouped.get(key)??{totalReps:0,count:0};
   row.totalReps+=segment.fullReps;row.count+=1;grouped.set(key,row);
  }
 }
 return [...grouped.entries()].map(([key,row])=>({date:session.localDate,key,fullReps:row.totalReps/row.count}));
}
export type SleepPerformanceSummary={
 status:'insufficient-data'|'descriptive-correlation';
 pairCount:number;
 independentSessionCount:number;
 lowSleepObservationCount:number;
 adequateSleepObservationCount:number;
 lowSleepMeanRepDelta:number|null;
 adequateSleepMeanRepDelta:number|null;
 caution:string;
};
/** Descriptive same-exercise/same-load repetition deltas by prior logged sleep; never causal or a recovery score. */
export function sleepPerformanceCorrelation(checkins:DailyCheckin[],sessions:CanonicalWorkoutSession[],input:{minPairs?:number;adequateSleepMinutes?:number}={}):SleepPerformanceSummary{
 const sleep=new Map(checkins.map(row=>[row.localDate,row.sleepMinutes]));
 const points=sessions.filter(s=>s.status==='completed').flatMap(observations).sort((a,b)=>a.date.localeCompare(b.date));
 const byKey=new Map<string,StrengthObservation[]>();
 for(const point of points){const rows=byKey.get(point.key)??[];rows.push(point);byKey.set(point.key,rows);}
 const pairs:Array<{sleepMinutes:number;repDelta:number;currentDate:string;previousDate:string}>=[];
 for(const rows of byKey.values())for(let index=1;index<rows.length;index+=1){
  const current=rows[index],previous=rows[index-1];
  if(!current||!previous)continue;
  const minutes=sleep.get(current.date);
  if(current.date===previous.date)continue;
  if(minutes===null||minutes===undefined)continue;
  pairs.push({sleepMinutes:minutes,repDelta:current.fullReps-previous.fullReps,currentDate:current.date,previousDate:previous.date});
 }
 const minPairs=input.minPairs??5,adequate=input.adequateSleepMinutes??420;
 const caution='Descriptive correlation only; sleep does not prove recovery or causation.';
 const independentSessionCount=new Set(pairs.flatMap(pair=>[pair.currentDate,pair.previousDate])).size;
 if(pairs.length<minPairs)return {status:'insufficient-data',pairCount:pairs.length,independentSessionCount,lowSleepObservationCount:0,adequateSleepObservationCount:0,lowSleepMeanRepDelta:null,adequateSleepMeanRepDelta:null,caution};
 const low=pairs.filter(p=>p.sleepMinutes<adequate),high=pairs.filter(p=>p.sleepMinutes>=adequate);
 const mean=(rows:typeof pairs)=>rows.length?rows.reduce((sum,row)=>sum+row.repDelta,0)/rows.length:null;
 return {status:'descriptive-correlation',pairCount:pairs.length,independentSessionCount,lowSleepObservationCount:low.length,adequateSleepObservationCount:high.length,lowSleepMeanRepDelta:mean(low),adequateSleepMeanRepDelta:mean(high),caution};
}
