import type { ArchiveSession, CanonicalExercise, CanonicalSegment, CanonicalWorkoutSession, Provenance, WorkoutSession } from '@form/contracts';

export const LB_TO_KG_EXACT = 0.45359237;

export function stableUuid(seed: string): string {
  let h1 = 2166136261, h2 = 424242;
  for (const ch of seed) {
    h1 = Math.imul(h1 ^ ch.charCodeAt(0), 16777619) >>> 0;
    h2 = Math.imul(h2 ^ ch.charCodeAt(0), 2654435761) >>> 0;
  }
  const hex = (n: number, len: number) => n.toString(16).padStart(len, '0').slice(0, len);
  return `${hex(h1, 8)}-${hex(h2 & 0xffff, 4)}-4${hex(h1 & 0xfff, 3)}-8${hex(h2 & 0xfff, 3)}-${hex(h1, 8)}${hex(h2 & 0xffff, 4)}`.slice(0, 36);
}

export function provenance(source: Provenance['source'], raw: string | null = null, sourceId: string | null = null, confidence: Provenance['confidence'] = 'explicit'): Provenance {
  return { source, raw, sourceId, confidence };
}

export function normalizeLoadKg(segment: Pick<CanonicalSegment,'loadValue'|'loadUnit'|'loadBasis'|'sidesPerformed'|'barMassKg'|'basisDisputed'>): number | null {
  if (segment.loadValue === null || segment.basisDisputed) return null;
  if (segment.loadBasis === 'unknown' || segment.loadBasis === 'unknown_cable_basis' || segment.loadBasis === 'bodyweight') return null;
  const base = segment.loadUnit === 'lb' ? segment.loadValue * LB_TO_KG_EXACT : segment.loadValue;
  const bilateral = segment.loadBasis === 'per_hand' || segment.loadBasis === 'per_side' || segment.loadBasis === 'barbell_plates_per_side';
  const factor = bilateral ? segment.sidesPerformed : 1;
  if (!factor) return null;
  return base * factor + (segment.barMassKg ?? 0);
}

export type SegmentQuantification = {
  knownLoadKg: number | null;
  fullVolumeKg: number | null;
  countedVolumeKg: number | null;
  countedRepEquivalent: number | null;
  estimatedVolumeKg: number | null;
  status: 'exact' | 'known-subtotal' | 'estimated' | 'ambiguous' | 'unavailable';
  incomplete: boolean;
  reasons: string[];
};

export function quantifySegment(segment: CanonicalSegment): SegmentQuantification {
  const reasons: string[] = [];
  const load = normalizeLoadKg(segment);
  if (load === null) reasons.push(segment.loadValue === null ? 'missing_load' : 'unknown_or_disputed_load_basis');
  if (segment.repStatus === 'unknown' || segment.fullReps === null) reasons.push('missing_or_unknown_repetitions');
  if (segment.repStatus === 'approximate') reasons.push('approximate_repetitions');
  if (segment.loadApproximate) reasons.push('approximate_load');
  if (segment.unquantifiedPartialReps) reasons.push('unquantified_partial_repetitions');
  if (segment.barMassUnknown) reasons.push('bar_mass_unknown');
  if (segment.loadBasis === 'barbell_plates_per_side' && segment.barMassKg === null && !segment.barMassUnknown) reasons.push('bar_mass_missing_invariant');
  const exactFacts = segment.repStatus === 'exact' && !segment.loadApproximate;
  const fullReps = exactFacts ? segment.fullReps : null;
  const countedReps = exactFacts && segment.fullReps !== null ? segment.fullReps + (segment.countedFractionalReps ?? 0) : null;
  const estimatedReps = (segment.repStatus === 'approximate' || segment.loadApproximate) && segment.fullReps !== null ? segment.fullReps + (segment.countedFractionalReps ?? 0) : null;
  const fullVolumeKg = load !== null && fullReps !== null ? load * fullReps : null;
  const countedVolumeKg = load !== null && countedReps !== null ? load * countedReps : null;
  const estimatedVolumeKg = load !== null && estimatedReps !== null ? load * estimatedReps : null;
  const incomplete = reasons.length > 0;
  const status = load === null && segment.fullReps === null ? 'unavailable'
    : segment.repStatus === 'approximate' || segment.loadApproximate ? 'estimated'
    : segment.basisDisputed || segment.loadBasis === 'unknown' || segment.loadBasis === 'unknown_cable_basis' ? 'ambiguous'
    : incomplete ? 'known-subtotal' : 'exact';
  return { knownLoadKg: load, fullVolumeKg, countedVolumeKg, countedRepEquivalent: countedReps, estimatedVolumeKg, status, incomplete, reasons };
}

export function canonicalWorkoutMetrics(session: CanonicalWorkoutSession) {
  let full = 0, counted = 0, estimatedVolume = 0, complete = true, segments = 0, sets = 0, missing = 0, estimated = 0, ambiguous = 0, hasKnownVolume = false;
  const reasons = new Map<string, number>();
  for (const exercise of session.exercises) for (const set of exercise.sets) {
    if (set.kind === 'warmup') continue;
    sets++;
    for (const segment of set.segments) {
      if (segment.role === 'warmup') continue;
      segments++;
      const q = quantifySegment(segment);
      full += q.fullVolumeKg ?? 0;
      counted += q.countedVolumeKg ?? 0;
      estimatedVolume += q.estimatedVolumeKg ?? 0;
      if (q.fullVolumeKg !== null || q.countedVolumeKg !== null) hasKnownVolume = true;
      if (q.incomplete) complete = false;
      if (q.knownLoadKg === null || segment.fullReps === null) missing++;
      if (q.status === 'estimated') estimated++;
      if (q.status === 'ambiguous') ambiguous++;
      for (const reason of q.reasons) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
  }
  return {
    fullVolumeKg: hasKnownVolume ? full : null, countedVolumeKg: hasKnownVolume ? counted : null, estimatedVolumeKg: estimatedVolume, workingSetGroups: sets, segments,
    complete, missingSegments: missing, estimatedSegments: estimated, ambiguousSegments: ambiguous,
    incompleteReasons: Object.fromEntries(reasons)
  };
}
function legacySegment(load: number | null, reps: number | null, raw: string, sourceId: string, repStatus: 'exact'|'approximate'|'unknown' = reps === null ? 'unknown' : 'exact', loadApproximate = false): CanonicalSegment {
  let fullReps: number | null = null;
  let countedFractionalReps: number | null = null;
  if (reps !== null) {
    fullReps = Math.floor(reps);
    countedFractionalReps = reps - fullReps > 0 ? reps - fullReps : null;
  }
  return canonicalSegmentSchemaSkeleton({
    id: stableUuid(`${sourceId}:legacy:${raw}:${load}:${reps}`),
    role: 'primary', loadValue: load, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
    fullReps, countedFractionalReps, rawReportedReps: reps === null ? null : String(reps), repStatus, loadApproximate,
    provenance: provenance('legacy-native', raw, sourceId)
  });
}

function canonicalSegmentSchemaSkeleton(v: Omit<CanonicalSegment,'barMassKg'|'barMassUnknown'|'basisDisputed'|'partialRepsCount'|'partialRepFraction'|'unquantifiedPartialReps'|'failure'|'rir'|'notes'>): CanonicalSegment {
  return { barMassKg: null, barMassUnknown: false, basisDisputed: false, partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir: null, notes: '', ...v };
}


/** Bounded pre-validation migration for the exact historical bar-mass invariant. JSON-like input is cloned;
 * only malformed plate-per-side segments with neither explicit bar mass nor explicit unknown uncertainty are repaired. */
export function repairCanonicalBarMassInvariantDeep<T>(value: T): T {
  if (Array.isArray(value)) return (value as unknown[]).map((item) => repairCanonicalBarMassInvariantDeep(item)) as unknown as T;
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const repaired: Record<string, unknown> = { ...source };
  if (repaired['loadBasis'] === 'barbell_plates_per_side' && repaired['barMassKg'] === null && repaired['barMassUnknown'] === false) repaired['barMassUnknown'] = true;
  for (const [key, item] of Object.entries(repaired)) repaired[key] = repairCanonicalBarMassInvariantDeep(item);
  return repaired as unknown as T;
}

export function repairCanonicalSegmentInvariants(segment: CanonicalSegment): CanonicalSegment {
  if (segment.loadBasis === 'barbell_plates_per_side' && segment.barMassKg === null && !segment.barMassUnknown) return { ...segment, barMassUnknown: true };
  return segment;
}

export function repairCanonicalWorkoutInvariants(session: CanonicalWorkoutSession): CanonicalWorkoutSession {
  return { ...session, exercises: session.exercises.map((exercise) => ({ ...exercise, sets: exercise.sets.map((set) => ({ ...set, segments: set.segments.map(repairCanonicalSegmentInvariants) })) })) };
}

export function canonicalFromLegacyWorkout(session: WorkoutSession, timezone = 'Asia/Jerusalem'): CanonicalWorkoutSession {
  const now = '1970-01-01T00:00:00Z';
  return {
    schemaVersion: 1, id: session.id, legacySourceId: session.id, localDate: session.localDate, timezone,
    title: session.title, phase: session.phase === 'pre-cut' ? 'pre-cut' : session.phase === 'cut' ? 'cut' : session.phase === 'maintenance' ? 'maintenance' : 'other',
    status: 'completed', revision: 0, startedAt: null, completedAt: null, createdAt: now, updatedAt: now,
    exercises: session.exercises.map((exercise, exerciseIndex) => ({
      id: stableUuid(`${session.id}:exercise:${exerciseIndex}:${exercise.name}`), ordinal: exerciseIndex + 1,
      displayNameHe: exercise.name, displayNameEn: null, aliases: [], movementPattern: null, muscleTags: [], variant: null,
      equipment: exercise.equipment, equipmentConfirmed: false,
      loadBasis: exercise.multiplier === 2 ? 'per_hand' : 'external_load', loadUnit: exercise.unit,
      sets: exercise.sets.map((set, setIndex) => ({
        id: stableUuid(`${session.id}:set:${exerciseIndex}:${setIndex}`), ordinal: setIndex + 1,
        kind: set.kind === 'warmup' ? 'warmup' : set.kind === 'drop' ? 'drop' : 'working', performedAt: null, groupFailure: set.failure ?? null, groupRir: set.rir ?? null, restAfterSeconds: null, status: 'complete',
        segments: set.segments.map((segment, segmentIndex) => {
          const base = legacySegment(segment.load, segment.reps, `${exercise.name} set ${setIndex + 1}`, session.id, segment.repStatus ?? (segment.reps === null ? 'unknown' : 'exact'), segment.loadApproximate ?? false);
          return {
            ...base,
            id: stableUuid(`${session.id}:segment:${exerciseIndex}:${setIndex}:${segmentIndex}`),
            role: set.kind === 'warmup' ? 'warmup' as const : segmentIndex === 0 ? 'primary' as const : set.kind === 'drop' ? 'drop' as const : 'primary' as const,
            loadUnit: exercise.unit, loadBasis: exercise.multiplier === 2 ? 'per_hand' as const : 'external_load' as const,
            sidesPerformed: exercise.multiplier, failure: null, rir: null
          };
        }),
        notes: set.note ?? '', provenance: provenance('legacy-native', null, session.id)
      })),
      provenance: provenance('legacy-native', null, session.id)
    })),
    notes: session.notes, provenance: provenance('legacy-native', null, session.id)
  };
}

export function canonicalFromArchiveSession(session: ArchiveSession, timezone = 'Asia/Jerusalem'): CanonicalWorkoutSession {
  const now = '1970-01-01T00:00:00Z';
  return {
    schemaVersion: 1, id: stableUuid(`archive-session:${session.id}`), legacySourceId: session.id, localDate: session.localDate, timezone,
    title: session.title, phase: session.phase, status: 'completed', revision: 0, startedAt: null, completedAt: null, createdAt: now, updatedAt: now,
    exercises: session.exercises.map((exercise, exerciseIndex) => ({
      id: stableUuid(`archive-exercise:${exercise.id}`), ordinal: exerciseIndex + 1,
      displayNameHe: exercise.nameHe, displayNameEn: exercise.nameEn, aliases: [], movementPattern: null, muscleTags: [], variant: exercise.configuration,
      equipment: exercise.equipment, equipmentConfirmed: Boolean(exercise.equipment && exercise.configuration), loadBasis: 'unknown', loadUnit: 'kg',
      sets: exercise.sets.map((set, setIndex) => ({
        id: stableUuid(`archive-set:${set.id}`), ordinal: setIndex + 1,
        kind: set.kind === 'drop' ? 'drop' : set.kind === 'warmup' ? 'warmup' : set.kind === 'superset' ? 'superset' : 'working', performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete',
        segments: set.segments.map((segment): CanonicalSegment => ({
          id: stableUuid(`archive-segment:${segment.id}`), role: segment.segment_role === 'primary' ? (set.kind === 'warmup' ? 'warmup' : 'primary') : segment.segment_role,
          loadValue: segment.weight_value, loadUnit: segment.weight_unit, loadBasis: segment.weight_basis,
          sidesPerformed: segment.two_side_multiplier, barMassKg: null, loadApproximate: false, barMassUnknown: segment.weight_basis === 'barbell_plates_per_side',
          basisDisputed: segment.independentCalculation.issues.includes('disputed_weight_basis'),
          fullReps: segment.reps === null ? null : Math.floor(segment.reps),
          countedFractionalReps: segment.reps === null || Number.isInteger(segment.reps) ? null : segment.reps - Math.floor(segment.reps),
          rawReportedReps: segment.reps === null ? null : String(segment.reps), repStatus: segment.reps === null ? 'unknown' : segment.approximate_reps ? 'approximate' : 'exact',
          partialRepsCount: segment.excluded_partial_reps_count === null ? null : Math.round(segment.excluded_partial_reps_count),
          partialRepFraction: null, unquantifiedPartialReps: segment.partial_reps_unknown,
          failure: segment.failure, rir: null, notes: segment.independentCalculation.issues.join('; '),
          provenance: provenance('history-archive', null, segment.id)
        })),
        notes: '', provenance: provenance('history-archive', null, set.id)
      })),
      provenance: provenance('history-archive', null, exercise.id)
    })),
    notes: '', provenance: provenance('history-archive', null, session.id)
  };
}


export function legacyFromCanonicalWorkout(session: CanonicalWorkoutSession): WorkoutSession | null {
  const exercises = session.exercises.map((exercise) => {
    const sets = exercise.sets.flatMap((set) => {
      if (!['warmup','working','drop'].includes(set.kind)) return [];
      return [{
        kind: set.kind as 'warmup'|'working'|'drop',
        segments: set.segments.slice(0, 10).map((segment) => ({
          load: segment.loadValue,
          reps: segment.fullReps === null ? null : segment.fullReps + (segment.countedFractionalReps ?? 0),
          ...(segment.repStatus === 'exact' ? {} : { repStatus: segment.repStatus }),
          ...(segment.loadApproximate ? { loadApproximate: true } : {})
        })),
        note: set.notes || undefined,
        failure: set.groupFailure ?? undefined,
        rir: set.groupRir ?? undefined
      }];
    });
    if (!sets.length) return null;
    const bilateral = exercise.sets.some((set) => set.segments.some((segment) => segment.sidesPerformed === 2 || ['per_hand','per_side'].includes(segment.loadBasis)));
    return {
      name: exercise.displayNameHe,
      equipment: exercise.equipment || 'ציוד לא ידוע',
      unit: exercise.loadUnit === 'lb' ? 'lb' as const : 'kg' as const,
      multiplier: bilateral ? 2 as const : 1 as const,
      sets
    };
  }).filter((exercise): exercise is NonNullable<typeof exercise> => exercise !== null);
  if (!exercises.length) return null;
  return {
    id: session.legacySourceId && /^[0-9a-f-]{36}$/i.test(session.legacySourceId) ? session.legacySourceId : session.id,
    localDate: session.localDate,
    title: session.title,
    phase: session.phase === 'pre-cut' || session.phase === 'cut' || session.phase === 'maintenance' ? session.phase : 'other',
    notes: session.notes,
    exercises
  };
}

export function canonicalIdentityKey(exercise: Pick<CanonicalExercise,'displayNameHe'|'displayNameEn'|'variant'|'equipment'|'loadBasis'|'loadUnit'>): string {
  return [exercise.displayNameHe, exercise.displayNameEn ?? '', exercise.variant ?? '', exercise.equipment, exercise.loadBasis, exercise.loadUnit].map((x) => x.trim().toLowerCase()).join('|');
}

/** Strict comparability for workout evidence: unresolved identity, equipment, configuration/variant, load basis or units are uncertainty, not sameness. */
export function canonicalComparableExercise(a: Pick<CanonicalExercise,'displayNameHe'|'displayNameEn'|'variant'|'equipment'|'equipmentConfirmed'|'loadBasis'|'loadUnit'>, b: Pick<CanonicalExercise,'displayNameHe'|'displayNameEn'|'variant'|'equipment'|'equipmentConfirmed'|'loadBasis'|'loadUnit'>): boolean {
  if (!a.equipmentConfirmed || !b.equipmentConfirmed) return false;
  if (!a.equipment.trim() || !b.equipment.trim()) return false;
  // Null/missing variant is unknown configuration, not proof that two exercises share one.
  if (!a.variant?.trim() || !b.variant?.trim()) return false;
  if (['unknown','unknown_cable_basis'].includes(a.loadBasis) || ['unknown','unknown_cable_basis'].includes(b.loadBasis)) return false;
  return canonicalIdentityKey(a) === canonicalIdentityKey(b);
}

/** Exact segment-level load semantics. Normalized-load equality alone is not evidence of comparable execution. */
export function canonicalComparableSegment(a: Pick<CanonicalSegment,'loadBasis'|'loadUnit'|'sidesPerformed'|'barMassKg'|'barMassUnknown'|'basisDisputed'>, b: Pick<CanonicalSegment,'loadBasis'|'loadUnit'|'sidesPerformed'|'barMassKg'|'barMassUnknown'|'basisDisputed'>): boolean {
  if (a.basisDisputed || b.basisDisputed || a.barMassUnknown || b.barMassUnknown) return false;
  if (['unknown','unknown_cable_basis','bodyweight'].includes(a.loadBasis) || ['unknown','unknown_cable_basis','bodyweight'].includes(b.loadBasis)) return false;
  if (a.loadBasis !== b.loadBasis || a.loadUnit !== b.loadUnit) return false;
  if (a.sidesPerformed === null || b.sidesPerformed === null || a.sidesPerformed !== b.sidesPerformed) return false;
  if (a.loadBasis === 'barbell_plates_per_side' && (a.barMassKg === null || b.barMassKg === null)) return false;
  return (a.barMassKg ?? 0) === (b.barMassKg ?? 0);
}

export function canonicalComparableExerciseSegment(
  exerciseA: Pick<CanonicalExercise,'displayNameHe'|'displayNameEn'|'variant'|'equipment'|'equipmentConfirmed'|'loadBasis'|'loadUnit'>,
  segmentA: Pick<CanonicalSegment,'loadBasis'|'loadUnit'|'sidesPerformed'|'barMassKg'|'barMassUnknown'|'basisDisputed'>,
  exerciseB: Pick<CanonicalExercise,'displayNameHe'|'displayNameEn'|'variant'|'equipment'|'equipmentConfirmed'|'loadBasis'|'loadUnit'>,
  segmentB: Pick<CanonicalSegment,'loadBasis'|'loadUnit'|'sidesPerformed'|'barMassKg'|'barMassUnknown'|'basisDisputed'>
): boolean {
  return canonicalComparableExercise(exerciseA, exerciseB) && canonicalComparableSegment(segmentA, segmentB);
}


export function selectComparableHistoricalExercise(activeExercise: CanonicalExercise, currentSessionId: string, sessions: CanonicalWorkoutSession[]): { date: string; exercise: CanonicalExercise } | null {
  const currentSession=sessions.find((row)=>row.id===currentSessionId);
  const reference = [...activeExercise.sets].sort((a, b) => b.ordinal - a.ordinal).flatMap((set) => set.segments).find((segment) => segment.role === 'primary' && segment.repStatus === 'exact' && !segment.loadApproximate);
  if (!reference) return null;
  return sessions
    .filter((row) => row.id !== currentSessionId && row.status === 'completed' && (!currentSession || row.localDate <= currentSession.localDate))
    .flatMap((row) => row.exercises.filter((exercise) => canonicalComparableExercise(activeExercise, exercise)).map((exercise) => {
      const sets = exercise.sets.filter((set) => set.status === 'complete' && set.kind !== 'warmup' && set.segments.some((segment) => segment.role === 'primary' && segment.repStatus === 'exact' && !segment.loadApproximate && segment.fullReps !== null && segment.loadValue !== null && canonicalComparableExerciseSegment(activeExercise, reference, exercise, segment)));
      return sets.length ? { date: row.localDate, exercise: { ...exercise, sets } } : null;
    }).filter((row): row is { date: string; exercise: CanonicalExercise } => row !== null))
    .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

export function canonicalSegmentSemanticsKey(segment: Pick<CanonicalSegment,'loadBasis'|'loadUnit'|'sidesPerformed'|'barMassKg'|'barMassUnknown'|'basisDisputed'>): string | null {
  if (!canonicalComparableSegment(segment, segment)) return null;
  return [segment.loadBasis, segment.loadUnit, segment.sidesPerformed, segment.barMassKg ?? 0].join('|');
}

export type LiveContext = {
  exerciseName?: string | undefined;
  loadValue?: number | null | undefined;
  loadUnit?: 'kg' | 'lb' | undefined;
  loadBasis?: CanonicalSegment['loadBasis'] | undefined;
  sidesPerformed?: 1 | 2 | null | undefined;
};
export type LiveParseResult =
  | { kind: 'finish' }
  | { kind: 'undo' }
  | { kind: 'query_session' }
  | { kind: 'select_exercise'; exerciseName: string; equipment: string | null }
  | { kind: 'correction'; reps: number; target: 'last'; targetSetOrdinal: number | null }
  | { kind: 'set'; loadValue: number | null; loadApproximate: boolean; loadUnit: 'kg' | 'lb'; unitExplicit: boolean; loadBasis: CanonicalSegment['loadBasis']; sidesPerformed: 1 | 2 | null; fullReps: number | null; repStatus: 'exact' | 'approximate' | 'unknown'; countedFractionalReps: number | null; partialRepsCount: number | null; partialRepFraction: number | null; failure: boolean; rir: number | null; targetSetOrdinal: number | null; inheritedLoad: boolean; raw: string }
  | { kind: 'drop'; segments: Array<{ loadValue: number | null; fullReps: number | null; unitExplicit: boolean; repStatus: 'exact' | 'approximate' | 'unknown' }>; loadApproximate: boolean; failure: boolean; rir: number | null; loadUnit: 'kg' | 'lb'; unitExplicit: boolean; loadBasis: CanonicalSegment['loadBasis']; sidesPerformed: 1 | 2 | null; targetSetOrdinal: number | null; inheritedLoad: boolean; raw: string }
  | { kind: 'unsupported'; reason: string };

const num = '(\\d+(?:[.,]\\d+)?)';
function n(value: string) { return Number(value.replace(',', '.')); }
function capture(match: RegExpMatchArray | null, index: number): string {
  const value = match?.[index];
  if (value === undefined) throw new Error('parser capture missing');
  return value;
}
const kgToken='(?:קילו(?:גרם)?|ק״ג|ק"ג|קג|kgs?)';
const lbToken='(?:lbs?|pounds?|פאונד)';
function unitMatches(text:string,token:string):RegExpMatchArray[]{return [...text.matchAll(new RegExp(`(?:^|(?<=[0-9\\s]))${token}(?=\\s|$)`,'gi'))];}
function explicitUnit(text:string):{unit:'kg'|'lb'|null;conflict:boolean}{
 const kg=unitMatches(text,kgToken).length>0,lb=unitMatches(text,lbToken).length>0;
 return {unit:kg?'kg':lb?'lb':null,conflict:kg&&lb};
}
function basisAndSides(text:string,inherited?:LiveContext):{basis:CanonicalSegment['loadBasis'];sides:1|2|null}{
 if(/כל\s*יד|בכל\s*יד|per\s*hand|each\s*hand/i.test(text))return{basis:'per_hand',sides:2};
 if(/כל\s*צד|בכל\s*צד|per\s*side|each\s*side/i.test(text))return{basis:'per_side',sides:2};
 return{basis:inherited?.loadBasis??'external_load',sides:inherited?.sidesPerformed??null};
}
function parseRir(text:string):number|null{const match=text.match(/(?:\bRIR\b|ריר|שמורות)\s*(\d+)/i);return match?Number(capture(match,1)):null;}
function consumeModifiers(input:string){
 let text=input;
 const target=text.match(/^(?:סט|set)\s*(\d+)\s*[:.-]?\s*/i);
 const targetSetOrdinal=target?Number(capture(target,1)):null;
 if(target)text=text.slice(target[0].length);
 const rir=parseRir(text);
 text=text.replace(/(?:\s|^)(?:\bRIR\b|ריר|שמורות)\s*\d+(?=\s|$)/gi,' ');
 const negatedFailure=/לא\s+(?:כשל|failure)/i.test(text);
 const failure=!negatedFailure&&/(?:הגעתי\s+לכשל|עד\s+כשל|כשל|failure)/i.test(text);
 text=text.replace(/לא\s+(?:כשל|failure)/gi,' ');
 text=text.replace(/(?:הגעתי\s+לכשל|עד\s+כשל|כשל|failure)/gi,' ');
 const approximate=/(?:בערך|משוער|בקירוב|כ-?\s*\d|approximately|approx\.?|about|~)/i.test(text);
 text=text.replace(/(?:בערך|משוער|בקירוב|כ-?(?=\s*\d)|approximately|approx\.?|about|~)/gi,' ');
 return {text:text.trim().replace(/\s+/g,' '),rir,failure,approximate,targetSetOrdinal};
}
function unitForReport(core:string,context:LiveContext):{unit:'kg'|'lb'|null;explicit:boolean;conflict:boolean}{
 const found=explicitUnit(core);
 if(found.conflict)return {unit:null,explicit:false,conflict:true};
 if(found.unit)return {unit:found.unit,explicit:true,conflict:false};
 if(context.loadValue!=null&&context.loadUnit)return {unit:context.loadUnit,explicit:false,conflict:false};
 return {unit:null,explicit:false,conflict:false};
}
function unsupported(reason:string):LiveParseResult{return{kind:'unsupported',reason};}
function repStatus(reps:number|null,approximate:boolean):'exact'|'approximate'|'unknown'{return reps===null?'unknown':approximate?'approximate':'exact';}
function shared(parsedCommon:{loadValue:number|null;loadApproximate:boolean;loadUnit:'kg'|'lb';unitExplicit:boolean;loadBasis:CanonicalSegment['loadBasis'];sidesPerformed:1|2|null;failure:boolean;rir:number|null;targetSetOrdinal:number|null;inheritedLoad:boolean}){
 return parsedCommon;
}
function parseSimpleSet(core:string,context:LiveContext,mods:ReturnType<typeof consumeModifiers>,raw:string):LiveParseResult|null{
 const weight=`${num}\\s*(?:${kgToken}|${lbToken})?`;
 const basis='(?:\\s+(?:ב?כל\\s+(?:יד|צד)|(?:per|each)\\s+(?:hand|side)))?';
 const reps='(\\d+|לא\\s+ידוע|unknown)(?:\\s*חזרות|\\s*reps?)?';
 const unknownMatch=core.match(new RegExp(`^${weight}${basis}(?:\\s+חזרות)?\\s+(?:לא\\s+ידוע|unknown)$`,'i'));
 if(unknownMatch){
  const loadValue=n(capture(unknownMatch,1));const units=unitForReport(core,context);
  if(units.conflict)return unsupported('conflicting_explicit_units');if(!units.unit)return unsupported('unit_required_or_context_missing');
  const inheritedLoad=!units.explicit&&context.loadValue!=null;if(inheritedLoad&&Math.abs((context.loadValue??0)-loadValue)>0.000001)return unsupported('numeric_load_without_unit_cannot_reinterpret_context');
  const {basis:contextBasis,sides}=basisAndSides(core,context);
  return {kind:'set',...shared({loadValue,loadApproximate:mods.approximate,loadUnit:units.unit,unitExplicit:units.explicit,loadBasis:contextBasis,sidesPerformed:sides,failure:mods.failure,rir:mods.rir,targetSetOrdinal:mods.targetSetOrdinal,inheritedLoad}),fullReps:null,repStatus:'unknown',countedFractionalReps:null,partialRepsCount:null,partialRepFraction:null,raw};
 }
 const re=new RegExp(`^${weight}${basis}(?:\\s*(?:×|x)\\s*|\\s+ל\\s*-?\\s*|\\s+for\\s+|\\s+)${reps}$`,'i');
 const match=core.match(re);
 if(!match)return null;
 const loadValue=n(capture(match,1));
 const repsRaw=capture(match,2);
 const fullReps=/^(?:לא\s*ידוע|unknown)$/i.test(repsRaw)?null:Number(repsRaw);
 const units=unitForReport(core,context);
 if(units.conflict)return unsupported('conflicting_explicit_units');
 if(!units.unit)return unsupported('unit_required_or_context_missing');
 const inheritedLoad=!units.explicit&&context.loadValue!=null;
 if(inheritedLoad&&Math.abs((context.loadValue??0)-loadValue)>0.000001)return unsupported('numeric_load_without_unit_cannot_reinterpret_context');
 const {basis:contextBasis,sides}=basisAndSides(core,context);
 return {kind:'set',...shared({loadValue,loadApproximate:mods.approximate,loadUnit:units.unit,unitExplicit:units.explicit,loadBasis:contextBasis,sidesPerformed:sides,failure:mods.failure,rir:mods.rir,targetSetOrdinal:mods.targetSetOrdinal,inheritedLoad}),fullReps,repStatus:repStatus(fullReps,mods.approximate),countedFractionalReps:null,partialRepsCount:null,partialRepFraction:null,raw};
}
function parsePartialSet(core:string,context:LiveContext,mods:ReturnType<typeof consumeModifiers>,raw:string):LiveParseResult|null{
 const re=new RegExp(`^${num}\\s*(?:${kgToken}|${lbToken})?(?:\\s+(?:ב?כל\\s+(?:יד|צד)))?\\s+(\\d+)\\s*מלאות\\s*ו?עוד\\s*(\\d+)\\s*חצאים$`,'i');
 const match=core.match(re);
 if(!match)return null;
 const units=unitForReport(core,context);
 if(units.conflict)return unsupported('conflicting_explicit_units');
 if(!units.unit)return unsupported('unit_required_or_context_missing');
 const inheritedLoad=!units.explicit&&context.loadValue!=null;
 const loadValue=n(capture(match,1));
 if(inheritedLoad&&Math.abs((context.loadValue??0)-loadValue)>0.000001)return unsupported('numeric_load_without_unit_cannot_reinterpret_context');
 const full=Number(capture(match,2)),count=Number(capture(match,3));
 const {basis,sides}=basisAndSides(core,context);
 return {kind:'set',...shared({loadValue,loadApproximate:mods.approximate,loadUnit:units.unit,unitExplicit:units.explicit,loadBasis:basis,sidesPerformed:sides,failure:mods.failure,rir:mods.rir,targetSetOrdinal:mods.targetSetOrdinal,inheritedLoad}),fullReps:full,repStatus:repStatus(full,mods.approximate),countedFractionalReps:count*0.5,partialRepsCount:count,partialRepFraction:0.5,raw};
}
function parseDrop(core:string,context:LiveContext,mods:ReturnType<typeof consumeModifiers>,raw:string):LiveParseResult|null{
 if(!/דרופ|drop/i.test(core))return null;
 const cleaned=core.replace(/דרופ|drop|ואז|and then|then/gi,' ');
 const pair=new RegExp(`${num}\\s*(${kgToken}|${lbToken})?\\s*(?:×|x|ל\\s*-?\\s*)\\s*(\\d+|לא\\s+ידוע|unknown)(?:\\s*חזרות|\\s*reps?)?`,'gi');
 const segments:Array<{loadValue:number;fullReps:number|null;unitExplicit:boolean;start:number;end:number}>=[];
 let match:RegExpExecArray|null;
 while((match=pair.exec(cleaned))!==null){
  const repsRaw=capture(match,3);
  segments.push({loadValue:n(capture(match,1)),fullReps:/^(?:לא\s*ידוע|unknown)$/i.test(repsRaw)?null:Number(repsRaw),unitExplicit:Boolean(match[2]),start:match.index,end:match.index+match[0].length});
 }
 if(segments.length<2)return unsupported('drop_requires_explicit_load_and_rep_pairs');
 let remainder='',cursor=0;
 for(const part of segments){remainder+=cleaned.slice(cursor,part.start);cursor=part.end;}
 remainder+=cleaned.slice(cursor);
 if(/\d/.test(remainder))return unsupported('unassigned_number_in_drop_report');
 const unverifiedText=remainder.replace(/ב?כל\s+(?:יד|צד)|(?:per|each)\s+(?:hand|side)|בסוף|at the end/gi,' ').replace(/[\s,;:.!?-]/g,'');
 if(unverifiedText)return unsupported('unrecognized_text_in_drop_report');
 const explicitUnits=segments.filter(s=>s.unitExplicit).map(s=>explicitUnit(cleaned.slice(s.start,s.end)).unit);
 if(new Set(explicitUnits).size>1)return unsupported('mixed_units_in_drop_require_manual_confirmation');
 const reportUnit=explicitUnit(core).unit??(context.loadValue!=null?context.loadUnit??null:null);
 if(explicitUnit(core).conflict)return unsupported('conflicting_explicit_units');
 if(!reportUnit)return unsupported('unit_required_or_context_missing');
 for(let index=1;index<segments.length;index+=1){
  const previous=segments[index-1],current=segments[index];
  if(!previous||!current)continue;
  if(current.loadValue>previous.loadValue)return unsupported('ascending_drop_load_requires_explanation');
 }
 const inheritedLoad=!explicitUnit(core).unit&&context.loadValue!=null;
 const {basis,sides}=basisAndSides(core,context);
 return {kind:'drop',segments:segments.map(({loadValue,fullReps,unitExplicit})=>({loadValue,fullReps,unitExplicit,repStatus:repStatus(fullReps,mods.approximate)})),loadApproximate:mods.approximate,failure:mods.failure,rir:mods.rir,loadUnit:reportUnit,unitExplicit:Boolean(explicitUnit(core).unit),loadBasis:basis,sidesPerformed:sides,targetSetOrdinal:mods.targetSetOrdinal,inheritedLoad,raw};
}
export function parseLiveInput(input:string,context:LiveContext={}):LiveParseResult{
 const raw=input;
 const original=input.trim().replace(/\s+/g,' ');
 if(!original)return unsupported('empty');
 if(/^(?:סיימתי|סיים|finish|done)$/i.test(original))return{kind:'finish'};
 if(/בטל|undo/i.test(original)&&/אחרון|last|סט/i.test(original))return{kind:'undo'};
 if(/כמה נפח|session volume|מה הנפח/i.test(original))return{kind:'query_session'};
 const exerciseSelect=original.match(/^(?:תרגיל|עובדים על|עובד על|exercise)\s*:?\s*([^,;]+?)(?:\s+(?:(?:עם|on|with)\s+|ב)([^,;]+))?$/i);
 if(exerciseSelect&&!/חזרות|קילו|kg|lbs?/i.test(original))return{kind:'select_exercise',exerciseName:capture(exerciseSelect,1).trim(),equipment:exerciseSelect[2]?.trim()??null};
 const correction=original.match(/(?:(?:תיקון|correct)?\s*(?:סט|set)\s*(\d+)\s*)?(?:היה|was)\s*(\d+)\s*(?:לא|not)\s*(\d+)/i);
 if(correction)return{kind:'correction',reps:Number(capture(correction,2)),target:'last',targetSetOrdinal:correction[1]?Number(correction[1]):null};
 const mods=consumeModifiers(original);
 if(mods.rir!==null&&(mods.rir>10||mods.rir<0))return unsupported('rir_out_of_range_requires_clarification');
 if(mods.rir!==null&&mods.rir>0&&mods.failure)return unsupported('contradictory_rir_and_failure');
 const core=mods.text;
 const more=core.match(/^(?:עוד|another)\s*(\d+)(?:\s*חזרות|\s*reps?)?$/i);
 if(more){
  if(context.loadValue==null||!context.loadUnit)return unsupported('contextual_more_requires_confirmed_load');
  return{kind:'set',loadValue:context.loadValue,loadApproximate:mods.approximate,loadUnit:context.loadUnit,unitExplicit:false,loadBasis:context.loadBasis??'external_load',sidesPerformed:context.sidesPerformed??null,fullReps:Number(capture(more,1)),repStatus:repStatus(Number(capture(more,1)),mods.approximate),countedFractionalReps:null,partialRepsCount:null,partialRepFraction:null,failure:mods.failure,rir:mods.rir,targetSetOrdinal:mods.targetSetOrdinal,inheritedLoad:true,raw};
 }
 const drop=parseDrop(core,context,mods,raw);if(drop)return drop;
 const partial=parsePartialSet(core,context,mods,raw);if(partial)return partial;
 const simple=parseSimpleSet(core,context,mods,raw);if(simple)return simple;
 return unsupported('could_not_parse_typed_set_report');
}

export type CanonicalRecordedPR={key:string;exerciseName:string;equipment:string;loadKg:number;reps:number;date:string;sessionId:string;setOrdinal:number};
export function canonicalRecordedPRs(sessions:CanonicalWorkoutSession[]):CanonicalRecordedPR[]{
 const records=new Map<string,CanonicalRecordedPR>();
 for(const session of sessions){
  if(session.status!=='completed')continue;
  for(const exercise of session.exercises){
   if(!canonicalComparableExercise(exercise,exercise))continue;
   for(const set of exercise.sets){
    if(set.kind!=='working'||set.status!=='complete')continue;
    for(const segment of set.segments){
     if(segment.role!=='primary')continue;
     if(!canonicalComparableExerciseSegment(exercise,segment,exercise,segment))continue;
     if(segment.repStatus!=='exact'||segment.loadApproximate||segment.fullReps===null||segment.fullReps<=0)continue;
     const normalized=normalizeLoadKg(segment);
     if(normalized===null||normalized<=0)continue;
     const key=`${canonicalIdentityKey(exercise)}|${canonicalSegmentSemanticsKey(segment)}`;
     const candidate={key,exerciseName:exercise.displayNameHe,equipment:exercise.equipment,loadKg:normalized,reps:segment.fullReps,date:session.localDate,sessionId:session.id,setOrdinal:set.ordinal};
     const prior=records.get(key);
     if(!prior||candidate.loadKg>prior.loadKg||(candidate.loadKg===prior.loadKg&&candidate.reps>prior.reps))records.set(key,candidate);
    }
   }
  }
 }
 return [...records.values()].sort((a,b)=>a.exerciseName.localeCompare(b.exerciseName,'he-IL'));
}
