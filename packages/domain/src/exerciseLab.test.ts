import { describe, expect, it } from 'vitest';
import type { CanonicalWorkoutSession } from '@form/contracts';
import { exerciseLabSeries } from './exerciseLab';
import { stableUuid } from './canonicalTraining';

const prov = { source: 'test' as const, sourceId: null, raw: null, confidence: 'explicit' as const };
function sess(date: string, sets: Array<{ load: number; reps: number; rir?: number | null }>): CanonicalWorkoutSession {
  return {
    schemaVersion: 1, revision: 0, id: stableUuid(`lab-${date}-${sets.length}`), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
    title: 'lab', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
    exercises: [{
      id: stableUuid(`labex-${date}`), ordinal: 1, displayNameHe: 'לחיצה', displayNameEn: 'Press', aliases: [], movementPattern: null, muscleTags: [],
      variant: 'flat', equipment: 'barbell', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
      sets: sets.map((row, index) => ({
        id: stableUuid(`labset-${date}-${index}`), ordinal: index + 1, kind: 'working' as const, performedAt: null, groupFailure: null, groupRir: row.rir ?? null, restAfterSeconds: null, status: 'complete' as const,
        segments: [{
          id: stableUuid(`labseg-${date}-${index}`), role: 'primary' as const, loadValue: row.load, loadUnit: 'kg' as const, loadBasis: 'external_load' as const, sidesPerformed: 1,
          barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: row.reps, countedFractionalReps: null, rawReportedReps: String(row.reps),
          repStatus: 'exact' as const, partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false, failure: null, rir: row.rir ?? null, notes: '', provenance: prov
        }],
        notes: '', provenance: prov
      })),
      provenance: prov
    }],
    notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
  } as CanonicalWorkoutSession;
}
const identity = { displayNameHe: 'לחיצה', displayNameEn: 'Press', equipment: 'barbell' };

describe('A4 exerciseLabSeries', () => {
  it('full working-set volume sums every set — never a best-observation subtotal', () => {
    // 3 sets 100kg × 8 = 2400 kg·reps exact; a best-set subtotal would be 800.
    const series = exerciseLabSeries([sess('2026-11-20', [{ load: 100, reps: 8 }, { load: 100, reps: 8 }, { load: 100, reps: 8 }])], identity, { referenceDate: '2026-12-01' });
    expect(series.volume[0]?.fullVolumeKg).toBe(2400);
  });
  it('exact/counted/estimated volume are separated', () => {
    const series = exerciseLabSeries([sess('2026-11-20', [{ load: 100, reps: 8 }])], identity, { referenceDate: '2026-12-01' });
    expect(series.volume[0]?.fullVolumeKg).not.toBeNull();
    expect(series.volume[0]).toHaveProperty('estimatedVolumeKg');
  });
  it('rir series preserves unknown as null without interpolation', () => {
    const series = exerciseLabSeries([
      sess('2026-11-18', [{ load: 100, reps: 8, rir: 2 }]),
      sess('2026-11-25', [{ load: 100, reps: 8 }]) // unknown rir
    ], identity, { referenceDate: '2026-12-01' });
    const values = series.rir.map((row) => row.rir);
    expect(values).toContain(2);
    expect(values).toContain(null);
  });
  it('estimated 1RM is computable only for exact evidence within rep bounds and never labeled measured', () => {
    // Epley: 100 × (1 + 8/30) = 126.7
    const series = exerciseLabSeries([sess('2026-11-20', [{ load: 100, reps: 8 }])], identity, { referenceDate: '2026-12-01' });
    expect(series.estimatedOneRepMax[0]?.valueKg).toBeCloseTo(126.7, 1);
    expect(series.estimatedOneRepMax[0]?.basedOnLoadKg).toBe(100);
  });
  it('week-over-week comparison requires strict previous week at matched load', () => {
    const series = exerciseLabSeries([
      sess('2026-11-16', [{ load: 100, reps: 8 }]), // week of 2026-11-15 (Sunday)
      sess('2026-11-23', [{ load: 100, reps: 9 }]), // week of 2026-11-22 — strict WoW exists
      sess('2026-12-07', [{ load: 100, reps: 10 }]) // week of 2026-12-06 — previous week empty → basis none
    ], identity, { referenceDate: '2026-12-10' });
    const wow = series.weekOverWeek.find((row) => row.week === '2026-11-22');
    expect(wow?.basis).toBe('week-over-week');
    expect(wow?.previousReps).toBe(8);
    expect(wow?.currentReps).toBe(9);
    const gap = series.weekOverWeek.find((row) => row.week === '2026-12-06');
    expect(gap?.basis).toBe('none');
    expect(gap?.previousReps).toBeNull();
  });
  it('future-dated sessions are excluded', () => {
    const series = exerciseLabSeries([sess('2027-01-01', [{ load: 100, reps: 8 }])], identity, { referenceDate: '2026-12-01' });
    expect(series.sets).toHaveLength(0);
  });
  it('every set links to its actual session and set ordinal', () => {
    const series = exerciseLabSeries([sess('2026-11-20', [{ load: 100, reps: 8 }, { load: 100, reps: 7 }])], identity, { referenceDate: '2026-12-01' });
    expect(series.sets).toHaveLength(2);
    expect(series.sets[1]?.setOrdinal).toBe(2);
    expect(series.sets[0]?.sessionId).toBeTruthy();
  });
});
