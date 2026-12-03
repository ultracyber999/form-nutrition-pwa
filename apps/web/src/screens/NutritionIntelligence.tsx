import type { FoodEntry, FoodVersion, MicronutrientKey, Recipe, RecipeIngredientMeasurement } from '@form/contracts';
import { micronutrientSnapshotSchema, nutrientProfileSchema } from '@form/contracts';
import type { DiaryRecipeInput } from '@form/data';
import { confirmedRecipePortionHistory, latestPreviousMeal, nutritionInsights, recipePortionSnapshot } from '@form/domain';
import { useMemo, useState } from 'react';
import { fmt, mealLabels, nullableNumber, nutrientText } from '../utils';

const preparationLabels = {
  raw: 'נא',
  cooked: 'מבושל',
  prepared: 'מוכן לאכילה',
  packaged: 'ארוז',
  unknown: 'לא ידוע'
} satisfies Record<FoodVersion['preparationState'], string>;

const micronutrientLabels = {
  calcium: 'סידן', iron: 'ברזל', magnesium: 'מגנזיום', potassium: 'אשלגן',
  sodium: 'נתרן', zinc: 'אבץ', vitaminD: 'ויטמין D', vitaminC: 'ויטמין C', vitaminB12: 'ויטמין B12'
} satisfies Record<MicronutrientKey, string>;
const nutrientLabels = { kcal: 'קלוריות', proteinG: 'חלבון', carbG: 'פחמימות', fatG: 'שומן', fiberG: 'סיבים' };

type Insights = ReturnType<typeof nutritionInsights>;

export function NutritionInsights({ insights }: { insights: Insights }) {
  const { daily, weekly } = insights;
  return (
    <details className="stack">
      <summary>נתונים ליום ולשבוע</summary>
      <p>בשבעת הימים עד לתאריך הנבחר נרשמו {weekly.loggedDays} ימים, מהם {weekly.confirmedDays} אושרו כמלאים.</p>
      <h3>ממוצע בימים שאושרו</h3>
      <ul>
        {weekly.averages.map(({ key, average, dayCount }) => (
          <li key={key}>{nutrientLabels[key]} · {average === null ? 'אין נתונים מלאים' : <>
            <bdi className="num">{fmt(average, 1)}</bdi> {key === 'kcal' ? 'קל׳' : 'ג׳'} ({dayCount} ימים עם ערך ידוע)</>}</li>
        ))}
      </ul>
      <p className="card-muted">כיסוי ויטמינים ומינרלים לפי רכיבי המזון הרשומים. כשיש ערכים חסרים, מוצג הסכום הידוע בלבד.</p>
      <Micronutrients title="ויטמינים ומינרלים ביום הנבחר" coverage={daily.micronutrients} />
      <Micronutrients title="ויטמינים ומינרלים בשבעת הימים" coverage={weekly.micronutrients} />
    </details>
  );
}

function Micronutrients({ title, coverage }: { title: string; coverage: Insights['daily']['micronutrients'] }) {
  return (
    <div>
      <h3>{title}</h3>
      <ul>
        {coverage.map(({ key, unit, availability, knownAmount, knownComponents, componentCount }) => (
          <li key={key}>{micronutrientLabels[key]} · {availability === 'unavailable' ? <>אין נתון זמין{componentCount > 0 ? ` (0 מתוך ${componentCount} רכיבים)` : ''}</> : <>
            {availability === 'partial' ? 'סכום חלקי ' : ''}
            <bdi className="num">{fmt(knownAmount, 2)}</bdi> {unit === 'mg' ? 'מ״ג' : 'מק״ג'} ({knownComponents} מתוך {componentCount} רכיבים)
          </>}</li>
        ))}
      </ul>
    </div>
  );
}

export function RepeatMeal({ entries, date, onRepeat }: {
  entries: FoodEntry[];
  date: string;
  onRepeat: (sourceDate: string, mealType: FoodEntry['mealType'], expectedEntries: FoodEntry[]) => Promise<void>;
}) {
  const [mealType, setMealType] = useState<FoodEntry['mealType']>('lunch');
  const [saving, setSaving] = useState(false);
  const preview = latestPreviousMeal(entries, date, mealType);
  async function repeat() {
    if (!preview) return;
    setSaving(true);
    try {
      await onRepeat(preview.sourceDate, mealType, preview.entries);
    } finally {
      setSaving(false);
    }
  }
  return (
    <details className="stack">
      <summary>חזרה על ארוחה קודמת</summary>
      <label className="field"><span>ארוחה לחזרה</span><MealSelect value={mealType} onChange={setMealType} /></label>
      {preview ? <>
        <p>הארוחה מ־<bdi>{preview.sourceDate}</bdi></p>
        <ul>{preview.entries.map((entry) => <li key={entry.id}>{entry.labelSnapshot} · {entry.quantity} {unitLabel(entry.unit)}</li>)}</ul>
        <button className="secondary-button" type="button" disabled={saving} onClick={() => void repeat()}>אישור והוספה ליום הנבחר</button>
      </> : <p className="card-muted">אין רישום קודם לארוחה זו.</p>}
    </details>
  );
}

const measurementLabels = { edible: 'משקל אכיל', gross: 'משקל כולל חלקים לא אכילים', 'added-oil': 'שמן שהוסף' };
type DraftIngredient = {
  weight: string;
  preparationState: FoodVersion['preparationState'];
  measurement: RecipeIngredientMeasurement['kind'];
  adjustedWeight: string;
};

function parseDraftIngredient(entry: FoodEntry, draft: DraftIngredient) {
  const quantityG = nullableNumber(draft.weight);
  const adjustedG = nullableNumber(draft.adjustedWeight);
  if (quantityG === null || quantityG <= 0 || quantityG > 20000) return null;
  if (draft.measurement !== 'edible' && draft.adjustedWeight.trim() && (adjustedG === null || adjustedG < 0 || adjustedG > quantityG)) return null;
  const measurement: RecipeIngredientMeasurement = draft.measurement === 'edible' ? { kind: 'edible' }
    : draft.measurement === 'gross' ? { kind: 'gross', edibleG: adjustedG } : { kind: 'added-oil', retainedG: adjustedG };
  return { entryId: entry.id, expectedVersion: entry.version, preparationState: draft.preparationState, quantityG, measurement };
}

export function RecipeBuilder({ entries, foods, recipes, onSave }: {
  entries: FoodEntry[];
  foods: FoodVersion[];
  recipes: Recipe[];
  onSave: (input: DiaryRecipeInput) => Promise<void>;
}) {
  const [previousVersionId, setPreviousVersionId] = useState('');
  const [name, setName] = useState('');
  const [yieldInput, setYieldInput] = useState('');
  const [servingInput, setServingInput] = useState('');
  const [selected, setSelected] = useState(() => new Map<string, DraftIngredient>());
  const [saving, setSaving] = useState(false);
  const foodsById = useMemo(() => new Map(foods.map((food) => [food.id, food])), [foods]);
  const eligible = entries.flatMap((entry) => {
    const food = foodsById.get(entry.foodVersionId ?? '');
    return food?.basis === 'per-100g' && entry.basis === 'mass-grams' ? [{ entry, food }] : [];
  });
  const previous = recipes.find((recipe) => recipe.id === previousVersionId);
  const yieldG = nullableNumber(yieldInput);
  const servingCount = nullableNumber(servingInput);
  const ingredients = eligible.flatMap(({ entry }) => {
    const draft = selected.get(entry.id);
    return draft ? [parseDraftIngredient(entry, draft)] : [];
  });
  const validYield = !yieldInput.trim() || (yieldG !== null && yieldG > 0 && yieldG <= 20000);
  const validServings = !servingInput.trim() || (servingCount !== null && servingCount > 0 && servingCount <= 100);
  const canSave = name.trim() && validYield && validServings && (yieldG !== null || servingCount !== null)
    && (previous || ingredients.length) && ingredients.every((ingredient) => ingredient !== null);

  async function save() {
    setSaving(true);
    try {
      await onSave({
        name, yieldG, servingCount, ...(previous ? { previousVersionId: previous.id } : {}),
        ...(ingredients.length ? { ingredients: ingredients.filter((ingredient) => ingredient !== null) } : {})
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="stack">
      <summary>יצירה ועדכון של מתכונים</summary>
      {recipes.length > 0 && <label className="field"><span>מתכון לעדכון</span><select className="input" value={previousVersionId} onChange={(event) => {
        const id = event.target.value;
        const recipe = recipes.find((row) => row.id === id);
        setPreviousVersionId(id);
        setName(recipe?.name ?? '');
        setYieldInput(recipe?.yieldG == null ? '' : String(recipe.yieldG));
        setServingInput(recipe?.servingCount == null ? '' : String(recipe.servingCount));
        setSelected(new Map());
      }}>
        <option value="">מתכון חדש</option>
        {recipes.map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.name} · גרסה {recipe.revision?.number ?? 1}</option>)}
      </select></label>}
      <label className="field"><span>שם המתכון</span><input className="input" maxLength={160} value={name} onChange={(event) => setName(event.target.value)} /></label>
      <div className="inline-fields">
        <label className="field"><span>משקל סופי מדוד בגרמים</span><input className="input" inputMode="decimal" value={yieldInput} onChange={(event) => setYieldInput(event.target.value)} /></label>
        <label className="field"><span>מספר מנות שוות</span><input className="input" inputMode="decimal" value={servingInput} onChange={(event) => setServingInput(event.target.value)} /></label>
      </div>
      <p className="card-muted">הזינו משקל סופי, מספר מנות או את שניהם. משקל סופי מחלק את ערכי הרכיבים לפי גרמים. הערכים הם אומדן המבוסס על מצב השקילה של הרכיבים, ללא התאמה לאובדן בבישול.</p>
      {previous && <p className="card-muted">שמירה יוצרת גרסה חדשה. לבחירת רשימת רכיבים חלופית, סמנו רכיבים מהיום. אם הרשימה נשארת ריקה, רכיבי הגרסה הקודמת נשמרים.</p>}
      {eligible.length > 0 ? <div className="stack">
        <h3>בחירת רכיבים מרשומות היום</h3>
        {eligible.map(({ entry, food }) => {
          const draft = selected.get(entry.id);
          const patch = (change: Partial<DraftIngredient>) => {
            if (draft) setSelected(new Map(selected).set(entry.id, { ...draft, ...change }));
          };
          return <div className="stack" key={entry.id}>
            <label className="check-row"><input type="checkbox" checked={Boolean(draft)} onChange={(event) => {
              const next = new Map(selected);
              if (event.target.checked) next.set(entry.id, {
                weight: String(entry.quantity), preparationState: food.preparationState, measurement: 'edible', adjustedWeight: ''
              });
              else next.delete(entry.id);
              setSelected(next);
            }} />{entry.labelSnapshot} · בקטלוג {preparationLabels[food.preparationState]}</label>
            {draft && <div className="grid grid-2">
              <label className="field"><span>משקל שנמדד בגרמים</span><input className="input" inputMode="decimal" value={draft.weight} onChange={(event) => patch({ weight: event.target.value })} /></label>
              <label className="field"><span>מצב הרכיב בזמן השקילה</span><select className="input" value={draft.preparationState} onChange={(event) => patch({ preparationState: event.target.value as DraftIngredient['preparationState'] })}>
                {Object.entries(preparationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label className="field"><span>מה נשקל</span><select className="input" value={draft.measurement} onChange={(event) => patch({ measurement: event.target.value as DraftIngredient['measurement'], adjustedWeight: '' })}>
                {Object.entries(measurementLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              {draft.measurement !== 'edible' && <label className="field">
                <span>{draft.measurement === 'gross' ? 'משקל החלק האכיל' : 'משקל השמן שנותר במתכון'} בגרמים</span>
                <input className="input" inputMode="decimal" placeholder="ריק אם לא ידוע" value={draft.adjustedWeight} onChange={(event) => patch({ adjustedWeight: event.target.value })} />
              </label>}
              {(draft.preparationState === 'unknown' || draft.preparationState !== food.preparationState) &&
                <p className="notice warn">אין ערכי קטלוג תואמים למצב השקילה. ערכי הרכיב יישארו לא ידועים.</p>}
            </div>}
          </div>;
        })}
      </div> : <p className="card-muted">להוספת רכיבים, רשמו תחילה מזונות בגרמים ביומן היום.</p>}
      <button className="secondary-button" type="button" disabled={!canSave || saving} onClick={() => void save()}>{previous ? 'שמירת גרסה חדשה' : 'שמירת מתכון'}</button>
    </details>
  );
}

export const unitLabel = (unit: FoodEntry['unit']) => unit === 'g' ? 'ג׳' : unit === 'serving' ? 'מנות' : 'סך הכול';

function MealSelect({ value, onChange }: { value: FoodEntry['mealType']; onChange: (value: FoodEntry['mealType']) => void }) {
  return <select className="input" value={value} onChange={(event) => onChange(event.target.value as FoodEntry['mealType'])}>
    {Object.entries(mealLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
  </select>;
}

type RecipePortion = { grams: number } | { servings: number };

function previewRecipePortion(recipe: Recipe, portion: RecipePortion) {
  try {
    const { nutrientSnapshot, micronutrientSnapshot } = recipePortionSnapshot(recipe, portion);
    return nutrientProfileSchema.safeParse(nutrientSnapshot).success && micronutrientSnapshotSchema.safeParse(micronutrientSnapshot).success
      ? nutrientSnapshot : null;
  } catch {
    return null;
  }
}

export function RecipePortionPicker({ recipes, history, date, saving, onAdd }: {
  recipes: Recipe[];
  history: FoodEntry[];
  date: string;
  saving: boolean;
  onAdd: (id: string, mealType: FoodEntry['mealType'], portion: RecipePortion) => void;
}) {
  const [recipeId, setRecipeId] = useState('');
  const [unit, setUnit] = useState<'g' | 'serving'>('g');
  const [quantity, setQuantity] = useState('');
  const [mealType, setMealType] = useState<FoodEntry['mealType']>('lunch');
  const recipe = recipes.find((row) => row.id === recipeId);
  const lastPortion = recipe ? confirmedRecipePortionHistory(history, recipe.id, date)[0] : undefined;
  const amount = nullableNumber(quantity);
  const portion = amount !== null && amount > 0 && amount <= 5000 ? (unit === 'g' ? { grams: amount } : { servings: amount }) : null;
  const preview = recipe && portion ? previewRecipePortion(recipe, portion) : null;
  if (!recipes.length) return <p className="card-muted">כאן יופיעו המתכונים שנשמרו ביומן.</p>;
  return (
    <div className="form-grid">
      <label className="field"><span>מתכון</span><select className="input" value={recipeId} onChange={(event) => {
        const selected = recipes.find(({ id }) => id === event.target.value);
        setRecipeId(event.target.value);
        setUnit(selected?.yieldG == null ? 'serving' : 'g');
        setQuantity('');
      }}>
        <option value="">בחירת מתכון</option>
        {recipes.map((row) => <option key={row.id} value={row.id}>{row.name} · גרסה {row.revision?.number ?? 1}</option>)}
      </select></label>
      {recipe && <>
        <p className="card-muted">{recipe.yieldG !== null && <>משקל סופי {recipe.yieldG} ג׳. </>}
          {recipe.servingCount !== null && <>{recipe.servingCount} מנות שוות.</>}</p>
        {lastPortion && <button className="secondary-button" type="button" onClick={() => {
          setUnit(lastPortion.unit === 'g' ? 'g' : 'serving');
          setQuantity(String(lastPortion.quantity));
        }}>בחירת מנה קודמת · {lastPortion.quantity} {unitLabel(lastPortion.unit)} מ־<bdi>{lastPortion.localDate}</bdi></button>}
        <div className="inline-fields">
          <label className="field"><span>כמות</span><input className="input" inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
          <label className="field"><span>יחידת מידה</span><select className="input" value={unit} onChange={(event) => {
            setUnit(event.target.value as typeof unit);
            setQuantity('');
          }}>
            {recipe.yieldG !== null && <option value="g">גרם מהמשקל הסופי</option>}
            {recipe.servingCount !== null && <option value="serving">מנות</option>}
          </select></label>
        </div>
        <label className="field"><span>ארוחה</span><MealSelect value={mealType} onChange={setMealType} /></label>
        {preview ? <p className="preview-box">{nutrientText(preview)}{Object.values(preview).some((value) => value === null) ? ' · חלק מהערכים לא ידועים' : ''}</p>
          : quantity.trim() && <p className="notice warn">הכמות מחוץ לטווח החישוב הנתמך.</p>}
        <button className="primary-button" type="button" disabled={!preview || saving} onClick={() => {
          if (portion && preview) onAdd(recipe.id, mealType, portion);
        }}>אישור והוספת מנה</button>
      </>}
    </div>
  );
}
