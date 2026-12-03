import type { CanonicalWorkoutSession } from '@form/contracts';
import { canonicalComparableExercise, canonicalComparableExerciseSegment, canonicalIdentityKey, canonicalRecordedPRs, canonicalSegmentSemanticsKey, canonicalWorkoutMetrics, normalizeLoadKg, type CanonicalRecordedPR } from './canonicalTraining';

export type PerformanceTimelinePoint={date:string;loadKg:number;reps:number;sessionId:string;setOrdinal:number};
export type ExercisePerformanceTimeline={
 key:string;exerciseName:string;equipment:string;variant:string;
 points:PerformanceTimelinePoint[];
 repetitionProgression:{loadKg:number;firstReps:number;latestReps:number;delta:number;firstDate:string;latestDate:string}|null;
 loadProgression:{reps:number;firstLoadKg:number;latestLoadKg:number;deltaKg:number;firstDate:string;latestDate:string}|null;
 cutRetention:{baselineDate:string;cutDate:string;loadKg:number;baselineReps:number;cutReps:number;deltaReps:number}|null;
};
export type PerformanceIntelligence={
 consistency:{completedSessions:number;totalSessions:number;completionRate:number|null;rangeDays:number};
 volume:{
  fullRepKg:number|null;countedKg:number|null;estimatedKg:number|null;
  completeVolumeSessions:number;incompleteSessions:number;unavailableVolumeSessions:number;
  coverage:'no_completed_sessions'|'complete'|'partial'|'unavailable';
 };
 qualifiedPRs:CanonicalRecordedPR[];
 timelines:ExercisePerformanceTimeline[];
 exclusions:Record<string,number>;
 uncertainty:string[];
 policy:{observation:string;progressionSelection:string;cutBaseline:string;effort:string};
};
function addExclusion(exclusions:Record<string,number>,key:string){exclusions[key]=(exclusions[key]??0)+1;}
function rangeStart(referenceDate:string,days:number){const d=new Date(`${referenceDate}T00:00:00Z`);d.setUTCDate(d.getUTCDate()-days+1);return d.toISOString().slice(0,10);}
function sortSessions(rows:CanonicalWorkoutSession[]){return [...rows].sort((a,b)=>a.localDate.localeCompare(b.localDate)||a.id.localeCompare(b.id));}
function bestByDate<T extends {date:string;reps:number;loadKg:number;sessionId:string;setOrdinal:number}>(rows:T[],value:'reps'|'loadKg'){
 const byDate=new Map<string,T>();
 for(const row of rows){
  const prior=byDate.get(row.date);
  if(!prior){byDate.set(row.date,row);continue;}
  const better=value==='reps'?row.reps>prior.reps:row.loadKg>prior.loadKg;
  const tied=value==='reps'?row.reps===prior.reps:row.loadKg===prior.loadKg;
  if(better||(tied&&(row.setOrdinal<prior.setOrdinal||(row.setOrdinal===prior.setOrdinal&&row.sessionId<prior.sessionId))))byDate.set(row.date,row);
 }
 return [...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.sessionId.localeCompare(b.sessionId));
}
function selectProgression<T extends {date:string;reps:number;loadKg:number;sessionId:string;setOrdinal:number}>(rows:T[],groupValue:(row:T)=>number,bestValue:'reps'|'loadKg'){
 const groups=new Map<number,T[]>();
 for(const row of rows)groups.set(groupValue(row),[...(groups.get(groupValue(row))??[]),row]);
 const candidates=[...groups.entries()].map(([value,group])=>{
  const daily=bestByDate(group,bestValue);
  return {value,rows:daily,distinctDates:new Set(daily.map((row)=>row.date)).size,firstDate:daily[0]?.date??''};
 }).filter((row)=>row.distinctDates>=2&&row.rows.length>=2)
 .sort((a,b)=>b.distinctDates-a.distinctDates||a.firstDate.localeCompare(b.firstDate)||a.value-b.value);
 const selected=candidates[0];
 if(!selected)return null;
 const first=selected.rows[0],latest=selected.rows.at(-1);
 if(!first||!latest||first.date===latest.date)return null;
 return {value:selected.value,first,latest};
}
/** Canonical performance intelligence. Observations are one deterministic best eligible working-set per date/load or date/repetition group. */
export function canonicalPerformanceIntelligence(sessions:CanonicalWorkoutSession[],input:{referenceDate:string;days?:number}):PerformanceIntelligence{
 const days=input.days??90,from=rangeStart(input.referenceDate,days),ordered=sortSessions(sessions),relevant=ordered.filter(s=>s.localDate>=from&&s.localDate<=input.referenceDate),completed=relevant.filter(s=>s.status==='completed');
 const exclusions:Record<string,number>={};const groups=new Map<string,{exercise:CanonicalWorkoutSession['exercises'][number];points:Array<PerformanceTimelinePoint&{phase:string}>}>();
 let fullSum=0,countedSum=0,estimatedSum=0,hasFull=false,hasCounted=false,hasEstimated=false,completeVolumeSessions=0,incompleteSessions=0,unavailableVolumeSessions=0;
 for(const session of completed){
  const metrics=canonicalWorkoutMetrics(session);
  if(metrics.fullVolumeKg!==null){fullSum+=metrics.fullVolumeKg;hasFull=true;}
  if(metrics.countedVolumeKg!==null){countedSum+=metrics.countedVolumeKg;hasCounted=true;}
  if(metrics.estimatedSegments>0){estimatedSum+=metrics.estimatedVolumeKg;hasEstimated=true;}
  if(metrics.complete)completeVolumeSessions+=1;else incompleteSessions+=1;
  if(metrics.fullVolumeKg===null&&metrics.countedVolumeKg===null&&metrics.estimatedSegments===0)unavailableVolumeSessions+=1;
  for(const exercise of [...session.exercises].sort((a,b)=>a.ordinal-b.ordinal||a.id.localeCompare(b.id))){
   if(!canonicalComparableExercise(exercise,exercise)){if(exercise.sets.length)addExclusion(exclusions,'unknown_or_unconfirmed_configuration');continue;}
   const exerciseKey=canonicalIdentityKey(exercise);
   const sessionBest=new Map<string,PerformanceTimelinePoint&{phase:string;semanticsKey:string}>();
   for(const set of [...exercise.sets].sort((a,b)=>a.ordinal-b.ordinal||a.id.localeCompare(b.id))){
    if(set.kind==='warmup')continue;
    if(set.kind!=='working')continue;
    if(set.status!=='complete'){addExclusion(exclusions,'incomplete_or_cancelled_set');continue;}
    for(const segment of [...set.segments].sort((a,b)=>a.id.localeCompare(b.id))){
     if(segment.role!=='primary')continue;
     if(segment.repStatus!=='exact'||segment.fullReps===null){addExclusion(exclusions,'unknown_or_approximate_repetitions');continue;}
     if(segment.loadApproximate||segment.loadValue===null){addExclusion(exclusions,'unknown_or_approximate_load');continue;}
     if(!canonicalComparableExerciseSegment(exercise,segment,exercise,segment)){addExclusion(exclusions,'incompatible_segment_load_semantics');continue;}
     const loadKg=normalizeLoadKg(segment);
     if(loadKg===null||loadKg<=0){addExclusion(exclusions,'ambiguous_or_unknown_load_basis');continue;}
     const semanticsKey=canonicalSegmentSemanticsKey(segment);
     if(!semanticsKey){addExclusion(exclusions,'incompatible_segment_load_semantics');continue;}
     const point={date:session.localDate,loadKg,reps:segment.fullReps,sessionId:session.id,setOrdinal:set.ordinal,phase:session.phase,semanticsKey};
     const key=`${semanticsKey}|${loadKg}`;
     const prior=sessionBest.get(key);
     if(!prior||point.reps>prior.reps||(point.reps===prior.reps&&(point.setOrdinal<prior.setOrdinal||point.sessionId<prior.sessionId)))sessionBest.set(key,point);
    }
   }
   for(const point of sessionBest.values()){
    const key=`${exerciseKey}|${point.semanticsKey}`;
    const row=groups.get(key)??{exercise,points:[]};
    row.points.push(point);groups.set(key,row);
   }
  }
 }
 const timelines=[...groups.entries()].map(([key,row]):ExercisePerformanceTimeline=>{
  const points=row.points.sort((a,b)=>a.date.localeCompare(b.date)||a.sessionId.localeCompare(b.sessionId)||a.setOrdinal-b.setOrdinal||a.loadKg-b.loadKg);
  const repSelection=selectProgression(points,(point)=>point.loadKg,'reps');
  const repetitionProgression=repSelection?{loadKg:repSelection.value,firstReps:repSelection.first.reps,latestReps:repSelection.latest.reps,delta:repSelection.latest.reps-repSelection.first.reps,firstDate:repSelection.first.date,latestDate:repSelection.latest.date}:null;
  const loadSelection=selectProgression(points,(point)=>point.reps,'loadKg');
  const loadProgression=loadSelection&&loadSelection.first.loadKg!==loadSelection.latest.loadKg?{reps:loadSelection.value,firstLoadKg:loadSelection.first.loadKg,latestLoadKg:loadSelection.latest.loadKg,deltaKg:loadSelection.latest.loadKg-loadSelection.first.loadKg,firstDate:loadSelection.first.date,latestDate:loadSelection.latest.date}:null;
  let cutRetention:ExercisePerformanceTimeline['cutRetention']=null;
  const byLoad=new Map<number,typeof points>();for(const p of points)byLoad.set(p.loadKg,[...(byLoad.get(p.loadKg)??[]),p]);
  const loadCandidates=[...byLoad.entries()].map(([loadKg,rows])=>{
   const daily=bestByDate(rows,'reps');
   const cuts=daily.filter(p=>p.phase==='cut');
   const latestCut=cuts.at(-1);
   const baseline=latestCut?daily.filter(p=>p.phase==='pre-cut'&&p.date<latestCut.date).at(-1):undefined;
   return {loadKg,baseline,cut:latestCut,distinctDates:new Set(daily.map((row)=>row.date)).size,firstDate:daily[0]?.date??''};
  }).filter((row)=>row.baseline&&row.cut&&row.baseline.date<row.cut.date)
  .sort((a,b)=>b.distinctDates-a.distinctDates||a.firstDate.localeCompare(b.firstDate)||a.loadKg-b.loadKg);
  const selectedCut=loadCandidates[0];
  if(selectedCut?.baseline&&selectedCut.cut)cutRetention={baselineDate:selectedCut.baseline.date,cutDate:selectedCut.cut.date,loadKg:selectedCut.loadKg,baselineReps:selectedCut.baseline.reps,cutReps:selectedCut.cut.reps,deltaReps:selectedCut.cut.reps-selectedCut.baseline.reps};
  return {key,exerciseName:row.exercise.displayNameHe,equipment:row.exercise.equipment,variant:row.exercise.variant??'',points:points.map((point)=>({date:point.date,loadKg:point.loadKg,reps:point.reps,sessionId:point.sessionId,setOrdinal:point.setOrdinal})),repetitionProgression,loadProgression,cutRetention};
 }).filter(row=>row.points.length>0).sort((a,b)=>b.points.length-a.points.length||a.exerciseName.localeCompare(b.exerciseName,'he-IL'));
 const coverage=!completed.length?'no_completed_sessions':incompleteSessions===0&&unavailableVolumeSessions===0?'complete':hasFull||hasCounted||hasEstimated?'partial':'unavailable';
 return {
  consistency:{completedSessions:completed.length,totalSessions:relevant.length,completionRate:relevant.length?completed.length/relevant.length:null,rangeDays:days},
  volume:{fullRepKg:hasFull?fullSum:null,countedKg:hasCounted?countedSum:null,estimatedKg:hasEstimated?estimatedSum:null,completeVolumeSessions,incompleteSessions,unavailableVolumeSessions,coverage},
  qualifiedPRs:canonicalRecordedPRs(completed),timelines,exclusions,
  uncertainty:['נפח הוא סכום חלקי ידוע מתוך canonicalWorkoutMetrics; רשומות חסרות אינן מוחלפות באפס ומסופרות ככיסוי חלקי או לא זמין.','נכללים רק אימונים שהושלמו, סטי עבודה שלמים, תצורה מאומתת, סמנטיקת מקטע תואמת, חזרות מלאות מדויקות ומשקל לא משוער.','רשומות חלקיות, משוערות או בעלות תצורה לא ידועה מוצגות כהחרגות ואינן מוחלפות באפס.'],
  policy:{
   observation:'בכל תאריך נבחר סט העבודה הטוב ביותר הזכאי: מקסימום חזרות באותו משקל או מקסימום משקל באותן חזרות, עם שובר שוויון דטרמיניסטי לפי מספר סט ומזהה אימון.',
   progressionSelection:'משקל/חזרות להשוואה נבחרים לפי מספר התאריכים הזמינים הרב ביותר; שוויון נשבר לפי תאריך מוקדם ולא לפי תוצאה חיובית.',
   cutBaseline:'בסיס חיתוך זכאי רק משלב pre-cut מתועד, כרונולוגית לפני נקודת cut תואמת; neutral, maintenance, other ו-unknown אינם ראית baseline מאומת.',
   effort:'השוואות אינן מתאמות לפי מאמץ: RIR, כשל, עייפות ואיכות ביצוע נשמרים כרשומות אך אינם מוכיחים מאמץ זהה בין נקודות.'
  }
 };
}
