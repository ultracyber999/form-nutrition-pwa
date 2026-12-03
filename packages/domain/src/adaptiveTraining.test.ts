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

// Independently calculated fixtures: expectations derived by hand, not from the implementation.
// e1rm via Epley: load * (1 + reps/30).
// 100kg x 8 = 100*(1+8/30) = 126.667; 100kg x 6 = 120.0; 100kg x 10 = 133.333
const REFERENCE = '2026-03-01';
// policy default: baseline 8 weeks, recent 2 weeks, non-overlapping.
// recent window: 2026-02-16..2026-03-01 (14 days); baseline window: 2025-12-22..2026-02-15 (56 days inclusive: 10+31+15).

describe('Milestone 1 adaptive baselines — independent numerical fixtures', () => {
  it('computes non-overlapping baseline and recent windows with exact boundaries', () => {
    const result = assessAdaptivePerformance([session('2026-02-20', [{ load: 100, reps: 8 }])], { referenceDate: REFERENCE });
    expect(result.exercises[0]?.window).toEqual({ baselineStart: '2025-12-22', baselineEnd: '2026-02-15', recentStart: '2026-02-16', recentEnd: REFERENCE });
  });

  it('median baseline with deterioration classification: 8 reps baseline dropping to 6 reps recent', () => {
    const sessions = [
      session('2026-01-05', [{ load: 100, reps: 8 }]),  // baseline e1rm 126.67
      session('2026-01-19', [{ load: 100, reps: 8 }]),  // baseline
      session('2026-02-02', [{ load: 100, reps: 8 }]),  // baseline
      session('2026-02-18', [{ load: 100, reps: 6 }]),  // recent e1rm 120.0
      session('2026-02-25', [{ load: 100, reps: 6 }])   // recent
    ];
    const result = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE });
    const ex = result.exercises[0]!;
    expect(ex.baselineMedian1RmKg).toBeCloseTo(126.6667, 3);
    expect(ex.recentMedian1RmKg).toBeCloseTo(120, 3);
    // pctChange = (120 - 126.667)/126.667 * 100 = -5.263% ≤ -5 threshold → deteriorating
    expect(ex.pctChange).toBeCloseTo(-5.263, 2);
    expect(ex.classification).toBe('deteriorating');
    expect(ex.baselineDistinctDates).toBe(3);
    expect(ex.recentDistinctDates).toBe(2);
  });

  it('progression classification: repetitions improving at same load', () => {
    const sessions = [
      session('2026-01-05', [{ load: 100, reps: 6 }]),   // 120.0
      session('2026-01-19', [{ load: 100, reps: 6 }]),
      session('2026-02-02', [{ load: 100, reps: 6 }]),
      session('2026-02-18', [{ load: 100, reps: 10 }]),  // 133.33 (+11.1%)
      session('2026-02-25', [{ load: 100, reps: 10 }])
    ];
    const ex = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]!;
    expect(ex.classification).toBe('progressing');
    expect(ex.pctChange).toBeCloseTo(11.111, 1);
  });

  it('insufficient evidence with sparse baseline — no fabricated classification', () => {
    const sessions = [
      session('2026-02-02', [{ load: 100, reps: 8 }]),   // only 1 baseline date
      session('2026-02-18', [{ load: 100, reps: 6 }]),
      session('2026-02-25', [{ load: 100, reps: 6 }])
    ];
    expect(assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]?.classification).toBe('insufficient-evidence');
  });

  it('multiple observations per date are median-combined, never double-counted', () => {
    const sessions = [
      session('2026-01-05', [{ load: 100, reps: 8 }]),
      session('2026-01-05', [{ load: 100, reps: 6 }]),   // same date: median of 126.67,120 = 123.33
      session('2026-01-19', [{ load: 100, reps: 8 }]),
      session('2026-02-02', [{ load: 100, reps: 8 }]),
      session('2026-02-18', [{ load: 100, reps: 8 }]),
      session('2026-02-25', [{ load: 100, reps: 8 }])
    ];
    const ex = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]!;
    expect(ex.baselineDistinctDates).toBe(3);
    // baseline values: 123.33, 126.67, 126.67 → median 126.67
    expect(ex.baselineMedian1RmKg).toBeCloseTo(126.6667, 3);
  });

  it('drop-set segments never inflate exact primary performance', () => {
    const { observations, exclusions } = eligibleExerciseObservations([
      session('2026-02-20', [{ load: 100, reps: 6 }, { load: 80, reps: 12, role: 'drop' }])
    ], REFERENCE);
    expect(observations).toHaveLength(1);
    expect(observations[0]?.loadKg).toBe(100);
    expect(exclusions['drop_or_backoff_segment']).toBe(1);
  });

  it('excludes future-dated evidence relative to the reference date', () => {
    const { observations, exclusions } = eligibleExerciseObservations([
      session('2026-03-15', [{ load: 100, reps: 8 }]),
      session('2026-02-20', [{ load: 100, reps: 8 }])
    ], REFERENCE);
    expect(observations).toHaveLength(1);
    expect(exclusions['future_dated_evidence']).toBe(1);
  });

  it('excludes inexact repetitions, approximate loads and incomplete sets', () => {
    const partial = session('2026-02-20', [{ load: 100, reps: 8 }]);
    partial.exercises[0]!.sets[0]!.segments[0]!.repStatus = 'approximate';
    const { observations, exclusions } = eligibleExerciseObservations([partial], REFERENCE);
    expect(observations).toHaveLength(0);
    expect(exclusions['inexact_repetitions']).toBe(1);
  });

  it('best-set selection is deterministic and independent of array ordering', () => {
    const a = session('2026-02-20', [{ load: 100, reps: 6 }, { load: 100, reps: 8 }]);
    const shuffled = session('2026-02-20', [{ load: 100, reps: 8 }, { load: 100, reps: 6 }]);
    const first = eligibleExerciseObservations([a], REFERENCE).observations[0]!;
    const second = eligibleExerciseObservations([shuffled], REFERENCE).observations[0]!;
    // best set = highest load, tie → highest reps: both orderings select 100x8
    expect(first.reps).toBe(8);
    expect(second.reps).toBe(8);
  });

  it('zero baseline never fabricates a percentage change', () => {
    // No baseline observations at all → baselineMedian null → pctChange null, insufficient evidence.
    const sessions = [
      session('2026-02-18', [{ load: 100, reps: 8 }]),
      session('2026-02-25', [{ load: 100, reps: 8 }])
    ];
    const ex = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE }).exercises[0]!;
    expect(ex.baselineMedian1RmKg).toBeNull();
    expect(ex.pctChange).toBeNull();
    expect(ex.classification).toBe('insufficient-evidence');
  });

  it('policy is versioned and configurable', () => {
    const result = assessAdaptivePerformance([], { referenceDate: REFERENCE });
    expect(result.policy.version).toBe('adaptive-baseline-v1');
    expect(result.policy).toEqual(defaultBaselinePolicy);
  });
});

describe('Milestone 1 unified adaptive decisions — directive §55 regressions', () => {
  const deterioratingHistory = [
    session('2026-01-05', [{ load: 100, reps: 8 }]),
    session('2026-01-19', [{ load: 100, reps: 8 }]),
    session('2026-02-02', [{ load: 100, reps: 8 }]),
    session('2026-02-18', [{ load: 100, reps: 6 }]),
    session('2026-02-25', [{ load: 100, reps: 6 }])
  ];

  it('single poor workout never triggers deload — median window requires distinct dates', () => {
    const sessions = [
      session('2026-01-05', [{ load: 100, reps: 8 }]),
      session('2026-01-19', [{ load: 100, reps: 8 }]),
      session('2026-02-02', [{ load: 100, reps: 8 }]),
      session('2026-02-18', [{ load: 100, reps: 8 }]),
      session('2026-02-25', [{ load: 100, reps: 2 }])  // one terrible day; median of [8,2] reps window = 120.0? median of e1rm values
    ];
    const assessment = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment });
    expect(decision.deloadProposal.proposed).toBe(false);
  });

  it('localized deterioration in one exercise does not propose deload', () => {
    const assessment = assessAdaptivePerformance(deterioratingHistory, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, recoveryEvidenceSufficient: true });
    expect(decision.deloadProposal.proposed).toBe(false);
    expect(decision.deloadProposal.reasons).toContain('deterioration_localized_insufficient_breadth_for_whole_body_fatigue');
    expect(decision.exerciseDecisions[0]?.decision).toBe('monitor');
  });

  it('missing recovery evidence remains unknown — never establishes fatigue', () => {
    const assessment = assessAdaptivePerformance(deterioratingHistory, { referenceDate: REFERENCE });
    // even with fabricated breadth, unknown recovery blocks
    // breadth requirement met artificially so the recovery gate is the deciding factor
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, minDeterioratedGroupsForDeload: 1 });
    expect(decision.deloadProposal.proposed).toBe(false);
    expect(decision.deloadProposal.reasons.some((r) => r.includes('recovery'))).toBe(true);
  });

  it('pain or recovery concern blocks overload even with measured progression', () => {
    const progressing = [
      session('2026-01-05', [{ load: 100, reps: 6 }]),
      session('2026-01-19', [{ load: 100, reps: 6 }]),
      session('2026-02-02', [{ load: 100, reps: 6 }]),
      session('2026-02-18', [{ load: 100, reps: 10 }]),
      session('2026-02-25', [{ load: 100, reps: 10 }])
    ];
    const assessment = assessAdaptivePerformance(progressing, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, painOrRecoveryConcern: true });
    expect(decision.exerciseDecisions[0]?.decision).toBe('hold');
    expect(decision.exerciseDecisions[0]?.reasons).toContain('pain_or_recovery_concern_blocks_overload');
  });

  it('stable strength during cutting is retention success, not failed progression', () => {
    const stable = [
      session('2026-01-05', [{ load: 100, reps: 8 }]),
      session('2026-01-19', [{ load: 100, reps: 8 }]),
      session('2026-02-02', [{ load: 100, reps: 8 }]),
      session('2026-02-18', [{ load: 100, reps: 8 }]),
      session('2026-02-25', [{ load: 100, reps: 8 }])
    ];
    const assessment = assessAdaptivePerformance(stable, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, phase: 'cut' });
    expect(decision.exerciseDecisions[0]?.decision).toBe('hold');
    expect(decision.exerciseDecisions[0]?.reasons).toContain('stable_strength_during_cut_is_successful_retention');
  });

  it('conflicting overload and deload recommendations are structurally impossible', () => {
    // Construct broad deterioration across 3+ groups by giving the exercise distinct semantics keys.
    const make = (date: string, reps: number, loadBasis: 'external_load' | 'machine_stack') => {
      const s = session(date, [{ load: 100, reps }]);
      s.exercises[0]!.sets[0]!.segments[0]!.loadBasis = loadBasis;
      return s;
    };
    const sessions: CanonicalWorkoutSession[] = [];
    for (const [d1, d2] of [['2026-01-05', '2026-01-06'], ['2026-01-19', '2026-01-20'], ['2026-02-02', '2026-02-03'], ['2026-02-18', '2026-02-19'], ['2026-02-25', '2026-02-26']] as const) {
      sessions.push(make(d1, d1.includes('02-1') || d1.includes('02-2') ? 6 : 8, 'external_load'));
      sessions.push(make(d2, d2.includes('02-1') || d2.includes('02-2') ? 6 : 8, 'machine_stack'));
    }
    const assessment = assessAdaptivePerformance(sessions, { referenceDate: REFERENCE });
    const decision = unifiedAdaptiveDecision({ referenceDate: REFERENCE, assessment, recoveryEvidenceSufficient: true, minDeterioratedGroupsForDeload: 2 });
    if (decision.deloadProposal.proposed) {
      expect(decision.exerciseDecisions.every((row) => row.decision !== 'overload')).toBe(true);
    }
    // Either way: no exercise may simultaneously carry overload while a deload is proposed.
    expect(!(decision.deloadProposal.proposed && decision.exerciseDecisions.some((row) => row.decision === 'overload'))).toBe(true);
  });
});
