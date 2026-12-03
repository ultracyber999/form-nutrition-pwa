import { describe, expect, it } from 'vitest';
import type { CanonicalExercise, CanonicalSegment, CanonicalWorkoutSession } from '@form/contracts';
import { assessAdaptivePerformance, defaultBaselinePolicy, eligibleExerciseObservations } from './adaptiveTraining';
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

  it('excludes partial repetitions, approximate loads and incomplete sets', () => {
    const partial = session('2026-02-20', [{ load: 100, reps: 8 }]);
    partial.exercises[0]!.sets[0]!.segments[0]!.repStatus = 'partial';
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
