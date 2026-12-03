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
      return <p className="notice warn">{result.reason === 'food-discovery' ? 'החיפוש המקומי אינו זמין כרגע.' : 'אין אפשרות להציג תשובה מהנתונים הזמינים.'}</p>;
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
        }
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
