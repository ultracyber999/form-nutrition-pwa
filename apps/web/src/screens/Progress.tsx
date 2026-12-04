import { useState } from 'react';
import { generateProgramDeloadAdjustment, weeklyPlannedAdherence, currentProgramVersion, resolveRecoveryContext, adaptiveSourceFingerprint, evidenceEpisodeKey, resolveStaleNotifications, applyNotificationAction, assessAdaptivePerformance, canonicalPerformanceIntelligence, evaluateNotification, generateDeloadProposal, transitionDeload, compareWeeks, completeDayIntakes, filterRange, goalProgress, preferredDailyMeasurements, sleepPerformanceCorrelation, todayInTimeZone, trailingAverage, unifiedAdaptiveDecision, type RangeKey, resolveDateRange, type RangeSelection} from '@form/domain';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { Card, MetricTile, PageHeader } from '../components/common';
import { TrendChart } from '../components/TrendChart';
import { PerformanceLab } from '../components/PerformanceLab';
import { fmt, fmtSigned, shortDateLabel } from '../utils';

function MiniPerformanceTrend({ points }: { points: Array<{ loadKg: number; reps: number; date: string }> }) {
  if (points.length < 2) return <small className="card-muted">נדרשות שתי נקודות לתצוגת מגמה</small>;
  const width = 150, height = 38, pad = 5;
  const values = points.map((point) => point.loadKg);
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const coords = points.map((point, index) => {
    const x = pad + (index / Math.max(1, points.length - 1)) * (width - pad * 2);
    const y = height - pad - ((point.loadKg - min) / span) * (height - pad * 2);
    return `${x},${y}`;
  }).join(' ');
  return <svg className="mini-trend" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`מגמת משקל: ${points.length} נקודות, אחרון ${fmt(points.at(-1)?.loadKg ?? null, 1)} ק״ג`}><polyline points={coords} /></svg>;
}

export function ProgressScreen() {
  const { repo, timezone } = useForm();
  const [range, setRange] = useState<RangeSelection>('30d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [refreshKey, forceRefresh] = useState(0);
  const today = todayInTimeZone(timezone);
  const customValid = range === 'custom' && customStart && customEnd && customStart <= customEnd;
  const resolvedRange = resolveDateRange(
    range === 'custom' && !customValid ? '30d' : range,
    today, timezone,
    range === 'custom' && customValid ? { startDate: customStart, endDate: customEnd } : undefined
  );
  const rangeDays = resolvedRange.startDate === '0000-01-01' ? null : Math.round((new Date(`${resolvedRange.endDate}T00:00:00Z`).getTime() - new Date(`${resolvedRange.startDate}T00:00:00Z`).getTime()) / 86400000) + 1;
  const state = useAsync(async () => {
    const [measurements, entries, diaryDays, goal, canonicalWorkouts, checkins, adaptiveStore, programStore] = await Promise.all([repo.listMeasurements(), repo.listFoodEntries(), repo.listDiaryDays(), repo.getActiveGoal(), repo.listCanonicalWorkouts(), repo.listCheckins(), repo.getAdaptiveStore(), repo.getTrainingProgramStore()]);
    // Notification evaluation is deterministic and evidence-fingerprinted; persistence is idempotent
    // because duplicate/cooldown logic in the domain layer suppresses repeat writes.
    const nowIso = new Date().toISOString();
    const referenceDate = todayInTimeZone(timezone);
    const assessment = assessAdaptivePerformance(canonicalWorkouts, { referenceDate });
    const recoveryContext = resolveRecoveryContext(checkins, referenceDate);
    const decision = unifiedAdaptiveDecision({ referenceDate, assessment, recoveryEvidenceSufficient: recoveryContext.evidenceSufficient === true, recoveryImpaired: recoveryContext.impairedRecovery, painOrRecoveryConcern: recoveryContext.explicitConcern || undefined });
    const fingerprint = adaptiveSourceFingerprint(canonicalWorkouts);
    const evaluations: Array<[Parameters<typeof evaluateNotification>[0], string, string[]]> = [];
    // AT-09/10: episode identity derives from the supporting evidence, never today's date —
    // unchanged evidence keeps one stable notification across days.
    if (decision.deloadProposal.proposed) evaluations.push(['deload-proposed', evidenceEpisodeKey(decision.deloadProposal.evidenceDates, decision.deloadProposal.affectedGroups), decision.deloadProposal.evidenceDates]);
    const deterioratingRows = assessment.exercises.filter((row) => row.classification === 'deteriorating');
    if (deterioratingRows.length > 0) {
      const fatigueDates = deterioratingRows.flatMap((row) => row.evidenceDates.recent);
      evaluations.push(['fatigue-detected', evidenceEpisodeKey(fatigueDates, deterioratingRows.map((row) => row.groupKey)), fatigueDates]);
    }
    const store = { ...adaptiveStore, notifications: [...adaptiveStore.notifications] };
    for (const [kind, dedupeValue, evidenceDates] of evaluations) {
      const outcome = evaluateNotification(kind, dedupeValue, fingerprint, evidenceDates, store.notifications, nowIso);
      if ((outcome.action === 'create' || outcome.action === 'supersede') && outcome.notification) {
        const record = { ...outcome.notification, id: crypto.randomUUID(), createdAt: nowIso };
        if (outcome.action === 'supersede' && outcome.existingId) {
          const index = store.notifications.findIndex((row) => row.id === outcome.existingId);
          if (index >= 0) { const existingRow = store.notifications[index]; if (existingRow) store.notifications[index] = { ...existingRow, state: 'superseded', supersededBy: record.id }; }
        }
        store.notifications.push(record);
      }
    }
    // Automatic resolution: alerts whose evidence episode no longer qualifies are resolved.
    const supportedKeys = new Set(evaluations.map(([, key]) => key));
    const kinds = new Set(evaluations.map(([kind]) => kind));
    for (const kind of ['deload-proposed', 'fatigue-detected'] as const) {
      void kinds;
      const resolved = resolveStaleNotifications(store.notifications, supportedKeys, kind, nowIso);
      for (let index = 0; index < store.notifications.length; index++) {
        const resolvedRow = resolved[index];
        if (resolvedRow && store.notifications[index] !== resolvedRow) store.notifications[index] = resolvedRow;
      }
    }
    if (store.notifications.length !== adaptiveStore.notifications.length || store.notifications.some((row, index) => row !== adaptiveStore.notifications[index])) {
      await repo.saveAdaptiveStore(store);
    }
    return { measurements, entries, diaryDays, goal, canonicalWorkouts, checkins, adaptiveStore: store, programStore };
  }, [refreshKey]);
  if (state.loading) return <PageHeader kicker="04 / EVOLVE" title="התקדמות לאורך זמן" subtitle="טוען נתונים…" />;
  if (state.error || !state.data) return <div className="notice danger" role="alert">{state.error ?? 'שגיאת טעינה'}</div>;
  const weightsAll = preferredDailyMeasurements(state.data.measurements, 'weight');
  const waistsAll = preferredDailyMeasurements(state.data.measurements, 'waist');
  const weights = filterRange(weightsAll, today, range === 'custom' ? 'all' : range).filter((row) => range !== 'custom' || (customValid && row.localDate >= customStart && row.localDate <= customEnd));
  const waists = filterRange(waistsAll, today, range === 'custom' ? 'all' : range).filter((row) => range !== 'custom' || (customValid && row.localDate >= customStart && row.localDate <= customEnd));
  const intakes = filterRange(completeDayIntakes(state.data.entries, state.data.diaryDays), today, range === 'custom' ? 'all' : range).filter((row) => range !== 'custom' || (customValid && row.localDate >= customStart && row.localDate <= customEnd));
  const trailing = trailingAverage(weightsAll, today, 7, 4);
  const latestWeight = weightsAll.at(-1)?.valueKg ?? null;
  const progress = goalProgress(state.data.goal, latestWeight);
  const coverageDays = rangeDays;
  const intelligenceDays = coverageDays ?? 3650;
  const performance = canonicalPerformanceIntelligence(state.data.canonicalWorkouts, { referenceDate: today, days: intelligenceDays });
  const recovery = sleepPerformanceCorrelation(state.data.checkins, state.data.canonicalWorkouts);
  const weeklyComparison = compareWeeks(state.data.canonicalWorkouts, today);
  const adaptiveAssessment = assessAdaptivePerformance(state.data.canonicalWorkouts, { referenceDate: today });
  const adaptiveRecoveryContext = resolveRecoveryContext(state.data.checkins, today);
  const adaptiveDecision = unifiedAdaptiveDecision({ referenceDate: today, assessment: adaptiveAssessment, recoveryEvidenceSufficient: adaptiveRecoveryContext.evidenceSufficient === true, recoveryImpaired: adaptiveRecoveryContext.impairedRecovery, painOrRecoveryConcern: adaptiveRecoveryContext.explicitConcern || undefined });
  const deloadDraft = adaptiveDecision.deloadProposal.proposed ? generateDeloadProposal(state.data.canonicalWorkouts, { referenceDate: today }) : null;
  const activeDeload = state.data.adaptiveStore.deloadPlans.find((plan) => plan.state === 'confirmed' || plan.state === 'active') ?? null;
  const programStoreData = state.data.programStore;
  const activeProgram = programStoreData.programs.find((row) => row.id === programStoreData.activeProgramId) ?? null;
  const activeProgramVersion = activeProgram ? currentProgramVersion(activeProgram) : null;
  const adherenceWeekEnd = today;
  const adherenceWeekStart = new Date(new Date(today + 'T00:00:00Z').getTime() - 6 * 86400000).toISOString().slice(0, 10);
  const plannedAdherence = activeProgramVersion ? weeklyPlannedAdherence(programStoreData, state.data.canonicalWorkouts, { weekStartDate: adherenceWeekStart, weekEndDate: adherenceWeekEnd }) : null;
  const measurementCoverage = coverageDays === null ? null : { measured: weights.length, days: coverageDays, percent: Math.round((weights.length / coverageDays) * 100) };

  return (
    <div className="stack-lg">
      <PageHeader kicker="04 / EVOLVE" title="התקדמות לאורך זמן" subtitle="נקודות אמיתיות בלבד, פערים גלויים, וטבלה נגישה לכל גרף." />
      <div className="segmented" role="group" aria-label="טווח תאריכים">{(['week','prev-week','30d','90d','180d','365d','all','custom'] as RangeSelection[]).map((key) => <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>{key === 'all' ? 'הכול' : key === 'week' ? 'שבוע נוכחי' : key === 'prev-week' ? 'שבוע קודם' : key === '30d' ? 'חודש' : key === '90d' ? '3 חודשים' : key === '180d' ? '6 חודשים' : key === '365d' ? 'שנה' : key === 'custom' ? 'מותאם' : key}</button>)}</div>
      {range === 'custom' ? <div className="segmented custom-range-inputs" role="group" aria-label="טווח מותאם"><label>מתאריך <input type="date" value={customStart} max={today} onChange={(event) => setCustomStart(event.target.value)} /></label><label>עד תאריך <input type="date" value={customEnd} max={today} onChange={(event) => setCustomEnd(event.target.value)} /></label>{!customValid && customStart && customEnd ? <span className="notice danger">סדר התאריכים אינו תקין</span> : null}</div> : null}
      <PerformanceLab sessions={state.data.canonicalWorkouts} programStore={state.data.programStore} adaptiveStore={state.data.adaptiveStore} referenceDate={today} range={resolvedRange} />
      <div className="grid grid-4">
        <MetricTile label="משקל אחרון" value={latestWeight} digits={1} unit="ק״ג" context={weightsAll.at(-1) ? `מדידה ${weightsAll.at(-1)?.localDate}` : 'אין מדידות'} icon="▣" />
        <MetricTile label="ממוצע 7 ימים" value={trailing.average} digits={1} unit="ק״ג" context={trailing.average === null ? 'אין מספיק מדידות להצגת ממוצע' : `כיסוי ${trailing.coverage}/7`} icon="⌁" />
        <MetricTile label="התקדמות ליעד" value={progress.clampedPercent} unit="%" context={progress.signedChangeKg === null ? 'אין בסיס להצגה' : `שינוי חתום ${fmtSigned(progress.signedChangeKg, 1)} ק״ג`} icon="◎" />
        <MetricTile label="ימי תזונה מלאים" value={intakes.length} unit="ימים" context={coverageDays ? `מתוך ${coverageDays} בטווח` : 'בכל ההיסטוריה'} icon="☕" />
      </div>
      <div className="desktop-two">
        <Card><div className="split"><h2>משקל גוף</h2><span className="pill">{weights.length} מדידות</span></div><TrendChart points={weights} unit="ק״ג" label="משקל גוף" /></Card>
        <Card><div className="split"><h2>היקף מותניים</h2><span className="pill">{waists.length} מדידות</span></div><TrendChart points={waists} unit="ס״מ" label="היקף מותניים" /></Card>
      </div>
      <Card className="performance-workspace">
        <div className="split"><div><p className="route-kicker">CANONICAL PERFORMANCE</p><h2>ביצועי כוח ואימון</h2></div><span className="pill">{performance.consistency.completedSessions}/{performance.consistency.totalSessions} אימונים הושלמו</span></div>
        <div className="grid grid-4">
          <MetricTile label="כיסוי מדידות" value={measurementCoverage?.percent ?? null} unit="%" context={measurementCoverage ? `${measurementCoverage.measured}/${measurementCoverage.days} ימים עם משקל` : 'כל ההיסטוריה'} icon="◷" />
          <MetricTile label="נפח חזרות מלאות" value={performance.volume.fullRepKg} digits={0} unit="ק״ג×חזרות" context="רק משקל וחזרות מדויקים" icon="▣" />
          <MetricTile label="נפח כולל חלקיות נספרות" value={performance.volume.countedKg} digits={0} unit="ק״ג×חזרות" context="חזרות מלאות + שברי חזרות נספרים" icon="◒" />
          <MetricTile label="נפח משוער" value={performance.volume.estimatedKg} digits={0} unit="ק״ג×חזרות" context={performance.volume.coverage === 'complete' ? 'כיסוי נפח מלא' : `כיסוי ${performance.volume.coverage === 'partial' ? 'חלקי' : 'לא זמין'} · ${performance.volume.incompleteSessions} אימונים חלקיים`} icon="◐" />
          <MetricTile label="שיאים מוכשרים" value={performance.qualifiedPRs.length} unit="תרגילים" context="תצורה, בסיס ויחידות מאומתים" icon="◎" />
        </div>
        {performance.timelines.length ? <>
          <div className="table-wrap performance-table" tabIndex={0} aria-label="ביצועים ברי השוואה לפי תרגיל"><table><thead><tr><th>תרגיל ותצורה</th><th>חזרות באותו משקל</th><th>משקל באותן חזרות</th><th>שמירת חוזק בחיתוך</th><th>נקודות</th></tr></thead><tbody>{performance.timelines.slice(0, 8).map((row) => <tr key={row.key}><td><strong>{row.exerciseName}</strong><small className="card-muted">{row.equipment} · {row.variant}</small></td><td>{row.repetitionProgression ? <bdi className="num">{row.repetitionProgression.firstReps}→{row.repetitionProgression.latestReps} ({fmtSigned(row.repetitionProgression.delta,0)}) · {fmt(row.repetitionProgression.loadKg,1)} ק״ג</bdi> : 'אין שתי נקודות מאומתות באותו משקל'}</td><td>{row.loadProgression ? <bdi className="num">{fmt(row.loadProgression.firstLoadKg,1)}→{fmt(row.loadProgression.latestLoadKg,1)} ק״ג ({fmtSigned(row.loadProgression.deltaKg,1)}) · {row.loadProgression.reps} חזרות</bdi> : 'אין שתי נקודות מאומתות באותן חזרות'}</td><td>{row.cutRetention ? <bdi className="num">{row.cutRetention.baselineReps}→{row.cutRetention.cutReps} ({fmtSigned(row.cutRetention.deltaReps,0)})</bdi> : 'אין בסיס pre-cut מתועד ונקודת חיתוך תואמת'}</td><td><bdi className="num">{row.points.length}</bdi></td></tr>)}</tbody></table></div>
          <div className="performance-cards">{performance.timelines.slice(0, 8).map((row) => <article className="performance-card" key={row.key}><div className="split"><div><strong>{row.exerciseName}</strong><small className="card-muted">{row.equipment} · {row.variant}</small></div><span className="pill">{row.points.length} נקודות</span></div><MiniPerformanceTrend points={row.points} /><dl><div><dt>חזרות באותו משקל</dt><dd>{row.repetitionProgression ? `${row.repetitionProgression.firstReps}→${row.repetitionProgression.latestReps} (${fmtSigned(row.repetitionProgression.delta,0)}) · ${fmt(row.repetitionProgression.loadKg,1)} ק״ג` : 'אין שתי נקודות מאומתות'}</dd></div><div><dt>משקל באותן חזרות</dt><dd>{row.loadProgression ? `${fmt(row.loadProgression.firstLoadKg,1)}→${fmt(row.loadProgression.latestLoadKg,1)} ק״ג (${fmtSigned(row.loadProgression.deltaKg,1)})` : 'אין שתי נקודות מאומתות'}</dd></div><div><dt>שמירת חוזק בחיתוך</dt><dd>{row.cutRetention ? `${row.cutRetention.baselineReps}→${row.cutRetention.cutReps} (${fmtSigned(row.cutRetention.deltaReps,0)})` : 'אין baseline pre-cut מאומת'}</dd></div></dl><details><summary>ראיות נקודתיות</summary><ul>{row.points.map((point) => <li key={`${point.sessionId}-${point.setOrdinal}-${point.loadKg}`}>{shortDateLabel(point.date)} · <bdi className="num">{fmt(point.loadKg,1)} ק״ג × {point.reps}</bdi></li>)}</ul></details></article>)}</div>
        </> : <div className="empty-state">אין עדיין ביצועים ברי השוואה. תצורה לא ידועה אינה נחשבת שווה.</div>}
        <details className="evidence-disclosure"><summary>אי-ודאות, החרגות ושיאים</summary><div className="stack"><p className="card-muted">{performance.uncertainty.join(' ')}</p><ul className="policy-list"><li>{performance.policy.observation}</li><li>{performance.policy.progressionSelection}</li><li>{performance.policy.cutBaseline}</li><li>{performance.policy.effort}</li></ul>{Object.keys(performance.exclusions).length ? <ul>{Object.entries(performance.exclusions).map(([key,count])=><li key={key}>{key}: <bdi className="num">{count}</bdi> רשומות הוחרגו</li>)}</ul> : <p className="card-muted">לא נמצאו רשומות מוחרגות בטווח.</p>}{performance.qualifiedPRs.length ? <div className="table-wrap" tabIndex={0} aria-label="שיאים מוכשרים"><table><thead><tr><th>תרגיל</th><th>משקל</th><th>חזרות</th><th>תאריך</th></tr></thead><tbody>{performance.qualifiedPRs.map(pr=><tr key={`${pr.key}-${pr.date}`}><td>{pr.exerciseName}<small className="card-muted">{pr.equipment}</small></td><td><bdi className="num">{fmt(pr.loadKg,1)} ק״ג</bdi></td><td><bdi className="num">{pr.reps}</bdi></td><td>{shortDateLabel(pr.date)}</td></tr>)}</tbody></table></div>:null}</div></details>
      </Card>
      <Card>
        <h2>צריכה בימים מלאים</h2>
        {intakes.length ? <div className="table-wrap" tabIndex={0} aria-label="צריכה בימים מלאים"><table><thead><tr><th>תאריך</th><th>קלוריות</th><th>חלבון</th><th>אנרגיה שלמה</th></tr></thead><tbody>{intakes.map((row) => <tr key={row.localDate}><td>{shortDateLabel(row.localDate)}</td><td><bdi className="num">{fmt(row.kcal)}</bdi></td><td><bdi className="num">{fmt(row.proteinG, 1)} ג׳</bdi></td><td>{row.completeEnergy ? 'כן' : 'חלקי'}</td></tr>)}</tbody></table></div> : <div className="empty-state">אין ימי תזונה שאושרו כמלאים בטווח זה. ימים חלקיים אינם מחושבים כאפס.</div>}
      </Card>
      <Card className="adaptive-workspace">
        <div className="split"><div><p className="route-kicker">ADAPTIVE INTELLIGENCE</p><h2>השוואה שבועית והחלטות אדפטיביות</h2></div><span className="pill">{weeklyComparison.matchedWeekToDate ? 'matched week-to-date' : 'שבועות שלמים'}</span></div>
        <div className="grid grid-4">
          <MetricTile label="אימונים השבוע" value={weeklyComparison.current.completedSessions} unit="אימונים" context={`שבוע שעבר באותן נקודות: ${weeklyComparison.previous.completedSessions}`} icon="▣" />
          <MetricTile label="שינוי נפח שבועי" value={weeklyComparison.volumeDeltaPct} digits={1} unit="%" context={weeklyComparison.volumeDeltaPct === null ? 'אין בסיס נפח משבוע קודם' : weeklyComparison.comparisonNote} icon="⌁" />
          <MetricTile label="תרגילים מתקדמים" value={adaptiveAssessment.exercises.filter((row) => row.classification === 'progressing').length} unit="תרגילים" context="מדינת baseline חציונית, חלונות לא חופפים" icon="◎" />
          {plannedAdherence ? <MetricTile label="מתוכנן מול בפועל" value={plannedAdherence.completedPlanned + plannedAdherence.unplannedSessions} unit="אימונים" context={`מתוכנן ${plannedAdherence.plannedSessions} · הושלם ${plannedAdherence.completedPlanned} · דולג ${plannedAdherence.skipped} · סטים ${plannedAdherence.actualWorkingSets}/${plannedAdherence.plannedWorkingSets ?? '—'}`} icon="◇" /> : null}
          <MetricTile label="תרגילים בירידה" value={adaptiveAssessment.exercises.filter((row) => row.classification === 'deteriorating').length} unit="תרגילים" context={adaptiveDecision.deloadProposal.proposed ? 'קיימת הצעת דילואד' : 'אין הצעת דילואד פעילה'} icon="◐" />
        </div>
        {adaptiveAssessment.exercises.length ? <div className="table-wrap" tabIndex={0} aria-label="מצב אדפטיבי לפי תרגיל"><table><thead><tr><th>תרגיל</th><th>סיווג</th><th>שינוי מה-baseline</th><th>החלטה</th><th>ראיות</th></tr></thead><tbody>{adaptiveAssessment.exercises.slice(0, 10).map((row) => {
          const decision = adaptiveDecision.exerciseDecisions.find((item) => item.groupKey === row.groupKey);
          const cls = row.classification === 'progressing' ? 'מתקדם' : row.classification === 'deteriorating' ? 'ירידה' : row.classification === 'stable' ? 'יציב' : 'אין מספיק ראיות';
          const dec = decision?.decision === 'overload' ? 'העלאת עומס' : decision?.decision === 'monitor' ? 'מעקב' : decision?.decision === 'hold' ? 'ללא שינוי' : 'אין מספיק ראיות';
          return <tr key={row.groupKey}><td><small className="card-muted">{row.groupKey.split('|')[0]}</small></td><td>{cls}</td><td><bdi className="num">{row.pctChange === null ? '—' : fmtSigned(row.pctChange, 1) + '%'}</bdi></td><td>{dec}</td><td><details><summary>{row.evidenceDates.recent.length + row.evidenceDates.baseline.length} תאריכים</summary><small className="card-muted">baseline: {row.evidenceDates.baseline.join(', ') || 'אין'} · אחרון: {row.evidenceDates.recent.join(', ') || 'אין'}</small></details></td></tr>;
        })}</tbody></table></div> : <div className="empty-state">אין עדיין תצפיות כשירות לניתוח אדפטיבי. אימונים חלקיים, משקלים משוערים וחזרות לא מדויקות מוחרגים ומוצגים להלן.</div>}
        {state.data.adaptiveStore.notifications.filter((row) => row.state === 'active' || (row.state === 'snoozed' && (row.snoozedUntil === null || row.snoozedUntil < new Date().toISOString()))).slice(0, 4).map((notification) => (
          <div key={notification.id} className="notice" role="status">
            <div className="split"><span>{notification.kind === 'deload-proposed' ? 'הוצע דילואד מבוסס ראיות' : notification.kind === 'fatigue-detected' ? 'זוהתה ירידה מתמשכת בתצפיות כשירות' : notification.kind} · {notification.evidenceDates.length} תאריכי ראיות</span>
            <span className="row-actions">
              <button type="button" onClick={() => void repo.applyAdaptiveNotification(applyNotificationAction(notification, 'snooze', new Date().toISOString(), 48)).then(() => forceRefresh((value) => value + 1))}>השהה 48ש׳</button>
              <button type="button" onClick={() => void repo.applyAdaptiveNotification(applyNotificationAction(notification, 'dismiss', new Date().toISOString())).then(() => forceRefresh((value) => value + 1))}>בטל</button>
            </span></div>
          </div>
        ))}
        {activeDeload ? <div className="notice" role="status">דילואד {activeDeload.state === 'active' ? 'פעיל' : 'מאושר'} ({activeDeload.policyVersion}): {activeDeload.exercises.length} תרגילים, {activeDeload.durationDays} ימים. ההצעה ייעודית בלבד — לא בוצע שינוי אוטומטי בתוכנית.</div> : null}
        {!activeDeload && adaptiveDecision.deloadProposal.proposed && deloadDraft ? (
          <div className="notice" role="status">
            <p>זוהתה ירידה מתמשכת רחבה עם ראיות התאוששות. הצעת דילואד (טיוטה): {deloadDraft.exercises.length} תרגילים, הפחתת נפח ~40% עם שמירת עצימות למשך {deloadDraft.durationDays} ימים.</p>
            {activeProgram ? <p className="card-muted">תוכנית פעילה: {activeProgram.name} — אישור ייצור שכבת דילואד זמנית על התוכנית. גרסת המקור {activeProgram.currentVersion} נשמרת ללא שינוי.</p> : <p className="card-muted">אין תוכנית פעילה — זו הצעה זמנית מבוססת היסטוריית אימונים בלבד, מסומנת במפורש כזמנית, ואינה מניחה תוכנית קיימת.</p>}
            {deloadDraft.exercises.length > 0 ? <ul className="compact-list">{deloadDraft.exercises.slice(0, 4).map((row) => <li key={row.groupKey}>{row.groupKey.split('|')[0]}: <bdi>{row.referenceLoadKg}→{row.proposedLoadKg} ק״ג</bdi> × {row.proposedSetsPerSession} סטים</li>)}</ul> : null}
            <div className="row-actions">
              <button type="button" className="primary-action" onClick={() => {
                const now = new Date().toISOString();
                const transition = transitionDeload('draft', 'confirm', now);
                if ('error' in transition) return;
                // F-03: plan + overlay commit atomically — no partial confirmation is possible.
                const endDate = new Date(new Date(today + 'T00:00:00Z').getTime() + (deloadDraft.durationDays - 1) * 86400000).toISOString().slice(0, 10);
                const adjustment = activeProgram
                  ? generateProgramDeloadAdjustment(activeProgram, { id: crypto.randomUUID(), startDate: today, endDate }, now)
                  : null;
                if (adjustment && 'error' in adjustment) return;
                void repo.confirmDeloadAtomically({
                  id: crypto.randomUUID(), policyVersion: 'deload-v1', exercises: deloadDraft.exercises,
                  durationDays: deloadDraft.durationDays, state: 'confirmed', evidenceDates: deloadDraft.evidenceDates,
                  scheduledStartDate: today,
                  originalProgramSnapshot: activeProgram ? { programId: activeProgram.id, sourceVersion: activeProgram.currentVersion, capturedAt: now } : null,
                  lifecycleEvents: [transition.event], createdAt: now, updatedAt: now
                }, adjustment && !('error' in adjustment) ? adjustment : null).then(() => forceRefresh((value) => value + 1));
              }}>אשר דילואד</button>
              <button type="button" onClick={() => {
                const now = new Date().toISOString();
                const transition = transitionDeload('draft', 'cancel', now);
                if ('error' in transition) return;
                void repo.saveDeloadPlan({
                  id: crypto.randomUUID(), policyVersion: 'deload-v1', exercises: deloadDraft.exercises,
                  durationDays: deloadDraft.durationDays, state: 'cancelled', evidenceDates: deloadDraft.evidenceDates,
                  scheduledStartDate: null, originalProgramSnapshot: null,
                  lifecycleEvents: [transition.event], createdAt: now, updatedAt: now
                }).then(() => forceRefresh((value) => value + 1));
              }}>דחה</button>
            </div>
            <small className="card-muted">אישור שומר את ההצעה בלבד — אין שינוי אוטומטי במכובד המשקלים או בתוכנית. ההחלטה הסופית שלך.</small>
          </div>
        ) : null}
        {Object.keys(adaptiveAssessment.exclusions).length ? <details className="evidence-disclosure"><summary>החרגות זכאות</summary><ul>{Object.entries(adaptiveAssessment.exclusions).map(([key, count]) => <li key={key}>{key}: <bdi className="num">{count}</bdi></li>)}</ul></details> : null}
      </Card>
      <Card>
        <div className="split"><h2>תצפיות התאוששות</h2><span className="pill">{recovery.status==='descriptive-correlation'?'תיאורי בלבד':'אין מספיק ראיות'}</span></div>
        {recovery.status==='descriptive-correlation'?<p>לאחר שינה נמוכה: <bdi className="num">{fmtSigned(recovery.lowSleepMeanRepDelta,1)}</bdi> חזרות בממוצע; לאחר שינה מספקת: <bdi className="num">{fmtSigned(recovery.adequateSleepMeanRepDelta,1)}</bdi>. זה אינו ציון התאוששות ואינו מוכיח סיבתיות.</p>:<p className="card-muted">נדרשות לפחות חמש נקודות עצמאות ושתי תצפיות בכל קבוצת שינה. נכון לעכשיו יש <bdi className="num">{recovery.pairCount}</bdi> זוגות ו-<bdi className="num">{recovery.independentSessionCount}</bdi> אימונים עצמאיים.</p>}
      </Card>
    </div>
  );
}
