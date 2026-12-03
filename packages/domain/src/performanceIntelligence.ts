import type { CanonicalWorkoutSession } from '@form/contracts';
import { canonicalComparableExercise, canonicalIdentityKey, canonicalRecordedPRs, canonicalWorkoutMetrics, normalizeLoadKg, type CanonicalRecordedPR } from './canonicalTraining';

export type PerformanceTimelinePoint={date:string;loadKg:number;reps:number;sessionId:string};
export type ExercisePerformanceTimeline={
 key:string;exerciseName:string;equipment:string;variant:string;
 points:PerformanceTimelinePoint[];
 repetitionProgression:{loadKg:number;firstReps:number;latestReps:number;delta:number;firstDate:string;latestDate:string}|null;
 loadProgression:{reps:number;firstLoadKg:number;latestLoadKg:number;deltaKg:number;firstDate:string;latestDate:string}|null;
 cutRetention:{baselineDate:string;cutDate:string;loadKg:number;baselineReps:number;cutReps:number;deltaReps:number}|null;
};
export type PerformanceIntelligence={
 consistency:{completedSessions:number;totalSessions:number;completionRate:number|null;rangeDays:number};
 volume:{countedKg:number;fullRepKg:number;estimatedKg:number;incompleteSessions:number};
 qualifiedPRs:CanonicalRecordedPR[];
 timelines:ExercisePerformanceTimeline[];
 exclusions:Record<string,number>;
 uncertainty:string[];
};
function addExclusion(exclusions:Record<string,number>,key:string){exclusions[key]=(exclusions[key]??0)+1;}
function rangeStart(referenceDate:string,days:number){const d=new Date(`${referenceDate}T00:00:00Z`);d.setUTCDate(d.getUTCDate()-days+1);return d.toISOString().slice(0,10);}
/** Canonical performance intelligence: exact completed evidence only; missing configuration, units or ambiguous load semantics are excluded and explained. */
export function canonicalPerformanceIntelligence(sessions:CanonicalWorkoutSession[],input:{referenceDate:string;days?:number}):PerformanceIntelligence{
 const days=input.days??90,from=rangeStart(input.referenceDate,days),relevant=sessions.filter(s=>s.localDate>=from&&s.localDate<=input.referenceDate),completed=relevant.filter(s=>s.status==='completed');
 const exclusions:Record<string,number>={};const groups=new Map<string,{exercise:CanonicalWorkoutSession['exercises'][number];points:Array<PerformanceTimelinePoint&{phase:string}>}>();
 let countedKg=0,fullRepKg=0,estimatedKg=0,incompleteSessions=0;
 for(const session of completed){
  const metrics=canonicalWorkoutMetrics(session);countedKg+=metrics.countedVolumeKg??0;estimatedKg+=metrics.estimatedVolumeKg??0;if(!metrics.complete)incompleteSessions+=1;
  for(const exercise of session.exercises){
   if(!canonicalComparableExercise(exercise,exercise)){if(exercise.sets.length)addExclusion(exclusions,'unknown_or_unconfirmed_configuration');continue;}
   const key=canonicalIdentityKey(exercise);const row=groups.get(key)??{exercise,points:[]};
   for(const set of exercise.sets){
    if(set.kind==='warmup')continue;
    if(set.status!=='complete'){addExclusion(exclusions,'incomplete_or_cancelled_set');continue;}
    for(const segment of set.segments){
     if(segment.role!=='primary')continue;
     if(segment.repStatus!=='exact'||segment.fullReps===null){addExclusion(exclusions,'unknown_or_approximate_repetitions');continue;}
     if(segment.loadApproximate||segment.loadValue===null){addExclusion(exclusions,'unknown_or_approximate_load');continue;}
     const loadKg=normalizeLoadKg(segment);
     if(loadKg===null||loadKg<=0){addExclusion(exclusions,'ambiguous_or_unknown_load_basis');continue;}
     row.points.push({date:session.localDate,loadKg,reps:segment.fullReps,sessionId:session.id,phase:session.phase});
     fullRepKg+=loadKg*segment.fullReps;
    }
   }
   groups.set(key,row);
  }
 }
 const timelines=[...groups.entries()].map(([key,row]):ExercisePerformanceTimeline=>{
  const points=row.points.sort((a,b)=>a.date.localeCompare(b.date));
  const byLoad=new Map<number,typeof points>();for(const p of points)byLoad.set(p.loadKg,[...(byLoad.get(p.loadKg)??[]),p]);
  let repetitionProgression:ExercisePerformanceTimeline['repetitionProgression']=null;
  for(const [loadKg,rows] of byLoad){if(rows.length>=2){const first=rows[0],latest=rows[rows.length-1];if(!first||!latest)continue;if(first.date!==latest.date){repetitionProgression={loadKg,firstReps:first.reps,latestReps:latest.reps,delta:latest.reps-first.reps,firstDate:first.date,latestDate:latest.date};break;}}}
  const byReps=new Map<number,typeof points>();for(const p of points)byReps.set(p.reps,[...(byReps.get(p.reps)??[]),p]);
  let loadProgression:ExercisePerformanceTimeline['loadProgression']=null;
  for(const [reps,rows] of byReps){if(rows.length>=2){const first=rows[0],latest=rows[rows.length-1];if(!first||!latest)continue;if(first.date!==latest.date&&first.loadKg!==latest.loadKg){loadProgression={reps,firstLoadKg:first.loadKg,latestLoadKg:latest.loadKg,deltaKg:latest.loadKg-first.loadKg,firstDate:first.date,latestDate:latest.date};break;}}}
  let cutRetention:ExercisePerformanceTimeline['cutRetention']=null;
  for(const rows of byLoad.values()){
   const baseline=rows.find(p=>p.phase!=='cut'),cut=rows.filter(p=>p.phase==='cut').at(-1);
   if(baseline&&cut&&baseline.date<cut.date){cutRetention={baselineDate:baseline.date,cutDate:cut.date,loadKg:baseline.loadKg,baselineReps:baseline.reps,cutReps:cut.reps,deltaReps:cut.reps-baseline.reps};break;}
  }
  return {key,exerciseName:row.exercise.displayNameHe,equipment:row.exercise.equipment,variant:row.exercise.variant??'',points:points.map((point)=>({date:point.date,loadKg:point.loadKg,reps:point.reps,sessionId:point.sessionId})),repetitionProgression,loadProgression,cutRetention};
 }).filter(row=>row.points.length>0).sort((a,b)=>b.points.length-a.points.length||a.exerciseName.localeCompare(b.exerciseName,'he-IL'));
 return {
  consistency:{completedSessions:completed.length,totalSessions:relevant.length,completionRate:relevant.length?completed.length/relevant.length:null,rangeDays:days},
  volume:{countedKg,fullRepKg,estimatedKg,incompleteSessions},qualifiedPRs:canonicalRecordedPRs(completed),timelines,exclusions,
  uncertainty:['נכללים רק אימונים שהושלמו, תצורה מאומתת, יחידות ובסיס משקל תואמים, חזרות מלאות מדויקות ומשקל לא משוער.','רשומות חלקיות, משוערות או בעלות תצורה לא ידועה מוצגות כהחרגות ואינן מוחלפות באפס.']
 };
}
