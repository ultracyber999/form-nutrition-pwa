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
