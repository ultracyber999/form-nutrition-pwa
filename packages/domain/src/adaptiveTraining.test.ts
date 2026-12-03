import { describe, expect, it } from 'vitest';
import type { CanonicalExercise, CanonicalSegment, CanonicalWorkoutSession } from '@form/contracts';
import { assessAdaptivePerformance, defaultBaselinePolicy, eligibleExerciseObservations, unifiedAdaptiveDecision } from './adaptiveTraining';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };

function seg(loadKg: number, reps: number, patch: Partial<CanonicalSegment> = {}): CanonicalSegment {
  return {
    id: stableUuid(`seg-${loadKg}-${reps}-${Math.random()}`), role: 'primary', loadValue: loadKg, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
    barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: reps, countedFractionalReps: null,
    rawReportedReps: String(reps), repStatus: 'exact', partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false,
    failure: null, rir: null, notes: '', provenance: prov, ...patch
  };
}

function session(date: string, sets: Array<{ load: number; reps: number; role?: 'primary' | 'drop' }>, patch: Partial<CanonicalWorkoutSession> = {}): CanonicalWorkoutSession {
  const exercise: CanonicalExercise = {
    id: stableUuid(`ex-${date}`), ordinal: 1, displayNameHe: 'לחיצת חזה', displayNameEn: 'Bench Press', aliases: [], movementPattern: null, muscleTags: [],
    variant: null, equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
    sets: sets.map((set, index) => ({
      id: stableUuid(`set-${date}-${index}`), ordinal: index + 1, kind: 'working' as const, performedAt: null, groupFailure: null, groupRir: null,
      restAfterSeconds: null, status: 'complete' as const,
      segments: [seg(set.load, set.reps, { role: set.role ?? 'primary' })], notes: '', provenance: prov
    })),
    provenance: prov
  };
  return {
    schemaVersion: 1, revision: 0, id: stableUuid(`session-${date}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
    title: 'test', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
    exercises: [exercise], notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`, ...patch
  } as CanonicalWorkoutSession;
}

// Independently calculated fixtures for adaptive-baseline-v2 (spec AT-02):
// recent window 21 days, baseline 42 days preceding it, non-overlapping.
// REFERENCE 2026-03-01 → recent 2026-02-09..2026-03-01; baseline 2025-12-29..2026-02-08.
// Baseline fixture dates: Jan 5/12/19/26 (4 distinct). Recent fixture dates: Feb 10/17/24 (3 distinct).
const REFERENCE = '2026-03-01';
const B = ['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26'];
const R = ['2026-02-10', '2026-02-17', '2026-02-24'];

function history(baselineReps: number[], recentReps: number[], load = 100): CanonicalWorkoutSession[] {
  return [
    ...baselineReps.map((reps, i) => session(B[i]!, [{ load, reps }])),
    ...recentReps.map((reps, i) => session(R[i]!, [{ load, reps }]))
  ];
}

describe('AT-02 adaptive baselines v2 — independent numerical fixtures', () => {
  it('computes non-overlapping 42-day baseline and 21-day recent windows with exact boundaries', () => {
    const result = assessAdaptivePerformance([session('2026-02-20', [{ load: 100, reps: 8 }])], { referenceDate: REFERENCE });
    expect(result.exercises[0]?.window).toEqual({ baselineStart: '2025-12-29', baselineEnd: '2026-02-08', recentStart: '2026-02-09', recentEnd: REFERENCE });
    expect(result.policy.version).toBe('adaptive-baseline-v2');
    expect(result.policy.baselineDays).toBe(42);
    expect(result.policy.recentDays).toBe(21);
    expect(result.policy.minBaselineDistinctDates).toBe(4);
    expect(result.policy.minRecentDistinctDates).toBe(3);
  });

  it('directive example: baseline reps 8,9,8,9 vs recent 7,6,5 at same load — direct repetition metrics', () => {
    const result = assessAdaptivePerformance(history([8, 9, 8, 9], [7, 6, 5]), { referenceDate: REFERENCE });
    const ex = result.exercises[0]!;
    // Independently calculated: baseline median of [8,9,8,9] = 8.5; recent median of [7,6,5] = 6.
    expect(ex.sameLoadRepetitions.matched).toBe(true);
    expect(ex.sameLoadRepetitions.baselineMedian).toBe(8.5);
    expect(ex.sameLoadRepetitions.recentMedian).toBe(6);
    expect(ex.sameLoadRepetitions.absoluteChange).toBe(-2.5);
    // -2.5/8.5 = -29.411...% — a repetition change at the same load, NOT a strength decline.
    expect(ex.sameLoadRepetitions.pctChange).toBeCloseTo(-29.41, 1);
    expect(ex.classification).toBe('deteriorating');
    expect(ex.deterioratingRecentObservations).toBe(3);
    expect(ex.classificationBasis).toBe('direct-same-load');
  });

  it('deterioration requires at least 2 of 3 recent observations meeting the condition', () => {
    // Only ONE recent observation deteriorates (5 reps); the other two match baseline (8,9 vs baseline median 8.5):
    // 8 → -0.5 reps (-5.9%) no; 8 → no; 5 → -3.5 (-41%) yes → count 1 < 2 → NOT deteriorating.
    const result = assessAdaptivePerformance(history([8, 9, 8, 9], [8, 8, 5]), { referenceDate: REFERENCE });
    expect(result.exercises[0]?.deterioratingRecentObservations).toBe(1);
    expect(result.exercises[0]?.classification).not.toBe('deteriorating');
  });

  it('deterioration threshold requires both ≥10% and ≥1 full repetition', () => {
    // baseline reps 20 → median 20; recent 18,18,18: delta -2 reps but -10% exactly boundary;
    // use 19: delta -1 rep = -5% — fails the 10% leg despite full repetition.
    const result = assessAdaptivePerformance(history([20, 20, 20, 20], [19, 19, 19]), { referenceDate: REFERENCE });
    expect(result.exercises[0]?.classification).not.toBe('deteriorating');
    // And 18: delta -2 = -10% exactly — meets both legs (≤ -10 AND ≤ -1) → deteriorating.
    const result2 = assessAdaptivePerformance(history([20, 20, 20, 20], [18, 18, 18]), { referenceDate: REFERENCE });
    expect(result2.exercises[0]?.classification).toBe('deteriorating');
  });

  it('progression classification: repetitions improving at same load in at least 2 recent observations', () => {
    const result = assessAdaptivePerformance(history([6, 6, 6, 6], [8, 8, 6]), { referenceDate: REFERENCE });
    expect(result.exercises[0]?.classification).toBe('progressing');
    expect(result.exercises[0]?.progressingRecentObservations).toBe(2);
  });

  it('stable classification when repetitions unchanged', () => {
    const result = assessAdaptivePerformance(history([8, 8, 8, 8], [8, 8, 8]), { referenceDate: REFERENCE });
    expect(result.exercises[0]?.classification).toBe('stable');
  });

  it('insufficient evidence with fewer than 4 baseline distinct dates — no fabricated classification', () => {
    const sessions = [
      session('2026-01-05', [{ load: 100, reps: 8 }]),
      session('2026-02-10', [{ load: 100, reps: 6 }]),
      session('2026-02-17', [{ load: 100, reps: 6 }]),
      session('2026-02-24', [{ load: 100, reps: 6 }])
    ];
    expect(assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]?.classification).toBe('insufficient-evidence');
  });

  it('insufficient evidence with fewer than 3 recent distinct dates', () => {
    const sessions = [
      ...B.map((date) => session(date, [{ load: 100, reps: 8 }])),
      session('2026-02-10', [{ load: 100, reps: 5 }]),
      session('2026-02-17', [{ load: 100, reps: 5 }])
    ];
    expect(assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]?.classification).toBe('insufficient-evidence');
  });

  it('same-repetition load change is tracked as an independent direct dimension', () => {
    // baseline: 100kg x 8; recent: 105kg x 8 — load up at same reps.
    const sessions = [
      ...B.map((date) => session(date, [{ load: 100, reps: 8 }])),
      ...R.map((date) => session(date, [{ load: 105, reps: 8 }]))
    ];
    const ex = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]!;
    expect(ex.sameRepetitionLoad.matched).toBe(true);
    expect(ex.sameRepetitionLoad.baselineMedian).toBe(100);
    expect(ex.sameRepetitionLoad.recentMedian).toBe(105);
    expect(ex.sameRepetitionLoad.absoluteChange).toBe(5);
  });

  it('estimated 1RM is labeled supplementary and never presented as exact strength', () => {
    const ex = assessAdaptivePerformance(history([8, 9, 8, 9], [7, 6, 5]), { referenceDate: REFERENCE }).exercises[0]!;
    expect(ex.estimated1RmSupplementary.label).toBe('supplementary-estimate-not-exact-strength');
    // 100x8.5ish baseline vs 100x6 recent — exists but is not the classification basis.
    expect(ex.estimated1RmSupplementary.baselineMedian).toBeGreaterThan(0);
    expect(ex.classificationBasis).toBe('direct-same-load');
  });

  it('multiple observations per date use the best set, never double-counted', () => {
    const sessions = [
      session('2026-01-05', [{ load: 100, reps: 8 }]),
      session('2026-01-05', [{ load: 100, reps: 6 }]),   // same date — best (8 reps) wins
      session('2026-01-12', [{ load: 100, reps: 8 }]),
      session('2026-01-19', [{ load: 100, reps: 8 }]),
      session('2026-01-26', [{ load: 100, reps: 8 }]),
      ...R.map((date) => session(date, [{ load: 100, reps: 8 }]))
    ];
    const ex = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]!;
    expect(ex.baselineDistinctDates).toBe(4);
    expect(ex.sameLoadRepetitions.baselineMedian).toBe(8);
  });

  it('planned deload dates are excluded from unexplained deterioration analysis (AT-04)', () => {
    const sessions = history([8, 8, 8, 8], [5, 5, 5]);
    const withExclusion = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE, deloadPlannedDates: [...R] });
    // all recent sessions were deliberate deload — no recent evidence remains.
    expect(withExclusion.exercises[0]?.recentDistinctDates ?? 0).toBe(0);
    expect(withExclusion.exercises[0]?.classification ?? 'insufficient-evidence').not.toBe('deteriorating');
    expect(withExclusion.exclusions.planned_deload_session_excluded).toBeGreaterThan(0);
    const without = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE });
    expect(without.exercises[0]?.classification).toBe('deteriorating');
  });

  it('eligibility: future-dated, inexact, approximate, drop-segment evidence excluded', () => {
    const sessions = [
      session('2026-03-05', [{ load: 100, reps: 8 }]),  // future
      session('2026-01-05', [{ load: 100, reps: 8, role: 'drop' }]),
      session('2026-01-06', [{ load: 100, reps: 8 }], {}),
    ];
    sessions[2]!.exercises[0]!.sets[0]!.segments[0]!.repStatus = 'approximate';
    const { observations, exclusions } = eligibleExerciseObservations(sessions, REFERENCE);
    expect(observations.length).toBe(0);
    expect(exclusions.future_dated_evidence).toBeGreaterThan(0);
    expect(exclusions.drop_or_backoff_segment).toBeGreaterThan(0);
    expect(exclusions.inexact_repetitions).toBeGreaterThan(0);
  });
});

describe('AT unified adaptive decisions — §55 regressions on v2', () => {
  const deterioratingHistory = history([8, 8, 8, 8], [5, 5, 5]);

  it('single poor workout never triggers deload — needs 2 of 3 deteriorating recent observations plus breadth', () => {
    const sessions = history([8, 8, 8, 8], [8, 8, 2]);
    const assessment = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE });
    expect(assessment.exercises[0]?.classification).not.toBe('deteriorating');
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment });
    expect(decision.deloadProposal.proposed).toBe(false);
  });

  it('localized deterioration in one exercise does not propose deload', () => {
    const assessment = assessAdaptivePerformance(deterioratingHistory, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, recoveryEvidenceSufficient: true, recoveryImpaired: true });
    expect(decision.deloadProposal.proposed).toBe(false);
    expect(decision.deloadProposal.reasons).toContain('deterioration_localized_insufficient_breadth_for_whole_body_fatigue');
    expect(decision.exerciseDecisions[0]?.decision).toBe('monitor');
  });

  it('missing recovery evidence remains unknown — never establishes fatigue', () => {
    const assessment = assessAdaptivePerformance(deterioratingHistory, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, minDeterioratedGroupsForDeload: 1 });
    expect(decision.deloadProposal.proposed).toBe(false);
    expect(decision.deloadProposal.reasons.some((r) => r.includes('recovery'))).toBe(true);
  });

  it('sufficient coverage without impairment evidence never proposes deload (AT-01)', () => {
    const assessment = assessAdaptivePerformance(deterioratingHistory, { referenceDate: REFERENCE });
    // coverage sufficient but recovery NORMAL (impaired=false) — normal check-ins do not establish fatigue.
    const normal = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, minDeterioratedGroupsForDeload: 1, recoveryEvidenceSufficient: true, recoveryImpaired: false });
    expect(normal.deloadProposal.proposed).toBe(false);
    expect(normal.deloadProposal.reasons).toContain('recorded_recovery_normal_no_impairment_evidence');
    // coverage sufficient but impairment unknown (null) — unknown stays unknown.
    const unknown = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, minDeterioratedGroupsForDeload: 1, recoveryEvidenceSufficient: true, recoveryImpaired: null });
    expect(unknown.deloadProposal.proposed).toBe(false);
    // only positive impairment evidence qualifies.
    const impaired = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, minDeterioratedGroupsForDeload: 1, recoveryEvidenceSufficient: true, recoveryImpaired: true });
    expect(impaired.deloadProposal.proposed).toBe(true);
  });

  it('pain or recovery concern blocks overload even with measured progression', () => {
    const assessment = assessAdaptivePerformance(history([6, 6, 6, 6], [8, 8, 8]), { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, painOrRecoveryConcern: true });
    expect(decision.exerciseDecisions[0]?.decision).toBe('hold');
    expect(decision.exerciseDecisions[0]?.reasons).toContain('pain_or_recovery_concern_blocks_overload');
  });

  it('stable strength during cutting is retention success, not failed progression', () => {
    const assessment = assessAdaptivePerformance(history([8, 8, 8, 8], [8, 8, 8]), { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, phase: 'cut' });
    expect(decision.exerciseDecisions[0]?.decision).toBe('hold');
    expect(decision.exerciseDecisions[0]?.reasons).toContain('stable_strength_during_cut_is_successful_retention');
  });

  it('conflicting overload and deload recommendations are structurally impossible', () => {
    const make = (date: string, reps: number, loadBasis: 'external_load' | 'machine_stack') => {
      const s = session(date, [{ load: 100, reps }]);
      s.exercises[0]!.sets[0]!.segments[0]!.loadBasis = loadBasis;
      return s;
    };
    const sessions: CanonicalWorkoutSession[] = [];
    for (const date of [...B, ...R]) {
      const reps = R.includes(date) ? 5 : 8;
      sessions.push(make(date, reps, 'external_load'));
      sessions.push(make(date, reps, 'machine_stack'));
    }
    const assessment = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, recoveryEvidenceSufficient: true, recoveryImpaired: true, minDeterioratedGroupsForDeload: 2 });
    expect(!(decision.deloadProposal.proposed && decision.exerciseDecisions.some((row) => row.decision === 'overload'))).toBe(true);
    if (decision.deloadProposal.proposed) {
      expect(decision.exerciseDecisions.every((row) => row.decision !== 'overload')).toBe(true);
    }
  });
});
