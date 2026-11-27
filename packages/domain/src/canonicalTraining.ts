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
  if (segment.unquantifiedPartialReps) reasons.push('unquantified_partial_repetitions');
  if (segment.barMassUnknown) reasons.push('bar_mass_unknown');
  const fullReps = segment.repStatus === 'exact' ? segment.fullReps : null;
  const countedReps = segment.repStatus === 'exact' && segment.fullReps !== null ? segment.fullReps + (segment.countedFractionalReps ?? 0) : null;
  const estimatedReps = segment.repStatus === 'approximate' && segment.fullReps !== null ? segment.fullReps + (segment.countedFractionalReps ?? 0) : null;
  const fullVolumeKg = load !== null && fullReps !== null ? load * fullReps : null;
  const countedVolumeKg = load !== null && countedReps !== null ? load * countedReps : null;
  const estimatedVolumeKg = load !== null && estimatedReps !== null ? load * estimatedReps : null;
  const incomplete = reasons.length > 0;
  const status = load === null && segment.fullReps === null ? 'unavailable'
    : segment.repStatus === 'approximate' ? 'estimated'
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
      if (segment.repStatus === 'approximate') estimated++;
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
function legacySegment(load: number | null, reps: number | null, raw: string, sourceId: string): CanonicalSegment {
  let fullReps: number | null = null;
  let countedFractionalReps: number | null = null;
  if (reps !== null) {
    fullReps = Math.floor(reps);
    countedFractionalReps = reps - fullReps > 0 ? reps - fullReps : null;
  }
  return canonicalSegmentSchemaSkeleton({
    id: stableUuid(`${sourceId}:legacy:${raw}:${load}:${reps}`),
    role: 'primary', loadValue: load, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
    fullReps, countedFractionalReps, rawReportedReps: reps === null ? null : String(reps), repStatus: reps === null ? 'unknown' : 'exact',
    provenance: provenance('legacy-native', raw, sourceId)
  });
}

function canonicalSegmentSchemaSkeleton(v: Omit<CanonicalSegment,'barMassKg'|'barMassUnknown'|'basisDisputed'|'partialRepsCount'|'partialRepFraction'|'unquantifiedPartialReps'|'failure'|'rir'|'notes'>): CanonicalSegment {
  return { barMassKg: null, barMassUnknown: false, basisDisputed: false, partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir: null, notes: '', ...v };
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
          const base = legacySegment(segment.load, segment.reps, `${exercise.name} set ${setIndex + 1}`, session.id);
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
          sidesPerformed: segment.two_side_multiplier, barMassKg: null, barMassUnknown: false,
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

export function canonicalIdentityKey(exercise: Pick<CanonicalExercise,'displayNameHe'|'displayNameEn'|'variant'|'equipment'|'loadBasis'|'loadUnit'>): string {
  return [exercise.displayNameHe, exercise.displayNameEn ?? '', exercise.variant ?? '', exercise.equipment, exercise.loadBasis, exercise.loadUnit].map((x) => x.trim().toLowerCase()).join('|');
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
  | { kind: 'correction'; reps: number; target: 'last' }
  | { kind: 'set'; loadValue: number | null; loadUnit: 'kg' | 'lb'; loadBasis: CanonicalSegment['loadBasis']; sidesPerformed: 1 | 2 | null; fullReps: number; countedFractionalReps: number | null; partialRepsCount: number | null; partialRepFraction: number | null; failure: boolean; rir: number | null; inheritedLoad: boolean; raw: string }
  | { kind: 'drop'; segments: Array<{ loadValue: number | null; fullReps: number | null }>; failure: boolean; rir: number | null; loadUnit: 'kg' | 'lb'; loadBasis: CanonicalSegment['loadBasis']; sidesPerformed: 1 | 2 | null; inheritedLoad: boolean; raw: string }
  | { kind: 'unsupported'; reason: string };

const num = '(\\d+(?:[.,]\\d+)?)';
function n(value: string) { return Number(value.replace(',', '.')); }
function capture(match: RegExpMatchArray | null, index: number): string {
  const value = match?.[index];
  if (value === undefined) throw new Error('parser capture missing');
  return value;
}
function parseUnit(text: string, fallback: 'kg' | 'lb' = 'kg'): 'kg' | 'lb' {
  return /\b(lb|lbs|pound|פאונד)\b/i.test(text) ? 'lb' : fallback;
}
function basisAndSides(text: string, inherited?: LiveContext): { basis: CanonicalSegment['loadBasis']; sides: 1 | 2 | null } {
  if (/כל\s*יד|בכל\s*יד|per\s*hand|each\s*hand/i.test(text)) return { basis: 'per_hand', sides: 2 };
  if (/כל\s*צד|בכל\s*צד|per\s*side|each\s*side/i.test(text)) return { basis: 'per_side', sides: 2 };
  return { basis: inherited?.loadBasis ?? 'external_load', sides: inherited?.sidesPerformed ?? null };
}

function parseRir(text: string): number | null {
  const match = text.match(/(?:\bRIR\b|ריר|שמורות)\s*(\d+)/i);
  return match ? Math.max(0, Math.min(10, Number(capture(match,1)))) : null;
}

export function parseLiveInput(input: string, context: LiveContext = {}): LiveParseResult {
  const raw = input;
  const text = input.trim().replace(/\s+/g, ' ');
  if (!text) return { kind: 'unsupported', reason: 'empty' };
  if (/^סיימתי|סיים|finish|done\b/i.test(text)) return { kind: 'finish' };
  if (/בטל|undo/i.test(text) && /אחרון|last|סט/i.test(text)) return { kind: 'undo' };
  if (/כמה נפח|session volume|מה הנפח/i.test(text)) return { kind: 'query_session' };
  const exerciseSelect = text.match(/^(?:תרגיל|עובדים על|עובד על|exercise)\s*:?\s*([^,;]+?)(?:\s+(?:(?:עם|on|with)\s+|ב)([^,;]+))?$/i);
  if (exerciseSelect && !/חזרות|קילו|kg|lbs?/i.test(text)) return { kind: 'select_exercise', exerciseName: capture(exerciseSelect,1).trim(), equipment: exerciseSelect[2]?.trim() ?? null };
  const correction = text.match(/(?:היה|was)\s*(\d+)\s*(?:לא|not)\s*(\d+)/i);
  if (correction) return { kind: 'correction', reps: Number(capture(correction,1)), target: 'last' };
  const partial = text.match(/(\d+)\s*מלאות\s*ו?עוד\s*(\d+)\s*חצאים/) ?? text.match(/(\d+)\s*full\s*(?:and|plus)\s*(\d+)\s*half/i);
  const { basis, sides } = basisAndSides(text, context);
  const loadMatches = [...text.matchAll(new RegExp(num + '\\s*(?:קילו|ק״ג|קג|kg|lbs?|פאונד)?', 'gi'))].map((m) => n(capture(m,1)));
  const cross = text.match(new RegExp(num + '\\s*[×x]\\s*' + num, 'i'));
  const inheritedLoad = !cross && !/קילו|ק״ג|קג|\bkg\b|lbs?|פאונד/i.test(text) && context.loadValue != null;
  const loadUnit = parseUnit(text, context.loadUnit ?? 'kg');
  const loadBasis = inheritedLoad ? (context.loadBasis ?? basis) : basis;
  const sidesPerformed = inheritedLoad ? (context.sidesPerformed ?? sides) : sides;
  const rir = parseRir(text);
  if (partial) {
    const full = Number(capture(partial,1)), count = Number(capture(partial,2));
    return { kind: 'set', loadValue: inheritedLoad ? context.loadValue ?? null : loadMatches.at(0) ?? null, loadUnit, loadBasis, sidesPerformed, fullReps: full, countedFractionalReps: count * 0.5, partialRepsCount: count, partialRepFraction: 0.5, failure: /כשל|failure/i.test(text), rir, inheritedLoad, raw };
  }
  if (/דרופ|drop/i.test(text)) {
    const pairs = [...text.matchAll(new RegExp(num + '\\s*(?:ל-?|×|x)\\s*' + num, 'g'))].map((m) => ({ loadValue: n(capture(m,1)), fullReps: n(capture(m,2)) }));
    if (pairs.length >= 2) return { kind: 'drop', segments: pairs, failure: /כשל|failure/i.test(text), rir, loadUnit, loadBasis, sidesPerformed, inheritedLoad, raw };
    const generic = [...text.matchAll(new RegExp(num, 'g'))].map((m) => n(capture(m,1)));
    if (/עד כשל|to failure/i.test(text) && generic.length >= 2) return { kind: 'drop', segments: [{ loadValue: generic.at(0) ?? null, fullReps: null }, { loadValue: generic.at(1) ?? null, fullReps: null }], failure: true, rir, loadUnit, loadBasis, sidesPerformed, inheritedLoad, raw };
    return { kind: 'unsupported', reason: 'drop_requires_explicit_loads_and_reps' };
  }
  if (cross) {
    return { kind: 'set', loadValue: n(capture(cross,1)), loadUnit, loadBasis, sidesPerformed, fullReps: n(capture(cross,2)), countedFractionalReps: null, partialRepsCount: null, partialRepFraction: null, failure: /כשל|failure/i.test(text), rir, inheritedLoad: false, raw };
  }
  const more = text.match(/^(?:עוד|another)\s*(\d+)(?:\s*חזרות|\s*reps?)?$/i);
  if (more && context.loadValue != null) {
    return { kind: 'set', loadValue: context.loadValue, loadUnit: context.loadUnit ?? 'kg', loadBasis: context.loadBasis ?? 'external_load', sidesPerformed: context.sidesPerformed ?? null, fullReps: Number(more[1]), countedFractionalReps: null, partialRepsCount: null, partialRepFraction: null, failure: /כשל|failure/i.test(text), rir, inheritedLoad: true, raw };
  }
  const weighted = text.match(new RegExp(num + '\\s*(?:קילו|ק״ג|קג|kg|lbs?|פאונד)?(?:\\s*ב?כל\\s*(?:יד|צד))?\\s*(?:×|x|ל-?)?\\s*(\\d+)\\s*(?:חזרות|reps?)?', 'i'));
  if (weighted) {
    return { kind: 'set', loadValue: n(capture(weighted,1)), loadUnit, loadBasis, sidesPerformed, fullReps: Number(capture(weighted,2)), countedFractionalReps: null, partialRepsCount: null, partialRepFraction: null, failure: /כשל|failure/i.test(text), rir, inheritedLoad, raw };
  }
  return { kind: 'unsupported', reason: 'could_not_parse_set_report' };
}
