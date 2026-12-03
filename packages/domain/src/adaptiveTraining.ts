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
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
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
        const best = [...group].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps || a.ordinal - b.ordinal)[0]!;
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
    const dailyValues = [...perDate.entries()].map(([date, values]) => ({ date, value: median(values)! }));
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
