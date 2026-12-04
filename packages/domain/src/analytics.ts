import type { DailyCheckin, DiaryDay, FoodEntry, Goal, Measurement, NutritionPlan } from '@form/contracts';
import { addDays, compareDates, diffDays } from './dates';
import { sumEntryNutrients } from './nutrition';

export type DailyWeightPoint = {
  localDate: string;
  valueKg: number;
  measurementId: string;
  source: Measurement['source'];
  measuredAt: string;
};

export function preferredDailyMeasurements(measurements: Measurement[], type: Measurement['type'] = 'weight'): DailyWeightPoint[] {
  const active = measurements.filter((measurement) => measurement.type === type && measurement.deletedAt === null);
  const byDate = new Map<string, Measurement[]>();
  for (const measurement of active) {
    const list = byDate.get(measurement.localDate) ?? [];
    list.push(measurement);
    byDate.set(measurement.localDate, list);
  }
  return [...byDate.entries()].map(([localDate, rows]) => {
    const selected = rows.find((row) => row.preferred) ?? [...rows].sort((a, b) => b.measuredAt.localeCompare(a.measuredAt))[0];
    if (!selected) throw new Error('unreachable measurement selection');
    return { localDate, valueKg: selected.value, measurementId: selected.id, source: selected.source, measuredAt: selected.measuredAt };
  }).sort((a, b) => compareDates(a.localDate, b.localDate));
}

export function trailingAverage(points: DailyWeightPoint[], endDate: string, lengthDays = 7, minCoverage = 4): { average: number | null; coverage: number; points: DailyWeightPoint[] } {
  const start = addDays(endDate, -(lengthDays - 1));
  const window = points.filter((point) => compareDates(point.localDate, start) >= 0 && compareDates(point.localDate, endDate) <= 0);
  const coverage = window.length;
  return {
    average: coverage >= minCoverage ? window.reduce((sum, point) => sum + point.valueKg, 0) / coverage : null,
    coverage,
    points: window
  };
}

export type RangeKey = '7d' | '30d' | '90d' | 'all' | 'week' | 'prev-week' | '180d' | '365d';

export function filterRange<T extends { localDate: string }>(rows: T[], endDate: string, range: RangeKey): T[] {
  if (range === 'all') return rows;
  if (range === 'week' || range === 'prev-week') {
    // Sunday-start calendar week (Israeli locale), computed on the owner's local dates.
    const end = new Date(`${endDate}T00:00:00Z`);
    const dow = end.getUTCDay(); // 0 = Sunday
    const weekStart = new Date(end);
    weekStart.setUTCDate(end.getUTCDate() - dow - (range === 'prev-week' ? 7 : 0));
    const weekEnd = new Date(weekStart);
    weekEnd.setUTCDate(weekStart.getUTCDate() + 6);
    const start = weekStart.toISOString().slice(0, 10);
    const finish = weekEnd.toISOString().slice(0, 10);
    return rows.filter((row) => row.localDate >= start && row.localDate <= finish);
  }
  const days = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : range === '180d' ? 180 : 365;
  const start = new Date(new Date(`${endDate}T00:00:00Z`).getTime() - (days - 1) * 86400000).toISOString().slice(0, 10);
  return rows.filter((row) => row.localDate >= start && row.localDate <= endDate);
}

export function completeDayIntakes(entries: FoodEntry[], diaryDays: DiaryDay[]): Array<{ localDate: string; kcal: number; proteinG: number; completeEnergy: boolean }> {
  const completeDates = new Set(diaryDays.filter((day) => day.completionState === 'complete' && day.completionRevision === day.foodRevision).map((day) => day.localDate));
  const byDate = new Map<string, FoodEntry[]>();
  for (const entry of entries) {
    if (!completeDates.has(entry.localDate)) continue;
    const list = byDate.get(entry.localDate) ?? [];
    list.push(entry);
    byDate.set(entry.localDate, list);
  }
  return [...byDate.entries()].map(([localDate, rows]) => {
    const totals = sumEntryNutrients(rows);
    return { localDate, kcal: totals.totals.kcal, proteinG: totals.totals.proteinG, completeEnergy: totals.complete.kcal };
  }).sort((a, b) => compareDates(a.localDate, b.localDate));
}

export function goalProgress(goal: Goal | null, latestWeightKg: number | null): { ratio: number | null; clampedPercent: number | null; signedChangeKg: number | null } {
  if (!goal || latestWeightKg === null) return { ratio: null, clampedPercent: null, signedChangeKg: null };
  const denominator = goal.baselineKg - goal.targetKg;
  const signedChangeKg = latestWeightKg - goal.baselineKg;
  if (denominator === 0) return { ratio: null, clampedPercent: null, signedChangeKg };
  const ratio = (goal.baselineKg - latestWeightKg) / denominator;
  return { ratio, clampedPercent: Math.max(0, Math.min(100, ratio * 100)), signedChangeKg };
}

export function coverageCounts(dates: string[], measurements: Measurement[], diaryDays: DiaryDay[], checkins: DailyCheckin[]): {
  weightDays: number;
  completeFoodDays: number;
  stepDays: number;
  sleepDays: number;
} {
  const dateSet = new Set(dates);
  const weightDays = new Set(measurements.filter((m) => m.type === 'weight' && m.deletedAt === null && dateSet.has(m.localDate)).map((m) => m.localDate)).size;
  const completeFoodDays = diaryDays.filter((d) => dateSet.has(d.localDate) && d.completionState === 'complete' && d.completionRevision === d.foodRevision).length;
  const stepDays = checkins.filter((c) => dateSet.has(c.localDate) && c.steps !== null).length;
  const sleepDays = checkins.filter((c) => dateSet.has(c.localDate) && c.sleepMinutes !== null).length;
  return { weightDays, completeFoodDays, stepDays, sleepDays };
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function adherenceWithinTarget(intakes: Array<{ localDate: string; kcal: number; completeEnergy: boolean }>, plan: NutritionPlan, toleranceKcal = 150): { eligibleDays: number; adherentDays: number; meanKcal: number | null } {
  const valid = intakes.filter((intake) => intake.completeEnergy);
  const adherentDays = valid.filter((intake) => Math.abs(intake.kcal - plan.kcal) <= toleranceKcal).length;
  return { eligibleDays: valid.length, adherentDays, meanKcal: mean(valid.map((intake) => intake.kcal)) };
}

export function daysSince(latestDate: string | null, asOfDate: string): number | null {
  return latestDate === null ? null : diffDays(asOfDate, latestDate);
}

export type RangeSelection = RangeKey | 'custom';

// PE-02/03: one authoritative date-range resolver. Every surface consumes the same
// boundaries — charts, KPIs, exercise reports, adherence and assistant queries.
export interface ResolvedDateRange {
  key: RangeSelection;
  startDate: string;
  endDate: string;
  referenceDate: string;
  comparisonStartDate: string | null;
  comparisonEndDate: string | null;
  periodComplete: boolean;
  timezone: string;
  weekStartDay: 'sunday';
}

const DAY_MS = 86400000;
function shift(date: string, days: number): string {
  return new Date(new Date(`${date}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function resolveDateRange(key: RangeSelection, referenceDate: string, timezone: string, custom?: { startDate: string; endDate: string }): ResolvedDateRange {
  const base = { key, referenceDate, timezone, weekStartDay: 'sunday' as const };
  if (key === 'custom') {
    if (!custom || custom.startDate > custom.endDate) throw new Error('invalid custom range');
    const span = Math.round((new Date(`${custom.endDate}T00:00:00Z`).getTime() - new Date(`${custom.startDate}T00:00:00Z`).getTime()) / DAY_MS) + 1;
    return { ...base, startDate: custom.startDate, endDate: custom.endDate,
      comparisonStartDate: shift(custom.startDate, -span), comparisonEndDate: shift(custom.endDate, -span),
      periodComplete: custom.endDate <= referenceDate };
  }
  if (key === 'all') {
    return { ...base, startDate: '0000-01-01', endDate: referenceDate, comparisonStartDate: null, comparisonEndDate: null, periodComplete: true };
  }
  if (key === 'week' || key === 'prev-week') {
    const ref = new Date(`${referenceDate}T00:00:00Z`);
    const dow = ref.getUTCDay();
    const start = shift(referenceDate, -dow - (key === 'prev-week' ? 7 : 0));
    const end = shift(start, 6);
    // Comparison: immediately preceding calendar week of identical shape.
    return { ...base, startDate: start, endDate: end,
      comparisonStartDate: shift(start, -7), comparisonEndDate: shift(end, -7),
      periodComplete: end <= referenceDate };
  }
  const days = key === '7d' ? 7 : key === '30d' ? 30 : key === '90d' ? 90 : key === '180d' ? 180 : 365;
  const start = shift(referenceDate, -(days - 1));
  return { ...base, startDate: start, endDate: referenceDate,
    comparisonStartDate: shift(start, -days), comparisonEndDate: shift(referenceDate, -days),
    periodComplete: true };
}
