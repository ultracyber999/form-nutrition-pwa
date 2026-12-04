import type { CanonicalWorkoutSession } from '@form/contracts';
import { canonicalIdentityKey, canonicalSegmentSemanticsKey, normalizeLoadKg } from './canonicalTraining';

// Adaptive training intelligence — Milestone 1 domain core.
// Research-informed principles (Bell 2023 Delphi consensus, Coleman 2024, Bell 2026)
// implemented as configurable engineering heuristics. These thresholds are NOT
// scientifically validated by those studies; they are documented, versioned policy.

export type BaselinePolicy = {
  version: 'adaptive-baseline-v2';
  baselineDays: number;          // 42 days preceding the recent window (spec AT-02)
  recentDays: number;            // 21-day recent window
  minBaselineDistinctDates: number;  // 4 distinct eligible baseline dates
  minRecentDistinctDates: number;    // 3 distinct eligible recent observations
  sameLoadDeteriorationPct: number;      // -10% repetitions at same load
  sameLoadDeteriorationReps: number;     // AND at least one full repetition
  minDeterioratingRecentObservations: number;  // at least 2 of the 3 recent observations
  sameLoadProgressionReps: number;       // +1 full repetition at same load
  minProgressingRecentObservations: number;
};

export const defaultBaselinePolicy: BaselinePolicy = {
  version: 'adaptive-baseline-v2',
  baselineDays: 42,
  recentDays: 21,
  minBaselineDistinctDates: 4,
  minRecentDistinctDates: 3,
  sameLoadDeteriorationPct: -10,
  sameLoadDeteriorationReps: -1,
  minDeterioratingRecentObservations: 2,
  sameLoadProgressionReps: 1,
  minProgressingRecentObservations: 2
};

// v1 kept for migration comparison only — never used as a default.
export const supersededBaselinePolicyV1 = {
  version: 'adaptive-baseline-v1' as const, baselineWeeks: 8, recentWeeks: 2,
  minBaselineDistinctDates: 3, minRecentDistinctDates: 2, deteriorationPctThreshold: -5, progressionPctThreshold: 2.5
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

export type EligibleWorkingSet = {
  date: string;
  groupKey: string;
  sessionId: string;
  ordinal: number;
  loadKg: number;
  reps: number;
  rir: number | null;
  barMassKg: number | null;
};

/**
 * F-01: every eligible primary working segment, not only the best set.
 * Progression decisions need the complete prescribed working-set evidence —
 * a single best set is never proof that every prescribed set reached its target.
 */
export function eligibleWorkingSetObservations(
  sessions: CanonicalWorkoutSession[],
  referenceDate: string
): { workingSets: EligibleWorkingSet[]; exclusions: Record<string, number> } {
  const exclusions: Record<string, number> = {};
  const exclude = (reason: string) => { exclusions[reason] = (exclusions[reason] ?? 0) + 1; };
  const workingSets: EligibleWorkingSet[] = [];
  for (const session of sessions) {
    if (session.status !== 'completed') { exclude('session_not_completed'); continue; }
    if (session.localDate > referenceDate) { exclude('future_dated_evidence'); continue; }
    for (const exercise of session.exercises) {
      const exerciseKey = canonicalIdentityKey(exercise);
      for (const set of exercise.sets) {
        if (set.kind === 'warmup') continue;
        if (set.status !== 'complete') { exclude('incomplete_set'); continue; }
        for (const segment of set.segments) {
          if (segment.role !== 'primary') { exclude('drop_or_backoff_segment'); continue; }
          if (segment.repStatus !== 'exact' || segment.fullReps === null) { exclude('inexact_repetitions'); continue; }
          if (segment.loadApproximate) { exclude('approximate_load'); continue; }
          const loadKg = normalizeLoadKg(segment);
          if (loadKg === null) { exclude('unknown_load_semantics'); continue; }
          const semKey = canonicalSegmentSemanticsKey(segment);
          if (semKey === null) { exclude('ambiguous_segment_semantics'); continue; }
          workingSets.push({
            date: session.localDate,
            groupKey: `${exerciseKey}|${semKey}`,
            sessionId: session.id,
            ordinal: set.ordinal,
            loadKg,
            reps: segment.fullReps,
            rir: segment.rir ?? set.groupRir ?? null,
            barMassKg: segment.barMassKg
          });
        }
      }
    }
  }
  workingSets.sort((a, b) => a.date.localeCompare(b.date) || a.ordinal - b.ordinal);
  return { workingSets, exclusions };
}

export type DirectMetricComparison = {
  matched: boolean;
  baselineMedian: number | null;
  recentMedian: number | null;
  absoluteChange: number | null;
  pctChange: number | null;
  matchedPairCount: number;
};

export type ExerciseBaseline = {
  groupKey: string;
  // Direct authoritative performance dimensions (AT-02) — recorded evidence only.
  sameLoadRepetitions: DirectMetricComparison;      // repetition change at identical load
  sameRepetitionLoad: DirectMetricComparison;       // load change at identical repetitions
  effortRir: { baselineMedian: number | null; recentMedian: number | null; change: number | null; coverageNote: string };
  // Estimated 1RM is a separately labeled supplementary estimate — never a substitute
  // for directly recorded repetition or load performance, never presented as exact strength.
  estimated1RmSupplementary: { baselineMedian: number | null; recentMedian: number | null; pctChange: number | null; label: 'supplementary-estimate-not-exact-strength' };
  // Legacy compat fields (mirror the supplementary estimate; deprecated).
  baselineMedian1RmKg: number | null;
  recentMedian1RmKg: number | null;
  pctChange: number | null;
  baselineDistinctDates: number;
  recentDistinctDates: number;
  deterioratingRecentObservations: number;
  progressingRecentObservations: number;
  classification: 'progressing' | 'stable' | 'deteriorating' | 'insufficient-evidence';
  classificationBasis: 'direct-same-load' | 'insufficient-evidence';
  evidenceDates: { baseline: string[]; recent: string[] };
  window: { baselineStart: string; baselineEnd: string; recentStart: string; recentEnd: string };
};

type DatedObservation = { date: string; loadKg: number; reps: number; rir: number | null; estimated1RmKg: number };

// Baseline windows are non-overlapping: the 42-day baseline ends the day before the
// 21-day recent window begins. Zero or missing baselines never fabricate a percentage.
// Classification is driven by DIRECT same-load repetition evidence; the e1RM estimate
// is computed alongside but is supplementary labeling only.
export function assessAdaptivePerformance(
  sessions: CanonicalWorkoutSession[],
  input: { referenceDate: string; policy?: BaselinePolicy | undefined; deloadPlannedDates?: string[] | undefined }
): { exercises: ExerciseBaseline[]; exclusions: Record<string, number>; policy: BaselinePolicy } {
  const policy = input.policy ?? defaultBaselinePolicy;
  const recentStart = addDaysUTC(input.referenceDate, -(policy.recentDays - 1));
  const baselineEnd = addDaysUTC(recentStart, -1);
  const baselineStart = addDaysUTC(baselineEnd, -(policy.baselineDays - 1));
  const plannedDeload = new Set(input.deloadPlannedDates ?? []);
  const { observations, exclusions } = eligibleExerciseObservations(sessions, input.referenceDate);
  // AT-04: deliberately reduced (planned deload) sessions are excluded from unexplained
  // deterioration analysis — the deloadPlannedDates input is no longer unused.
  const filtered = observations.filter((row) => {
    if (plannedDeload.has(row.date)) { exclusions.planned_deload_session_excluded = (exclusions.planned_deload_session_excluded ?? 0) + 1; return false; }
    return true;
  });
  const groups = new Map<string, EligibleObservation[]>();
  for (const observation of filtered) groups.set(observation.groupKey, [...(groups.get(observation.groupKey) ?? []), observation]);
  const exercises: ExerciseBaseline[] = [];
  for (const [groupKey, rows] of groups) {
    // One observation per date: the best eligible set (highest load, then reps) —
    // multiple same-day sessions never double-count.
    const perDate = new Map<string, DatedObservation>();
    for (const row of rows) {
      const existing = perDate.get(row.date);
      if (!existing || row.loadKg > existing.loadKg || (row.loadKg === existing.loadKg && row.reps > existing.reps)) {
        perDate.set(row.date, { date: row.date, loadKg: row.loadKg, reps: row.reps, rir: row.rir, estimated1RmKg: row.estimated1RmKg });
      }
    }
    const daily = [...perDate.values()];
    const baselineRows = daily.filter((row) => row.date >= baselineStart && row.date <= baselineEnd);
    const recentRows = daily.filter((row) => row.date >= recentStart && row.date <= input.referenceDate);

    // ——— Direct dimension 1: same-load repetition change ———
    const baselineLoads = new Set(baselineRows.map((row) => row.loadKg));
    const matchedLoadRows = {
      baseline: baselineRows.filter((row) => row.loadKg >= 0 && baselineRows.some((b) => b.loadKg === row.loadKg) && recentRows.some((r) => r.loadKg === row.loadKg)),
      recent: recentRows.filter((row) => baselineLoads.has(row.loadKg))
    };
    const baselineMatched = baselineRows.filter((row) => recentRows.some((r) => r.loadKg === row.loadKg));
    const recentMatched = recentRows.filter((row) => baselineRows.some((b) => b.loadKg === row.loadKg));
    void matchedLoadRows;
    let sameLoad: DirectMetricComparison = { matched: false, baselineMedian: null, recentMedian: null, absoluteChange: null, pctChange: null, matchedPairCount: 0 };
    let deterioratingCount = 0;
    let progressingCount = 0;
    if (baselineMatched.length && recentMatched.length) {
      const baselineMedianReps = median(baselineMatched.map((row) => row.reps));
      const recentMedianReps = median(recentMatched.map((row) => row.reps));
      const absoluteChange = baselineMedianReps !== null && recentMedianReps !== null ? recentMedianReps - baselineMedianReps : null;
      const pctChange = baselineMedianReps !== null && baselineMedianReps > 0 && absoluteChange !== null ? (absoluteChange / baselineMedianReps) * 100 : null;
      sameLoad = { matched: true, baselineMedian: baselineMedianReps, recentMedian: recentMedianReps, absoluteChange, pctChange, matchedPairCount: Math.min(baselineMatched.length, recentMatched.length) };
      // Per-observation deterioration: compare each recent observation against the
      // baseline median repetitions AT THE SAME LOAD.
      for (const observation of recentMatched) {
        const baselineAtLoad = median(baselineMatched.filter((row) => row.loadKg === observation.loadKg).map((row) => row.reps));
        if (baselineAtLoad === null || baselineAtLoad <= 0) continue;
        const repDelta = observation.reps - baselineAtLoad;
        const repDeltaPct = (repDelta / baselineAtLoad) * 100;
        if (repDeltaPct <= policy.sameLoadDeteriorationPct && repDelta <= policy.sameLoadDeteriorationReps) deterioratingCount++;
        if (repDelta >= policy.sameLoadProgressionReps) progressingCount++;
      }
    }

    // ——— Direct dimension 2: same-repetition load change ———
    const baselineRepCounts = new Set(baselineRows.map((row) => row.reps));
    const baselineMatchedReps = baselineRows.filter((row) => recentRows.some((r) => r.reps === row.reps));
    const recentMatchedReps = recentRows.filter((row) => baselineRepCounts.has(row.reps));
    let sameRep: DirectMetricComparison = { matched: false, baselineMedian: null, recentMedian: null, absoluteChange: null, pctChange: null, matchedPairCount: 0 };
    if (baselineMatchedReps.length && recentMatchedReps.length) {
      const baselineMedianLoad = median(baselineMatchedReps.map((row) => row.loadKg));
      const recentMedianLoad = median(recentMatchedReps.map((row) => row.loadKg));
      const absoluteChange = baselineMedianLoad !== null && recentMedianLoad !== null ? recentMedianLoad - baselineMedianLoad : null;
      const pctChange = baselineMedianLoad !== null && baselineMedianLoad > 0 && absoluteChange !== null ? (absoluteChange / baselineMedianLoad) * 100 : null;
      sameRep = { matched: true, baselineMedian: baselineMedianLoad, recentMedian: recentMedianLoad, absoluteChange, pctChange, matchedPairCount: Math.min(baselineMatchedReps.length, recentMatchedReps.length) };
    }

    // ——— Direct dimension 3: comparable effort (RIR) — unknown never establishes equivalence ———
    const baselineRir = baselineRows.map((row) => row.rir).filter((value): value is number => value !== null);
    const recentRir = recentRows.map((row) => row.rir).filter((value): value is number => value !== null);
    const effort = {
      baselineMedian: median(baselineRir), recentMedian: median(recentRir),
      change: (() => { const b = median(baselineRir); const r = median(recentRir); return b !== null && r !== null ? r - b : null; })(),
      coverageNote: baselineRir.length === 0 && recentRir.length === 0 ? 'rir-unknown-not-assumed-equivalent' : baselineRir.length + recentRir.length < 3 ? 'sparse-rir-coverage' : 'rir-recorded'
    };

    // ——— Supplementary estimate (never primary) ———
    const baseline1rm = median(baselineRows.map((row) => row.estimated1RmKg));
    const recent1rm = median(recentRows.map((row) => row.estimated1RmKg));
    const pct1rm = baseline1rm !== null && baseline1rm > 0 && recent1rm !== null ? ((recent1rm - baseline1rm) / baseline1rm) * 100 : null;

    // ——— Classification: direct same-load evidence is authoritative ———
    let classification: ExerciseBaseline['classification'] = 'insufficient-evidence';
    const sufficientDates = baselineRows.length >= policy.minBaselineDistinctDates && recentRows.length >= policy.minRecentDistinctDates;
    if (sufficientDates && sameLoad.matched) {
      if (deterioratingCount >= policy.minDeterioratingRecentObservations) classification = 'deteriorating';
      else if (progressingCount >= policy.minProgressingRecentObservations) classification = 'progressing';
      else classification = 'stable';
    }
    exercises.push({
      groupKey,
      sameLoadRepetitions: sameLoad,
      sameRepetitionLoad: sameRep,
      effortRir: effort,
      estimated1RmSupplementary: { baselineMedian: baseline1rm, recentMedian: recent1rm, pctChange: pct1rm, label: 'supplementary-estimate-not-exact-strength' },
      baselineMedian1RmKg: baseline1rm, recentMedian1RmKg: recent1rm, pctChange: pct1rm,
      baselineDistinctDates: baselineRows.length, recentDistinctDates: recentRows.length,
      deterioratingRecentObservations: deterioratingCount, progressingRecentObservations: progressingCount,
      classification, classificationBasis: classification === 'insufficient-evidence' ? 'insufficient-evidence' : 'direct-same-load',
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
  deloadPlannedDates?: string[] | undefined;
  painOrRecoveryConcern?: boolean | undefined;
  recoveryEvidenceSufficient?: boolean | undefined;
  recoveryImpaired?: boolean | null | undefined;  // AT-01: substance dimension — null unknown, false normal
  phase?: 'neutral' | 'pre-cut' | 'cut' | 'maintenance' | 'other' | 'unknown' | undefined;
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
  // AT-04: breadth requires genuinely distinct exercise identities. Multiple configuration
  // keys (segment semantics) for one exercise collapse to a single independent unit;
  // they can never establish independent whole-body fatigue.
  const independentDeteriorated = new Map<string, { groupKey: string; dates: string[] }>();
  for (const row of deteriorated) {
    // exerciseKey is the first 6 pipe-joined parts (he|en|variant|equipment|loadBasis|loadUnit);
    // independence unit = names+variant+equipment (parts 0-3): segment semantics and load
    // basis configuration never inflate breadth, while genuinely distinct exercises do.
    const parts = row.groupKey.split('|');
    const exerciseIdentity = parts.length >= 4 ? parts.slice(0, 4).join('|') : row.groupKey;
    if (!independentDeteriorated.has(exerciseIdentity)) independentDeteriorated.set(exerciseIdentity, row);
  }
  const broadDeterioration = independentDeteriorated.size >= minGroups;
  const recoverySufficient = input.recoveryEvidenceSufficient === true;
  // AT-01: coverage is not fatigue. A deload proposal additionally requires positive
  // evidence of impaired recovery; unknown (null) or evidence-of-normal (false) never qualifies.
  // No legacy fallback: coverage alone never establishes fatigue (AT-01 / QA regression 2-3).
  const impairmentEvidence = input.recoveryImpaired === true;
  const proposeDeload = broadDeterioration && recoverySufficient && impairmentEvidence;
  const reasons: string[] = [];
  if (!broadDeterioration) reasons.push(deteriorated.length === 0 ? 'no_persistent_deterioration_detected' : 'deterioration_localized_insufficient_breadth_for_whole_body_fatigue');
  else if (!recoverySufficient) reasons.push(input.recoveryEvidenceSufficient === undefined ? 'recovery_evidence_unknown_cannot_establish_fatigue' : 'recovery_evidence_insufficient');
  else if (!impairmentEvidence) reasons.push(input.recoveryImpaired === false ? 'recorded_recovery_normal_no_impairment_evidence' : 'impairment_evidence_unknown_normal_checkins_do_not_establish_fatigue');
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
      affectedGroups: [...independentDeteriorated.values()].map((row) => row.groupKey)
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
  // §10/AT M3: current observations must belong to the documented cutting phase itself —
  // non-cut sessions after cutStartDate never distort the current median.
  const duringCut = sessions.filter((session) => session.phase === 'cut' && session.localDate >= input.cutStartDate && session.localDate <= input.referenceDate);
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
