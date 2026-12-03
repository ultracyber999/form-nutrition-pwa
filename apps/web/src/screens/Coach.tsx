import { useState } from 'react';
import { deriveCarbTargetG, reviewCoach, todayInTimeZone, validatePlanTargets } from '@form/domain';
import { newUuid } from '@form/data';
import { useForm } from '../context';
import { useAsync } from '../useAsync';
import { Card, PageHeader } from '../components/common';
import { fmt } from '../utils';
import { CoachAssistant } from './CoachAssistant';

const statusText: Record<string, string> = {
  'collecting-data': 'ממשיכים לאסוף מידע לפני סקירה',
  maintain: 'הנתונים הזמינים תומכים בהמשך התכנית הנוכחית',
  monitor: 'ממשיכים לעקוב',
  'review-logging-and-context': 'כדאי לבדוק את שלמות התיעוד וההקשר לפני שינוי',
  'consider-small-adjustment': 'ניתן לשקול התאמה קטנה לאחר בדיקת הנתונים',
  'monitor-fast-loss': 'קצב הירידה האחרון דורש מעקב',
  'fast-loss-review': 'קצב הירידה דורש בחינה נוספת',
  'recovery-review': 'התאוששות לפני הפחתה',
  'safety-review': 'נדרשת בחינה של מצבך לפני שינוי היעדים',
  'goal-review': 'הגעת ליעד שנקבע. כדאי לבחון מעבר לתחזוקה'
};

const reasonText: Record<string, string> = {
  'insufficient-weight-coverage': 'פחות מחמש שקילות באחד השבועות',
  'insufficient-complete-food-logs': 'פחות מחמישה יומני תזונה מלאים באחד השבועות',
  'plan-changed-during-calibration-window': 'תכנית השתנתה במהלך חלון הכיול',
  'weekly-loss-within-target-range': 'קצב השינוי נמצא בטווח המעקב הראשוני',
  'intake-not-consistently-near-target': 'הצריכה המתועדת לא הייתה עקבית מספיק עם היעד',
  'insufficient-activity-context': 'אין מספיק הקשר פעילות/צעדים',
  'major-activity-shift-requires-review': 'נרשם שינוי משמעותי בפעילות — נדרשת בחינה לפני הפחתה',
  'two-week-stall-with-adequate-context': 'נמצאה תקיעות עם כיסוי נתונים מספק',
  'two-week-loss-faster-than-1kg-per-week': 'שני שבועות של ירידה מהירה מהמנחה',
  'recent-loss-faster-than-1kg-per-week': 'השבוע האחרון מהיר מהמנחה',
  'repeated-low-energy': 'נרשמה אנרגיה נמוכה באופן חוזר',
  'repeated-high-hunger': 'נרשם רעב גבוה באופן חוזר',
  'configured-goal-reached': 'משקל יעד תכניתי הושג',
  'trend-not-yet-actionable': 'המגמה עדיין אינה מצדיקה פעולה'
};

export function CoachScreen() {
  const { repo, refresh, setAnnounce, timezone } = useForm();
  const today = todayInTimeZone(timezone);
  const [confirming, setConfirming] = useState(false);
  const [effectiveDateOverride, setEffectiveDateOverride] = useState<string | null>(null);
  const effectiveDate = effectiveDateOverride ?? today;
  const [proposedKcal, setProposedKcal] = useState('');
  const [error, setError] = useState('');
  async function loadSnapshot(asOfDate: string) {
    const [plans, goal, measurements, diaryDays, foodEntries, checkins, reviews] = await Promise.all([
      repo.listPlans(), repo.getCurrentGoal(), repo.listMeasurements(), repo.listDiaryDays(), repo.listFoodEntries(), repo.listCheckins(), repo.listCoachReviews()
    ]);
    const todaysCheckin = checkins.find((row) => row.localDate === asOfDate);
    const result = reviewCoach({ asOfDate, timezone, plans, goal, measurements, diaryDays, foodEntries, checkins, safety: { paused: goal?.status === 'paused', concerningSymptoms: todaysCheckin?.concerningSymptoms === true } });
    return { result, plans, reviews };
  }
  const state = useAsync(() => loadSnapshot(today), [today, timezone]);
  if (state.loading) return <PageHeader kicker="05 / INSIGHT" title="סקירה והמלצות" subtitle="מחשב ראיות…" />;
  if (state.error || !state.data) return <div className="notice danger" role="alert">{state.error ?? 'שגיאת חישוב'}</div>;
  const { result, plans, reviews } = state.data;
  const activePlan = plans.filter((plan) => plan.id === result.evidence.planId).at(-1) ?? plans.at(-1) ?? null;
  const stale = reviews[0] && reviews[0].inputFingerprint !== result.inputFingerprint;

  async function saveReviewSnapshot(snapshot: NonNullable<typeof state.data>, asOfDate: string, planId: string) {
    await repo.saveCoachReview({
      id: newUuid(), asOfDate, planId, policyVersion: snapshot.result.policyVersion, inputFingerprint: snapshot.result.inputFingerprint,
      evidenceJson: JSON.parse(JSON.stringify(snapshot.result.evidence)) as Record<string, unknown>, status: snapshot.result.status, reasonCodes: snapshot.result.reasonCodes,
      suggestionJson: JSON.parse(JSON.stringify(snapshot.result.suggestion)) as Record<string, unknown>, createdAt: new Date().toISOString()
    });
    refresh();
    setAnnounce('הסקירה נשמרה בהיסטוריה');
  }

  async function saveReview() {
    if (!activePlan || !state.data) return;
    await saveReviewSnapshot(state.data, today, activePlan.id);
  }

  async function applyPlan() {
    setError('');
    try {
      const currentToday = todayInTimeZone(timezone);
      const currentSnapshot = await loadSnapshot(currentToday);
      const currentActivePlan = currentSnapshot.plans.filter((plan) => plan.id === currentSnapshot.result.evidence.planId).at(-1) ?? currentSnapshot.plans.at(-1) ?? null;
      if (!currentActivePlan) return;
      if (currentSnapshot.result.suggestion.kind !== 'small-calorie-adjustment-discussion') {
        return setError('ההמלצה השתנתה או אינה זמינה עוד. השינוי לא הוחל; יש לבצע סקירה מחדש.');
      }
      const kcal = Number(proposedKcal);
      if (!Number.isFinite(kcal)) return setError('יש להזין יעד קלורי תקין');
      const carbG = deriveCarbTargetG(kcal, currentActivePlan.proteinG, currentActivePlan.fatG);
      const errors = validatePlanTargets({ kcal, proteinG: currentActivePlan.proteinG, fatG: currentActivePlan.fatG, carbG });
      if (errors.length) return setError(errors.join('; '));
      await repo.createPlanRevision({ ...currentActivePlan, effectiveFrom: effectiveDateOverride ?? currentToday, kcal, carbG, reason: 'שינוי מאושר בעקבות סקירה — אישור משתמש מפורש' });
      await saveReviewSnapshot(currentSnapshot, currentToday, currentActivePlan.id);
      setConfirming(false);
      refresh();
      setAnnounce('נוצרה גרסת תכנית חדשה. היסטוריה לא השתנתה.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'השינוי לא הוחל');
    }
  }

  const tone = result.status.includes('fast') || result.status.includes('safety') || result.status.includes('recovery') ? 'danger' : result.status.includes('review') || result.status.includes('adjustment') ? 'warn' : '';

  return (
    <div className="stack-lg">
      <PageHeader kicker="05 / INSIGHT" title="סקירה והמלצות" subtitle="סקירה דטרמיניסטית ושקופה. אין שינוי אוטומטי ביעדים." />
      <Card className={`status-panel ${tone}`}>
        <div className="split"><h2>{statusText[result.status]}</h2><span className={`pill ${tone === 'danger' ? 'danger' : tone === 'warn' ? 'warn' : 'good'}`}>{tone === 'danger' ? 'דורש תשומת לב' : tone === 'warn' ? 'לבדיקה' : 'מסלול יציב'}</span></div>
        <p>גרסת מדיניות <bdi className="num">{result.policyVersion}</bdi> · נכון ל־<bdi className="num">{result.evidence.asOfDate}</bdi></p>
        {stale ? <p className="notice warn">הנתונים השתנו מאז הסקירה השמורה האחרונה. הסקירה הישנה נשמרת לביקורת ואינה נמחקת.</p> : null}
        <ul className="reason-list">{result.reasonCodes.map((code) => <li key={code}>{reasonText[code] ?? code}</li>)}</ul>
        <div className="button-row" style={{ marginBlockStart: 12 }}><button className="secondary-button" type="button" onClick={() => void saveReview()}>שמירת סקירה בהיסטוריה</button>{result.suggestion.kind === 'small-calorie-adjustment-discussion' ? <button className="primary-button" type="button" onClick={() => { setProposedKcal(String((activePlan?.kcal ?? 0) - 100)); setConfirming(true); }}>תצוגת שינוי מוצעת</button> : null}</div>
      </Card>
      <Card>
        <h2>חלונות ראיות</h2>
        <div className="table-wrap evidence-table" tabIndex={0} aria-label="ראיות שבועיות של הסקירה"><table><thead><tr><th>שבוע</th><th>שקילות</th><th>יומן מלא</th><th>ממוצע משקל</th><th>ממוצע קל׳</th><th>צעדים</th></tr></thead><tbody>{result.evidence.windows.map((window) => <tr key={window.index}><td>{window.index === 0 ? 'נוכחי' : window.index === 1 ? 'קודם' : 'לפני כן'}<br /><small>{window.startDate}–{window.endDate}</small></td><td>{window.weightDays}/7</td><td>{window.completeFoodDays}/7</td><td><bdi className="num">{fmt(window.weightMeanKg, 2)}</bdi></td><td><bdi className="num">{fmt(window.intakeMeanKcal)}</bdi></td><td>{window.stepDays}/7</td></tr>)}</tbody></table></div>
        <p className="card-muted">שינוי אחרון: <bdi className="num">{fmt(result.evidence.deltas.recentKg, 2)} ק״ג</bdi> · שינוי קודם: <bdi className="num">{fmt(result.evidence.deltas.priorKg, 2)} ק״ג</bdi></p>
      </Card>
      {confirming && activePlan ? (
        <Card className="status-panel warn">
          <h2>אישור שינוי תכנית — טרם הוחל</h2>
          <p>השינוי ייצור גרסת תכנית חדשה החל מתאריך שייבחר. ימים קודמים יישארו מוערכים לפי התכנית הקודמת.</p>
          <div className="inline-fields">
            <label className="field"><span>יעד חדש (קל׳)</span><input className="input" inputMode="decimal" value={proposedKcal} onChange={(event) => setProposedKcal(event.target.value)} /></label>
            <label className="field"><span>בתוקף מתאריך</span><input className="input" type="date" value={effectiveDate} onChange={(event) => setEffectiveDateOverride(event.target.value === today ? null : event.target.value)} /></label>
          </div>
          <p className="card-muted">יעד נוכחי <bdi className="num">{fmt(activePlan.kcal)}</bdi> ← יעד מוצע <bdi className="num">{fmt(Number(proposedKcal) || null)}</bdi>. ההמלצה אינה מחייבת ואינה תחליף לייעוץ מקצועי.</p>
          {error ? <div className="notice danger" role="alert">{error}</div> : null}
          <div className="button-row"><button className="primary-button" type="button" onClick={() => void applyPlan()}>אישור ויצירת גרסה חדשה</button><button className="secondary-button" type="button" onClick={() => setConfirming(false)}>ביטול</button></div>
        </Card>
      ) : null}
      <CoachAssistant />
      <Card>
        <h2>היסטוריית סקירות</h2>
        {reviews.length ? reviews.slice(0, 8).map((review) => <div className="meal-row" key={review.id}><div><div className="meal-row-title">{statusText[review.status]}</div><div className="meal-row-meta"><bdi className="num">{review.asOfDate}</bdi> · {review.policyVersion} · {review.reasonCodes.join(', ')}</div></div><span className="pill">{review.inputFingerprint.slice(0, 12)}</span></div>) : <p className="card-muted">עדיין לא נשמרה סקירה. אפשר לשמור את תוצאת החישוב הנוכחית לביקורת.</p>}
      </Card>
    </div>
  );
}
