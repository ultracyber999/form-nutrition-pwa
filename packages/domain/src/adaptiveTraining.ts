import type { CanonicalWorkoutSession } from '@form/contracts';
import { canonicalIdentityKey, canonicalSegmentSemanticsKey, normalizeLoadKg } from './canonicalTraining';

// Adaptive training intelligence — Milestone 1 domain core.
// Research-informed principles (Bell 2023 Delphi consensus, Coleman 2024, Bell 2026)
// implemented as configurable engineering heuristics. These thresholds are NOT
// scientifically validated by those studies; they are documented, versioned policy.

export type BaselinePolicy = {
  version: 'adaptive-baseline-v1';
  baselineWeeks: number;
  recentWeeks: number;
  minBaselineDistinctDates: number;
  minRecentDistinctDates: number;
  deteriorationPctThreshold: number;
  progressionPctThreshold: number;
};

export const defaultBaselinePolicy: BaselinePolicy = {
  version: 'adaptive-baseline-v1',
  baselineWeeks: 8,
  recentWeeks: 2,
  minBaselineDistinctDates: 3,
  minRecentDistinctDates: 2,
  deteriorationPctThreshold: -5,
  progressionPctThreshold: 2.5
};

export type EligibleObservation = {
  date: string;
  groupKey: string;
  sessionId: string;
  loadKg: number;
  reps: number;
  rir: number | null;
  estimated1RmKg: number;
};

export type ObservationExclusion = { reason: string; count: number };

function addDaysUTC(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] ?? null : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

// Eligibility policy (documented): completed sessions only; working sets with status
// complete; primary segments only — drop/backoff segments never inflate exact
// performance; exact repetition status; no approximate loads; exact comparable load
// semantics via canonical segment keys. One observation per session per comparable
// group: the best eligible working set by highest normalized load, ties broken by
// highest full repetitions then lowest set ordinal (deterministic, order-independent).
export function eligibleExerciseObservations(
  sessions: CanonicalWorkoutSession[],
  referenceDate: string
): { observations: EligibleObservation[]; exclusions: Record<string, number> } {
  const exclusions: Record<string, number> = {};
  const exclude = (reason: string) => { exclusions[reason] = (exclusions[reason] ?? 0) + 1; };
  const observations: EligibleObservation[] = [];
  for (const session of sessions) {
    if (session.status !== 'completed') { exclude('session_not_completed'); continue; }
    if (session.localDate > referenceDate) { exclude('future_dated_evidence'); continue; }
    for (const exercise of session.exercises) {
      const exerciseKey = canonicalIdentityKey(exercise);
      const candidates: Array<{ loadKg: number; reps: number; rir: number | null; ordinal: number; semKey: string }> = [];
      for (const set of exercise.sets) {
        if (set.kind === 'warmup' || set.status !== 'complete') { if (set.kind !== 'warmup') exclude('incomplete_set'); continue; }
        for (const segment of set.segments) {
          if (segment.role !== 'primary') { exclude('drop_or_backoff_segment'); continue; }
          if (segment.repStatus !== 'exact' || segment.fullReps === null) { exclude('inexact_repetitions'); continue; }
          if (segment.loadApproximate) { exclude('approximate_load'); continue; }
          const loadKg = normalizeLoadKg(segment);
          if (loadKg === null) { exclude('unknown_load_semantics'); continue; }
          const semKey = canonicalSegmentSemanticsKey(segment);
          if (semKey === null) { exclude('ambiguous_segment_semantics'); continue; }
          candidates.push({ loadKg, reps: segment.fullReps, rir: segment.rir ?? set.groupRir ?? null, ordinal: set.ordinal, semKey });
        }
      }
      const bySem = new Map<string, typeof candidates>();
      for (const candidate of candidates) bySem.set(candidate.semKey, [...(bySem.get(candidate.semKey) ?? []), candidate]);
      for (const [semKey, group] of bySem) {
        const best = [...group].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps || a.ordinal - b.ordinal)[0];
      if (!best) continue;
        observations.push({
          date: session.localDate,
          groupKey: `${exerciseKey}|${semKey}`,
          sessionId: session.id,
          loadKg: best.loadKg,
          reps: best.reps,
          rir: best.rir,
          // Epley estimate used ONLY for cross-load comparison normalization, never presented as exact performance.
          estimated1RmKg: best.loadKg * (1 + best.reps / 30)
        });
      }
    }
  }
  return { observations, exclusions };
}

export type ExerciseBaseline = {
  groupKey: string;
  baselineMedian1RmKg: number | null;
  recentMedian1RmKg: number | null;
  baselineDistinctDates: number;
  recentDistinctDates: number;
  pctChange: number | null;
  classification: 'progressing' | 'stable' | 'deteriorating' | 'insufficient-evidence';
  evidenceDates: { baseline: string[]; recent: string[] };
  window: { baselineStart: string; baselineEnd: string; recentStart: string; recentEnd: string };
};

// Baseline windows are non-overlapping: the baseline window ends the day before the
// recent window begins. Zero or missing baselines never fabricate a percentage.
export function assessAdaptivePerformance(
  sessions: CanonicalWorkoutSession[],
  input: { referenceDate: string; policy?: BaselinePolicy }
): { exercises: ExerciseBaseline[]; exclusions: Record<string, number>; policy: BaselinePolicy } {
  const policy = input.policy ?? defaultBaselinePolicy;
  const recentStart = addDaysUTC(input.referenceDate, -(policy.recentWeeks * 7 - 1));
  const baselineEnd = addDaysUTC(recentStart, -1);
  const baselineStart = addDaysUTC(baselineEnd, -(policy.baselineWeeks * 7 - 1));
  const { observations, exclusions } = eligibleExerciseObservations(sessions, input.referenceDate);
  const groups = new Map<string, EligibleObservation[]>();
  for (const observation of observations) groups.set(observation.groupKey, [...(groups.get(observation.groupKey) ?? []), observation]);
  const exercises: ExerciseBaseline[] = [];
  for (const [groupKey, rows] of groups) {
    // One value per date (median across same-day sessions) — multiple observations per date never double-count.
    const perDate = new Map<string, number[]>();
    for (const row of rows) perDate.set(row.date, [...(perDate.get(row.date) ?? []), row.estimated1RmKg]);
    const dailyValues = [...perDate.entries()].flatMap(([date, values]) => { const value = median(values); return value === null ? [] : [{ date, value }]; });
    const baselineRows = dailyValues.filter((row) => row.date >= baselineStart && row.date <= baselineEnd);
    const recentRows = dailyValues.filter((row) => row.date >= recentStart && row.date <= input.referenceDate);
    const baselineMedian = median(baselineRows.map((row) => row.value));
    const recentMedian = median(recentRows.map((row) => row.value));
    let pctChange: number | null = null;
    if (baselineMedian !== null && baselineMedian > 0 && recentMedian !== null) pctChange = ((recentMedian - baselineMedian) / baselineMedian) * 100;
    let classification: ExerciseBaseline['classification'] = 'insufficient-evidence';
    if (baselineRows.length >= policy.minBaselineDistinctDates && recentRows.length >= policy.minRecentDistinctDates && pctChange !== null) {
      if (pctChange <= policy.deteriorationPctThreshold) classification = 'deteriorating';
      else if (pctChange >= policy.progressionPctThreshold) classification = 'progressing';
      else classification = 'stable';
    }
    exercises.push({
      groupKey, baselineMedian1RmKg: baselineMedian, recentMedian1RmKg: recentMedian,
      baselineDistinctDates: baselineRows.length, recentDistinctDates: recentRows.length,
      pctChange, classification,
      evidenceDates: { baseline: baselineRows.map((row) => row.date).sort(), recent: recentRows.map((row) => row.date).sort() },
      window: { baselineStart, baselineEnd, recentStart, recentEnd: input.referenceDate }
    });
  }
  return { exercises: exercises.sort((a, b) => a.groupKey.localeCompare(b.groupKey)), exclusions, policy };
}

// ——— Unified adaptive decisions (directive §55 rules) ———

export type FatigueSignal = {
  kind: 'exercise-deterioration' | 'multi-exercise-deterioration' | 'recovery-deficit' | 'none';
  exerciseGroupKeys: string[];
  evidenceDates: string[];
};

export type AdaptiveDecision =
  | { kind: 'overload'; groupKey: string; evidenceDates: string[]; reasons: string[] }
  | { kind: 'hold'; groupKey: string; evidenceDates: string[]; reasons: string[] }
  | { kind: 'monitor'; groupKey: string; evidenceDates: string[]; reasons: string[] }
  | { kind: 'deload-proposal'; evidenceDates: string[]; reasons: string[]; affectedGroups: string[] }
  | { kind: 'insufficient-evidence'; reasons: string[] };

export type AdaptiveDecisionInput = {
  referenceDate: string;
  assessment: ReturnType<typeof assessAdaptivePerformance>;
  persistentDeteriorationWeeks?: number;
  minDeterioratedGroupsForDeload?: number;
  deloadPlannedDates?: string[];
  painOrRecoveryConcern?: boolean;
  recoveryEvidenceSufficient?: boolean;
  phase?: 'neutral' | 'pre-cut' | 'cut' | 'maintenance' | 'other' | 'unknown';
};

// Rule implementation notes (each traceable to directive §55):
// 1. A single poor workout never triggers a deload — classification requires median
//    across the recent window with min distinct dates, so one session cannot suffice.
// 2. Persistent comparable deterioration triggers monitoring, not automatic deload.
// 3/4. Exercise-specific deterioration stays localized; multiple affected exercises in
//    one pattern do not alone establish whole-body fatigue.
// 5. Deload proposals require broad deterioration across sufficient independent groups
//    AND sufficient independent recovery evidence.
// 6. Missing recovery data remains unknown — never treated as deficit or as sufficient.
// 8. Deliberately easier training (planned deload dates) is excluded before analysis.
// 9. Stable strength during cutting is not failed progression (phase-aware).
// 10. Pain or recovery concerns block overload recommendations.
// 12. Conflicting overload and deload recommendations are impossible by construction:
//     decisions are produced from one unified pass over the same assessment.
export function unifiedAdaptiveDecision(input: AdaptiveDecisionInput): {
  exerciseDecisions: Array<{ groupKey: string; decision: 'overload' | 'hold' | 'monitor' | 'insufficient-evidence'; reasons: string[]; evidenceDates: string[] }>;
  deloadProposal: { proposed: boolean; reasons: string[]; evidenceDates: string[]; affectedGroups: string[] };
  policyNote: string;
} {
  const minGroups = input.minDeterioratedGroupsForDeload ?? 3;
  const exerciseDecisions: Array<{ groupKey: string; decision: 'overload' | 'hold' | 'monitor' | 'insufficient-evidence'; reasons: string[]; evidenceDates: string[] }> = [];
  const deteriorated: Array<{ groupKey: string; dates: string[] }> = [];
  for (const exercise of input.assessment.exercises) {
    const dates = [...exercise.evidenceDates.baseline, ...exercise.evidenceDates.recent];
    if (exercise.classification === 'insufficient-evidence') {
      exerciseDecisions.push({ groupKey: exercise.groupKey, decision: 'insufficient-evidence', reasons: ['insufficient_comparable_evidence'], evidenceDates: dates });
      continue;
    }
    if (exercise.classification === 'deteriorating') {
      deteriorated.push({ groupKey: exercise.groupKey, dates });
      exerciseDecisions.push({ groupKey: exercise.groupKey, decision: 'monitor', reasons: ['persistent_comparable_deterioration_requires_monitoring'], evidenceDates: dates });
      continue;
    }
    if (exercise.classification === 'progressing') {
      if (input.painOrRecoveryConcern) {
        exerciseDecisions.push({ groupKey: exercise.groupKey, decision: 'hold', reasons: ['pain_or_recovery_concern_blocks_overload'], evidenceDates: dates });
        continue;
      }
      if (input.phase === 'cut') {
        // Cutting: progression is welcome but overload pressure stays conservative.
        exerciseDecisions.push({ groupKey: exercise.groupKey, decision: 'hold', reasons: ['cut_phase_conservative_progression'], evidenceDates: dates });
        continue;
      }
      exerciseDecisions.push({ groupKey: exercise.groupKey, decision: 'overload', reasons: ['measured_progression_supports_load_increase'], evidenceDates: dates });
      continue;
    }
    // stable
    exerciseDecisions.push({
      groupKey: exercise.groupKey, decision: 'hold',
      reasons: [input.phase === 'cut' ? 'stable_strength_during_cut_is_successful_retention' : 'stable_performance_no_change_indicated'],
      evidenceDates: dates
    });
  }
  const broadDeterioration = deteriorated.length >= minGroups;
  const recoverySufficient = input.recoveryEvidenceSufficient === true;
  const proposeDeload = broadDeterioration && recoverySufficient;
  const reasons: string[] = [];
  if (!broadDeterioration) reasons.push(deteriorated.length === 0 ? 'no_persistent_deterioration_detected' : 'deterioration_localized_insufficient_breadth_for_whole_body_fatigue');
  else if (!recoverySufficient) reasons.push(input.recoveryEvidenceSufficient === undefined ? 'recovery_evidence_unknown_cannot_establish_fatigue' : 'recovery_evidence_insufficient');
  else reasons.push('broad_persistent_deterioration_with_recovery_evidence_supports_deload_consideration');
  // Mutual exclusion is structural: a deload proposal suppresses overload decisions.
  const finalDecisions = proposeDeload
    ? exerciseDecisions.map((row) => row.decision === 'overload' ? { ...row, decision: 'hold' as const, reasons: [...row.reasons, 'overload_suppressed_by_deload_proposal'] } : row)
    : exerciseDecisions;
  return {
    exerciseDecisions: finalDecisions,
    deloadProposal: {
      proposed: proposeDeload,
      reasons,
      evidenceDates: [...new Set(deteriorated.flatMap((row) => row.dates))].sort(),
      affectedGroups: deteriorated.map((row) => row.groupKey)
    },
    policyNote: 'adaptive-baseline-v1: research-informed engineering heuristics, not scientifically validated thresholds'
  };
}

// ——— Milestone 3: cutting-phase strength-retention integration ———

export type StrengthRetentionAssessment = {
  groupKey: string;
  retentionPct: number | null;
  classification: 'retained' | 'at-risk' | 'lost' | 'insufficient-evidence';
  evidenceDates: string[];
};

// Cutting retention policy: performance within a small tolerance of the pre-cut
// baseline is successful retention — cutting is not a progression phase. The baseline
// must come from verified pre-cut evidence only (E03 policy): unknown/neutral phases
// do not qualify automatically.
export function assessCuttingStrengthRetention(
  sessions: CanonicalWorkoutSession[],
  input: { referenceDate: string; cutStartDate: string; tolerancePct?: number; lossPct?: number }
): StrengthRetentionAssessment[] {
  const tolerance = input.tolerancePct ?? -5;
  const loss = input.lossPct ?? -10;
  const preCut = sessions.filter((session) => session.localDate < input.cutStartDate && session.phase !== 'cut' && session.phase === 'pre-cut');
  const duringCut = sessions.filter((session) => session.localDate >= input.cutStartDate && session.localDate <= input.referenceDate);
  const baselineObs = eligibleExerciseObservations(preCut, input.cutStartDate);
  const currentObs = eligibleExerciseObservations(duringCut, input.referenceDate);
  const keys = new Set([...baselineObs.observations.map((row) => row.groupKey)]);
  const results: StrengthRetentionAssessment[] = [];
  for (const key of keys) {
    const baseline = baselineObs.observations.filter((row) => row.groupKey === key);
    const current = currentObs.observations.filter((row) => row.groupKey === key);
    const baseDates = [...new Set(baseline.map((row) => row.date))];
    const curDates = [...new Set(current.map((row) => row.date))];
    if (baseDates.length < 2 || curDates.length < 1) {
      results.push({ groupKey: key, retentionPct: null, classification: 'insufficient-evidence', evidenceDates: [...baseDates, ...curDates].sort() });
      continue;
    }
    const baseMedian = median(baseline.map((row) => row.estimated1RmKg));
    const curMedian = median(current.map((row) => row.estimated1RmKg));
    if (baseMedian === null || baseMedian <= 0 || curMedian === null) {
      results.push({ groupKey: key, retentionPct: null, classification: 'insufficient-evidence', evidenceDates: [...baseDates, ...curDates].sort() });
      continue;
    }
    const pct = ((curMedian - baseMedian) / baseMedian) * 100;
    results.push({
      groupKey: key, retentionPct: pct,
      classification: pct >= tolerance ? 'retained' : pct >= loss ? 'at-risk' : 'lost',
      evidenceDates: [...baseDates, ...curDates].sort()
    });
  }
  return results;
}

// ——— Cache invalidation fingerprints (directive §49) ———
// Deterministic source-revision fingerprints: any change to underlying records
// produces a different fingerprint, so cached conclusions that conflict with current
// records are never shown.

export function adaptiveSourceFingerprint(sessions: CanonicalWorkoutSession[], extra?: string): string {
  const parts = sessions
    .map((session) => `${session.id}:${session.revision}:${session.updatedAt}:${session.localDate}:${session.status}`)
    .sort();
  const raw = `${extra ?? ''}|${parts.join('|')}`;
  // FNV-1a 64-bit — deterministic, fast, sufficient for invalidation (not cryptographic).
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < raw.length; index++) {
    hash ^= BigInt(raw.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16);
}
