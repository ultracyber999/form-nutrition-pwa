import type { WorkoutExercise, WorkoutSession, WorkoutSet } from '@form/contracts';
export const POUNDS_TO_KG = 0.45359237;
export function effectiveLoad(load: number, unit: 'kg'|'lb', multiplier: 1|2): number {
  return load * (unit === 'lb' ? POUNDS_TO_KG : 1) * multiplier;
}
export function setVolume(set: WorkoutSet, exercise: Pick<WorkoutExercise,'unit'|'multiplier'>): number {
  if (set.kind === 'warmup') return 0;
  return set.segments.reduce((sum,segment) => {
    if (segment.load === null || segment.reps === null || segment.repStatus === 'approximate' || segment.loadApproximate) return sum;
    return sum + effectiveLoad(segment.load,exercise.unit,exercise.multiplier)*segment.reps;
  },0);
}
export function setVolumeFacts(set: WorkoutSet, exercise: Pick<WorkoutExercise,'unit'|'multiplier'>): {exact:number;estimated:number;missing:number} {
  if (set.kind === 'warmup') return {exact:0,estimated:0,missing:0};
  return set.segments.reduce((acc,segment) => {
    if (segment.load === null || segment.reps === null) return {...acc,missing:acc.missing+1};
    const volume=effectiveLoad(segment.load,exercise.unit,exercise.multiplier)*segment.reps;
    if (segment.repStatus === 'approximate' || segment.loadApproximate) return {...acc,estimated:acc.estimated+volume};
    return {...acc,exact:acc.exact+volume};
  },{exact:0,estimated:0,missing:0});
}
export function exerciseVolume(exercise: WorkoutExercise): number {
  return exercise.sets.reduce((sum,set)=>sum+setVolume(set,exercise),0);
}
export function workoutSummary(session: WorkoutSession) {
  const sets = session.exercises.flatMap(e=>e.sets);
  const workingSets = sets.filter(s=>s.kind!=='warmup').length;
  const volume = session.exercises.reduce((sum,e)=>sum+exerciseVolume(e),0);
  const facts=session.exercises.flatMap(e=>e.sets.map(set=>setVolumeFacts(set,e))).reduce((acc,row)=>({exact:acc.exact+row.exact,estimated:acc.estimated+row.estimated,missing:acc.missing+row.missing}),{exact:0,estimated:0,missing:0});
  return {workingSets, volume, estimatedVolume:facts.estimated, missingVolumeSegments:facts.missing, volumeComplete:facts.missing===0, warmups:sets.length-workingSets, drops:sets.filter(s=>s.kind==='drop' && s.segments.length===2).length,doubleDrops:sets.filter(s=>s.kind==='drop' && s.segments.length===3).length,extendedDrops:sets.filter(s=>s.kind==='drop' && s.segments.length>3).length,
    countMismatch:session.reported?.workingSets!==undefined && session.reported.workingSets!==workingSets,
    volumeMismatch:session.reported?.volume!==undefined && Math.abs(session.reported.volume-volume)>0.05};
}
export function exerciseKey(e: WorkoutExercise) {
  return [e.name.trim().toLowerCase(),e.equipment.trim().toLowerCase(),e.multiplier].join('|');
}
export function recordedPRs(sessions: WorkoutSession[]) {
  const records = new Map<string,{key:string;name:string;equipment:string;load:number;reps:number;rawLoad:number;unit:'kg'|'lb';multiplier:1|2;date:string;peakVolume:number}>();
  for(const session of sessions) for(const exercise of session.exercises) {
    const key=exerciseKey(exercise);
    const peak=exerciseVolume(exercise);
    for(const set of exercise.sets) {
      if(set.kind==='warmup')continue;
      for(const segment of set.segments) {
        if(segment.load===null || segment.reps===null || segment.repStatus==='approximate' || segment.loadApproximate)continue;
        const load=effectiveLoad(segment.load,exercise.unit,exercise.multiplier);
        const old=records.get(key);
        if(!old || load>old.load || (load===old.load && segment.reps>old.reps))records.set(key,{key,name:exercise.name,equipment:exercise.equipment,load,reps:segment.reps,rawLoad:segment.load,unit:exercise.unit,multiplier:exercise.multiplier,date:session.localDate,peakVolume:Math.max(peak,old?.peakVolume??0)});
        else old.peakVolume=Math.max(old.peakVolume,peak);
      }
    }
  }
  return [...records.values()].sort((a,b)=>a.name.localeCompare(b.name));
}
export function compareVolume(previous: WorkoutSession, current: WorkoutSession): number|null {
  const before=workoutSummary(previous),after=workoutSummary(current);
  if(!before.volumeComplete||!after.volumeComplete)return null;
  return before.volume>0 ? (after.volume/before.volume-1)*100 : null;
}
