import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CanonicalExercise, CanonicalSegment, CanonicalSet, CanonicalWorkoutSession, LiveMessage, LiveProposal, LiveState } from '@form/contracts';
import { canonicalWorkoutSessionSchema, liveProposalSchema } from '@form/contracts';
import { currentProgramVersion, effectivePrescription, capturePrescriptionSnapshot, resolveRotationCursor, canonicalComparableExercise, canonicalRecordedPRs, selectComparableHistoricalExercise, canonicalWorkoutMetrics, parseWorkoutTool, resolveExerciseLibraryEntry, validateLiveProposalForPersistence, validateUntrustedLiveProposal, workoutReportContext, type LiveParseResult } from '@form/domain';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { Card, PageHeader } from '../components/common';
import { fmt } from '../utils';
import { authFetch, authConfig } from '../lib/auth-client';
import { sanitizeImageForProvider } from '../imageSanitize';

const nowIso = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const prov = { source: 'live' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
function message(role: LiveMessage['role'], text: string, proposalId: string | null = null, receipt: string | null = null): LiveMessage {
  return { id: uid(), role, text, createdAt: nowIso(), proposalId, receipt };
}
function recoveryError(error: unknown, fallback: string): string {
 const raw=error instanceof Error?error.message:'';
 if(/revision|conflict|cas|stale|out.of.date/i.test(raw))return 'הנתונים השתנו מאז פתיחת הפעולה. רעננו ובצעו שוב; לא נשמר שינוי חלקי.';
 if(/fetch|network|timeout|abort/i.test(raw))return 'החיבור זמנית לא זמין. נסו שוב; הנתונים המקומיים לא אבדו.';
 return fallback;
}

function clockText(totalSeconds:number){return `${Math.floor(totalSeconds/60)}:${String(totalSeconds%60).padStart(2,'0')}`;}
const basisText:Record<string,string>={external_load:'משקל חיצוני',per_hand:'בכל יד',per_side:'לכל צד',machine_stack:'מחסנית',barbell_plates_per_side:'פלטות לכל צד',bodyweight:'משקל גוף',unknown:'בסיס לא ידוע',unknown_cable_basis:'בסיס כבל לא ידוע'};
function segmentSummary(segment:CanonicalSegment){
 const partial=segment.partialRepsCount?` + ${segment.partialRepsCount} חלקיות${segment.partialRepFraction?` × ${segment.partialRepFraction}`:''}`:'';
 const detail=[basisText[segment.loadBasis]??segment.loadBasis,segment.loadUnit,segment.repStatus==='exact'?'חזרות מדויקות':segment.repStatus==='approximate'?'חזרות משוערות':'חזרות לא ידועות'];
 if(segment.rir!==null)detail.push(`RIR ${segment.rir}`);
 if(segment.failure)detail.push('כשל');
 return `${fmt(segment.loadValue,1)} ${segment.loadUnit} × ${segment.fullReps??'?'}${partial} · ${detail.join(' · ')}`;
}
function setSummary(set:CanonicalSet){return set.segments.map(segmentSummary).join(' → ')+(set.groupRir!==null?` · RIR קבוצה ${set.groupRir}`:'')+(set.groupFailure?' · כשל':'');}
function dropSegmentEffort(parsed:Extract<LiveParseResult,{kind:'drop'}>,index:number){const isFinal=index===parsed.segments.length-1;return{failure:isFinal?parsed.failure:null,rir:isFinal?parsed.rir:null};}
function parsedFactLines(parsed:LiveParseResult):string[]{
 if(parsed.kind==='set')return [[`${basisText[parsed.loadBasis]??parsed.loadBasis} · ${parsed.loadUnit} · ${parsed.repStatus==='exact'?'חזרות מדויקות':parsed.repStatus==='approximate'?'חזרות משוערות':'חזרות לא ידועות'}`,parsed.partialRepsCount?`${parsed.partialRepsCount} חזרות חלקיות${parsed.partialRepFraction?` × ${parsed.partialRepFraction}`:''}`:null,parsed.rir!==null?`RIR ${parsed.rir}`:null,parsed.failure?'כשל':null,parsed.loadApproximate?'משקל משוער':null].filter((x):x is string=>Boolean(x)).join(' · ')];
 if(parsed.kind==='drop')return parsed.segments.map((segment,index)=>{const effort=dropSegmentEffort(parsed,index);return `מקטע ${index+1}: ${fmt(segment.loadValue,1)} ${parsed.loadUnit} × ${segment.fullReps??'לא ידוע'} · ${segment.repStatus==='exact'?'חזרות מדויקות':segment.repStatus==='approximate'?'חזרות משוערות':'חזרות לא ידועות'} · ${basisText[parsed.loadBasis]??parsed.loadBasis}${effort.failure?' · כשל':''}${effort.rir!==null?` · RIR ${effort.rir}`:''}`;});
 return [];
}

function emptyLiveState(): LiveState {
  return { format:'nivne-live-state', schemaVersion:1, activeSessionId:null, activeExerciseId:null, messages:[], pendingProposal:null, undoSnapshot:null, updatedAt:nowIso() };
}
function makeSegment(parsed: Extract<LiveParseResult,{kind:'set'}>, raw: string): CanonicalSegment {
  return {
    id: uid(), role:'primary', loadValue:parsed.loadValue, loadUnit:parsed.loadUnit, loadBasis:parsed.loadBasis, sidesPerformed:parsed.sidesPerformed,
    barMassKg:null,loadApproximate:parsed.loadApproximate,barMassUnknown:false,basisDisputed:false,fullReps:parsed.fullReps,countedFractionalReps:parsed.countedFractionalReps,rawReportedReps:parsed.fullReps===null?null:String(parsed.fullReps),repStatus:parsed.repStatus,
    partialRepsCount:parsed.partialRepsCount,partialRepFraction:parsed.partialRepFraction,unquantifiedPartialReps:false,failure:parsed.failure,rir:parsed.rir,notes:'',provenance:{...prov,raw,confidence:parsed.inheritedLoad?'confirmed_context':'explicit'}
  };
}
function describeParsed(parsed: LiveParseResult): string {
  if (parsed.kind === 'set') return `\u2066${parsed.loadValue ?? '—'} ${parsed.loadUnit} × ${parsed.fullReps}\u2069${parsed.inheritedLoad ? ' · משקל מוקשר מהסט הקודם' : ''}${parsed.failure ? ' · כשל' : ''}`;
  if (parsed.kind === 'drop') return parsed.segments.map((s,i)=>`${i+1}. ${s.loadValue ?? '—'} × ${s.fullReps ?? 'לא ידוע'}`).join(' · ');
  if (parsed.kind === 'correction') return `תיקון ${parsed.targetSetOrdinal ? `סט ${parsed.targetSetOrdinal}` : 'הסט האחרון'} ל-${parsed.reps} חזרות`;
  if (parsed.kind === 'select_exercise') return `בחירת תרגיל: ${parsed.exerciseName}${parsed.equipment ? ` · ${parsed.equipment}` : ''}`;
  if (parsed.kind === 'finish') return 'סיום האימון ושמירתו כהושלם';
  if (parsed.kind === 'undo') return 'שחזור מצב האימון לפני הפעולה האחרונה';
  return 'שאלת נתונים';
}
function proposalFor(session: CanonicalWorkoutSession, parsed: LiveParseResult, activeExerciseId: string | null): LiveProposal | null {
  const base={schemaVersion:1 as const,proposalId:uid(),requestId:uid(),sessionId:session.id,targetExerciseId:activeExerciseId,expectedRevision:session.revision,summaryHe:describeParsed(parsed),clarificationHe:null,createdAt:nowIso(),status:'pending' as const};
  if(parsed?.kind==='set')return liveProposalSchema.parse({...base,intent:'log_set',payload:{parsed}});
  if(parsed?.kind==='drop')return liveProposalSchema.parse({...base,intent:'log_drop_group',payload:{parsed}});
  if(parsed?.kind==='correction')return liveProposalSchema.parse({...base,intent:'correct_set',payload:{parsed}});
  if(parsed.kind==='select_exercise')return liveProposalSchema.parse({...base,targetExerciseId:null,intent:'select_exercise',payload:{parsed}});
  if(parsed.kind==='finish')return liveProposalSchema.parse({...base,targetExerciseId:null,intent:'finish_session',payload:{}});
  if(parsed.kind==='undo')return liveProposalSchema.parse({...base,targetExerciseId:null,intent:'undo_last',payload:{}});
  return null;
}

function cloneSession(session: CanonicalWorkoutSession): CanonicalWorkoutSession {
  return canonicalWorkoutSessionSchema.parse(JSON.parse(JSON.stringify(session)));
}

export function LiveScreen(){
 const {repo,timezone,currentDate,refresh,setAnnounce}=useForm();
 const state=useAsync(async()=>{
   await repo.migrateLegacyWorkoutsToCanonical();
   const live=(await repo.getLiveState())??emptyLiveState();
   const session=live.activeSessionId?await repo.getCanonicalWorkout(live.activeSessionId):null;
   const allSessions=await repo.listCanonicalWorkouts();
   const programStore=await repo.getTrainingProgramStore();
   return {live,session,allSessions,programStore};
 },[]);
 const [input,setInput]=useState('');const [exerciseName,setExerciseName]=useState('');const [equipment,setEquipment]=useState('');const [variant,setVariant]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [visionEnabled,setVisionEnabled]=useState(false);
 const [visionCandidate,setVisionCandidate]=useState<{name:string;equipment:string}|null>(null);
 const chatRef=useRef<HTMLDivElement|null>(null);
 const [clockMs,setClockMs]=useState(()=>Date.now());
 useEffect(()=>{const timer=window.setInterval(()=>setClockMs(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 const live=state.data?.live??emptyLiveState();
 const session=state.data?.session??null;
 const activeExercise=useMemo(()=>session?.exercises.find(e=>e.id===live.activeExerciseId)??session?.exercises.at(-1)??null,[session,live.activeExerciseId]);
 const metrics=session?canonicalWorkoutMetrics(session):null;
 const latestSetAt=session?.exercises.flatMap(e=>e.sets).map(s=>s.performedAt).filter((v):v is string=>Boolean(v)).sort().at(-1)??null;
 const restSeconds=latestSetAt&&session?.status==='active'?Math.max(0,Math.floor((clockMs-new Date(latestSetAt).getTime())/1000)):null;
 const elapsedSeconds=session?.startedAt?Math.max(0,Math.floor((clockMs-new Date(session.startedAt).getTime())/1000)):0;
 const completedSetCount=session?.exercises.reduce((count,exercise)=>count+exercise.sets.filter(set=>set.kind!=='warmup').length,0)??0;
 const confirmedConfigurations=useMemo(()=>{
  const rows=new Map<string,{name:string;equipment:string;variant:string;date:string}>();
  for(const session of state.data?.allSessions??[])for(const exercise of session.exercises){
   if(!canonicalComparableExercise(exercise,exercise))continue;
   const key=[exercise.displayNameHe,exercise.equipment,exercise.variant??''].join('|');
   if(!rows.has(key)||session.localDate>(rows.get(key)?.date??''))rows.set(key,{name:exercise.displayNameHe,equipment:exercise.equipment,variant:exercise.variant??'',date:session.localDate});
  }
  return [...rows.values()].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,4);
 },[state.data?.allSessions]);
 const previousComparable=useMemo(()=>activeExercise&&session?selectComparableHistoricalExercise(activeExercise,session.id,state.data?.allSessions??[]):null,[activeExercise,session,state.data?.allSessions]);
 useEffect(()=>{const node=chatRef.current;if(node)node.scrollTop=node.scrollHeight;},[live.messages.length,live.pendingProposal?.proposalId]);
 useEffect(()=>{void authConfig().then((config)=>setVisionEnabled(config.visionEnabled===true));},[]);
 async function persistLive(next:LiveState){ await repo.saveLiveState({...next,updatedAt:nowIso()}); refresh(); }
 function pushMessages(base:LiveState,...rows:LiveMessage[]):LiveState{return {...base,messages:[...base.messages,...rows].slice(-500),updatedAt:nowIso()};}
 async function startWorkout(choice?:{kind:'planned'|'other'|'unplanned';trainingDayId?:string}){
  if(busy)return;setBusy(true);setError('');
  try{
   // TP-03/F-02: the program-version/training-day association is captured once at session
   // start and cannot change retroactively, even if the program is edited mid-workout.
   const store=await repo.getTrainingProgramStore();
   const program=store.programs.find((row)=>row.id===store.activeProgramId)??null;
   const created=await repo.createCanonicalWorkout({legacySourceId:null,localDate:currentDate,timezone,title:'אימון פעיל',phase:program?.phase??'unknown',status:'active',startedAt:nowIso(),completedAt:null,exercises:[],notes:'',provenance:prov});
   if(program&&choice){
     const already=store.assignments.find((row)=>row.canonicalSessionId===created.id);
     if(!already){
       const trainingDayId=choice.kind==='unplanned'?null:(choice.trainingDayId??null);
       // F-02: capture the execution-time context immutably at session start — phase,
       // program version, training day and the resolved effective prescription. Program
       // edits or overlay changes during the workout can never rewrite this snapshot.
       const snapshot=trainingDayId?capturePrescriptionSnapshot(program,{programVersion:program.currentVersion,trainingDayId,localDate:currentDate},store.adjustments):null;
       await repo.saveProgramAssignment({
         id:crypto.randomUUID(),programId:program.id,programVersion:program.currentVersion,
         trainingDayId,
         canonicalSessionId:created.id,localDate:currentDate,
         executionState:choice.kind==='unplanned'?'unplanned':'started',
         capturedPhase:program.phase,prescriptionSnapshot:snapshot,
         createdAt:nowIso(),updatedAt:nowIso()
       });
     }
   }
   await persistLive(pushMessages({...live,activeSessionId:created.id,activeExerciseId:null,pendingProposal:null,undoSnapshot:null},message('assistant','אימון חדש נפתח. בחרו תרגיל או כתבו דיווח סט — שום דבר לא נשמר בלי אישור.')));
   setAnnounce('אימון פעיל נפתח');
  }catch(e){setError(recoveryError(e,'פתיחת אימון נכשלה. נסו שוב.'));}finally{setBusy(false);}
 }
 async function addExercise(){
  if(!session||!exerciseName.trim()||busy)return;setBusy(true);setError('');
  try{
   const current=cloneSession(session);
   const library=resolveExerciseLibraryEntry(exerciseName.trim());const exercise:CanonicalExercise={id:uid(),ordinal:current.exercises.length+1,displayNameHe:library?.displayNameHe??exerciseName.trim(),displayNameEn:library?.displayNameEn??null,aliases:library?.aliases??[],movementPattern:library?.movementPattern??null,muscleTags:library?.muscleTags??[],variant:variant.trim()||null,equipment:equipment.trim(),equipmentConfirmed:Boolean(equipment.trim()),loadBasis:/יד/.test(equipment)?'per_hand':'unknown',loadUnit:'kg',sets:[],provenance:prov};
   current.exercises=[...current.exercises,exercise];
   const nextLive=pushMessages({...live,activeExerciseId:exercise.id,pendingProposal:null},message('assistant',`נבחר תרגיל: ${exercise.displayNameHe}${equipment?` · ${equipment}`:''}. אפשר לדווח משקל וחזרות.`));
   await repo.saveCanonicalWorkoutAndLiveState(current,session.revision,nextLive);
   setExerciseName('');setEquipment('');refresh();
  }catch(e){setError(recoveryError(e,'הוספת תרגיל נכשלה. בדקו את הפרטים ונסו שוב.'));}finally{setBusy(false);}
 }
 async function send(){
  const text=input.trim();if(!text||busy||!session)return;
  if(live.pendingProposal){setError('יש הצעה ממתינה. אשרו או בטלו אותה לפני דיווח נוסף.');return;}
  setBusy(true);setError('');
  const userMsg=message('user',text);
  try{
   let next=pushMessages(live,userMsg);
   if(/(?:שיא|pr\b)/i.test(text)){
    const prs=canonicalRecordedPRs(await repo.listCanonicalWorkouts());
    const relevant=activeExercise?prs.filter(pr=>pr.exerciseName===activeExercise.displayNameHe&&pr.equipment===activeExercise.equipment):prs;
    const lines=relevant.slice(0,5).map(pr=>`${pr.exerciseName}: ${fmt(pr.loadKg,1)} ק״ג × ${pr.reps} ב-${pr.date}`).join('\n');
    next=pushMessages(next,message('assistant',lines?`שיאים מאומתים מהנתונים הגולמיים:\n${lines}`:'אין עדיין שיא מאומת — נדרשים משקל, חזרות ובסיס מדויקים.'));
    await persistLive(next);setInput('');return;
   }
   const parsed=parseWorkoutTool(text,workoutReportContext(activeExercise));
   if(parsed.kind==='unsupported'){
    next=pushMessages(next,message('assistant','לא זיהיתי מספיק נתונים. דוגמה: “20 קילו בכל יד 8 חזרות”, “עוד 7”, או “20 ל-6 ואז דרופ 15 ל-4”.'));
    await persistLive(next);setInput('');return;
   }
   if(parsed.kind==='query_session'){
    const m=canonicalWorkoutMetrics(session);
    next=pushMessages(next,message('assistant',`נפח רשום: ${fmt(m.countedVolumeKg,1)} ק״ג×חזרות; חזרות שלמות: ${fmt(m.fullVolumeKg,1)}. ${m.complete?'הנתונים מלאים.':'יש ערכים חסרים/חלקיים — זה לא נפח מלא.'}`));
    await persistLive(next);setInput('');return;
   }
   if((parsed.kind==='set'||parsed.kind==='drop'||parsed.kind==='correction')&&!activeExercise){
    next=pushMessages(next,message('assistant','קודם בחרו/צרו תרגיל כדי לא לנחש ציוד או בסיס משקל.'));
    await persistLive(next);return;
   }
   if(parsed.kind==='undo'&&!live.undoSnapshot){
    next=pushMessages(next,message('assistant','אין פעולה אחרונה שאפשר לבטל.'));
    await persistLive(next);setInput('');return;
   }
   const proposal=proposalFor(session,parsed,activeExercise?.id??null);
   if(!proposal)throw Error('הדיווח לא נתמך כרגע');
   next={...next,pendingProposal:proposal};
   next=pushMessages(next,message('assistant',`הצעה לאישור: ${proposal.summaryHe}`,proposal.proposalId));
   await persistLive(next);setInput('');
  }catch(e){setError(recoveryError(e,'לא הצלחתי לעבד את הדיווח. נסחו מחדש או השתמשו בפעולה הידנית.'));}finally{setBusy(false);}
 }
 async function editPendingProposal(mutate:(proposal:LiveProposal)=>void){
  const current=live.pendingProposal;if(!current||busy)return;
  const draft=JSON.parse(JSON.stringify(current)) as LiveProposal;
  mutate(draft);
  if('parsed' in draft.payload)draft.summaryHe=describeParsed(draft.payload.parsed as LiveParseResult);
  const validated=validateUntrustedLiveProposal(draft);
  await persistLive({...live,pendingProposal:validated,updatedAt:nowIso()});
 }
 function numberOrNull(value:string){return value.trim()===''?null:Number(value);}
 async function cancelProposal(){
  if(!live.pendingProposal||busy)return;
  await persistLive(pushMessages({...live,pendingProposal:null},message('assistant','ההצעה בוטלה; לא נשמר שום סט.')));
 }
 async function requestUndo(){
  if(!session||!live.undoSnapshot||busy)return;
  const proposal=proposalFor(session,{kind:'undo'},activeExercise?.id??null);
  if(!proposal)return;
  await persistLive(pushMessages({...live,pendingProposal:proposal},message('assistant',`הצעה לאישור: ${proposal.summaryHe}`,proposal.proposalId)));
 }
 function applyProposal(current:CanonicalWorkoutSession, proposal:LiveProposal):{session:CanonicalWorkoutSession;receipt:string}{
  const parsed=(proposal.payload as {parsed?:LiveParseResult}).parsed;
  const next=cloneSession(current);
  if(proposal.intent==='finish_session'){
   next.status='completed';next.completedAt=nowIso();return {session:next,receipt:'האימון סומן כהושלם'};
  }
  if(proposal.intent==='undo_last'){
   if(!live.undoSnapshot)throw Error('אין תמונת מצב לביטול');
   return {session:canonicalWorkoutSessionSchema.parse(live.undoSnapshot),receipt:'בוטלה הפעולה האחרונה'};
  }
  if(proposal.intent==='select_exercise'&&parsed?.kind==='select_exercise'){
   const library=resolveExerciseLibraryEntry(parsed.exerciseName);const exercise:CanonicalExercise={id:uid(),ordinal:next.exercises.length+1,displayNameHe:library?.displayNameHe??parsed.exerciseName,displayNameEn:library?.displayNameEn??null,aliases:library?.aliases??[],movementPattern:library?.movementPattern??null,muscleTags:library?.muscleTags??[],variant:null,equipment:parsed.equipment??'',equipmentConfirmed:Boolean(parsed.equipment),loadBasis:/יד/.test(parsed.equipment??'')?'per_hand':'unknown',loadUnit:'kg',sets:[],provenance:prov};
   next.exercises=[...next.exercises,exercise];
   return {session:next,receipt:`נבחר תרגיל: ${exercise.displayNameHe}`};
  }
  const exercise=next.exercises.find(e=>e.id===proposal.targetExerciseId);
  if(!exercise)throw Error('לא נבחר תרגיל');
  if(proposal.intent==='correct_set'){
   const targetOrdinal=parsed?.kind==='correction'?parsed.targetSetOrdinal:null;
   const set=targetOrdinal===null?exercise.sets.at(-1):exercise.sets.find(row=>row.ordinal===targetOrdinal);const segment=set?.segments[0];
   if(!set||!segment)throw Error('אין סט לתיקון');
   if(parsed?.kind==='correction'){segment.fullReps=parsed.reps;segment.rawReportedReps=String(parsed.reps);segment.repStatus='exact';}
   return {session:next,receipt:`${targetOrdinal===null?'הסט האחרון':`סט ${targetOrdinal}`} תוקן ל-${parsed?.kind==='correction'?parsed.reps:''} חזרות`};
  }
  if(parsed?.kind==='set'){
   const set:CanonicalSet={id:uid(),ordinal:parsed.targetSetOrdinal??exercise.sets.length+1,kind:'working',performedAt:nowIso(),groupFailure:null,groupRir:null,restAfterSeconds:null,status:parsed.fullReps===null?'incomplete':'complete',segments:[makeSegment(parsed,parsed.raw)],notes:'',provenance:prov};
   const existingIndex=parsed.targetSetOrdinal?exercise.sets.findIndex(row=>row.ordinal===parsed.targetSetOrdinal):-1;
   if(existingIndex>=0)exercise.sets=exercise.sets.map((row,index)=>index===existingIndex?{...set,id:row.id}:row);
   else exercise.sets=[...exercise.sets,set].sort((a,b)=>a.ordinal-b.ordinal);
   return {session:next,receipt:`${existingIndex>=0?'עודכן':'נרשם'} סט ${set.ordinal}: ${describeParsed(parsed)}`};
  }
  if(parsed?.kind==='drop'){
   const segments:CanonicalSegment[]=parsed.segments.map((part,index)=>({
    id:uid(),role:index===0?'primary':'drop',loadValue:part.loadValue,loadUnit:parsed.loadUnit,loadBasis:parsed.loadBasis,sidesPerformed:parsed.sidesPerformed,barMassKg:null,loadApproximate:parsed.loadApproximate,barMassUnknown:false,basisDisputed:false,
    fullReps:part.fullReps,countedFractionalReps:null,rawReportedReps:part.fullReps===null?null:String(part.fullReps),repStatus:part.repStatus,partialRepsCount:null,partialRepFraction:null,
    unquantifiedPartialReps:false,failure:dropSegmentEffort(parsed,index).failure,rir:dropSegmentEffort(parsed,index).rir,notes:'',provenance:{...prov,raw:parsed.raw,confidence:parsed.inheritedLoad?'confirmed_context':'explicit'}
   }));
   const set:CanonicalSet={id:uid(),ordinal:parsed.targetSetOrdinal??exercise.sets.length+1,kind:'drop',performedAt:nowIso(),groupFailure:null,groupRir:null,restAfterSeconds:null,status:segments.some(s=>s.fullReps===null)?'incomplete':'complete',segments,notes:'',provenance:prov};
   const existingIndex=parsed.targetSetOrdinal?exercise.sets.findIndex(row=>row.ordinal===parsed.targetSetOrdinal):-1;
   if(existingIndex>=0)exercise.sets=exercise.sets.map((row,index)=>index===existingIndex?{...set,id:row.id}:row);
   else exercise.sets=[...exercise.sets,set].sort((a,b)=>a.ordinal-b.ordinal);
   return {session:next,receipt:`${existingIndex>=0?'עודכנה':'נרשמה'} קבוצת דרופ ${set.ordinal}`};
  }
  throw Error('הצעה לא נתמכת');
 }
 async function confirmProposal(){
  const proposal=live.pendingProposal;if(!proposal||!session||busy)return;
  if(proposal.expectedRevision!==session.revision){setError('ההצעה ישנה. בטלו וצרו הצעה חדשה.');return;}
  setBusy(true);setError('');
  try{
   const before=cloneSession(session);
   const validated=validateLiveProposalForPersistence(proposal,session,live,{ownerConfirmed:true});
   const {session:changed,receipt}=applyProposal(session,validated);
   let nextLive:LiveState={...live,pendingProposal:null,undoSnapshot:before,updatedAt:nowIso()};
   if(proposal.intent==='undo_last')nextLive={...nextLive,undoSnapshot:null};
   if(proposal.intent==='finish_session'){
     nextLive={...nextLive,activeSessionId:null,activeExerciseId:null};
     // TP-04: completion of the workout and its assignment is atomic — if the workout
     // write fails on revision conflict the assignment is never marked completed.
     const programStore=await repo.getTrainingProgramStore();
     const startedAssignment=programStore.assignments.find((row)=>row.canonicalSessionId===changed.id&&row.executionState==='started')??null;
     const unplannedAssignment=programStore.assignments.find((row)=>row.canonicalSessionId===changed.id&&row.executionState==='unplanned')??null;
     const completion=startedAssignment?{...startedAssignment,executionState:'completed' as const,updatedAt:new Date().toISOString()}:null;
     if(unplannedAssignment){
       await repo.saveCanonicalWorkoutAndLiveState(changed,proposal.expectedRevision,nextLive);
       setAnnounce(receipt);refresh();setBusy(false);
       return;
     }
     await repo.completeCanonicalWorkoutWithAssignment(changed,proposal.expectedRevision,nextLive,completion);
     setAnnounce(receipt);refresh();setBusy(false);
     return;
   }
   if(proposal.intent==='select_exercise')nextLive={...nextLive,activeExerciseId:changed.exercises.at(-1)?.id??null};
   nextLive=pushMessages(nextLive,message('assistant',receipt,proposal.proposalId,receipt));
   await repo.saveCanonicalWorkoutAndLiveState(changed,proposal.expectedRevision,nextLive);
   setAnnounce(receipt);refresh();
  }catch(e){setError(recoveryError(e,'שמירת ההצעה נכשלה. אפשר לבטל בבטחה או לנסות שוב.'));refresh();}finally{setBusy(false);}
 }

 function parseVisionCandidate(value:{exerciseCandidates?:unknown}|undefined):{name:string;equipment:string}|null{
  const first=Array.isArray(value?.exerciseCandidates)?value?.exerciseCandidates[0] as {name?:unknown;equipment?:unknown}|undefined:undefined;
  const name=typeof first?.name==='string'?first.name:'';
  const equipment=typeof first?.equipment==='string'?first.equipment:'';
  if(!name.trim())return null;
  return {name:name.trim().slice(0,160),equipment:equipment.trim().slice(0,120)};
 }
 async function attachImage(file:File|undefined){
  if(!file||busy)return;
  if(file.size>3_000_000){setError('התמונה גדולה מדי. מותר עד 3MB.');return;}
  const consent=window.confirm('לשלוח את התמונה לספק MiniMax המאומת לצורך זיהוי מועמד בלבד? אישור ידני נדרש לפני שימוש, והתמונה לא נשמרת מקומית או בענן על ידי FORM.');
  if(!consent){const denied=pushMessages(live,message('user',`צורפה תמונה מקומית: ${file.name}`),message('assistant','לא ניתנה הסכמה לשליחה לספק. התמונה לא נשלחה ולא נשמרה.'));await persistLive(denied);return;}
  setBusy(true);setError('');
  try{
   setVisionCandidate(null);
   const dataUrl=await sanitizeImageForProvider(file);
   const response=await authFetch('/api/minimax-live',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({consent:true,mode:'vision',task:'exercise_candidate',text:'Return JSON only: {"exerciseCandidates":[{"name":"...","equipment":"...","confidence":0-1}],"uncertainty":"..."}. Identify visible equipment/exercise candidates only; never infer performed repetitions or load.',imageDataUrl:dataUrl,context:{privacy:'single-owner',purpose:'manual-verification-only'}})});
   const payload=await response.json() as {error?:string;result?:{exerciseCandidates?:unknown}};
   if(!response.ok)throw Error(payload.error==='provider_not_configured'?'ספק MiniMax אינו מוגדר בשרת — התמונה לא נותחה.':`ניתוח הספק נכשל (${payload.error??response.status})`);
   const candidate=parseVisionCandidate(payload.result);
   setVisionCandidate(candidate?{name:candidate.name,equipment:candidate.equipment}:null);
   const next=pushMessages(live,message('user',`צורפה תמונה לאימות ידני: ${file.name}`),message('assistant',candidate?`זיהוי ספק לא מאומת: ${candidate.name}${candidate.equipment?` · ${candidate.equipment}`:''}. נדרש אישור ידני לפני בחירת התרגיל; לא זוהו חזרות או משקל.`:'הספק לא החזיר מועמד מובנה שניתן לאמת. לא נשמר דבר.'));
   await persistLive(next);
  }catch(e){setError(recoveryError(e,'ניתוח התמונה לא זמין כעת. אפשר לבחור תרגיל ידנית.'));}finally{setBusy(false);}
 }
 if(state.loading)return <main className="boot"><p>טוען NIVNE Live…</p></main>;
 return <div className="stack-lg live-page"><PageHeader kicker="02 / NIVNE LIVE" title="לייב אימון" subtitle="רישום שיחתי מקומי: הצעה, אישור, קבלת שמירה. אין AI מוסמך ואין כתיבה אוטומטית."/>
 {(() => {
   const store = state.data?.programStore;
   if (!store) return null;
   // F-02: while a session is active its targets come from the immutable association
   // captured at session start — never from the current program/rotation/overlay state.
   const activeAssignment = session ? store.assignments.find((row) => row.canonicalSessionId === session.id) ?? null : null;
   const program = activeAssignment
     ? store.programs.find((row) => row.id === activeAssignment.programId) ?? null
     : store.programs.find((row) => row.id === store.activeProgramId) ?? null;
   if (!program) return null;
   const version = activeAssignment
     ? program.versions.find((row) => row.version === activeAssignment.programVersion) ?? null
     : currentProgramVersion(program);
   if (!version) return null;
   const today = new Date().toISOString().slice(0, 10);
   let day = null as (typeof version.trainingDays)[number] | null;
   let versionLabel = program.currentVersion;
   if (activeAssignment?.trainingDayId) {
     day = version.trainingDays.find((row) => row.id === activeAssignment.trainingDayId) ?? null;
     versionLabel = activeAssignment.programVersion;
   } else if (!session) {
     const cursor = resolveRotationCursor(program, store.assignments);
     day = version.trainingDays.find((row) => row.id === cursor.nextTrainingDayId) ?? null;
   }
   if (!day) return null;
   const snapshotDate = activeAssignment?.localDate ?? today;
   return <Card><div className="split"><div><p className="route-kicker">PLANNED</p><h2>אימון מתוכנן: {day.label}</h2></div><span className="pill">{program.name} · גרסה {versionLabel}{activeAssignment ? ' · נלכד בתחילת האימון' : ''}</span></div>
     <ul className="compact-list">{day.prescriptions.map((prescription) => {
       const snap = activeAssignment?.prescriptionSnapshot?.find((row) => row.prescriptionId === prescription.id);
       const effective = snap ?? effectivePrescription(prescription, store.adjustments, snapshotDate, program.id);
       const repMin = snap ? snap.repRangeMin : prescription.repRangeMin;
       const repMax = snap ? snap.repRangeMax : prescription.repRangeMax;
       const overlaid = snap ? snap.overlaid : effective.overlaid;
       return <li key={prescription.id}>{prescription.displayNameHe}: <bdi>{effective.targetSets}×{repMin ?? '?'}-{repMax ?? '?'}</bdi>{effective.prescribedLoadValue !== null ? ` · ${effective.prescribedLoadValue} ${prescription.loadUnit}` : ''}{effective.targetRir !== null ? ` · RIR ${effective.targetRir}` : ''}{overlaid ? ' · דילואד' : ''}</li>;
     })}</ul>
     <small className="card-muted">רישום בפועל עצמאי מהתוכנית — סטים בפועל נרשמים כמין שהם; דילוג/החלפה/תוספת אינם שוברים את התוכנית.</small>
   </Card>;
 })()}
 <div className="button-row"><Link className="secondary-button" to="/training">אימונים</Link><Link className="secondary-button" to="/history">היסטוריה</Link></div>
 {state.error?<p className="notice danger" role="alert">{state.error}</p>:null}{error?<p className="notice danger" role="alert">{error}</p>:null}
 {!session?<Card className="training-hero"><p className="route-kicker">LOCAL-FIRST / OFFLINE</p><h2>אין אימון פעיל</h2><p>התחילו אימון מקומי. תמונות ונתונים לא יישלחו לספק; ניתוח תמונה מוצג ככבוי עד לאישור ואימות ספק.</p>{(() => {
 const store = state.data?.programStore;
 const program = store?.programs.find((row) => row.id === store.activeProgramId) ?? null;
 const version = program ? currentProgramVersion(program) : null;
 if (!program || !version || !store) return <button className="primary-button" type="button" disabled={busy} onClick={()=>void startWorkout()}>התחל אימון</button>;
 const cursor = resolveRotationCursor(program, store.assignments);
 const plannedDay = version.trainingDays.find((day) => day.id === cursor.nextTrainingDayId) ?? null;
 return <div className="stack">
  {plannedDay ? <button className="primary-button" type="button" disabled={busy} onClick={()=>void startWorkout({kind:'planned',trainingDayId:plannedDay.id})}>התחל אימון מתוכנן: {plannedDay.label}</button> : null}
  {version.trainingDays.filter((day) => day.id !== plannedDay?.id).map((day) => <button key={day.id} className="secondary-button" type="button" disabled={busy} onClick={()=>void startWorkout({kind:'other',trainingDayId:day.id})}>אימון אחר מהתוכנית: {day.label}</button>)}
  <button className="secondary-button" type="button" disabled={busy} onClick={()=>void startWorkout({kind:'unplanned'})}>אימון לא מתוכנן</button>
  <small className="card-muted">השיוך לתוכנית נקבע בפתיחת האימון ולא משתנה בדיעבד — גם אם התוכנית נערכת במקביל.</small>
 </div>;
})()}</Card>:<>
 <Card className="live-context"><div className="live-session-top"><div><p className="route-kicker">ACTIVE SESSION</p><h2>{session.title}</h2><p className="card-muted">{session.localDate} · {completedSetCount} סטים נרשמו</p></div><div className="live-metrics"><strong><bdi>{fmt(metrics?.countedVolumeKg,1)}</bdi></strong><small>ק״ג×חזרות{metrics?.complete?'':' · חלקי'}</small></div></div>
 <div className="live-status-grid"><div><span>זמן אימון</span><strong className="num">{clockText(elapsedSeconds)}</strong></div><div><span>מנוחה</span><strong className="num">{restSeconds===null?'—':clockText(restSeconds)}</strong></div><div><span>תרגילים</span><strong className="num">{session.exercises.length}</strong></div></div>
 {activeExercise?<div className="active-exercise-panel"><div className="split"><strong>{activeExercise.displayNameHe}</strong><small>{activeExercise.equipment||'ציוד לא צוין'}</small></div>{activeExercise.sets.length?<div className="set-strip">{activeExercise.sets.slice(-6).map(set=><span key={set.id} className={set.kind==='drop'?'drop':''}>סט {set.ordinal} · {setSummary(set)}</span>)}</div>:<small className="card-muted">עדיין אין סטים בתרגיל זה.</small>}{previousComparable?<details className="previous-sets"><summary>השוואה לאימון קודם · {previousComparable.date}</summary>{previousComparable.exercise.sets.slice(-4).map(set=><span key={set.id}>סט {set.ordinal}: {setSummary(set)}</span>)}</details>:<small className="card-muted">אין ביצוע קודם בר-השוואה מאומת לפי זהות, תצורה, ציוד, בסיס משקל ויחידות.</small>}</div>:<p className="notice warn">בחרו תרגיל כדי להתחיל — בלי ניחוש ציוד או בסיס משקל.</p>}
 <div className="button-row live-context-actions">{live.undoSnapshot?<button className="secondary-button" type="button" disabled={busy||live.pendingProposal!==null} onClick={()=>void requestUndo()}>בטל פעולה אחרונה</button>:null}</div></Card>
 <Card className="live-chat"><h2>שיחה</h2><div className="chat-log" aria-live="polite" ref={chatRef}>{live.messages.length?live.messages.map(m=><div className={`chat-row ${m.role}`} key={m.id}><div className="chat-bubble"><small>{m.role==='user'?'אתם':m.role==='assistant'?'NIVNE':'מערכת'}{m.receipt?' · קבלת שמירה':''}</small><p>{m.text}</p></div></div>):<p className="card-muted">אין הודעות עדיין.</p>}</div>
  {visionCandidate?<Card><h2>מועמד מתמונה — דורש אימות</h2><p>{visionCandidate.name}{visionCandidate.equipment?` · ${visionCandidate.equipment}`:''}</p><p className="notice warn">זהו זיהוי ספק בלבד. הוא אינו מוכיח ציוד, משקל, ביצוע או חזרות.</p><div className="button-row"><button className="primary-button" type="button" disabled={busy} onClick={()=>{setExerciseName(visionCandidate.name);setEquipment(visionCandidate.equipment);setVisionCandidate(null);}}>אמת ובחר כמועמד</button><button className="secondary-button" type="button" onClick={()=>setVisionCandidate(null)}>דחה</button></div></Card>:null}
  <details className="exercise-drawer"><summary><span>בחירת תרגיל</span><small>שם, ציוד ותצורה לפני סט ראשון</small></summary><div className="form-grid compact-form">{confirmedConfigurations.length?<div className="config-reuse" role="group" aria-label="תצורות מאומתות אחרונות">{confirmedConfigurations.map(config=><button key={`${config.name}|${config.equipment}|${config.variant}`} type="button" className="ghost-button" onClick={()=>{setExerciseName(config.name);setEquipment(config.equipment);setVariant(config.variant);}}>{config.name} · {config.variant}</button>)}</div>:null}<label className="field"><span>שם תרגיל</span><input className="input" value={exerciseName} onChange={e=>setExerciseName(e.target.value)} placeholder="למשל פולי עליון"/></label><label className="field"><span>ציוד/תצורה</span><input className="input" value={equipment} onChange={e=>setEquipment(e.target.value)} placeholder="מכונה / דאמבלים / כבל"/></label><label className="field"><span>תצורה מדויקת</span><input className="input" value={variant} onChange={e=>setVariant(e.target.value)} placeholder="למשל שיפוע 30 מעלות / אחיזה צרה"/></label><button className="secondary-button" type="button" disabled={busy||!exerciseName.trim()} onClick={()=>void addExercise()}>בחר תרגיל</button></div></details>
 {live.pendingProposal?<div className="proposal-card"><small>בדיקה לפני שמירה · אפשר לערוך או לבטל</small><h3>{live.pendingProposal.summaryHe}</h3><div className="proposal-facts">{'parsed' in live.pendingProposal.payload?parsedFactLines(live.pendingProposal.payload.parsed as LiveParseResult).map(line=><span key={line}>{line}</span>):null}</div>{live.pendingProposal.intent==='log_set'?<div className="inline-fields"><label className="field"><span>משקל</span><input className="input" type="number" step="any" value={live.pendingProposal.payload.parsed.loadValue??''} onChange={e=>{void editPendingProposal(p=>{if(p.intent==='log_set')p.payload.parsed.loadValue=numberOrNull(e.target.value);});}}/></label><label className="field"><span>חזרות</span><input className="input" type="number" min="0" step="1" value={live.pendingProposal.payload.parsed.fullReps??''} onChange={e=>{void editPendingProposal(p=>{if(p.intent==='log_set'){p.payload.parsed.fullReps=numberOrNull(e.target.value);p.payload.parsed.repStatus=p.payload.parsed.fullReps===null?'unknown':'exact';}});}}/></label></div>:null}{live.pendingProposal.intent==='log_drop_group'?<div className="stack">{live.pendingProposal.payload.parsed.segments.map((segment,index)=><div className="inline-fields" key={index}><label className="field"><span>מקטע {index+1} משקל</span><input className="input" type="number" step="any" value={segment.loadValue??''} onChange={e=>{void editPendingProposal(p=>{if(p.intent==='log_drop_group'){const target=p.payload.parsed.segments[index];if(target)target.loadValue=numberOrNull(e.target.value);}});}}/></label><label className="field"><span>חזרות</span><input className="input" type="number" min="0" step="1" value={segment.fullReps??''} onChange={e=>{void editPendingProposal(p=>{if(p.intent==='log_drop_group'){const target=p.payload.parsed.segments[index];if(target){target.fullReps=numberOrNull(e.target.value);target.repStatus=target.fullReps===null?'unknown':'exact';}}});}}/></label></div>)}</div>:null}<div className="button-row"><button className="primary-button" type="button" disabled={busy} onClick={()=>void confirmProposal()}>אשר ושמור</button><button className="secondary-button" type="button" disabled={busy} onClick={()=>void cancelProposal()}>ביטול</button></div></div>:null}
 <form className="live-composer" onSubmit={e=>{e.preventDefault();void send();}}><label className="sr-only" htmlFor="live-input">דיווח אימון</label><input id="live-input" className="input" value={input} disabled={busy} onChange={e=>setInput(e.target.value)} placeholder="20 קילו בכל יד 8 חזרות / עוד 7 / סיימתי"/><label className="icon-button" aria-label="צירוף תמונה מקומית"><input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={!visionEnabled} title={visionEnabled?undefined:'זיהוי תמונה מושבת מדיניות השרת'} onChange={e=>{void attachImage(e.target.files?.[0]);e.target.value='';}}/><span aria-hidden="true">▣</span></label><button className="primary-button" type="submit" disabled={busy||!input.trim()||live.pendingProposal!==null}>שלח</button></form>
 <p className="card-muted">ניתוח תמונה וספק AI: נשלח רק אחרי הסכמה מפורשת בכל פעם. הפרסר המקומי עובד ללא אינטרנט; דיווחים מלווים בסיס משקל ומקור, ונשמרים רק אחרי אישור.</p></Card>
 </>}
 </div>;
}
