import { useState } from 'react';
import { Link } from 'react-router-dom';
import { askAssistant, MAX_ASSISTANT_TEXT, todayInTimeZone, type AssistantContext, type AssistantFoodDiscovery, type AssistantResult } from '@form/domain';
import { Card } from '../components/common';
import { useForm } from '../context';
import { fmt } from '../utils';

const preparationLabels = { raw: 'נא', cooked: 'מבושל', prepared: 'מוכן', packaged: 'ארוז', unknown: 'אופן הכנה לא ידוע' };
const mealLabels = { breakfast: 'בוקר', lunch: 'צהריים', dinner: 'ערב', snack: 'ביניים', other: 'אחרת' };
const nutrientLabels = { kcal: 'קלוריות', proteinG: 'חלבון (גרם)', carbG: 'פחמימות (גרם)', fatG: 'שומן (גרם)', fiberG: 'סיבים (גרם)' } as const;
const nutrientKeys = Object.keys(nutrientLabels) as (keyof typeof nutrientLabels)[];
const guidance = {
  unsupported: 'אפשר לחפש מזון, להכין רישום ארוחה או לבקש סיכום תזונה או אימון.',
  'meal-quantity': 'ציינו שם וכמות בגרמים לכל מזון. הפרידו בין מזונות בסימן +.',
  'no-match': 'לא נמצאה התאמה בקטלוג המקומי. נסו לציין שם מדויק או צורת הכנה.',
  ambiguous: 'נמצאו כמה אפשרויות. ציינו שם מדויק, מותג או צורת הכנה ונסו שוב.',
  'food-basis': 'כדי לרשום בגרמים, יש לבחור מזון עם ערכים ל־100 גרם.',
  'no-active-workout': 'כרגע אין אימון פעיל.'
};

type Candidate = Extract<AssistantResult, { kind: 'foods' }>['candidates'][number];
function FoodCandidates({ candidates }: { candidates: Candidate[] }) {
  return <ul>{candidates.map((food) => (
    <li key={food.id}>{food.name}{food.brand ? ` · ${food.brand}` : ''} · {preparationLabels[food.preparationState]}</li>
  ))}</ul>;
}

function Answer({ result }: { result: AssistantResult }) {
  switch (result.kind) {
    case 'clarify':
      return <><p>{guidance[result.reason]} {result.query ? <bdi>{result.query}</bdi> : null}</p>
        {result.candidates?.length ? <FoodCandidates candidates={result.candidates} /> : null}
        {result.reason === 'no-active-workout' ? <Link to="/live">מעבר לאימון חי</Link> : null}
      </>;
    case 'unavailable':
      return <p className="notice warn">{result.reason === 'food-discovery' ? 'החיפוש המקומי אינו זמין כרגע.' : result.reason === 'missing-data' ? 'הנתונים הנדרשים לתשובה אינם זמינים במכשיר.' : 'אין אפשרות להציג תשובה מהנתונים הזמינים.'}</p>;
    case 'recipes':
      return <ul>{result.recipes.map((recipe) => <li key={recipe.versionId}>{recipe.name}{recipe.servings ? ` · ${recipe.servings} מנות` : ''}{recipe.totalGrams ? ` · ${fmt(recipe.totalGrams, 0)} גרם` : ''}</li>)}</ul>;
    case 'recipe-portion':
      return <p>ערכים למנה: <bdi>{result.portion.nutrientSnapshot.kcal === null ? 'קלוריות לא ידועות' : `${fmt(result.portion.nutrientSnapshot.kcal, 1)} קל׳`}</bdi> · חלבון <bdi>{result.portion.nutrientSnapshot.proteinG === null ? 'לא ידוע' : fmt(result.portion.nutrientSnapshot.proteinG, 1)}</bdi> גרם</p>;
    case 'nutrition-period':
      return <p>תקופה <bdi>{result.analysis.startDate}–{result.analysis.endDate}</bdi> ({result.analysis.inclusiveDays} ימים): {result.analysis.summary.loggedDays} מתועדים · {result.analysis.summary.confirmedDays} שלמים · {result.analysis.summary.partialDays} חלקיים · {result.analysis.summary.missingDays} חסרים. {result.analysis.summary.confirmedDays === 0 ? 'אין ימים שלמים מאושרים — אין ממוצעים מהימנים.' : ''}</p>;
    case 'nutrition-remaining':
      return <ul>{nutrientKeys.map((key) => <li key={key}>{nutrientLabels[key]} · <bdi>{result.remaining[key] === null ? 'לא ידוע' : fmt(result.remaining[key] ?? 0, 1)}</bdi>{result.incomplete ? ' (סכום חלקי)' : ''}</li>)}</ul>;
    case 'exercise-comparison':
      return <>{result.timelines.map((row) => <p key={row.key}>{row.exerciseName} · {row.points.length} תצפיות כשירות{row.repetitionProgression ? ` · חזרות באותו משקל: ${row.repetitionProgression.firstReps} ← ${row.repetitionProgression.latestReps}` : ''}</p>)}<p className="notice">השוואה לפי סט העבודה הטוב ביותר הכשיר בלבד; רשומות מוחרגות אינן מוחלפות באפס.</p></>;
    case 'personal-records':
      return result.records.length === 0 ? <p>אין שיאים כשירים מתועדים בטווח. רשומות משוערות או חלקיות אינן נספרות.</p> : <ul>{result.records.slice(0, 8).map((record, index) => <li key={index}>{record.exerciseName ?? 'תרגיל'} · <bdi>{record.loadKg} ק״ג × {record.reps}</bdi></li>)}</ul>;
    case 'consistency':
      return <p>אימונים שהושלמו: {result.consistency.completedSessions} מתוך {result.consistency.totalSessions} ב-{result.consistency.rangeDays} ימים{result.consistency.completionRate !== null ? ` (${Math.round(result.consistency.completionRate * 100)}%)` : ''}.</p>;
    case 'adaptive-status': {
      const progressing = result.assessment.exercises.filter((row) => row.classification === 'progressing').length;
      const deteriorating = result.assessment.exercises.filter((row) => row.classification === 'deteriorating').length;
      const insufficient = result.assessment.exercises.filter((row) => row.classification === 'insufficient-evidence').length;
      return <p>מצב אדפטיבי: {progressing} תרגילים מתקדמים · {deteriorating} בירידה · {insufficient} ללא מספיק ראיות. {result.decision.deloadProposal.proposed ? 'קיימת הצעת דילואד מבוססת ראיות.' : 'אין הצעת דילואד.'} הסיווג מבוסס baseline חציוני בחלונות לא חופפים; אי-ודאות אינה מוחבאת.</p>;
    }
    case 'weekly-comparison':
      return <p>השוואה שבועית ({result.comparison.comparisonNote}): {result.comparison.current.completedSessions} אימונים השבוע לעומת {result.comparison.previous.completedSessions}, שינוי נפח <bdi>{result.comparison.volumeDeltaPct === null ? 'לא זמין — אין בסיס נפח' : `${result.comparison.volumeDeltaPct.toFixed(1)}%`}</bdi>.</p>;
    case 'deload-proposal-result': {
      const count = result.proposal.exercises.length;
      if (!count) return <p>אין מספיק תצפיות כשירות לבניית הצעת דילואד — התצפיות הלא-ודאות אינן ממוצאות.</p>;
      return <p>הצעת דילואד (טיוטה בלבד, דורשת אישור מפורש): {count} תרגילים, הפחתת נפח עם שמירת עצימות לפי מדיניות {result.proposal.policyVersion} למשך {result.proposal.durationDays} ימים. לדוגמה: {result.proposal.exercises[0] ? `${result.proposal.exercises[0].referenceLoadKg}→${result.proposal.exercises[0].proposedLoadKg} ק״ג` : ''}.</p>;
    }
    case 'exercise-weekly-comparison':
      return <div>{result.exercises.map((row) => <p key={row.groupKey}>{row.groupKey.split('|')[1] || row.groupKey}: {row.status === 'compared' ? `אומת — שינוי חזרות באותו משקל ${row.sameLoadRepChange ? `${row.sameLoadRepChange.absoluteChange > 0 ? '+' : ''}${row.sameLoadRepChange.absoluteChange}` : 'לא זמין'}` : row.status === 'not-trained-current' ? 'לא אומן השבוע' : 'אין מספיק ראיות'}</p>)}</div>;
    case 'exercise-trends':
      return <p>מגמת {result.trend.weeks.length} שבועות — שבועות חסרים מוצגים במפורש ואינם דחוסים. {result.trend.weeks.filter((w) => Object.keys(w.byGroup).length > 0).length} שבועות עם אימונים.</p>;
    case 'cutting-retention': {
      const counts = { retained: 0, atrisk: 0, lost: 0, insufficient: 0 };
      for (const row of result.retention) { if (row.classification === 'retained') counts.retained++; else if (row.classification === 'at-risk') counts.atrisk++; else if (row.classification === 'lost') counts.lost++; else counts.insufficient++; }
      return <p>שימור כוח בחיטוב: {counts.retained} נשמר · {counts.atrisk} בסיכון · {counts.lost} ירידה · {counts.insufficient} ראיות לא מספיקות. מבוסס אך ורק על ראיות pre-cut מפורשות — אין הסקת שריר או גירעון קלורי.</p>;
    }
    case 'post-deload-unavailable':
      return <p>הערכת post-deload דורשת תוכנית דילואד מאושרת — זמינה במסך ההתקדמות.</p>;
    case 'post-deload-assessment': {
      const statusText = { 'returned-toward-baseline': 'חזרה לעבר הבסיס', 'performance-restored': 'הביצועים שוחזרו', 'partial-improvement': 'שיפור חלקי', 'persistent-deterioration': 'ירידה מתמשכת', 'insufficient-evidence': 'אין מספיק ראיות' } as const;
      return <div>
        <p>הערכת חזרה מדילואד ({result.deloadWindow.startDate}→{result.deloadWindow.endDate}): <b>{statusText[result.assessment.status]}</b> · {result.assessment.postDeloadDistinctDates} ימי תצפית לאחר הדילואד.</p>
        <ul>{result.assessment.groups.slice(0, 6).map((row) => <li key={row.groupKey}>{row.groupKey.split('|')[0]}: {row.repChangeAtMatchedLoad !== null ? `שינוי חזרות ${row.repChangeAtMatchedLoad > 0 ? '+' : ''}${row.repChangeAtMatchedLoad} באותו משקל` : 'אין תצפית במשקל תואם'}</li>)}</ul>
        <small className="card-muted">השוואה במשקל תואם בלבד מול הבסיס הקפוא; תצפיות בתקופת הדילואד מוחרגות. ייעוץ בלבד — אין שחזור או העלאה אוטומטיים.</small>
      </div>;
    }
    case 'weight-trend':
      return <p>{result.points.length} נקודות שקילה. ממוצע שבועי נייד: <bdi>{result.weeklyAverage === null ? 'אין כיסוי מספיק' : `${fmt(result.weeklyAverage, 1)} ק״ג`}</bdi>{result.weeklyAverage !== null ? ` (כיסוי ${result.coverage} ימים)` : ''}.</p>;
    case 'recovery':
      return <ul>{result.observations.map((line, index) => <li key={index}>{line}</li>)}</ul>;
    case 'weekly-review':
      return <>
        <p>סקירה שבועית מהנתונים המקומיים בלבד:</p>
        <ul>
          <li>תזונה: {result.nutrition ? `${result.nutrition.weekly.loggedDays} ימים מתועדים, ${result.nutrition.weekly.confirmedDays} שלמים` : 'אין נתונים'}</li>
          <li>אימונים: {result.training ? `${result.training.consistency.completedSessions} הושלמו מתוך ${result.training.consistency.totalSessions}` : 'אין נתונים'}</li>
          <li>משקל: {result.weight?.weeklyAverage != null ? `${fmt(result.weight.weeklyAverage, 1)} ק״ג ממוצע שבועי` : 'אין כיסוי מספיק'}</li>
          {result.adherence ? <li>תוכנית: {result.adherence.completed}/{result.adherence.planned} אימונים מתוכננים הושלמו · {result.adherence.skipped} דולגו · {result.adherence.unplanned} נוספים</li> : null}
        </ul>
      </>;
    case 'foods':
      return <FoodCandidates candidates={result.candidates} />;
    case 'nutrition':
      return result.summary.entryCount === 0 ? <p>לא נמצאו רישומי תזונה להיום.</p> : (
        <ul>{nutrientKeys.map((key) => {
          const { complete, entryCount, totals, unknownCounts } = result.summary;
          const value = entryCount > unknownCounts[key] ? totals[key] : null;
          return <li key={key}>{nutrientLabels[key]} · <bdi>{value === null ? 'לא ידוע' : fmt(value, 1)}</bdi>{value !== null && !complete[key] ? ' (סכום חלקי)' : ''}</li>;
        })}</ul>
      );
    case 'training':
      return <p>{result.summary.workingSetGroups} סטי עבודה. נפח מתועד: <bdi>{result.summary.countedVolumeKg === null ? 'לא ידוע' : `${fmt(result.summary.countedVolumeKg, 1)} ק״ג×חזרות`}</bdi>.
        {result.summary.countedVolumeKg !== null && !result.summary.complete ? ' הסכום חלקי.' : ''} <Link to="/live">מעבר לאימון חי</Link>
      </p>;
    case 'proposal':
      return <>
        <p>טיוטה לארוחת {mealLabels[result.pending.mealType]} · <bdi>{result.pending.localDate}</bdi></p>
        <ul>{result.pending.items.map((item, index) => (
          <li key={index}>{item.name}{item.brand ? ` · ${item.brand}` : ''} · {preparationLabels[item.preparation]} · <bdi>{item.quantityG} גרם</bdi> · <bdi>{item.nutrients.kcal === null ? 'קלוריות לא ידועות' : `${fmt(item.nutrients.kcal, 1)} קל׳`}</bdi></li>
        ))}</ul>
      </>;
  }
}

export function CoachAssistant() {
  const { repo, timezone, refresh, setAnnounce } = useForm();
  const [text, setText] = useState('');
  const [result, setResult] = useState<AssistantResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function analyze() {
    setBusy(true);
    setResult(null);
    setError('');
    try {
      // The discovery branch adds this public entry point. An isolated build
      // can still run the same local analytics without the food tool installed.
      const discoveryRepo: typeof repo & { discoverFoods?: AssistantFoodDiscovery['discover'] } = repo;
      const context: AssistantContext = {
        readDay: (date) => repo.entriesForDate(date),
        readActiveWorkout: async () => {
          const state = await repo.getLiveState();
          return state?.activeSessionId ? repo.getCanonicalWorkout(state.activeSessionId) : null;
        },
        readRecipes: () => repo.listRecipes(),
        readEntriesRange: async (startDate, endDate) => (await repo.listFoodEntries()).filter((entry) => entry.localDate >= startDate && entry.localDate <= endDate),
        readDiaryDays: () => repo.listDiaryDays(),
        readNutritionPlan: async (date) => {
          const plans = await repo.listPlans();
          return [...plans].reverse().find((plan) => plan.effectiveFrom <= date) ?? null;
        },
        readCurrentLocalDate: () => todayInTimeZone(timezone),
        readCanonicalWorkouts: () => repo.listCanonicalWorkouts(),
        readMeasurements: () => repo.listMeasurements(),
        readCheckins: () => repo.listCheckins(),
        readTrainingProgramStore: () => repo.getTrainingProgramStore(),
        readAdaptiveStore: () => repo.getAdaptiveStore()
      };
      if (discoveryRepo.discoverFoods) context.foodDiscovery = { discover: discoveryRepo.discoverFoods.bind(discoveryRepo) };
      setResult(await askAssistant(text, todayInTimeZone(timezone), context));
    } catch {
      setError('לא ניתן לקרוא את הנתונים המקומיים כרגע.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmMeal() {
    if (result?.kind !== 'proposal' || busy) return;
    setBusy(true);
    setError('');
    try {
      await result.confirm({ confirmed: true, localDate: todayInTimeZone(timezone) }, async (items) => {
        await repo.addFoodEntriesAtomic(items, timezone);
      });
      setResult(null);
      setText('');
      refresh();
      setAnnounce('הארוחה נשמרה ביומן התזונה');
    } catch {
      setResult(null);
      setError('הארוחה לא נשמרה. יש לבדוק מחדש את הטיוטה לפני אישור.');
    } finally {
      setBusy(false);
    }
  }

  return <Card>
    <h2>שאלה למאמן המקומי</h2>
    <form className="stack" onSubmit={(event) => { event.preventDefault(); if (!busy && text.trim()) void analyze(); }}>
      <label className="field">
        <span>שאלה או דיווח ארוחה</span>
        <input className="input" dir="auto" value={text} maxLength={MAX_ASSISTANT_TEXT} disabled={busy} onChange={(event) => { setText(event.target.value); setResult(null); setError(''); }} />
      </label>
      <small className="card-muted">למשל: ״סיכום תזונה היום״, ״חפשו מזון אורז מבושל״ או ״אכלתי 150 גרם אורז מבושל״.</small>
      <div><button className="secondary-button" type="submit" disabled={busy || !text.trim()}>בדיקה</button></div>
    </form>
    <div aria-live="polite">{result ? <Answer result={result} /> : null}</div>
    {error ? <p role="alert" className="notice danger">{error}</p> : null}
    {result?.kind === 'proposal' ? <div className="button-row">
      <button className="primary-button" type="button" disabled={busy} onClick={() => void confirmMeal()}>אישור ושמירת הארוחה</button>
      <button className="secondary-button" type="button" disabled={busy} onClick={() => setResult(null)}>ביטול</button>
    </div> : null}
  </Card>;
}
