import { describe, expect, it } from 'vitest';
import type { CanonicalWorkoutSession } from '@form/contracts';
import { compareExerciseWeeks, exerciseWeeklyTrend } from './weeklyPerformance';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
function session(date: string, load: number, reps: number): CanonicalWorkoutSession {
  return {
    schemaVersion: 1, revision: 0, id: stableUuid(`wx-${date}-${load}-${reps}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
    title: 't', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
    exercises: [{
      id: stableUuid(`wxe-${date}`), ordinal: 1, displayNameHe: 'x', displayNameEn: 'Bench', aliases: [], movementPattern: null, muscleTags: [],
      variant: null, equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
      sets: [{
        id: stableUuid(`wxs-${date}`), ordinal: 1, kind: 'working', performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete',
        segments: [{
          id: stableUuid(`wxg-${date}`), role: 'primary', loadValue: load, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
          barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: reps, countedFractionalReps: null, rawReportedReps: String(reps),
          repStatus: 'exact', partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir: 2, notes: '', provenance: prov
        }],
        notes: '', provenance: prov
      }],
      provenance: prov
    }],
    notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
  } as CanonicalWorkoutSession;
}

// 2026-03-01 is a Sunday — week starts 2026-03-01; previous week 2026-02-22..28.
describe('AT-07 week-over-week exercise intelligence', () => {
  it('compares per-exercise direct metrics between current and previous week', () => {
    const sessions = [
      session('2026-02-23', 100, 8),  // previous week
      session('2026-02-25', 100, 8),
      session('2026-03-02', 100, 10)  // current week
    ];
    const result = compareExerciseWeeks(sessions, '2026-03-07');
    const ex = result.exercises[0]!;
    expect(ex.status).toBe('compared');
    expect(ex.sameLoadRepChange).not.toBeNull();
    expect(ex.sameLoadRepChange?.loadKg).toBe(100);
    expect(ex.sameLoadRepChange?.baselineReps).toBe(8);
    expect(ex.sameLoadRepChange?.currentReps).toBe(10);
    expect(ex.sameLoadRepChange?.absoluteChange).toBe(2);
    expect(ex.sameLoadRepChange?.pctChange).toBeCloseTo(25, 1);
    expect(ex.current.workingSets).toBe(1);
    expect(ex.previous.workingSets).toBe(2);
    expect(ex.current.rirObservations).toBe(1);
  });

  it('same-repetition load change is reported independently', () => {
    const sessions = [
      session('2026-02-24', 100, 8),
      session('2026-03-02', 105, 8)
    ];
    const ex = compareExerciseWeeks(sessions, '2026-03-07').exercises[0]!;
    expect(ex.sameRepLoadChange?.baselineLoadKg).toBe(100);
    expect(ex.sameRepLoadChange?.currentLoadKg).toBe(105);
    expect(ex.sameRepLoadChange?.absoluteChangeKg).toBe(5);
  });

  it('not-trained states are explicit rather than zero-filled', () => {
    const sessions = [session('2026-02-24', 100, 8)];  // previous only
    const ex = compareExerciseWeeks(sessions, '2026-03-07').exercises[0]!;
    expect(ex.status).toBe('not-trained-current');
    expect(ex.current.workingSets).toBe(0);
  });

  it('future-dated observations never leak into historical week analysis (QA regression 9)', () => {
    const sessions = [
      session('2026-02-24', 100, 8),
      session('2026-03-02', 100, 8),
      session('2026-03-09', 200, 20)  // future — must never appear
    ];
    const result = compareExerciseWeeks(sessions, '2026-03-07');
    const ex = result.exercises[0]!;
    expect(ex.current.bestLoadKg).toBe(100);
    expect(ex.evidenceDates.current.every((d) => d <= '2026-03-07')).toBe(true);
  });

  it('rolling-7-day mode compares trailing windows', () => {
    const sessions = [session('2026-02-20', 100, 8), session('2026-02-27', 100, 9)];
    const result = compareExerciseWeeks(sessions, '2026-03-01', { mode: 'rolling-7-day' });
    expect(result.window.note).toBe('rolling-7-day-vs-prior-7-day');
    expect(result.window.currentStart).toBe('2026-02-23');
    expect(result.window.previousStart).toBe('2026-02-16');
  });

  it('multi-week trend keeps missing calendar weeks explicit — never compressed (QA regression 10)', () => {
    const sessions = [session('2026-02-24', 100, 8)];
    const trend = exerciseWeeklyTrend(sessions, '2026-03-01', 4);
    expect(trend.weeks.length).toBe(4);
    const emptyWeeks = trend.weeks.filter((week) => Object.keys(week.byGroup).length === 0);
    expect(emptyWeeks.length).toBeGreaterThan(0);  // weeks without training remain as explicit empty rows
    expect(trend.note).toBe('missing-calendar-weeks-explicit-never-compressed');
  });

  it('qualified PR detection: current best exceeds previous best', () => {
    const sessions = [session('2026-02-24', 100, 8), session('2026-03-02', 102.5, 8)];
    const ex = compareExerciseWeeks(sessions, '2026-03-07').exercises[0]!;
    expect(ex.qualifiedPR).toBe(true);
  });
});
