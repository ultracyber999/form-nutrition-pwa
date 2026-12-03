import {
  foodEntrySchema, foodVersionSchema, isoDateSchema, mealTypeSchema, nutrientProfileSchema, uuidSchema,
  type CanonicalWorkoutSession, type FoodEntry, type FoodVersion, type MealType
} from '@form/contracts';
import { z } from 'zod';
import { canonicalWorkoutMetrics } from './canonicalTraining';
import { calculateConsumed, sumEntryNutrients } from './nutrition';

export const MAX_ASSISTANT_TEXT = 600;
const MAX_MEAL_ITEMS = 8;
const MAX_FOOD_MATCHES = 5;
const MAX_DAY_ENTRIES = 250;
const MAX_WORKOUT_SEGMENTS = 300;
const querySchema = z.string().trim().min(1).max(160);
const quantitySchema = z.number().positive().max(5000);
const mealItemSchema = z.object({ query: querySchema, quantityG: quantitySchema }).strict();
const mealItemsSchema = z.array(mealItemSchema).min(1).max(MAX_MEAL_ITEMS);
const mealInput = { localDate: isoDateSchema, mealType: mealTypeSchema };

// Only these calls can enter the tool registry. The context and commit callback
// are supplied by the app, never by text or a provider response.
export const assistantIntentSchema = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('food.discover'), query: querySchema }).strict(),
  z.object({ tool: z.literal('food.draftMeal'), ...mealInput, items: mealItemsSchema }).strict(),
  z.object({ tool: z.literal('nutrition.summarizeDay'), localDate: isoDateSchema }).strict(),
  z.object({ tool: z.literal('training.summarizeActive') }).strict()
]);
type AssistantIntent = z.infer<typeof assistantIntentSchema>;

export interface AssistantFoodDiscovery {
  discover(query: string, limit: number): Promise<{
    status: 'resolved' | 'ambiguous' | 'no-match';
    matches: ReadonlyArray<{ food: FoodVersion }>;
  }>;
}
export interface AssistantContext {
  foodDiscovery?: AssistantFoodDiscovery;
  readDay(localDate: string): Promise<ReadonlyArray<Pick<FoodEntry, 'localDate' | 'nutrientSnapshot' | 'deletedAt'>>>;
  readActiveWorkout(): Promise<CanonicalWorkoutSession | null>;
}

const foodCandidateSchema = foodVersionSchema.pick({
  id: true, name: true, brand: true, preparationState: true, basis: true, source: true, nutrients: true
});
type FoodCandidate = z.infer<typeof foodCandidateSchema>;
const pendingMealSchema = z.object({
  ...mealInput,
  items: z.array(mealItemSchema.extend({
    foodVersionId: uuidSchema, name: foodCandidateSchema.shape.name,
    brand: foodCandidateSchema.shape.brand, preparation: foodCandidateSchema.shape.preparationState,
    source: foodCandidateSchema.shape.source, nutrients: nutrientProfileSchema
  })).min(1).max(MAX_MEAL_ITEMS)
}).strict();
type PendingMeal = z.infer<typeof pendingMealSchema>;
type MealConfirmation = { localDate: string; confirmed: boolean };
type MealCommitItem = {
  localDate: string; foodVersionId: string; quantity: number; unit: 'g'; mealType: MealType;
};

type Clarification = {
  kind: 'clarify';
  reason: 'unsupported' | 'meal-quantity' | 'no-match' | 'ambiguous' | 'food-basis' | 'no-active-workout';
  query?: string;
  candidates?: FoodCandidate[];
};
export type AssistantResult =
  | Clarification
  | { kind: 'unavailable'; reason: 'food-discovery' | 'context-limit' | 'invalid-data' }
  | { kind: 'foods'; candidates: FoodCandidate[] }
  | { kind: 'nutrition'; localDate: string; summary: ReturnType<typeof sumEntryNutrients> }
  | { kind: 'training'; summary: ReturnType<typeof canonicalWorkoutMetrics> }
  | {
      kind: 'proposal';
      pending: PendingMeal;
      confirm: (confirmation: MealConfirmation, commit: (items: MealCommitItem[]) => Promise<unknown>) => Promise<void>;
    };

const mealLabels: Record<string, MealType> = {
  בוקר: 'breakfast', breakfast: 'breakfast',
  צהריים: 'lunch', lunch: 'lunch',
  ערב: 'dinner', dinner: 'dinner',
  ביניים: 'snack', snack: 'snack'
};

function localIntent(text: string, localDate: string): AssistantIntent | Clarification {
  const input = text.trim().replace(/[?？]+$/, '').trim();
  if (/^(?:סיכום תזונה(?: היום)?|מה אכלתי היום|כמה קלוריות(?: אכלתי)? היום|(?:today'?s? )?nutrition (?:today|summary))$/i.test(input)) {
    return { tool: 'nutrition.summarizeDay', localDate };
  }
  if (/^(?:סיכום אימון(?: פעיל)?|מה הנפח(?: באימון)?|כמה נפח|(?:active )?workout summary|session volume)$/i.test(input)) {
    return { tool: 'training.summarizeActive' };
  }
  const food = input.match(/^(?:חפש(?:ו)?(?: מזון)?|מצא(?:ו)?(?: מזון)?|find food|search food)[:\s]+(.+)$/i);
  if (food?.[1]) return { tool: 'food.discover', query: food[1] };

  const meal = input.match(/^(?:אכלתי|רשמו ארוחה|ate|log meal)[:\s]+(.+)$/is);
  if (!meal?.[1]) return { kind: 'clarify', reason: 'unsupported' };
  const type = meal[1].match(/\s+(?:(?:ל)?ארוחת\s+(בוקר|צהריים|ערב|ביניים)|for\s+(breakfast|lunch|dinner|snack))$/i);
  const itemText = type ? meal[1].slice(0, type.index) : meal[1];
  const rawItems = itemText.split(/\s*(?:[+\n]|(?<!\d),|,(?!\d))\s*|\s+(?:וגם|and also)\s+/i);
  if (rawItems.length > MAX_MEAL_ITEMS) return { kind: 'clarify', reason: 'meal-quantity' };
  const items = rawItems.map((part) => {
    const item = part.trim();
    const leading = item.match(/^(\d+(?:[.,]\d+)?)\s*(?:גרם|גר׳|g|grams?)\s+(.+)$/i);
    const trailing = item.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(?:גרם|גר׳|g|grams?)$/i);
    if (Boolean(leading) === Boolean(trailing)) return null;
    const quantity = leading?.[1] ?? trailing?.[2];
    return { query: leading?.[2] ?? trailing?.[1], quantityG: Number(quantity?.replace(',', '.')) };
  });
  const validated = mealItemsSchema.safeParse(items);
  if (!validated.success) return { kind: 'clarify', reason: 'meal-quantity' };
  return {
    tool: 'food.draftMeal', localDate, items: validated.data,
    mealType: mealLabels[(type?.[1] ?? type?.[2] ?? '').toLowerCase()] ?? 'other'
  };
}

async function discover(service: AssistantFoodDiscovery, query: string) {
  const result = await service.discover(query, MAX_FOOD_MATCHES);
  const { status } = result;
  const candidates = result.matches.slice(0, MAX_FOOD_MATCHES).map(({ food }) => foodCandidateSchema.parse(food));
  if (status === 'no-match' && candidates.length === 0) return { status, candidates };
  if ((status === 'resolved' || status === 'ambiguous') && candidates.length > 0) return { status, candidates };
  throw new Error('Invalid discovery result');
}

const dayEntrySchema = foodEntrySchema.pick({ localDate: true, nutrientSnapshot: true, deletedAt: true });
export async function runAssistantTool(call: unknown, context: AssistantContext): Promise<AssistantResult> {
  const validated = assistantIntentSchema.safeParse(call);
  if (!validated.success) return { kind: 'unavailable', reason: 'invalid-data' };
  const intent = validated.data;
  if (intent.tool === 'nutrition.summarizeDay') {
    const rows = await context.readDay(intent.localDate);
    if (rows.length > MAX_DAY_ENTRIES) return { kind: 'unavailable', reason: 'context-limit' };
    const entries = z.array(dayEntrySchema).safeParse(rows);
    if (!entries.success || entries.data.some((row) => row.localDate !== intent.localDate)) {
      return { kind: 'unavailable', reason: 'invalid-data' };
    }
    return { kind: 'nutrition', localDate: intent.localDate, summary: sumEntryNutrients(entries.data) };
  }
  if (intent.tool === 'training.summarizeActive') {
    const workout = await context.readActiveWorkout();
    if (!workout || workout.status !== 'active') return { kind: 'clarify', reason: 'no-active-workout' };
    let segments = 0;
    for (const exercise of workout.exercises) {
      for (const set of exercise.sets) {
        segments += set.segments.length;
        if (segments > MAX_WORKOUT_SEGMENTS) return { kind: 'unavailable', reason: 'context-limit' };
      }
    }
    return { kind: 'training', summary: canonicalWorkoutMetrics(workout) };
  }
  const service = context.foodDiscovery;
  if (!service) return { kind: 'unavailable', reason: 'food-discovery' };
  try {
    if (intent.tool === 'food.discover') {
      const result = await discover(service, intent.query);
      if (result.status === 'resolved') return { kind: 'foods', candidates: result.candidates };
      return { kind: 'clarify', reason: result.status, query: intent.query, candidates: result.candidates };
    }
    const items: PendingMeal['items'] = [];
    for (const item of intent.items) {
      const result = await discover(service, item.query);
      if (result.status !== 'resolved') {
        return { kind: 'clarify', reason: result.status, query: item.query, candidates: result.candidates };
      }
      const food = result.candidates[0];
      if (food?.basis !== 'per-100g') return { kind: 'clarify', reason: 'food-basis', query: item.query };
      items.push({
        ...item, foodVersionId: food.id, name: food.name, brand: food.brand, preparation: food.preparationState,
        source: food.source, nutrients: calculateConsumed(food, item.quantityG, 'mass-grams')
      });
    }
    const pending = pendingMealSchema.parse({ localDate: intent.localDate, mealType: intent.mealType, items });
    let state: 'pending' | 'saving' | 'saved' = 'pending';
    return {
      kind: 'proposal',
      pending: structuredClone(pending),
      async confirm(confirmation, commit) {
        if (!z.literal(true).safeParse(confirmation.confirmed).success) throw new Error('Meal requires explicit confirmation');
        if (state !== 'pending') throw new Error('Meal confirmation is already in progress or applied');
        if (confirmation.localDate !== pending.localDate) throw new Error('Meal date is stale');
        state = 'saving';
        try {
          for (const item of pending.items) {
            const result = await discover(service, item.query);
            if (result.status !== 'resolved' || result.candidates[0]?.id !== item.foodVersionId) {
              throw new Error('Food selection has changed');
            }
          }
          await commit(pending.items.map(({ foodVersionId, quantityG }) => ({
            localDate: pending.localDate, mealType: pending.mealType, foodVersionId, quantity: quantityG, unit: 'g'
          })));
          state = 'saved';
        } catch (error) {
          state = 'pending';
          throw error;
        }
      }
    };
  } catch {
    return { kind: 'unavailable', reason: 'invalid-data' };
  }
}

export function askAssistant(text: string, localDate: string, context: AssistantContext): Promise<AssistantResult> {
  if (text.length > MAX_ASSISTANT_TEXT) return Promise.resolve({ kind: 'unavailable', reason: 'context-limit' });
  const intent = localIntent(text, localDate);
  return 'tool' in intent ? runAssistantTool(intent, context) : Promise.resolve(intent);
}
