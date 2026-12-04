import { useState } from 'react';
import { adaptiveNutritionReview, preferredDailyMeasurements, completeDayIntakes, todayInTimeZone, resolvePlanForDate, nutritionAdherenceEvidence } from '@form/domain';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { fmt } from '../utils';

// §34 adaptive nutrition target review — advisory only, evidence-gated.
// Never an energy-expenditure model; explicit confirmation creates a new
// effective-dated plan version. Insufficient evidence explains what is missing.
export function NutritionReviewCard() {
  const { repo, timezone, refresh } = useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const state = useAsync(async () => {
    const [measurements, entries, diaryDays, goal, plans] = await Promise.all([
      repo.listMeasurements(), repo.listFoodEntries(), repo.listDiaryDays(), repo.getActiveGoal(), repo.listPlans()
    ]);
    return { measurements, entries, diaryDays, goal, plans };
  }, []);
  if (state.loading || state.error || !state.data) return null;
  const today = todayInTimeZone(timezone);
  const windowStart = new Date(new Date(`${today}T00:00:00Z`).getTime() - 20 * 86400000).toISOString().slice(0, 10);
  const weighIns = preferredDailyMeasurements(state.data.measurements, 'weight').filter((row) => row.localDate >= windowStart && row.localDate <= today);
  const intakes = completeDayIntakes(state.data.entries, state.data.diaryDays).filter((row) => row.localDate >= windowStart && row.localDate <= today);
  const completeDays = intakes.length;
  // PE-08: real partial-day accounting — diary days in window that are neither complete nor empty.
  const partialDays = state.data.diaryDays.filter((day) => day.localDate >= windowStart && day.localDate <= today && day.completionState !== 'complete').length;
  const currentPlan = resolvePlanForDate(state.data.plans, today);
  if (!currentPlan) return null;
  const latestPlan = [...state.data.plans].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  const review = adaptiveNutritionReview({
    referenceDate: today,
    goalType: state.data.goal?.type ?? 'unknown',
    weighIns: weighIns.map((row) => ({ localDate: row.localDate, valueKg: row.valueKg })),
    completeLogDays: completeDays,
    partialLogDays: partialDays,
    observationDays: 21,
    // A2: exact adherence against the historical effective target per date —
    // incomplete-energy days excluded, never treated as zero intake.
    meanAdherenceRatio: nutritionAdherenceEvidence(intakes, state.data.plans, windowStart, today, 21).meanAdherenceRatio,
    currentKcal: currentPlan.kcal,
    lastTargetChangeDate: latestPlan && latestPlan.id !== currentPlan.id ? latestPlan.effectiveFrom : state.data.plans.length > 1 ? latestPlan?.effectiveFrom ?? null : null
  });
  const statusText = {
    'insufficient-evidence': 'אין מספיק ראיות לסקירה',
    'no-change-indicated': 'המגמה עקבית עם היעד — אין שינוי',
    'suggest-decrease': 'הצעה: הפחתת קלוריות',
    'suggest-increase': 'הצעה: העלאת קלוריות',
    'review-cadence-limited': 'שינוי אחרון לאחרונה — הסקירה מושהית',
    'nonadherence-primary': 'הסטייה מהיעד היא בעיקר דבקות — לא מומלץ לשנות יעד',
    'advisory-review-only': 'מומלץ לשקול את היעד — ללא הצעה מספרית בגבולות השמרניים'
  } as const;
  return <div className="nutrition-review card-muted-box" role="status">
    <div className="split"><b>סקירת יעדים אדפטיבית</b><span className="pill">{statusText[review.status]}</span></div>
    <small className="card-muted">ראיות: {weighIns.length} שקילות בימים נפרדים · {completeDays} ימי רישום מלא · דבקות: {review.status === 'insufficient-evidence' ? 'לא ידועה' : 'מספקת'} · סבב מדיניות {review.policyVersion}. ההערכה היא מגמה בלבד — אינה מאזן אנרגיה מאומת.</small>
    {review.status === 'insufficient-evidence' ? <ul className="compact-list">{review.missingEvidence.map((row) => <li key={row}>{row}</li>)}</ul> : null}
    {review.proposedKcal !== null ? <div>
      <p>יעד נוכחי: <bdi className="num">{fmt(currentPlan.kcal, 0)}</bdi> קק״ל → מוצע: <bdi className="num">{fmt(review.proposedKcal, 0)}</bdi> קק״ל (מוגבל ל־{review.bounds.maxAdjustmentPct}% לצעד, מדיניות {review.policyVersion}).</p>
      <small>זו הצעה ייעוצית בלבד מבוססת מגמת משקל תחת כיסוי רישום — אינה מודל הוצאה אנרגטית מאומת. אישור יוצר גרסת תוכנית חדשה; המקור נשמר.</small>
      {confirmed ? <p className="notice" role="status">נשמרה גרסת תוכנית חדשה.</p> : <button type="button" className="primary-action" disabled={busy} onClick={() => {
        setBusy(true); setError('');
        // PE-08: revalidate against current state immediately before confirmation —
        // a stale proposal (target changed since render, possibly in another tab) is rejected.
        repo.listPlans().then((plans) => {
          const current = resolvePlanForDate(plans, today);
          if (!current || current.kcal !== currentPlan.kcal) throw new Error('היעד השתנה מאז חישוב ההצעה — הסקירה חושבה מחדש, נא לרענן');
          return repo.createPlanRevision({
          effectiveFrom: today, kcal: review.proposedKcal ?? currentPlan.kcal, proteinG: currentPlan.proteinG, fatG: currentPlan.fatG,
          fiberG: currentPlan.fiberG, steps: currentPlan.steps, waterMl: currentPlan.waterMl, sleepMinutesMin: currentPlan.sleepMinutesMin,
          sleepMinutesMax: currentPlan.sleepMinutesMax, strengthSessionsPerWeek: currentPlan.strengthSessionsPerWeek,
          reason: `adaptive-review ${review.policyVersion} review-${today}: ${review.reasons.join(',')}`, policyVersion: review.policyVersion
          }, { expectedLatestPlanId: current.id, idempotencyKey: `review-${today}` });
        }).then(() => { setConfirmed(true); refresh(); }).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'שמירה נכשלה')).finally(() => setBusy(false));
      }}>אשר וצור גרסת תוכנית חדשה</button>}
    </div> : null}
    {error ? <p className="notice danger" role="alert">{error}</p> : null}
  </div>;
}
