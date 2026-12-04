import { useMemo, useState } from 'react';
import type { CanonicalWorkoutSession, TrainingProgramStore, AdaptiveStore } from '@form/contracts';
import { canonicalPerformanceIntelligence, assessAdaptivePerformance, weeklyPlannedAdherence, type ExercisePerformanceTimeline, canonicalWorkoutMetrics, type ResolvedDateRange, exerciseWeekHeatmap, exerciseLabSeries } from '@form/domain';
import { fmt, fmtSigned } from '../utils';

// Part V — Performance Lab: hero overview → per-exercise progression → evidence drill-down.
// Honest-semantics rules enforced here: repetition improvement is never labeled strength increase;
// volume load is never labeled strength; deload periods are annotated, not failures;
// discrete observations are connected with straight segments, never smoothed inventions.

function weekKey(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = d.getUTCDay();
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

// PE-04: elapsed-calendar-time coordinates. Index-based spacing falsely implies
// uniform intervals; irregular observations and missing weeks must be visible.
const DAY_MS = 86400000;
function timeScaleX(dates: string[], width: number, padX: number) {
  const times = dates.map((date) => new Date(`${date}T00:00:00Z`).getTime());
  const t0 = Math.min(...times), t1 = Math.max(...times);
  const span = t1 - t0 || DAY_MS;
  return (date: string) => padX + ((new Date(`${date}T00:00:00Z`).getTime() - t0) / span) * (width - padX * 2);
}
function shortDate(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

function Sparkline({ points, metric }: { points: Array<{ date: string; value: number }>; metric: string }) {
  if (points.length < 2) return <span className="sparkline-empty" aria-label="אין מספיק נקודות">—</span>;
  const width = 120, height = 34, pad = 4;
  const values = points.map((point) => point.value);
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const sx = timeScaleX(points.map((point) => point.date), width, pad);
  const coords = points.map((point) => {
    const x = sx(point.date);
    const y = height - pad - ((point.value - min) / span) * (height - pad * 2);
    return `${x},${y}`;
  }).join(' ');
  return <svg className="sparkline" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`מגמת ${metric}: ${points.length} תצפיות`}>
    <polyline points={coords} fill="none" strokeWidth="1.5" />
    {points.map((point, index) => {
      const x = sx(point.date);
      const y = height - pad - ((point.value - min) / span) * (height - pad * 2);
      return <circle key={`${point.date}-${index}`} cx={x} cy={y} r="2" className="sparkline-dot"><title>{point.date}: {point.value}</title></circle>;
    })}
  </svg>;
}

function RepProgressionChart({ timeline }: { timeline: ExercisePerformanceTimeline }) {
  const progression = timeline.repetitionProgression;
  if (!progression) return <p className="card-muted">אין רצף חזרות במשקל קבוע עם שתי תצפיות לפחות.</p>;
  const points = timeline.points.filter((point) => point.loadKg === progression.loadKg).sort((a, b) => a.date.localeCompare(b.date));
  if (points.length < 2) return null;
  const width = 560, height = 180, padX = 46, padY = 26;
  const reps = points.map((point) => point.reps);
  const min = Math.min(...reps) - 1, max = Math.max(...reps) + 1, span = max - min || 1;
  const repSx = timeScaleX(points.map((point) => point.date), width, padX);
  return <svg className="lab-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`חזרות מלאות במשקל ${progression.loadKg} ק״ג לאורך זמן`}>
    <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} className="axis" />
    <line x1={padX} y1={padY} x2={padX} y2={height - padY} className="axis" />
    <text x={padX} y={height - 6} className="axis-label" textAnchor="start">{shortDate(points[0]?.date ?? '')}</text>
    <text x={width - padX} y={height - 6} className="axis-label" textAnchor="end">{shortDate(points.at(-1)?.date ?? '')}</text>
    {[min + 1, max - 1].map((tick) => {
      const y = height - padY - ((tick - min) / span) * (height - padY * 2);
      return <g key={tick}><line x1={padX} y1={y} x2={width - padX} y2={y} className="gridline" /><text x={padX - 6} y={y + 4} className="axis-label" textAnchor="end">{tick}</text></g>;
    })}
    {points.map((point, index) => {
      const x = repSx(point.date);
      const y = height - padY - ((point.reps - min) / span) * (height - padY * 2);
      const next = points[index + 1];
      return <g key={`${point.date}-${point.setOrdinal}`}>
        {next ? <line x1={x} y1={y} x2={repSx(next.date)} y2={height - padY - ((next.reps - min) / span) * (height - padY * 2)} className="observation-link" /> : null}
        <circle cx={x} cy={y} r="4" className="observation-dot"><title>{point.date} · {point.reps} חזרות מלאות ב־{point.loadKg} ק״ג · סט {point.setOrdinal}</title></circle>
        
      </g>;
    })}
    <text x={padX - 34} y={padY - 8} className="axis-units">חזרות מלאות</text>
  </svg>;
}

function LoadProgressionBlock({ timeline }: { timeline: ExercisePerformanceTimeline }) {
  const progression = timeline.loadProgression;
  if (!progression) return null;
  const points = timeline.points.filter((point) => point.reps === progression.reps).sort((a, b) => a.date.localeCompare(b.date));
  if (points.length < 2) return null;
  const width = 560, height = 150, padX = 46, padY = 24;
  const loads = points.map((point) => point.loadKg);
  const min = Math.min(...loads) * 0.95, max = Math.max(...loads) * 1.05, span = max - min || 1;
  return <div><h4>משקל בחזרות קבועות ({progression.reps} חזרות) — {fmt(progression.firstLoadKg, 1)} → {fmt(progression.latestLoadKg, 1)} ק״ג ({fmtSigned(progression.deltaKg, 1)})</h4>
    <svg className="lab-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="מגמת משקל בחזרות קבועות">
      <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} className="axis" />
      {points.map((point, index) => {
        const x = padX + (index / (points.length - 1)) * (width - padX * 2);
        const y = height - padY - ((point.loadKg - min) / span) * (height - padY * 2);
        const next = points[index + 1];
        return <g key={`lp-${point.date}-${point.setOrdinal}`}>
          {next ? <line x1={x} y1={y} x2={padX + ((index + 1) / (points.length - 1)) * (width - padX * 2)} y2={height - padY - ((next.loadKg - min) / span) * (height - padY * 2)} className="observation-link" /> : null}
          <circle cx={x} cy={y} r="4" className="observation-dot"><title>{point.date} · {fmt(point.loadKg, 1)} ק״ג × {point.reps} · סט {point.setOrdinal}</title></circle>
          <text x={x} y={height - padY + 13} className="axis-label" textAnchor="middle">{point.date.slice(5)}</text>
        </g>;
      })}
      <text x={padX - 34} y={padY - 6} className="axis-units">ק״ג</text>
    </svg></div>;
}

function VolumeBlock({ timeline }: { timeline: ExercisePerformanceTimeline }) {
  // Working-set volume per date: exact full-repetition volume only, weekly granularity not needed here.
  const byDate = new Map<string, number>();
  for (const point of timeline.points) byDate.set(point.date, (byDate.get(point.date) ?? 0) + point.loadKg * point.reps);
  const rows = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (rows.length < 2) return null;
  const max = Math.max(...rows.map((row) => row[1])) || 1;
  return <div><h4>נפח מתצפיות ערך-שיא להשוואה בלבד (ק״ג × חזרות מלאות)</h4>
    <svg className="lab-chart" viewBox={`0 0 ${Math.max(300, rows.length * 30)} 130`} role="img" aria-label="נפח לפי תאריך">
      {rows.map(([date, volume], index) => {
        const width = 18, gap = 10;
        const x = index * (width + gap) + 8;
        const height = (volume / max) * 90;
        return <g key={`vol-${date}`}>
          <rect x={x} y={100 - height} width={width} height={height} className="volume-bar"><title>{date}: {fmt(volume, 0)}</title></rect>
          <text x={x + width / 2} y={113} className="axis-label" textAnchor="middle">{date.slice(5)}</text>
        </g>;
      })}
      <line x1="4" y1="100" x2={rows.length * 28 + 8} y2="100" className="axis" />
    </svg>
    <small className="card-muted">נפח בלבד — אינו ״כוח״. לרכיב זה נספרות רק התצפיות ההשוואתיות הטובות בכל משקל, לא כל הסטים — אין לפרש כסכום מלא של נפח האימון.</small></div>;
}

// A4: exercise lab detail — consumes authoritative domain series. No business logic here.
function ExerciseLabBlock({ sessions, timeline, referenceDate }: { sessions: CanonicalWorkoutSession[]; timeline: ExercisePerformanceTimeline; referenceDate: string }) {
  const series = useMemo(() => exerciseLabSeries(
    sessions,
    { displayNameHe: timeline.exerciseName, displayNameEn: null, equipment: timeline.equipment },
    { referenceDate }
  ), [sessions, timeline.exerciseName, timeline.equipment, referenceDate]);
  const width = 560, height = 150, padX = 46, padY = 24;
  const volumePoints = series.volume.filter((row) => row.fullVolumeKg !== null);
  const volumeMax = Math.max(1, ...volumePoints.map((row) => row.fullVolumeKg ?? 0));
  const rirPoints = series.rir;
  const e1rmPoints = series.estimatedOneRepMax;
  return <div className="exercise-lab-block">
    <h4>נפח עבודה מלא לתרגיל — חזרות מלאות מדויקות / נספרות / משוערות בנפרד</h4>
    {volumePoints.length === 0 ? <p className="card-muted">אין נתוני נפח מדויקים — חסרים משקל או חזרות מדויקות.</p> : <svg className="lab-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="נפח עבודה מלא לאורך זמן">
      <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} className="axis" />
      <line x1={padX} y1={padY} x2={padX} y2={height - padY} className="axis" />
      {(() => { const sx = timeScaleX(volumePoints.map((row) => row.date), width, padX); return volumePoints.map((row) => {
        const x = sx(row.date);
        const h = ((row.fullVolumeKg ?? 0) / volumeMax) * (height - padY * 2);
        return <g key={`${row.date}-${row.sessionId}`}>
          <rect x={x - 8} y={height - padY - h} width={16} height={h} className="volume-bar" fill-opacity={row.complete ? 1 : 0.5}>
            <title>{row.date}: {fmt(row.fullVolumeKg ?? 0, 0)} ק״ג×חזרות מלאות{row.complete ? '' : ' · כיסוי חלקי — סכום חלקי ידוע'}{(row.estimatedVolumeKg ?? 0) > 0 ? ` · משוער נוסף ${fmt(row.estimatedVolumeKg ?? 0, 0)}` : ''}</title>
          </rect>
        </g>;
      }); })()}
      <text x={padX} y={height - 5} className="axis-label" textAnchor="start">{volumePoints[0] ? shortDate(volumePoints[0].date) : ''}</text>
      <text x={width - padX} y={height - 5} className="axis-label" textAnchor="end">{volumePoints.at(-1) ? shortDate(volumePoints.at(-1)?.date ?? '') : ''}</text>
      <text x={padX - 34} y={padY - 8} className="axis-units">ק״ג×חזרות</text>
    </svg>}
    <small className="card-muted">נפח מלא של כל סטי העבודה — לא תצפית-שיא. עמודות מעומעמות = כיסוי חלקי (סכום חלקי ידוע, אינו נפח מלא).</small>
    <h4>מאמץ (RIR) — ערכים לא ידועים נשמרים כפער, ללא אינטרפולציה</h4>
    {rirPoints.length < 2 ? <p className="card-muted">אין מספיק תצפיות RIR.</p> : <svg className="lab-chart" viewBox={`0 0 ${width} 110`} role="img" aria-label="RIR לאורך זמן">
      <line x1={padX} y1={86} x2={width - padX} y2={86} className="axis" />
      {(() => { const sx = timeScaleX(rirPoints.map((row) => row.date), width, padX); return rirPoints.map((row, index) => {
        if (row.rir === null) return null;
        const x = sx(row.date);
        const y = 86 - (row.rir / 5) * 70;
        return <circle key={`${row.date}-${index}`} cx={x} cy={y} r="3.5" className="observation-dot"><title>{row.date} סט {row.setOrdinal}: RIR {row.rir}</title></circle>;
      }); })()}
      <text x={padX - 34} y={padY - 8} className="axis-units">RIR</text>
    </svg>}
    {e1rmPoints.length >= 2 ? <>
      <h4>1RM משוער (Epley) — הערכה בלבד, אינה מדידה</h4>
      <svg className="lab-chart" viewBox={`0 0 ${width} 110`} role="img" aria-label="1RM משוער לאורך זמן">
        <line x1={padX} y1={86} x2={width - padX} y2={86} className="axis" />
        {(() => {
          const vals = e1rmPoints.map((row) => row.valueKg);
          const lo = Math.min(...vals), hi = Math.max(...vals), sp = hi - lo || 1;
          const sx = timeScaleX(e1rmPoints.map((row) => row.date), width, padX);
          return e1rmPoints.map((row, index) => {
            const x = sx(row.date);
            const y = 86 - ((row.valueKg - lo) / sp) * 70;
            return <circle key={`${row.date}-${index}`} cx={x} cy={y} r="3" className="observation-dot e1rm"><title>{row.date}: ~{fmt(row.valueKg, 1)} ק״ג משוער · מבוסס {fmt(row.basedOnLoadKg, 1)}×{row.basedOnReps}</title></circle>;
          });
        })()}
        <text x={padX - 34} y={padY - 8} className="axis-units">ק״ג~</text>
      </svg>
      <small className="card-muted">הערכת Epley מנקודות מדויקות בלבד (עד 12 חזרות) — אינה מדידת מקסימום ואינה בסיס להתקדמות אוטומטית.</small>
    </> : null}
    <h4>השוואת סטים שבוע-מול-שבוע במשקל תואם</h4>
    {series.weekOverWeek.length === 0 ? <p className="card-muted">אין השוואות שבועיות זמינות.</p> : <div className="table-wrap" tabIndex={0}><table className="compact-table"><thead><tr><th>שבוע</th><th>משקל</th><th>חזרות</th><th>שבוע קודם</th><th>בסיס</th></tr></thead><tbody>
      {series.weekOverWeek.slice(-12).map((row) => <tr key={`${row.week}-${row.loadKg}`}><td><bdi className="num">{row.week.slice(5)}</bdi></td><td><bdi className="num">{fmt(row.loadKg, 1)}</bdi></td><td><bdi className="num">{row.currentReps}</bdi></td><td><bdi className="num">{row.previousReps ?? '—'}</bdi></td><td>{row.basis === 'week-over-week' ? 'שבוע-מול-שבוע' : 'אין שבוע קודם'}</td></tr>)}
    </tbody></table></div>}
  </div>;
}

export function PerformanceLab({ sessions, programStore, adaptiveStore, referenceDate, range }: {
  sessions: CanonicalWorkoutSession[];
  programStore: TrainingProgramStore;
  adaptiveStore: AdaptiveStore;
  referenceDate: string;
  range: ResolvedDateRange;
}) {
  const [query, setQuery] = useState('');
  const [classificationFilter, setClassificationFilter] = useState<'all' | 'progressing' | 'stable' | 'deteriorating' | 'insufficient-evidence'>('all');
  const [sortKey, setSortKey] = useState<'recent' | 'improvement' | 'deterioration'>('recent');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const spanDays = range.startDate === '0000-01-01' ? 3650 : Math.min(3650, Math.round((new Date(`${range.endDate}T00:00:00Z`).getTime() - new Date(`${range.startDate}T00:00:00Z`).getTime()) / 86400000) + 1);
  const intelligence = useMemo(() => canonicalPerformanceIntelligence(sessions, { referenceDate, days: spanDays }), [sessions, referenceDate, spanDays]);
  const assessment = useMemo(() => assessAdaptivePerformance(sessions, { referenceDate }), [sessions, referenceDate]);
  const startDate = range.startDate;
  const endDate = range.endDate;
  const adherence = useMemo(() => weeklyPlannedAdherence(programStore, sessions, { weekStartDate: startDate, weekEndDate: referenceDate }), [programStore, sessions, startDate, referenceDate]);

  const classificationByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of assessment.exercises) map.set(row.groupKey, row.classification);
    return map;
  }, [assessment]);

  const counts = useMemo(() => {
    const eligible = assessment.exercises.length;
    const progressing = assessment.exercises.filter((row) => row.classification === 'progressing').length;
    const stable = assessment.exercises.filter((row) => row.classification === 'stable').length;
    const deteriorating = assessment.exercises.filter((row) => row.classification === 'deteriorating').length;
    const insufficient = assessment.exercises.filter((row) => row.classification === 'insufficient-evidence').length;
    return { eligible, progressing, stable, deteriorating, insufficient, reconciles: progressing + stable + deteriorating + insufficient === eligible };
  }, [assessment]);

  // Dominant overview: weekly full-repetition volume — PE-01: authoritative
  // canonicalWorkoutMetrics handles bar mass, per-hand/per-side, machine stacks,
  // mixed units and drop sets; no component-level volume arithmetic. A week is
  // flagged incomplete when any session reports incomplete coverage — the chart
  // never presents a known subtotal as complete volume.
  const weeklyVolume = useMemo(() => {
    const byWeek = new Map<string, { volume: number; sessions: number; incomplete: boolean }>();
    for (const session of sessions) {
      if (session.status !== 'completed' || session.localDate < startDate || session.localDate > endDate) continue;
      const key = weekKey(session.localDate);
      const entry = byWeek.get(key) ?? { volume: 0, sessions: 0, incomplete: false };
      const metrics = canonicalWorkoutMetrics(session);
      entry.volume += metrics.fullVolumeKg ?? 0;
      if (!metrics.complete) entry.incomplete = true;
      entry.sessions += 1;
      byWeek.set(key, entry);
    }
    return [...byWeek.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([week, row]) => ({ week, ...row }));
  }, [sessions, startDate, referenceDate]);

  const deloadWeeks = useMemo(() => {
    const weeks = new Set<string>();
    for (const adjustment of programStore.adjustments) {
      if (adjustment.kind !== 'deload') continue;
      if (adjustment.state !== 'active' && adjustment.state !== 'completed') continue;
      const start = new Date(`${adjustment.startDate}T00:00:00Z`).getTime();
      const end = new Date(`${adjustment.endDate}T00:00:00Z`).getTime();
      for (let t = start; t <= end; t += 86400000) weeks.add(weekKey(new Date(t).toISOString().slice(0, 10)));
    }
    return weeks;
  }, [programStore]);

  const timelines = useMemo(() => {
    let rows = intelligence.timelines.map((timeline) => ({
      timeline,
      classification: classificationByKey.get(timeline.key) ?? 'insufficient-evidence',
      latestDate: timeline.points.at(-1)?.date ?? '',
      repDelta: timeline.repetitionProgression?.delta ?? null
    }));
    if (query.trim()) rows = rows.filter((row) => row.timeline.exerciseName.includes(query.trim()) || row.timeline.equipment.includes(query.trim()));
    if (classificationFilter !== 'all') rows = rows.filter((row) => row.classification === classificationFilter);
    rows = [...rows].sort((a, b) => {
      if (sortKey === 'improvement') return (b.repDelta ?? -999) - (a.repDelta ?? -999);
      if (sortKey === 'deterioration') return (a.repDelta ?? 999) - (b.repDelta ?? 999);
      return b.latestDate.localeCompare(a.latestDate);
    });
    return rows;
  }, [intelligence, query, classificationFilter, sortKey, classificationByKey]);

  // ——— §28 muscle-group weekly coverage ———
  const MUSCLE_GROUPS: Array<{ key: string; label: string; aliases: string[] }> = [
    { key: 'chest', label: 'חזה', aliases: ['chest'] },
    { key: 'back', label: 'גב', aliases: ['back', 'lats'] },
    { key: 'shoulders', label: 'כתפיים', aliases: ['shoulders', 'delts'] },
    { key: 'biceps', label: 'ביצפס', aliases: ['biceps'] },
    { key: 'triceps', label: 'טריצפס', aliases: ['triceps'] },
    { key: 'quadriceps', label: 'קוודריספס', aliases: ['quadriceps', 'quads'] },
    { key: 'hamstrings', label: 'המסטרינגס', aliases: ['hamstrings'] },
    { key: 'glutes', label: 'גלוטים', aliases: ['glutes'] },
    { key: 'calves', label: 'שוקיים', aliases: ['calves'] },
    { key: 'core', label: 'ליבה', aliases: ['core', 'abs'] }
  ];
  const muscleCoverage = useMemo(() => {
    // Heuristic documented in the UI: the first library tag counts as direct involvement,
    // subsequent tags as secondary. Unknown-tag exercises are reported as unclassified.
    const weeks = new Map<string, Map<string, { direct: number; secondary: number }>>();
    let unclassified = 0;
    for (const session of sessions) {
      if (session.status !== 'completed' || session.localDate < startDate || session.localDate > endDate) continue;
      const week = weekKey(session.localDate);
      if (!weeks.has(week)) weeks.set(week, new Map());
      const weekMap = weeks.get(week);
      if (!weekMap) continue;
      for (const exercise of session.exercises) {
        const workingSets = exercise.sets.filter((set) => set.kind === 'working' && set.status === 'complete').length;
        if (workingSets === 0) continue;
        if (exercise.muscleTags.length === 0) { unclassified += workingSets; continue; }
        exercise.muscleTags.forEach((tag, tagIndex) => {
          const group = MUSCLE_GROUPS.find((row) => row.aliases.includes(tag.toLowerCase()));
          if (!group) { unclassified += tagIndex === 0 ? workingSets : 0; return; }
          const entry = weekMap.get(group.key) ?? { direct: 0, secondary: 0 };
          // Secondary involvement is never counted as a full direct working set.
          if (tagIndex === 0) entry.direct += workingSets; else entry.secondary += workingSets;
          weekMap.set(group.key, entry);
        });
      }
    }
    return { weeks, unclassified };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, startDate, referenceDate]);
  const latestWeekKey = weekKey(referenceDate);
  const latestCoverage = muscleCoverage.weeks.get(latestWeekKey) ?? new Map<string, { direct: number; secondary: number }>();

  // ——— §27 exercise × week heatmap ———
  const [heatmapWeeks, setHeatmapWeeks] = useState<4 | 8 | 12 | 24>(8);
  const [overviewMetric, setOverviewMetric] = useState<'volume' | 'sessions'>('volume');
  const [heatmapCell, setHeatmapCell] = useState<string | null>(null);
  // A4: heatmap calculation is domain-level — the component consumes typed output.
  const heatmap = useMemo(() => exerciseWeekHeatmap(
    intelligence.timelines.map((timeline) => ({ key: timeline.key, exerciseName: timeline.exerciseName, points: timeline.points })),
    { referenceDate, weeks: heatmapWeeks, deloadWeeks }
  ), [intelligence, referenceDate, heatmapWeeks, deloadWeeks]);

  const activeDeload = adaptiveStore.deloadPlans.find((row) => row.state === 'active' || row.state === 'confirmed') ?? null;
  const maxVolume = Math.max(1, ...weeklyVolume.map((row) => row.volume));
  const overviewValue = (row: { volume: number; sessions: number }) => overviewMetric === 'volume' ? row.volume : row.sessions;
  const overviewMax = Math.max(1, ...weeklyVolume.map(overviewValue));

  return <section className="performance-lab" aria-label="מעבדת ביצועים">
    <div className="lab-hero">
      <div className="kpi-grid">
        <div className="kpi-card"><small>אימונים שהושלמו</small><b>{intelligence.consistency.completedSessions}</b>{adherence.plannedSessions > 0 ? <small className="card-muted">מתוכננים: {adherence.completedPlanned}/{adherence.plannedSessions}</small> : null}</div>
        <div className="kpi-card"><small>נפח חזרות מלאות</small><b>{intelligence.volume.fullRepKg !== null ? `${fmt(intelligence.volume.fullRepKg, 0)} ק״ג` : '—'}</b><small className="card-muted">נפח — לא ״כוח״; כיסוי: {intelligence.volume.coverage === 'complete' ? 'מלא' : intelligence.volume.coverage === 'partial' ? 'חלקי' : 'חסר'}</small></div>
        <div className="kpi-card"><small>שיאים מוכשרים</small><b>{intelligence.qualifiedPRs.length}</b></div>
        <div className="kpi-card"><small>תרגילים ניתנים להשוואה</small><b>{counts.eligible}</b><small className="card-muted">↑{counts.progressing} · →{counts.stable} · ↓{counts.deteriorating} · ?{counts.insufficient}{counts.reconciles ? '' : ' ⚠ לא מתאים'}</small></div>
        {activeDeload ? <div className="kpi-card deload"><small>דילואד</small><b>{activeDeload.state === 'active' ? 'פעיל' : 'מתוכנן'}</b><small className="card-muted">הפחתת נפח מתוכננת — לא רגרסיה</small></div> : null}
      </div>
      <div className="segmented overview-metric-selector" role="group" aria-label="מדד גרף ראשי">
        <button type="button" aria-pressed={overviewMetric === 'volume'} onClick={() => setOverviewMetric('volume')}>נפח חזרות מלאות</button>
        <button type="button" aria-pressed={overviewMetric === 'sessions'} onClick={() => setOverviewMetric('sessions')}>אימונים שהושלמו</button>
      </div>
      {weeklyVolume.length >= 2 ? <div className="overview-chart-wrap">
        <small className="chart-caption">{overviewMetric === 'volume' ? 'נפח חזרות מלאות שבועי (ק״ג × חזרות)' : 'אימונים שהושלמו בשבוע'} — עמודות בדידות, לא קו מוחלק. שבועות דילואד מסומנים.</small>
        <svg className="overview-chart" viewBox={`0 0 ${Math.max(300, weeklyVolume.length * 34)} 150`} role="img" aria-label="נפח שבועי לאורך זמן">
          {weeklyVolume.map((row, index) => {
            const width = 22, gap = 12;
            const x = index * (width + gap) + 8;
            const height = (overviewValue(row) / overviewMax) * 100;
            const isDeload = deloadWeeks.has(row.week);
            return <g key={row.week}>
              <rect x={x} y={110 - height} width={width} height={height} className={isDeload ? 'volume-bar deload' : 'volume-bar'} fill-opacity={row.incomplete ? 0.55 : 1}>
                <title>שבוע {row.week}: {fmt(row.volume, 0)} ק״ג×חזרות · {row.sessions} אימונים{isDeload ? ' · דילואד מתוכנן' : ''}{row.incomplete ? ' · כיסוי חלקי — סכום חלקי ידוע, לא נפח מלא' : ''}</title>
              </rect>
              {isDeload ? <text x={x + width / 2} y={104 - height} className="deload-marker" textAnchor="middle">ד</text> : null}
              <text x={x + width / 2} y={124} className="axis-label" textAnchor="middle">{row.week.slice(5)}</text>
            </g>;
          })}
          <line x1="4" y1="110" x2={weeklyVolume.length * 34} y2="110" className="axis" />
        </svg>
      </div> : <p className="card-muted">נדרשים שני שבועות עם אימונים לתצוגת הנפח הכוללת.</p>}
    </div>

    <div className="lab-controls">
      <input className="input" type="search" placeholder="חיפוש תרגיל או ציוד…" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="חיפוש תרגיל" />
      <select className="input" value={classificationFilter} onChange={(event) => setClassificationFilter(event.target.value as typeof classificationFilter)} aria-label="סינון לפי מגמה">
        <option value="all">כל המגמות</option><option value="progressing">משתפרים</option><option value="stable">יציבים</option><option value="deteriorating">בירידה</option><option value="insufficient-evidence">אין מספיק ראיות</option>
      </select>
      <select className="input" value={sortKey} onChange={(event) => setSortKey(event.target.value as typeof sortKey)} aria-label="מיון">
        <option value="recent">לפי פעילות אחרונה</option><option value="improvement">לפי שיפור</option><option value="deterioration">לפי ירידה</option>
      </select>
      <small className="card-muted">{timelines.length} תצורות תרגיל מוצגות — אין הגבלה שרירותית</small>
    </div>

    <div className="exercise-cards">
      {timelines.map(({ timeline, classification, repDelta }) => {
        const progression = timeline.repetitionProgression;
        const sparkPoints = progression
          ? timeline.points.filter((point) => point.loadKg === progression.loadKg).map((point) => ({ date: point.date, value: point.reps }))
          : [];
        const classificationText = classification === 'progressing' ? 'משתפר' : classification === 'stable' ? 'יציב' : classification === 'deteriorating' ? 'בירידה' : 'אין מספיק ראיות';
        const expanded = expandedKey === timeline.key;
        return <article key={timeline.key} className={`exercise-card ${classification}`}>
          <button type="button" className="exercise-card-header" onClick={() => setExpandedKey(expanded ? null : timeline.key)} aria-expanded={expanded}>
            <div><b>{timeline.exerciseName}</b><small className="card-muted">{timeline.equipment}{timeline.variant ? ` · ${timeline.variant}` : ''}</small></div>
            <span className={`pill trend-${classification}`}>{classificationText}</span>
          </button>
          {progression ? <div className="exercise-card-body">
            <div className="rep-comparison">
              <span><small>תחילה ({progression.firstDate.slice(5)})</small><b>{progression.firstReps}</b></span>
              <span className="arrow">→</span>
              <span><small>אחרון ({progression.latestDate.slice(5)})</small><b>{progression.latestReps}</b></span>
              <span className={repDelta !== null && repDelta > 0 ? 'delta positive' : repDelta !== null && repDelta < 0 ? 'delta negative' : 'delta'}>
                {repDelta !== null ? `${fmtSigned(repDelta, 0)} חזרות` : ''}
                {repDelta !== null && progression.firstReps > 0 && repDelta !== 0 ? ` (${fmtSigned((repDelta / progression.firstReps) * 100, 1)}%)` : ''}
              </span>
            </div>
            <small className="card-muted">שיפור חזרות במשקל קבוע {fmt(progression.loadKg, 1)} ק״ג — אינו אחוז שינוי בכוח מרבי.</small>
            <Sparkline points={sparkPoints} metric="חזרות" />
          </div> : <small className="card-muted">אין רצף חזרות ניתן להשוואה במשקל קבוע — {timeline.points.length} תצפיות בלבד או משקלים משתנים.</small>}
          {expanded ? <div className="exercise-detail">
            <h4>חזרות במשקל קבוע — כל תצפית ניתנת למעקב (תאריך · סט)</h4>
            <RepProgressionChart timeline={timeline} />
            <LoadProgressionBlock timeline={timeline} />
            <VolumeBlock timeline={timeline} />
            <ExerciseLabBlock sessions={sessions} timeline={timeline} referenceDate={referenceDate} />
            {timeline.cutRetention ? <p><small>שימור בחיתוך במשקל {fmt(timeline.cutRetention.loadKg, 1)}:</small> <bdi>{timeline.cutRetention.baselineReps} → {timeline.cutRetention.cutReps} חזרות ({fmtSigned(timeline.cutRetention.deltaReps, 0)})</bdi></p> : null}
            <details><summary>תצפיות גולמיות ({timeline.points.length})</summary>
              <ul className="compact-list">{timeline.points.slice(-20).map((point) => <li key={`${point.date}-${point.sessionId}-${point.setOrdinal}`}>{point.date} · סט {point.setOrdinal}: <bdi>{fmt(point.loadKg, 1)} ק״ג × {point.reps}</bdi></li>)}</ul>
            </details>
          </div> : null}
        </article>;
      })}
      {timelines.length === 0 ? <p className="card-muted">אין תרגילים תואמים לסינון הנוכחי.</p> : null}
    </div>

    <details className="heatmap-section">
      <summary><b>מטריצת תרגיל × שבוע</b><small className="card-muted"> כל תא חושף את ההשוואה בפועל — לא צבע בלבד</small></summary>
      <div className="segmented">{([4, 8, 12, 24] as const).map((count) => <button key={count} type="button" aria-pressed={heatmapWeeks === count} onClick={() => setHeatmapWeeks(count)}>{count} שבועות</button>)}</div>
      <div className="heatmap-scroll" role="region" aria-label="מטריצת שבועות" tabIndex={0}>
        <table className="heatmap-table">
          <thead><tr><th>תרגיל</th>{heatmap.weekKeys.map((week) => <th key={week}>{week.slice(5)}</th>)}</tr></thead>
          <tbody>{heatmap.rows.map((row) => <tr key={row.key}>
            <th scope="row">{row.name}</th>
            {row.cells.map((cell) => {
              const cellKey = `${row.key}|${cell.week}`;
              const symbols = { improved: '↑', stable: '=', declined: '↓', 'not-trained': '·', insufficient: '?', deload: 'ד', 'last-available-improved': '↑', 'last-available-stable': '=', 'last-available-declined': '↓' } as const;
              const labels = { improved: 'שיפור שבוע-מול-שבוע', stable: 'יציב שבוע-מול-שבוע', declined: 'ירידה שבוע-מול-שבוע', 'not-trained': 'לא תואמן', insufficient: 'אין ראיות', deload: 'דילואד', 'last-available-improved': 'שיפור מול תצפית אחרונה', 'last-available-stable': 'יציב מול תצפית אחרונה', 'last-available-declined': 'ירידה מול תצפית אחרונה' } as const;
              const detail = cell.state === 'not-trained' ? 'לא תואמן השבוע'
                : cell.priorReps === null ? `אין תצפית קודמת במשקל ${cell.loadKg === null ? '—' : fmt(cell.loadKg, 1)} להשוואה`
                : `${cell.basis === 'week-over-week' ? 'שבוע-מול-שבוע' : `השוואה לתצפית אחרונה ${cell.priorDate ?? ''}`} · ${cell.priorDate ?? ''}: ${cell.priorReps} → ${cell.currentDate ?? cell.week}: ${cell.reps ?? '—'} חזרות ב־${cell.loadKg === null ? '—' : fmt(cell.loadKg, 1)} ק״ג`;
              return <td key={cell.week} className={`hm-cell hm-${cell.state}${cell.basis === 'last-available' ? ' hm-last-available' : ''}`}>
                <button type="button" onClick={() => setHeatmapCell(heatmapCell === cellKey ? null : cellKey)} aria-label={`${row.name} שבוע ${cell.week}: ${labels[cell.state]}`}>
                  <span aria-hidden="true">{symbols[cell.state]}</span><span className="sr-only">{labels[cell.state]}</span>
                </button>
                {heatmapCell === cellKey ? <small className="hm-detail" role="status">{detail}</small> : null}
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <small className="card-muted">↑ שיפור · = יציב · ↓ ירידה · · לא תואמן · ? אין ראיות · ד דילואד מתוכנן. השוואה שבועית במשקל תואם בלבד; סימון מעומעם = השוואה לתצפית אחרונה זמינה (לא שבוע קודם).</small>
    </details>

    <details className="muscle-section">
      <summary><b>כיסוי קבוצות שריר — שבוע נוכחי</b><small className="card-muted"> סטים ישירים נפרדים ממעורבות משנית</small></summary>
      <table className="muscle-table">
        <thead><tr><th>קבוצה</th><th>סטים ישירים</th><th>מעורבות משנית</th></tr></thead>
        <tbody>{MUSCLE_GROUPS.map((group) => {
          const entry = latestCoverage.get(group.key) ?? { direct: 0, secondary: 0 };
          return <tr key={group.key}><td>{group.label}</td><td><bdi className="num">{entry.direct}</bdi></td><td><bdi className="num">{entry.secondary}</bdi></td></tr>;
        })}</tbody>
      </table>
      {muscleCoverage.unclassified > 0 ? <small className="card-muted">{muscleCoverage.unclassified} סטים ללא סיווג שריר ידוע — מוצגים בכנות כלא מסווגים.</small> : null}
      <small className="card-muted">התג הראשון בספריית התרגילים נספר כמעורבות ישירה; תגים נוספים כמשנית — הערכת חשיפה בלבד, אין כאן מדידת עייפות שריר או גירוי היפרטופיה.</small>
    </details>
  </section>;
}
