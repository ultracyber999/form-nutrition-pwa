import { describe, expect, it } from 'vitest';
import type { CanonicalWorkoutSession } from '@form/contracts';
import { compareWeeks, weekStartFor, weeklyTrendSeries, summarizeWeek } from './weeklyPerformance';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };

function workout(date: string, load = 100, reps = 8, sets = 3): CanonicalWorkoutSession {
  return {
    schemaVersion: 1, revision: 0, id: stableUuid(`w-${date}-${load}-${reps}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
    title: 't', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
    exercises: [{
      id: stableUuid(`e-${date}`), ordinal: 1, displayNameHe: 'סקוואט', displayNameEn: 'Squat', aliases: [], movementPattern: null, muscleTags: [],
      variant: null, equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
      sets: Array.from({ length: sets }, (_, i) => ({
        id: stableUuid(`s-${date}-${i}`), ordinal: i + 1, kind: 'working' as const, performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete' as const,
        segments: [{
          id: stableUuid(`seg-${date}-${i}`), role: 'primary' as const, loadValue: load, loadUnit: 'kg' as const, loadBasis: 'external_load' as const, sidesPerformed: 2,
          barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: reps, countedFractionalReps: null, rawReportedReps: String(reps),
          repStatus: 'exact' as const, partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir: null, notes: '', provenance: prov
        }],
        notes: '', provenance: prov
      })),
      provenance: prov
    }],
    notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
  } as CanonicalWorkoutSession;
}

describe('Milestone 2 weekly analytics — independent fixtures', () => {
  it('Israeli week starts Sunday: boundary dates map correctly', () => {
    // 2026-03-01 is a Sunday; 2026-02-28 Saturday belongs to previous week
    expect(weekStartFor('2026-03-01', 0)).toBe('2026-03-01');
    expect(weekStartFor('2026-02-28', 0)).toBe('2026-02-22');
    expect(weekStartFor('2026-03-04', 0)).toBe('2026-03-01');
    // Monday-start configuration
    expect(weekStartFor('2026-03-04', 1)).toBe('2026-03-02');
    expect(weekStartFor('2026-03-01', 1)).toBe('2026-02-23');
  });

  it('DST transition weeks keep exact civil-date boundaries', () => {
    // Israel DST spring forward: 2026-03-27. Week containing it must still be Sunday–Saturday 7 civil days.
    const start = weekStartFor('2026-03-27', 0);
    expect(start).toBe('2026-03-22');
    const summary = summarizeWeek([workout('2026-03-27')], start, '2026-03-28');
    expect(summary.weekStart).toBe('2026-03-22');
    expect(summary.weekEnd).toBe('2026-03-28');
    expect(summary.completedSessions).toBe(1);
  });

  it('matched week-to-date truncates previous week to same weekdays', () => {
    // reference Wednesday 2026-03-04 (week started Sunday 03-01). Previous week 02-22..02-28 truncated to Sun–Wed.
    const sessions = [
      workout('2026-03-02'),  // current week Mon
      workout('2026-02-23'),  // previous week Mon — inside matched window
      workout('2026-02-27')   // previous week Fri — OUTSIDE matched window
    ];
    const cmp = compareWeeks(sessions, '2026-03-04');
    expect(cmp.matchedWeekToDate).toBe(true);
    expect(cmp.current.completedSessions).toBe(1);
    expect(cmp.previous.completedSessions).toBe(1); // Friday session excluded
    expect(cmp.sessionsDelta).toBe(0);
  });

  it('completed-week comparison uses full weeks', () => {
    const sessions = [workout('2026-03-02'), workout('2026-02-27')];
    // reference Saturday 2026-03-07 — current week complete
    const cmp = compareWeeks(sessions, '2026-03-07');
    expect(cmp.matchedWeekToDate).toBe(false);
    expect(cmp.previous.completedSessions).toBe(1); // Friday Feb 27 inside full previous week
  });

  it('volume delta percentage independently calculated', () => {
    // external_load basis with null barMass: normalized load = 100kg exactly (independently verified semantics).
    // full volume per session = 3*100*8 = 2400 kg·reps
    const sessions = [workout('2026-03-02'), workout('2026-02-23'), workout('2026-02-25')];
    const cmp = compareWeeks(sessions, '2026-03-04');
    expect(cmp.current.fullRepVolumeKg).toBe(2400);
    expect(cmp.previous.fullRepVolumeKg).toBe(4800);
    expect(cmp.volumeDeltaPct).toBeCloseTo(-50, 5);
  });

  it('missing training weeks appear as explicit zero rows in trend series', () => {
    const series = weeklyTrendSeries([workout('2026-03-02')], '2026-03-04', 4);
    expect(series.weeks).toHaveLength(4);
    expect(series.weeks.filter((w) => w.completedSessions === 0)).toHaveLength(3);
    expect(series.weeks[3]?.completedSessions).toBe(1);
  });

  it('trend percentage uses first-to-last volume slope per week', () => {
    const sessions = [
      workout('2026-02-09', 100, 8, 3),   // week 1 (Feb 8 start): 2400
      workout('2026-03-02', 200, 8, 3)    // week 4: 4800
    ];
    const series = weeklyTrendSeries(sessions, '2026-03-04', 4);
    // volumes present: [2400, 4800]; slope = (4800-2400)/2400*100/(2-1) = 100%/week
    expect(series.volumeTrendPctPerWeek).toBeCloseTo(100, 5);
  });

  it('zero-volume previous week never fabricates a percentage', () => {
    const cmp = compareWeeks([workout('2026-03-02')], '2026-03-04');
    expect(cmp.previous.fullRepVolumeKg).toBeNull();
    expect(cmp.volumeDeltaPct).toBeNull();
  });
});
