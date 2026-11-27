export type ExerciseLibraryEntry = {
  key: string;
  displayNameHe: string;
  displayNameEn: string;
  aliases: string[];
  movementPattern: string;
  muscleTags: string[];
};
export const exerciseLibrary: ExerciseLibraryEntry[] = [
  {key:'lat-pulldown',displayNameHe:'פולי עליון',displayNameEn:'Lat pulldown',aliases:['pulldown','pull down','lat pull','פולי'],movementPattern:'vertical_pull',muscleTags:['back','lats','biceps']},
  {key:'row',displayNameHe:'חתירה',displayNameEn:'Row',aliases:['cable row','machine row','barbell row','חתירה בכבל','חתירה במכונה'],movementPattern:'horizontal_pull',muscleTags:['back','lats','biceps']},
  {key:'chest-press',displayNameHe:'לחיצת חזה',displayNameEn:'Chest press',aliases:['bench press','machine chest press','לחיצה','לחיצת חזה במכונה'],movementPattern:'horizontal_push',muscleTags:['chest','triceps','shoulders']},
  {key:'shoulder-press',displayNameHe:'לחיצת כתפיים',displayNameEn:'Shoulder press',aliases:['overhead press','shoulder press','לחיצת כתף'],movementPattern:'vertical_push',muscleTags:['shoulders','triceps']},
  {key:'squat',displayNameHe:'סקוואט',displayNameEn:'Squat',aliases:['back squat','goblet squat'],movementPattern:'squat',muscleTags:['quads','glutes']},
  {key:'leg-press',displayNameHe:'לחיצת רגליים',displayNameEn:'Leg press',aliases:['legpress','press raglaim','לג פרס'],movementPattern:'squat',muscleTags:['quads','glutes']},
  {key:'romanian-deadlift',displayNameHe:'דדליפט רומני',displayNameEn:'Romanian deadlift',aliases:['rdl','romanian deadlift','דדליפט'],movementPattern:'hinge',muscleTags:['hamstrings','glutes','back']},
  {key:'biceps-curl',displayNameHe:'כפיפת מרפקים',displayNameEn:'Biceps curl',aliases:['curl','bicep curl','ביצפס'],movementPattern:'elbow_flexion',muscleTags:['biceps']},
  {key:'triceps-pushdown',displayNameHe:'פשיטת מרפקים בכבל',displayNameEn:'Triceps pushdown',aliases:['pushdown','tricep pushdown','טריצפס'],movementPattern:'elbow_extension',muscleTags:['triceps']}
];
function normalize(value:string){return value.trim().toLowerCase().replace(/[\s_\-–—]+/g,' ');}
/** Deterministic exact alias match; never guesses by fuzzy similarity. */
export function resolveExerciseLibraryEntry(name:string):ExerciseLibraryEntry|null{
 const normalized=normalize(name);
 if(!normalized)return null;
 return exerciseLibrary.find(entry=>normalize(entry.displayNameHe)===normalized||normalize(entry.displayNameEn)===normalized||entry.aliases.some(alias=>normalize(alias)===normalized))??null;
}
