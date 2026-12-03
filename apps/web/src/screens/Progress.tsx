import { useState } from 'react';
import { canonicalPerformanceIntelligence, completeDayIntakes, filterRange, goalProgress, preferredDailyMeasurements, sleepPerformanceCorrelation, todayInTimeZone, trailingAverage, type RangeKey } from '@form/domain';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { Card, MetricTile, PageHeader } from '../components/common';
import { TrendChart } from '../components/TrendChart';
import { fmt, fmtSigned, shortDateLabel } from '../utils';

export function ProgressScreen() {
  const { repo, timezone } = useForm();
  const [range, setRange] = useState<RangeKey>('30d');
  const today = todayInTimeZone(timezone);
  const state = useAsync(async () => {
    const [measurements, entries, diaryDays, goal, canonicalWorkouts, checkins] = await Promise.all([repo.listMeasurements(), repo.listFoodEntries(), repo.listDiaryDays(), repo.getActiveGoal(), repo.listCanonicalWorkouts(), repo.listCheckins()]);
    return { measurements, entries, diaryDays, goal, canonicalWorkouts, checkins };
  }, []);
  if (state.loading) return <PageHeader kicker="04 / EVOLVE" title="התקדמות לאורך זמן" subtitle="טוען נתונים…" />;
  if (state.error || !state.data) return <div className="notice danger" role="alert">{state.error ?? 'שגיאת טעינה'}</div>;
  const weightsAll = preferredDailyMeasurements(state.data.measurements, 'weight');
  const waistsAll = preferredDailyMeasurements(state.data.measurements, 'waist');
  const weights = filterRange(weightsAll, today, range);
  const waists = filterRange(waistsAll, today, range);
  const intakes = filterRange(completeDayIntakes(state.data.entries, state.data.diaryDays), today, range);
  const trailing = trailingAverage(weightsAll, today, 7, 4);
  const latestWeight = weightsAll.at(-1)?.valueKg ?? null;
  const progress = goalProgress(state.data.goal, latestWeight);
  const coverageDays = range === '7d' ? 7 : range === '30d' ? 30 : range === '90d' ? 90 : null;
  const intelligenceDays = coverageDays ?? 3650;
  const performance = canonicalPerformanceIntelligence(state.data.canonicalWorkouts, { referenceDate: today, days: intelligenceDays });
  const recovery = sleepPerformanceCorrelation(state.data.checkins, state.data.canonicalWorkouts);
  const measurementCoverage = coverageDays === null ? null : { measured: weights.length, days: coverageDays, percent: Math.round((weights.length / coverageDays) * 100) };

  return (
    <div className="stack-lg">
      <PageHeader kicker="04 / EVOLVE" title="התקדמות לאורך זמן" subtitle="נקודות אמיתיות בלבד, פערים גלויים, וטבלה נגישה לכל גרף." />
      <div className="segmented" role="group" aria-label="טווח תאריכים">{(['7d','30d','90d','all'] as RangeKey[]).map((key) => <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>{key === 'all' ? 'הכול' : key.replace('d', ' ימים')}</button>)}</div>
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
          <MetricTile label="נפח חלקי/משוער" value={performance.volume.estimatedKg} digits={0} unit="ק״ג×חזרות" context="מופרד מנתונים מדויקים" icon="◐" />
          <MetricTile label="שיאים מוכשרים" value={performance.qualifiedPRs.length} unit="תרגילים" context="תצורה, בסיס ויחידות מאומתים" icon="◎" />
        </div>
        {performance.timelines.length ? <div className="table-wrap performance-table" tabIndex={0} aria-label="ביצועים ברי השוואה לפי תרגיל"><table><thead><tr><th>תרגיל ותצורה</th><th>חזרות באותו משקל</th><th>משקל באותן חזרות</th><th>שמירת חוזק בחיתוך</th><th>נקודות</th></tr></thead><tbody>{performance.timelines.slice(0, 8).map((row) => <tr key={row.key}><td><strong>{row.exerciseName}</strong><small className="card-muted">{row.equipment} · {row.variant}</small></td><td>{row.repetitionProgression ? <bdi className="num">{row.repetitionProgression.firstReps}→{row.repetitionProgression.latestReps} ({fmtSigned(row.repetitionProgression.delta,0)}) · {fmt(row.repetitionProgression.loadKg,1)} ק״ג</bdi> : 'אין שתי נקודות מאומתות באותו משקל'}</td><td>{row.loadProgression ? <bdi className="num">{fmt(row.loadProgression.firstLoadKg,1)}→{fmt(row.loadProgression.latestLoadKg,1)} ק״ג ({fmtSigned(row.loadProgression.deltaKg,1)}) · {row.loadProgression.reps} חזרות</bdi> : 'אין שתי נקודות מאומתות באותן חזרות'}</td><td>{row.cutRetention ? <bdi className="num">{row.cutRetention.baselineReps}→{row.cutRetention.cutReps} ({fmtSigned(row.cutRetention.deltaReps,0)})</bdi> : 'אין בסיס לפני חיתוך ונקודת חיתוך תואמת'}</td><td><bdi className="num">{row.points.length}</bdi></td></tr>)}</tbody></table></div> : <div className="empty-state">אין עדיין ביצועים ברי השוואה. תצורה לא ידועה אינה נחשבת שווה.</div>}
        <details className="evidence-disclosure"><summary>אי-ודאות, החרגות ושיאים</summary><div className="stack"><p className="card-muted">{performance.uncertainty.join(' ')}</p>{Object.keys(performance.exclusions).length ? <ul>{Object.entries(performance.exclusions).map(([key,count])=><li key={key}>{key}: <bdi className="num">{count}</bdi> רשומות הוחרגו</li>)}</ul> : <p className="card-muted">לא נמצאו רשומות מוחרגות בטווח.</p>}{performance.qualifiedPRs.length ? <div className="table-wrap" tabIndex={0} aria-label="שיאים מוכשרים"><table><thead><tr><th>תרגיל</th><th>משקל</th><th>חזרות</th><th>תאריך</th></tr></thead><tbody>{performance.qualifiedPRs.map(pr=><tr key={`${pr.key}-${pr.date}`}><td>{pr.exerciseName}<small className="card-muted">{pr.equipment}</small></td><td><bdi className="num">{fmt(pr.loadKg,1)} ק״ג</bdi></td><td><bdi className="num">{pr.reps}</bdi></td><td>{shortDateLabel(pr.date)}</td></tr>)}</tbody></table></div>:null}</div></details>
      </Card>
      <Card>
        <h2>צריכה בימים מלאים</h2>
        {intakes.length ? <div className="table-wrap" tabIndex={0} aria-label="צריכה בימים מלאים"><table><thead><tr><th>תאריך</th><th>קלוריות</th><th>חלבון</th><th>אנרגיה שלמה</th></tr></thead><tbody>{intakes.map((row) => <tr key={row.localDate}><td>{shortDateLabel(row.localDate)}</td><td><bdi className="num">{fmt(row.kcal)}</bdi></td><td><bdi className="num">{fmt(row.proteinG, 1)} ג׳</bdi></td><td>{row.completeEnergy ? 'כן' : 'חלקי'}</td></tr>)}</tbody></table></div> : <div className="empty-state">אין ימי תזונה שאושרו כמלאים בטווח זה. ימים חלקיים אינם מחושבים כאפס.</div>}
      </Card>
      <Card>
        <div className="split"><h2>תצפיות התאוששות</h2><span className="pill">{recovery.status==='descriptive-correlation'?'תיאורי בלבד':'אין מספיק ראיות'}</span></div>
        {recovery.status==='descriptive-correlation'?<p>לאחר שינה נמוכה: <bdi className="num">{fmtSigned(recovery.lowSleepMeanRepDelta,1)}</bdi> חזרות בממוצע; לאחר שינה מספקת: <bdi className="num">{fmtSigned(recovery.adequateSleepMeanRepDelta,1)}</bdi>. זה אינו ציון התאוששות ואינו מוכיח סיבתיות.</p>:<p className="card-muted">נדרשות לפחות חמש נקודות עצמאות ושתי תצפיות בכל קבוצת שינה. נכון לעכשיו יש <bdi className="num">{recovery.pairCount}</bdi> זוגות ו-<bdi className="num">{recovery.independentSessionCount}</bdi> אימונים עצמאיים.</p>}
      </Card>
    </div>
  );
}
