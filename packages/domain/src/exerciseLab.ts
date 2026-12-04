// A4: authoritative per-exercise lab analytics. Visualization components consume these
// typed outputs — no business logic in components. Every series preserves missing-data
// semantics; nothing is interpolated and no best-observation subtotal is labeled total.
import type { CanonicalWorkoutSession } from '@form/contracts';
import { canonicalWorkoutMetrics, normalizeLoadKg } from './canonicalTraining';

export type ExerciseSetEvidence = {
  sessionId: string;
  date: string;
  exerciseOrdinal: number;
  setOrdinal: number;
  loadKg: number | null;
  fullReps: number | null;
  countedReps: number | null;
  rir: number | null;
  exact: boolean;
};

export type ExerciseVolumePoint = {
  date: string;
  sessionId: string;
  fullVolumeKg: number | null;
  countedVolumeKg: number | null;
  estimatedVolumeKg: number | null;
  complete: boolean;
};

export type ExerciseLabSeries = {
  key: string;
  displayNameHe: string;
  equipment: string;
  // Set-level evidence — every working set, linked to its actual workout/exercise/set.
  sets: ExerciseSetEvidence[];
  // Full working-set volume per session with exact/counted/estimated separation.
  volume: ExerciseVolumePoint[];
  // RIR series — unknown values preserved as null, never interpolated.
  rir: Array<{ date: string; sessionId: string; setOrdinal: number; rir: number | null }>;
  // Estimated 1RM (Epley) — explicitly labeled estimate, only where exact load+reps exist and reps <= 12.
  estimatedOneRepMax: Array<{ date: string; sessionId: string; valueKg: number; basedOnLoadKg: number; basedOnReps: number }>;
  // Qualified PR markers: maximal exact load at exact reps per date.
  prMarkers: Array<{ date: string; sessionId: string; loadKg: number; reps: number }>;
  // Week-over-week comparison at matched load: strict previous-week basis only.
  weekOverWeek: Array<{ week: string; loadKg: number; currentReps: number; previousReps: number | null; basis: 'week-over-week' | 'none' }>;
};

function weekStartSunday(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}

export function exerciseLabSeries(
  sessions: CanonicalWorkoutSession[],
  identity: { displayNameHe: string; displayNameEn: string | null; equipment: string },
  input: { referenceDate: string }
): ExerciseLabSeries {
  const matches = (exercise: CanonicalWorkoutSession['exercises'][number]) =>
    exercise.displayNameHe.trim().toLowerCase() === identity.displayNameHe.trim().toLowerCase()
    && exercise.equipment.trim().toLowerCase() === identity.equipment.trim().toLowerCase()
    && (identity.displayNameEn === null || (exercise.displayNameEn ?? '').trim().toLowerCase() === identity.displayNameEn.trim().toLowerCase());

  const sets: ExerciseSetEvidence[] = [];
  const volume: ExerciseVolumePoint[] = [];
  const rir: ExerciseLabSeries['rir'] = [];
  const e1rm: ExerciseLabSeries['estimatedOneRepMax'] = [];
  const prs: ExerciseLabSeries['prMarkers'] = [];

  const eligible = sessions
    .filter((session) => session.status === 'completed' && session.localDate <= input.referenceDate)
    .sort((a, b) => a.localDate.localeCompare(b.localDate));

  for (const session of eligible) {
    for (const exercise of session.exercises) {
      if (!matches(exercise)) continue;
      const metrics = canonicalWorkoutMetrics({ ...session, exercises: [exercise] });
      volume.push({
        date: session.localDate,
        sessionId: session.id,
        fullVolumeKg: metrics.fullVolumeKg,
        countedVolumeKg: metrics.countedVolumeKg,
        estimatedVolumeKg: metrics.estimatedVolumeKg,
        complete: metrics.complete
      });
      let bestLoad = 0;
      let bestReps = 0;
      for (const set of exercise.sets) {
        if (set.kind === 'warmup' || set.status !== 'complete') continue;
        for (const segment of set.segments) {
          if (segment.role !== 'primary') continue;
          const loadKg = normalizeLoadKg(segment);
          const exactFacts = segment.repStatus === 'exact' && !segment.loadApproximate;
          sets.push({
            sessionId: session.id,
            date: session.localDate,
            exerciseOrdinal: exercise.ordinal,
            setOrdinal: set.ordinal,
            loadKg,
            fullReps: exactFacts ? segment.fullReps : null,
            countedReps: exactFacts && segment.fullReps !== null ? segment.fullReps + (segment.countedFractionalReps ?? 0) : null,
            rir: segment.rir ?? set.groupRir ?? null,
            exact: exactFacts && loadKg !== null
          });
          rir.push({ date: session.localDate, sessionId: session.id, setOrdinal: set.ordinal, rir: segment.rir ?? set.groupRir ?? null });
          // Epley e1RM — estimate label is mandatory in every consumer.
          if (exactFacts && loadKg !== null && segment.fullReps !== null && segment.fullReps >= 1 && segment.fullReps <= 12) {
            e1rm.push({ date: session.localDate, sessionId: session.id, valueKg: Math.round(loadKg * (1 + segment.fullReps / 30) * 10) / 10, basedOnLoadKg: loadKg, basedOnReps: segment.fullReps });
          }
          if (exactFacts && loadKg !== null && segment.fullReps !== null && loadKg * segment.fullReps > bestLoad * bestReps) {
            bestLoad = loadKg;
            bestReps = segment.fullReps;
          }
        }
      }
      if (bestLoad > 0) prs.push({ date: session.localDate, sessionId: session.id, loadKg: bestLoad, reps: bestReps });
    }
  }

  // Strict week-over-week at matched load — never last-available. Missing previous week = basis 'none'.
  const byWeek = new Map<string, ExerciseSetEvidence[]>();
  for (const set of sets) {
    const key = weekStartSunday(set.date);
    byWeek.set(key, [...(byWeek.get(key) ?? []), set]);
  }
  const weeks = [...byWeek.keys()].sort();
  const weekOverWeek: ExerciseLabSeries['weekOverWeek'] = [];
  for (const week of weeks) {
    const prevWeek = new Date(new Date(`${week}T00:00:00Z`).getTime() - 7 * 86400000).toISOString().slice(0, 10);
    const curSets = byWeek.get(week) ?? [];
    const prevSets = byWeek.get(prevWeek) ?? [];
    const curBest = new Map<number, number>();
    for (const set of curSets) {
      if (set.loadKg === null || set.fullReps === null) continue;
      curBest.set(set.loadKg, Math.max(curBest.get(set.loadKg) ?? 0, set.fullReps));
    }
    const prevBest = new Map<number, number>();
    for (const set of prevSets) {
      if (set.loadKg === null || set.fullReps === null) continue;
      prevBest.set(set.loadKg, Math.max(prevBest.get(set.loadKg) ?? 0, set.fullReps));
    }
    for (const [loadKg, currentReps] of curBest) {
      weekOverWeek.push({
        week,
        loadKg,
        currentReps,
        previousReps: prevBest.get(loadKg) ?? null,
        basis: prevBest.has(loadKg) ? 'week-over-week' : 'none'
      });
    }
  }

  return {
    key: `${identity.displayNameHe}|${identity.equipment}`,
    displayNameHe: identity.displayNameHe,
    equipment: identity.equipment,
    sets, volume, rir, estimatedOneRepMax: e1rm, prMarkers: prs, weekOverWeek
  };
}

// ——— A4: domain-level exercise×week heatmap ———
// Extracted from the component: strict week-over-week matched-load comparison preferred,
// last-available comparison explicitly labeled, cross-load never classifies.
export type HeatmapCellState = 'improved' | 'stable' | 'declined' | 'not-trained' | 'insufficient' | 'deload' | 'last-available-improved' | 'last-available-stable' | 'last-available-declined';
export type HeatmapCell = {
  week: string;
  state: HeatmapCellState;
  reps: number | null;
  priorReps: number | null;
  loadKg: number | null;
  basis: 'week-over-week' | 'last-available' | 'none';
  priorDate: string | null;
  currentDate: string | null;
};
export type HeatmapRow = { key: string; name: string; cells: HeatmapCell[] };

export function exerciseWeekHeatmap(
  timelines: Array<{ key: string; exerciseName: string; points: Array<{ date: string; loadKg: number; reps: number }> }>,
  input: { referenceDate: string; weeks: number; deloadWeeks?: Set<string> }
): { weekKeys: string[]; rows: HeatmapRow[] } {
  const weekKeys: string[] = [];
  const cursor = new Date(`${input.referenceDate}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() - cursor.getUTCDay());
  for (let index = 0; index < input.weeks; index++) {
    weekKeys.unshift(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() - 7);
  }
  const rows = timelines.map((timeline) => {
    const cells = weekKeys.map((week): HeatmapCell => {
      const weekEnd = new Date(new Date(`${week}T00:00:00Z`).getTime() + 6 * 86400000).toISOString().slice(0, 10);
      const inWeek = timeline.points.filter((point) => point.date >= week && point.date <= weekEnd);
      const prevWeekStart = new Date(new Date(`${week}T00:00:00Z`).getTime() - 7 * 86400000).toISOString().slice(0, 10);
      const prevWeekEnd = new Date(new Date(`${week}T00:00:00Z`).getTime() - 86400000).toISOString().slice(0, 10);
      const inPrevWeek = timeline.points.filter((point) => point.date >= prevWeekStart && point.date <= prevWeekEnd);
      const isDeload = input.deloadWeeks?.has(week) ?? false;
      if (inWeek.length === 0) return { week, state: 'not-trained', reps: null, priorReps: null, loadKg: null, basis: 'none', priorDate: null, currentDate: null };
      const bestAtLoad = (rows: typeof inWeek) => {
        const byLoad = new Map<number, { reps: number; date: string }>();
        for (const point of rows) {
          const existing = byLoad.get(point.loadKg);
          if (!existing || point.reps > existing.reps) byLoad.set(point.loadKg, { reps: point.reps, date: point.date });
        }
        return byLoad;
      };
      const curLoads = bestAtLoad(inWeek);
      const prevLoads = bestAtLoad(inPrevWeek);
      const wowCandidates = [...curLoads.keys()].filter((load) => prevLoads.has(load));
      let load: number | null = null;
      let basis: HeatmapCell['basis'] = 'none';
      if (wowCandidates.length) {
        load = wowCandidates.sort((a, b) => (curLoads.get(b)?.reps ?? 0) - (curLoads.get(a)?.reps ?? 0))[0] ?? null;
        basis = 'week-over-week';
      } else {
        const histCandidates = [...curLoads.keys()].filter((l) => timeline.points.some((point) => point.loadKg === l && point.date < week));
        if (histCandidates.length) {
          load = histCandidates.sort((a, b) => (curLoads.get(b)?.reps ?? 0) - (curLoads.get(a)?.reps ?? 0))[0] ?? null;
          basis = 'last-available';
        } else {
          load = [...curLoads.keys()].sort((a, b) => (curLoads.get(b)?.reps ?? 0) - (curLoads.get(a)?.reps ?? 0))[0] ?? null;
        }
      }
      if (load === null) return { week, state: 'not-trained', reps: null, priorReps: null, loadKg: null, basis: 'none', priorDate: null, currentDate: null };
      const current = curLoads.get(load) ?? null;
      const reps = current?.reps ?? null;
      if (basis === 'none') {
        return { week, state: isDeload ? 'deload' : 'insufficient', reps, priorReps: null, loadKg: load, basis, priorDate: null, currentDate: current?.date ?? null };
      }
      const prior = basis === 'week-over-week'
        ? prevLoads.get(load) ?? null
        : (() => {
            const point = timeline.points.filter((row) => row.loadKg === load && row.date < week).at(-1);
            return point ? { reps: point.reps, date: point.date } : null;
          })();
      if (!prior) return { week, state: 'insufficient', reps, priorReps: null, loadKg: load, basis, priorDate: null, currentDate: current?.date ?? null };
      const delta = (reps ?? 0) - prior.reps;
      const baseState: HeatmapCellState = delta > 0 ? 'improved' : delta < 0 ? 'declined' : 'stable';
      const state: HeatmapCellState = isDeload ? 'deload' : basis === 'last-available' ? (`last-available-${baseState}` as HeatmapCellState) : baseState;
      return { week, state, reps, priorReps: prior.reps, loadKg: load, basis, priorDate: prior.date, currentDate: current?.date ?? null };
    });
    return { key: timeline.key, name: timeline.exerciseName, cells };
  });
  return { weekKeys, rows };
}
