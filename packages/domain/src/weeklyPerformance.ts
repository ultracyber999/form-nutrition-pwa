import type { CanonicalWorkoutSession } from '@form/contracts';
import { addDays, diffDays } from './dates';
import { canonicalWorkoutMetrics } from './canonicalTraining';

// Weekly and longitudinal comparison engine — Milestone 2.
// Israeli week: Sunday–Saturday (configurable week start). All arithmetic operates on
// ISO local calendar dates, so DST transitions never shift boundaries: a local date
// is a civil calendar day, not a timestamp.

export type WeekStartDay = 0 | 1; // 0 = Sunday (Israeli default), 1 = Monday (configurable)

export function weekStartFor(localDate: string, weekStart: WeekStartDay = 0): string {
  const day = new Date(`${localDate}T00:00:00Z`).getUTCDay();
  const offset = (day - weekStart + 7) % 7;
  return addDays(localDate, -offset);
}

export type WeekSummary = {
  weekStart: string;
  weekEnd: string;
  completedSessions: number;
  fullRepVolumeKg: number | null;
  partialVolumeCoverage: boolean;
  exerciseCount: number;
  daysElapsedInWeek: number;
  isComplete: boolean;
};

export function summarizeWeek(
  sessions: CanonicalWorkoutSession[],
  weekStartDate: string,
  referenceDate: string,
  weekStart: WeekStartDay = 0
): WeekSummary {
  const start = weekStartFor(weekStartDate, weekStart);
  const end = addDays(start, 6);
  const rows = sessions.filter((session) => session.localDate >= start && session.localDate <= end && session.status === 'completed');
  let volume = 0;
  let anyVolume = false;
  let partial = false;
  const exercises = new Set<string>();
  for (const session of rows) {
    const metrics = canonicalWorkoutMetrics(session);
    if (metrics.fullVolumeKg !== null) { volume += metrics.fullVolumeKg; anyVolume = true; }
    if (!metrics.complete) partial = true;
    for (const exercise of session.exercises) exercises.add(exercise.displayNameHe || exercise.displayNameEn || 'unknown');
  }
  const daysElapsed = Math.min(diffDays(referenceDate, start) + 1, 7);
  return {
    weekStart: start, weekEnd: end,
    completedSessions: rows.length,
    fullRepVolumeKg: anyVolume ? volume : null,
    partialVolumeCoverage: partial,
    exerciseCount: exercises.size,
    daysElapsedInWeek: Math.max(0, daysElapsed),
    isComplete: end <= referenceDate
  };
}

export type WeekComparison = {
  current: WeekSummary;
  previous: WeekSummary;
  volumeDeltaPct: number | null;
  sessionsDelta: number;
  matchedWeekToDate: boolean;
  comparisonNote: string;
};

// Matched week-to-date: when the current week is still in progress, the previous week
// is truncated to the same weekdays so comparisons never punish an unfinished week.
export function compareWeeks(
  sessions: CanonicalWorkoutSession[],
  referenceDate: string,
  weekStart: WeekStartDay = 0
): WeekComparison {
  const currentStart = weekStartFor(referenceDate, weekStart);
  const currentEnd = addDays(currentStart, 6);
  const inProgress = currentEnd > referenceDate;
  const current = summarizeWeek(sessions, currentStart, referenceDate, weekStart);
  const previousStart = addDays(currentStart, -7);
  let previous: WeekSummary;
  let matched = false;
  if (inProgress) {
    // truncate previous week to the same number of elapsed weekdays
    const elapsed = diffDays(referenceDate, currentStart) + 1;
    const truncatedEnd = addDays(previousStart, elapsed - 1);
    const truncated = sessions.filter((session) => session.localDate >= previousStart && session.localDate <= truncatedEnd);
    previous = summarizeWeek(truncated, previousStart, truncatedEnd, weekStart);
    matched = true;
  } else {
    previous = summarizeWeek(sessions, previousStart, referenceDate, weekStart);
  }
  let volumeDeltaPct: number | null = null;
  if (current.fullRepVolumeKg !== null && previous.fullRepVolumeKg !== null && previous.fullRepVolumeKg > 0) {
    volumeDeltaPct = ((current.fullRepVolumeKg - previous.fullRepVolumeKg) / previous.fullRepVolumeKg) * 100;
  }
  return {
    current, previous, volumeDeltaPct,
    sessionsDelta: current.completedSessions - previous.completedSessions,
    matchedWeekToDate: matched,
    comparisonNote: matched ? 'matched week-to-date: previous week truncated to same weekdays' : 'completed-week comparison'
  };
}

export type WeeklyTrend = {
  weeks: WeekSummary[];
  lengthWeeks: number;
  volumeTrendPctPerWeek: number | null;
};

// Rolling N-week trend ending at the reference date. Weeks with zero completed
// sessions are preserved as explicit zero rows — never silently dropped.
export function weeklyTrendSeries(
  sessions: CanonicalWorkoutSession[],
  referenceDate: string,
  lengthWeeks: 4 | 8 | 12,
  weekStart: WeekStartDay = 0
): WeeklyTrend {
  const currentStart = weekStartFor(referenceDate, weekStart);
  const weeks: WeekSummary[] = [];
  for (let index = lengthWeeks - 1; index >= 0; index--) {
    const start = addDays(currentStart, -7 * index);
    weeks.push(summarizeWeek(sessions, start, referenceDate, weekStart));
  }
  const volumes = weeks.map((week) => week.fullRepVolumeKg).filter((value): value is number => value !== null);
  let trend: number | null = null;
  const first = volumes[0]; const last = volumes.at(-1);
  if (volumes.length >= 2 && first !== undefined && last !== undefined && first > 0) {
    trend = ((last - first) / first) * 100 / (volumes.length - 1);
  }
  return { weeks, lengthWeeks, volumeTrendPctPerWeek: trend };
}

// ——— AT-07: week-over-week exercise intelligence ———
// Per-comparable-exercise direct performance comparison. Recorded evidence only;
// missing states are explicit, never zero-filled or fabricated.

import { eligibleExerciseObservations, type EligibleObservation } from './adaptiveTraining';

export type ExerciseWeeklyComparison = {
  groupKey: string;
  status: 'compared' | 'not-trained-current' | 'not-trained-previous' | 'insufficient-evidence';
  current: { bestLoadKg: number | null; bestRepsAtLoad: number | null; workingSets: number; distinctDays: number; rirObservations: number; failureObservations: number };
  previous: { bestLoadKg: number | null; bestRepsAtLoad: number | null; workingSets: number; distinctDays: number; rirObservations: number; failureObservations: number };
  sameLoadRepChange: { loadKg: number; baselineReps: number; currentReps: number; absoluteChange: number; pctChange: number } | null;
  sameRepLoadChange: { reps: number; baselineLoadKg: number; currentLoadKg: number; absoluteChangeKg: number; pctChange: number } | null;
  qualifiedPR: boolean;
  volume: { currentKg: number | null; previousKg: number | null; coverageNote: string };
  evidenceDates: { current: string[]; previous: string[] };
};

function addDaysUtcWeekly(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type WeeklyComparisonMode = 'calendar-week' | 'rolling-7-day';

export function compareExerciseWeeks(
  sessions: CanonicalWorkoutSession[],
  referenceDate: string,
  input: { weekStartDay?: WeekStartDay; mode?: WeeklyComparisonMode; matchedWeekToDate?: boolean } = {}
): { exercises: ExerciseWeeklyComparison[]; window: { currentStart: string; currentEnd: string; previousStart: string; previousEnd: string; note: string } } {
  const weekStartDay: WeekStartDay = input.weekStartDay ?? 0;
  const mode = input.mode ?? 'calendar-week';
  let currentStart: string;
  let previousStart: string;
  let currentEnd = referenceDate;
  let previousEnd: string;
  let note: string;
  if (mode === 'rolling-7-day') {
    currentStart = addDaysUtcWeekly(referenceDate, -6);
    previousEnd = addDaysUtcWeekly(currentStart, -1);
    previousStart = addDaysUtcWeekly(previousEnd, -6);
    note = 'rolling-7-day-vs-prior-7-day';
  } else {
    currentStart = weekStartFor(referenceDate, weekStartDay);
    const elapsed = diffDays(referenceDate, currentStart) + 1;
    previousStart = addDaysUtcWeekly(currentStart, -7);
    const matched = input.matchedWeekToDate !== false && elapsed < 7;
    previousEnd = matched ? addDaysUtcWeekly(previousStart, elapsed - 1) : addDaysUtcWeekly(previousStart, 6);
    if (!matched) currentEnd = addDaysUtcWeekly(currentStart, 6) < referenceDate ? addDaysUtcWeekly(currentStart, 6) : referenceDate;
    note = matched ? 'matched-week-to-date' : 'completed-week-comparison';
  }
  // AT-07 fix: observations after referenceDate can never leak into either window.
  const { observations } = eligibleExerciseObservations(sessions, referenceDate);
  const inWindow = (row: EligibleObservation, start: string, end: string) => row.date >= start && row.date <= end && row.date <= referenceDate;
  const groups = new Map<string, EligibleObservation[]>();
  for (const row of observations) groups.set(row.groupKey, [...(groups.get(row.groupKey) ?? []), row]);
  const exercises: ExerciseWeeklyComparison[] = [];
  for (const [groupKey, rows] of groups) {
    const current = rows.filter((row) => inWindow(row, currentStart, currentEnd));
    const previous = rows.filter((row) => inWindow(row, previousStart, previousEnd));
    const summarize = (list: EligibleObservation[]) => {
      const best = [...list].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps)[0];
      return {
        bestLoadKg: best?.loadKg ?? null,
        bestRepsAtLoad: best?.reps ?? null,
        workingSets: list.length,
        distinctDays: new Set(list.map((row) => row.date)).size,
        rirObservations: list.filter((row) => row.rir !== null).length,
        failureObservations: 0
      };
    };
    // Direct same-load repetition change: loads present in both windows.
    let sameLoadRepChange: ExerciseWeeklyComparison['sameLoadRepChange'] = null;
    for (const currentRow of current) {
      const match = previous.filter((row) => row.loadKg === currentRow.loadKg).sort((a, b) => b.reps - a.reps)[0];
      if (!match) continue;
      if (!sameLoadRepChange || currentRow.loadKg > sameLoadRepChange.loadKg) {
        sameLoadRepChange = {
          loadKg: currentRow.loadKg, baselineReps: match.reps, currentReps: currentRow.reps,
          absoluteChange: currentRow.reps - match.reps,
          pctChange: match.reps > 0 ? ((currentRow.reps - match.reps) / match.reps) * 100 : 0
        };
      }
    }
    // Direct same-repetition load change.
    let sameRepLoadChange: ExerciseWeeklyComparison['sameRepLoadChange'] = null;
    for (const currentRow of current) {
      const match = previous.filter((row) => row.reps === currentRow.reps).sort((a, b) => b.loadKg - a.loadKg)[0];
      if (!match) continue;
      if (!sameRepLoadChange || currentRow.reps > sameRepLoadChange.reps) {
        sameRepLoadChange = {
          reps: currentRow.reps, baselineLoadKg: match.loadKg, currentLoadKg: currentRow.loadKg,
          absoluteChangeKg: currentRow.loadKg - match.loadKg,
          pctChange: match.loadKg > 0 ? ((currentRow.loadKg - match.loadKg) / match.loadKg) * 100 : 0
        };
      }
    }
    // Qualified PR: best current load exceeds every previous-window best at matched reps.
    const currentBest = [...current].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps)[0];
    const previousBest = [...previous].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps)[0];
    const qualifiedPR = !!(currentBest && previousBest && (currentBest.loadKg > previousBest.loadKg || (currentBest.loadKg === previousBest.loadKg && currentBest.reps > previousBest.reps)));
    const volume = (list: EligibleObservation[]) => list.length ? list.reduce((sum, row) => sum + row.loadKg * row.reps, 0) : null;
    const status: ExerciseWeeklyComparison['status'] = current.length === 0 && previous.length > 0 ? 'not-trained-current'
      : previous.length === 0 && current.length > 0 ? 'not-trained-previous'
      : current.length === 0 && previous.length === 0 ? 'insufficient-evidence'
      : 'compared';
    exercises.push({
      groupKey, status,
      current: summarize(current), previous: summarize(previous),
      sameLoadRepChange, sameRepLoadChange, qualifiedPR,
      volume: {
        currentKg: volume(current), previousKg: volume(previous),
        coverageNote: 'working-set-observation-subtotal-not-total-session-volume'
      },
      evidenceDates: { current: [...new Set(current.map((row) => row.date))].sort(), previous: [...new Set(previous.map((row) => row.date))].sort() }
    });
  }
  return {
    exercises: exercises.filter((row) => row.status !== 'insufficient-evidence').sort((a, b) => a.groupKey.localeCompare(b.groupKey)),
    window: { currentStart, currentEnd, previousStart, previousEnd, note }
  };
}

// AT-07: multi-week exercise trend (4/8/12 weeks) — missing calendar weeks are explicit
// zero-evidence weeks, never compressed; trend rates divide by elapsed calendar weeks.
export function exerciseWeeklyTrend(
  sessions: CanonicalWorkoutSession[],
  referenceDate: string,
  weeksBack: 4 | 8 | 12,
  input: { weekStartDay?: WeekStartDay } = {}
): { weeks: Array<{ weekStart: string; byGroup: Record<string, { bestLoadKg: number | null; bestReps: number | null; workingSets: number; trained: boolean }> }>; note: string } {
  const weekStartDay: WeekStartDay = input.weekStartDay ?? 0;
  const currentStart = weekStartFor(referenceDate, weekStartDay);
  const { observations } = eligibleExerciseObservations(sessions, referenceDate);
  const weeks: Array<{ weekStart: string; byGroup: Record<string, { bestLoadKg: number | null; bestReps: number | null; workingSets: number; trained: boolean }> }> = [];
  for (let index = weeksBack - 1; index >= 0; index--) {
    const start = addDaysUtcWeekly(currentStart, -7 * index);
    const end = addDaysUtcWeekly(start, 6);
    const inWeek = observations.filter((row) => row.date >= start && row.date <= end && row.date <= referenceDate);
    const byGroup: Record<string, { bestLoadKg: number | null; bestReps: number | null; workingSets: number; trained: boolean }> = {};
    const groups = new Map<string, EligibleObservation[]>();
    for (const row of inWeek) groups.set(row.groupKey, [...(groups.get(row.groupKey) ?? []), row]);
    for (const [groupKey, list] of groups) {
      const best = [...list].sort((a, b) => b.loadKg - a.loadKg || b.reps - a.reps)[0];
      byGroup[groupKey] = { bestLoadKg: best?.loadKg ?? null, bestReps: best?.reps ?? null, workingSets: list.length, trained: true };
    }
    weeks.push({ weekStart: start, byGroup });
  }
  return { weeks, note: 'missing-calendar-weeks-explicit-never-compressed' };
}
