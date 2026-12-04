import {
  foodEntrySchema, foodVersionSchema, isoDateSchema, mealTypeSchema, nutrientProfileSchema, uuidSchema,
  type CanonicalWorkoutSession, type DailyCheckin, type DiaryDay, type FoodEntry, type FoodVersion, type MealType, type Measurement, type NutritionPlan, type Recipe, type TrainingProgramStore, type AdaptiveStore
} from '@form/contracts';
import { z } from 'zod';
import { canonicalWorkoutMetrics } from './canonicalTraining';
import { canonicalPerformanceIntelligence } from './performanceIntelligence';
import { nutritionInsights, nutritionPeriodAnalysis, recipePortionSnapshot } from './nutritionIntelligence';
import { preferredDailyMeasurements, trailingAverage } from './analytics';
import { addDays } from './dates';
import { parseQuantityAndName, splitMealItems } from './mealParsing';
import { assessAdaptivePerformance, assessCuttingStrengthRetention, unifiedAdaptiveDecision } from './adaptiveTraining';
import { resolveRecoveryContext } from './recoveryContext';
import { compareWeeks, compareExerciseWeeks, exerciseWeeklyTrend } from './weeklyPerformance';
import { generateDeloadProposal, assessPostDeload } from './deloadEngine';
import { weeklyPlannedAdherence } from './trainingProgram';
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
  z.object({ tool: z.literal('training.summarizeActive') }).strict(),
  z.object({ tool: z.literal('recipe.lookup'), query: querySchema }).strict(),
  z.object({ tool: z.literal('recipe.calculatePortion'), recipeVersionId: uuidSchema, portionGrams: z.number().positive().max(20000).optional(), servings: z.number().positive().max(100).optional() }).strict()
    .refine((value) => (value.portionGrams === undefined) !== (value.servings === undefined), { message: 'exactly one of portionGrams or servings' }),
  z.object({ tool: z.literal('nutrition.analyzePeriod'), startDate: isoDateSchema, endDate: isoDateSchema }).strict(),
  z.object({ tool: z.literal('nutrition.remainingTargets'), localDate: isoDateSchema }).strict(),
  z.object({ tool: z.literal('training.compareExercise'), exerciseQuery: querySchema, days: z.number().int().min(7).max(730).default(90), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.getPersonalRecords'), days: z.number().int().min(7).max(730).default(90), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.getConsistency'), days: z.number().int().min(7).max(730).default(90), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('body.getWeightTrend'), days: z.number().int().min(7).max(730).default(90), referenceDate: isoDateSchema }).strict(),
  z.object({ tool: z.literal('recovery.getObservations'), days: z.number().int().min(7).max(730).default(28), referenceDate: isoDateSchema }).strict(),
  z.object({ tool: z.literal('coach.weeklyReview'), referenceDate: isoDateSchema }).strict(),
  z.object({ tool: z.literal('training.adaptiveStatus'), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.weeklyComparison'), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.deloadProposal'), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.exerciseWeeklyComparison'), exerciseQuery: z.string().min(1).max(160), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.exerciseTrends'), exerciseQuery: z.string().min(1).max(160), weeks: z.union([z.literal(4), z.literal(8), z.literal(12)]).default(8), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.postDeloadAssessment'), referenceDate: isoDateSchema.optional() }).strict(),
  z.object({ tool: z.literal('training.cuttingRetention'), referenceDate: isoDateSchema.optional() }).strict()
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
  readRecipes?(): Promise<Recipe[]>;
  readEntriesRange?(startDate: string, endDate: string): Promise<FoodEntry[]>;
  readDiaryDays?(): Promise<DiaryDay[]>;
  readNutritionPlan?(localDate: string): Promise<NutritionPlan | null>;
  readCurrentLocalDate?(): string;
  readCanonicalWorkouts?(): Promise<CanonicalWorkoutSession[]>;
  readCheckins?(): Promise<DailyCheckin[]>;
  readMeasurements?(): Promise<Measurement[]>;
  readTrainingProgramStore?(): Promise<TrainingProgramStore>;
  readAdaptiveStore?(): Promise<AdaptiveStore>;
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
type MissingData = { kind: 'unavailable'; reason: 'missing-data'; tool: string };
export type AssistantResult =
  | Clarification
  | MissingData
  | { kind: 'recipes'; recipes: Array<{ id: string; versionId: string; name: string; servings: number | null; totalGrams: number | null }> }
  | { kind: 'recipe-portion'; portion: ReturnType<typeof recipePortionSnapshot> }
  | { kind: 'nutrition-period'; analysis: ReturnType<typeof nutritionPeriodAnalysis> }
  | { kind: 'nutrition-remaining'; localDate: string; consumed: ReturnType<typeof sumEntryNutrients>; remaining: Record<string, number | null>; incomplete: boolean }
  | { kind: 'exercise-comparison'; timelines: ReturnType<typeof canonicalPerformanceIntelligence>['timelines']; uncertainty: string[] }
  | { kind: 'personal-records'; records: ReturnType<typeof canonicalPerformanceIntelligence>['qualifiedPRs']; exclusions: Record<string, number> }
  | { kind: 'consistency'; consistency: ReturnType<typeof canonicalPerformanceIntelligence>['consistency'] }
  | { kind: 'weight-trend'; points: Array<{ localDate: string; weightKg: number }>; weeklyAverage: number | null; coverage: number }
  | { kind: 'recovery'; observations: string[]; evidenceDays: number }
  | { kind: 'weekly-review'; nutrition: ReturnType<typeof nutritionInsights> | null; training: ReturnType<typeof canonicalPerformanceIntelligence> | null; weight: { weeklyAverage: number | null; coverage: number } | null; adherence?: { planned: number; completed: number; skipped: number; unplanned: number } }
  | { kind: 'exercise-weekly-comparison'; exercises: ReturnType<typeof compareExerciseWeeks>['exercises']; window: ReturnType<typeof compareExerciseWeeks>['window'] }
  | { kind: 'exercise-trends'; trend: ReturnType<typeof exerciseWeeklyTrend>; exerciseQuery: string }
  | { kind: 'cutting-retention'; retention: ReturnType<typeof assessCuttingStrengthRetention> }
  | { kind: 'post-deload-unavailable'; reason: string; note: string }
  | { kind: 'post-deload-assessment'; assessment: ReturnType<typeof assessPostDeload>; deloadWindow: { startDate: string; endDate: string } }
  | { kind: 'adaptive-status'; assessment: ReturnType<typeof assessAdaptivePerformance>; decision: ReturnType<typeof unifiedAdaptiveDecision>; recovery: ReturnType<typeof resolveRecoveryContext> }
  | { kind: 'weekly-comparison'; comparison: ReturnType<typeof compareWeeks> }
  | { kind: 'deload-proposal-result'; proposal: ReturnType<typeof generateDeloadProposal> }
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

function localIntent(text: string, localDate: string, plausibility?: (query: string) => boolean): AssistantIntent | Clarification {
  const input = text.trim().replace(/[?？]+$/, '').trim();
  if (/^(?:סיכום תזונה(?: היום)?|מה אכלתי היום|כמה קלוריות(?: אכלתי)? היום|(?:today'?s? )?nutrition (?:today|summary))$/i.test(input)) {
    return { tool: 'nutrition.summarizeDay', localDate };
  }
  if (/^(?:סיכום אימון(?: פעיל)?|מה הנפח(?: באימון)?|כמה נפח|(?:active )?workout summary|session volume)$/i.test(input)) {
    return { tool: 'training.summarizeActive' };
  }
  const recipe = input.match(/^(?:חפש(?:ו)? מתכון|מצא(?:ו)? מתכון|find recipe|search recipe)[:\s]+(.+)$/i);
  if (recipe?.[1]) return { tool: 'recipe.lookup', query: recipe[1] };
  if (/^(?:משקל(?: עדכני)?|מגמת משקל|weight trend)$/i.test(input)) return { tool: 'body.getWeightTrend', days: 90, referenceDate: localDate };
  if (/^(?:שיאים אישיים|שיאים|personal records|pr[’']?s)$/i.test(input)) return { tool: 'training.getPersonalRecords', days: 90 };
  if (/^(?:עקביות אימונים|עקביות|training consistency)$/i.test(input)) return { tool: 'training.getConsistency', days: 90 };
  if (/^(?:התאוששות|תצפיות התאוששות|recovery observations)$/i.test(input)) return { tool: 'recovery.getObservations', days: 28, referenceDate: localDate };
  if (/^(?:סיכום שבועי|סקירה שבועית|weekly review)$/i.test(input)) return { tool: 'coach.weeklyReview', referenceDate: localDate };
  const compare = input.match(/^(?:השוואת|התקדמות(?: בעילוי)?|compare|progress (?:in|on))[:\s]+(.+)$/i);
  if (compare?.[1]) return { tool: 'training.compareExercise', exerciseQuery: compare[1], days: 90 };
  if (/^(?:מה נותר היום|יעדים נותרים|נותר לי לאכול|remaining targets)$/i.test(input)) return { tool: 'nutrition.remainingTargets', localDate };
  if (/^(?:איך אני מתקדם|מה מצב ההתקדמות|מה המצב האדפטיבי|איך ההתקדמות שלי|האם אני מתקדם|adaptive status|am i progressing|how am i progressing)/i.test(input)) return { tool: 'training.adaptiveStatus', referenceDate: localDate };
  if (/באילו תרגילים נחלשתי|which exercises.*(weaker|deteriorat)/i.test(input)) return { tool: 'training.adaptiveStatus', referenceDate: localDate };
  if (/איך חזרתי לביצועים|post.?deload|אחרי הדילואד|after (the )?deload/i.test(input)) return { tool: 'training.postDeloadAssessment', referenceDate: localDate };
  if (/שומר על הכוח בחיטוב|strength.*cut|retaining strength|keeping strength/i.test(input)) return { tool: 'training.cuttingRetention', referenceDate: localDate };
  if (/^(?:השוואה שבועית|איך השבוע לעומת שבוע שעבר|איך השבוע בהשוואה לשבוע שעבר|weekly comparison|compare this week)/i.test(input)) return { tool: 'training.weeklyComparison', referenceDate: localDate };
  if (/^(?:הצעת דילואד|תכין לי הצעת דילואד|האם כדאי לי לעשות דילואד|deload proposal|should i deload)/i.test(input)) return { tool: 'training.deloadProposal', referenceDate: localDate };
  const period = input.match(/^(?:ניתוח תזונה|סיכום תזונה|nutrition analysis)\s+(?:ל?(\d+) יום|last (\d+) days)$/i);
  if (period) {
    const days = Math.min(90, Math.max(7, Number(period[1] ?? period[2])));
    const start = new Date(`${localDate}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - days + 1);
    return { tool: 'nutrition.analyzePeriod', startDate: start.toISOString().slice(0, 10), endDate: localDate };
  }
  // Guided portion calculation: natural language cannot identify an exact immutable
  // version, so route to recipe.lookup first; the structured follow-up carries the version.
  const portionQuery = input.match(/^(?:חישוב מנה|כמה קלוריות במנה|portion(?: calculation)?(?: for)?)[:\s]+(.+)$/i);
  if (portionQuery?.[1]) return { tool: 'recipe.lookup', query: portionQuery[1] };
  const food = input.match(/^(?:חפש(?:ו)?(?: מזון)?|מצא(?:ו)?(?: מזון)?|find food|search food)[:\s]+(.+)$/i);
  if (food?.[1]) return { tool: 'food.discover', query: food[1] };

  const meal = input.match(/^(?:אכלתי|רשמו ארוחה|ate|log meal)[:\s]+(.+)$/is);
  if (!meal?.[1]) return { kind: 'clarify', reason: 'unsupported' };
  const type = meal[1].match(/\s+(?:(?:ל)?ארוחת\s+(בוקר|צהריים|ערב|ביניים)|for\s+(breakfast|lunch|dinner|snack))$/i);
  const itemText = type ? meal[1].slice(0, type.index) : meal[1];
  // Shared domain segmentation: identical conjunction/modifier rules in every interface.
  // Without catalog-backed plausibility, never strip attached vav beyond explicit quantities.
  const rawItems = splitMealItems(itemText, (query) => plausibility?.(query) ?? false);
  if (rawItems.length > MAX_MEAL_ITEMS) return { kind: 'clarify', reason: 'meal-quantity' };
  const items = rawItems.map((part) => {
    const parsed = parseQuantityAndName(part);
    if (parsed.quantityG === null || !parsed.name) return null;
    return { query: parsed.name, quantityG: parsed.quantityG };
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
  // Recipe and intelligence tools: deterministic domain authority, validated inputs,
  // explicit missing-data results instead of fabrication.
  if (intent.tool === 'recipe.lookup') {
    if (!context.readRecipes) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    const recipes = await context.readRecipes();
    const query = intent.query.trim().toLowerCase();
    const latest = new Map<string, Recipe>();
    for (const recipe of recipes) {
      if (recipe.deletedAt !== null) continue;
      const groupKey = recipe.revision?.recipeId ?? recipe.id;
      const prior = latest.get(groupKey);
      const number = recipe.revision?.number ?? 1;
      if (!prior || number > (prior.revision?.number ?? 1)) latest.set(groupKey, recipe);
    }
    const matches = [...latest.values()]
      .filter((recipe) => recipe.name.toLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name, 'he-IL'))
      .slice(0, MAX_FOOD_MATCHES)
      .map((recipe) => ({ id: recipe.revision?.recipeId ?? recipe.id, versionId: recipe.id, name: recipe.name, servings: recipe.servingCount, totalGrams: recipe.yieldG }));
    if (!matches.length) return { kind: 'clarify', reason: 'no-match', query: intent.query };
    return { kind: 'recipes', recipes: matches };
  }
  if (intent.tool === 'recipe.calculatePortion') {
    if (!context.readRecipes) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    if (intent.portionGrams === undefined && intent.servings === undefined) return { kind: 'unavailable', reason: 'invalid-data' };
    const recipes = await context.readRecipes();
    const recipe = recipes.find((row) => row.id === intent.recipeVersionId && row.deletedAt === null);
    if (!recipe) return { kind: 'clarify', reason: 'no-match', query: intent.recipeVersionId };
    const portion: { grams?: number; servings?: number } = {};
    if (intent.portionGrams !== undefined) portion.grams = intent.portionGrams;
    if (intent.servings !== undefined) portion.servings = intent.servings;
    try {
      return { kind: 'recipe-portion', portion: recipePortionSnapshot(recipe, portion) };
    } catch {
      return { kind: 'unavailable', reason: 'invalid-data' };
    }
  }
  if (intent.tool === 'nutrition.analyzePeriod') {
    if (!context.readEntriesRange || !context.readDiaryDays) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    if (intent.endDate < intent.startDate) return { kind: 'unavailable', reason: 'invalid-data' };
    const entries = await context.readEntriesRange(intent.startDate, intent.endDate);
    if (entries.length > 5000) return { kind: 'unavailable', reason: 'context-limit' };
    const diaryDays = await context.readDiaryDays();
    return { kind: 'nutrition-period', analysis: nutritionPeriodAnalysis(intent.startDate, intent.endDate, entries, diaryDays) };
  }
  if (intent.tool === 'nutrition.remainingTargets') {
    if (!context.readNutritionPlan) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    const rows = await context.readDay(intent.localDate);
    if (rows.length > MAX_DAY_ENTRIES) return { kind: 'unavailable', reason: 'context-limit' };
    const summary = sumEntryNutrients([...rows]);
    const plan = await context.readNutritionPlan(intent.localDate);
    const remaining: Record<string, number | null> = {};
    const planTargets: Record<string, number | null | undefined> = { kcal: plan?.kcal, proteinG: plan?.proteinG, carbG: plan?.carbG, fatG: plan?.fatG, fiberG: plan?.fiberG };
    for (const key of ['kcal', 'proteinG', 'carbG', 'fatG', 'fiberG'] as const) {
      const target = planTargets[key];
      remaining[key] = typeof target === 'number' && summary.complete[key] ? Math.max(0, target - summary.totals[key]) : null;
    }
    return { kind: 'nutrition-remaining', localDate: intent.localDate, consumed: summary, remaining, incomplete: Object.values(remaining).some((value) => value === null) };
  }
  if (intent.tool === 'training.compareExercise' || intent.tool === 'training.getPersonalRecords' || intent.tool === 'training.getConsistency' || intent.tool === 'training.adaptiveStatus' || intent.tool === 'training.weeklyComparison' || intent.tool === 'training.deloadProposal' || intent.tool === 'training.exerciseWeeklyComparison' || intent.tool === 'training.exerciseTrends' || intent.tool === 'training.postDeloadAssessment' || intent.tool === 'training.cuttingRetention') {
    if (!context.readCanonicalWorkouts) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    const sessions = await context.readCanonicalWorkouts();
    const referenceDate = intent.referenceDate ?? context.readCurrentLocalDate?.();
    if (!referenceDate) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    const intelligence = canonicalPerformanceIntelligence(sessions, { referenceDate, days: 'days' in intent ? intent.days : 90 });
    if (intent.tool === 'training.getConsistency') return { kind: 'consistency', consistency: intelligence.consistency };
    const checkins = context.readCheckins ? await context.readCheckins() : [];
    const recovery = resolveRecoveryContext(checkins, referenceDate);
    if (intent.tool === 'training.adaptiveStatus') {
      const assessment = assessAdaptivePerformance(sessions, { referenceDate });
      // AT-01: shared recovery context passed into every adaptive decision consumer.
      const decision = unifiedAdaptiveDecision({ referenceDate, assessment, recoveryEvidenceSufficient: recovery.evidenceSufficient === true, recoveryImpaired: recovery.impairedRecovery, painOrRecoveryConcern: recovery.explicitConcern || undefined });
      return { kind: 'adaptive-status', assessment, decision, recovery };
    }
    if (intent.tool === 'training.weeklyComparison') {
      return { kind: 'weekly-comparison', comparison: compareWeeks(sessions, referenceDate) };
    }
    if (intent.tool === 'training.deloadProposal') {
      return { kind: 'deload-proposal-result', proposal: generateDeloadProposal(sessions, { referenceDate }) };
    }
    if (intent.tool === 'training.exerciseWeeklyComparison') {
      const query = intent.exerciseQuery.trim().toLowerCase();
      const result = compareExerciseWeeks(sessions, referenceDate);
      const exercises = result.exercises.filter((row) => row.groupKey.toLowerCase().includes(query));
      if (!exercises.length) return { kind: 'clarify', reason: 'no-match', query: intent.exerciseQuery };
      return { kind: 'exercise-weekly-comparison', exercises, window: result.window };
    }
    if (intent.tool === 'training.exerciseTrends') {
      return { kind: 'exercise-trends', trend: exerciseWeeklyTrend(sessions, referenceDate, intent.weeks), exerciseQuery: intent.exerciseQuery };
    }
    if (intent.tool === 'training.cuttingRetention') {
      const cutStart = sessions.filter((row) => row.phase === 'cut').map((row) => row.localDate).sort()[0];
      if (!cutStart) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
      return { kind: 'cutting-retention', retention: assessCuttingStrengthRetention(sessions, { referenceDate, cutStartDate: cutStart }) };
    }
    if (intent.tool === 'training.postDeloadAssessment') {
      // TP-08: connect the actual persisted deload record, frozen baseline and eligible
      // subsequent sessions. Honest insufficient-data states are preserved.
      const adaptiveStore = context.readAdaptiveStore ? await context.readAdaptiveStore() : null;
      const latestEventAt = (row: { lifecycleEvents: { at: string }[] }) => row.lifecycleEvents.map((event) => event.at).sort().at(-1) ?? '';
      const plan = adaptiveStore?.deloadPlans
        .filter((row) => row.state === 'completed' || row.state === 'active' || row.state === 'confirmed')
        .sort((a, b) => latestEventAt(b).localeCompare(latestEventAt(a)))[0] ?? null;
      if (!plan || !plan.scheduledStartDate) return { kind: 'post-deload-unavailable', reason: 'no-confirmed-deload-plan', note: 'אין תוכנית דילואד מאושרת עם תאריך התחלה — ההערכה מחייבת תוכנית קיימת ואינה מומצאת' };
      const endDate = new Date(Date.parse(`${plan.scheduledStartDate}T00:00:00Z`) + (plan.durationDays - 1) * 86400000).toISOString().slice(0, 10);
      const frozenBaseline: Record<string, { loadKg: number; reps: number }> = {};
      for (const exercise of plan.exercises) {
        if (exercise.referenceRepsAtLoad != null) frozenBaseline[exercise.groupKey] = { loadKg: exercise.referenceLoadKg, reps: exercise.referenceRepsAtLoad };
      }
      if (!Object.keys(frozenBaseline).length) return { kind: 'post-deload-unavailable', reason: 'frozen-baseline-missing', note: 'תוכנית הדילואד נוצרה לפני שיבוץ בסיס קפוא — אין עוגן להשוואה ולא מומצאים נתונים' };
      const assessment = assessPostDeload(sessions, { referenceDate, deloadStartDate: plan.scheduledStartDate, deloadEndDate: endDate, frozenBaseline });
      return { kind: 'post-deload-assessment', assessment, deloadWindow: { startDate: plan.scheduledStartDate, endDate } };
    }
    if (intent.tool === 'training.getPersonalRecords') return { kind: 'personal-records', records: intelligence.qualifiedPRs, exclusions: intelligence.exclusions };
    const query = intent.exerciseQuery.trim().toLowerCase();
    const timelines = intelligence.timelines.filter((row) => row.exerciseName.toLowerCase().includes(query) || row.key.toLowerCase().includes(query));
    if (!timelines.length) return { kind: 'clarify', reason: 'no-match', query: intent.exerciseQuery };
    return { kind: 'exercise-comparison', timelines, uncertainty: intelligence.uncertainty };
  }
  if (intent.tool === 'body.getWeightTrend') {
    if (!context.readMeasurements) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    const measurements = await context.readMeasurements();
    const windowStart = addDays(intent.referenceDate, -(intent.days - 1));
    const points = preferredDailyMeasurements(measurements, 'weight')
      .filter((point) => point.localDate >= windowStart && point.localDate <= intent.referenceDate);
    const trailing = trailingAverage(points, intent.referenceDate, 7, 4);
    return { kind: 'weight-trend', points: points.map((point) => ({ localDate: point.localDate, weightKg: point.valueKg })), weeklyAverage: trailing.average, coverage: trailing.coverage };
  }
  if (intent.tool === 'recovery.getObservations') {
    if (!context.readCheckins) return { kind: 'unavailable', reason: 'missing-data', tool: intent.tool };
    const recoveryWindowStart = addDays(intent.referenceDate, -(intent.days - 1));
    // Documented policy: at most one observation per calendar date (latest updated record wins);
    // eligibility is distinct calendar dates within the inclusive window, never raw record counts.
    const byDate = new Map<string, DailyCheckin>();
    for (const row of await context.readCheckins()) {
      if (row.localDate < recoveryWindowStart || row.localDate > intent.referenceDate) continue;
      const prior = byDate.get(row.localDate);
      if (!prior || row.updatedAt >= prior.updatedAt) byDate.set(row.localDate, row);
    }
    const checkins = [...byDate.values()].sort((a, b) => a.localDate.localeCompare(b.localDate));
    const observations: string[] = [];
    const MIN_RECOVERY_DAYS = 4;
    const sleepRows = checkins.filter((row) => typeof row.sleepMinutes === 'number');
    if (sleepRows.length >= MIN_RECOVERY_DAYS) {
      const meanSleep = sleepRows.reduce((sum, row) => sum + (row.sleepMinutes ?? 0), 0) / sleepRows.length;
      observations.push(`ממוצע שינה ב-${sleepRows.length} ימים מתועדים: ${Math.round(meanSleep)} דקות`);
    }
    const energyRows = checkins.filter((row) => typeof row.energy1to5 === 'number');
    if (energyRows.length >= MIN_RECOVERY_DAYS) {
      const meanEnergy = energyRows.reduce((sum, row) => sum + (row.energy1to5 ?? 0), 0) / energyRows.length;
      observations.push(`ממוצע אנרגיה מדווחת (1-5) ב-${energyRows.length} ימים מתועדים: ${meanEnergy.toFixed(1)}`);
    }
    if (!observations.length) observations.push('אין מספיק ימי תיעוד עצמאיים לתצפיות התאוששות; לא מחושב ציון או תחזית');
    return { kind: 'recovery', observations, evidenceDays: checkins.length };
  }
  if (intent.tool === 'coach.weeklyReview') {
    const weekStart = (() => { const d = new Date(`${intent.referenceDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 6); return d.toISOString().slice(0, 10); })();
    let nutrition: ReturnType<typeof nutritionInsights> | null = null;
    if (context.readEntriesRange && context.readDiaryDays) {
      const entries = await context.readEntriesRange(weekStart, intent.referenceDate);
      nutrition = nutritionInsights(intent.referenceDate, entries, await context.readDiaryDays());
    }
    let training: ReturnType<typeof canonicalPerformanceIntelligence> | null = null;
    if (context.readCanonicalWorkouts) {
      training = canonicalPerformanceIntelligence(await context.readCanonicalWorkouts(), { referenceDate: intent.referenceDate, days: 7 });
    }
    let weight: { weeklyAverage: number | null; coverage: number } | null = null;
    if (context.readMeasurements) {
      const points = preferredDailyMeasurements(await context.readMeasurements(), 'weight').filter((point) => point.localDate <= intent.referenceDate);
      const trailing = trailingAverage(points, intent.referenceDate, 7, 4);
      weight = { weeklyAverage: trailing.average, coverage: trailing.coverage };
    }
    let adherence: { planned: number; completed: number; skipped: number; unplanned: number } | null = null;
    if (context.readTrainingProgramStore && context.readCanonicalWorkouts) {
      const programStore = await context.readTrainingProgramStore();
      if (programStore.activeProgramId) {
        const allSessions = await context.readCanonicalWorkouts();
        const adherenceResult = weeklyPlannedAdherence(programStore, allSessions, { weekStartDate: weekStart, weekEndDate: intent.referenceDate });
        adherence = { planned: adherenceResult.plannedSessions, completed: adherenceResult.completedPlanned, skipped: adherenceResult.skipped, unplanned: adherenceResult.unplannedSessions };
      }
    }
    return { kind: 'weekly-review', nutrition, training, weight, ...(adherence ? { adherence } : {}) };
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

export async function askAssistant(text: string, localDate: string, context: AssistantContext): Promise<AssistantResult> {
  if (text.length > MAX_ASSISTANT_TEXT) return { kind: 'unavailable', reason: 'context-limit' };
  // Resolve attached-vav conjunction candidates once each so segmentation uses the
  // same catalog-backed food-resolution contract as the Nutrition conversation.
  let plausibility: ((query: string) => boolean) | undefined;
  if (context.foodDiscovery && /^\s*(?:אכלתי|רשמו ארוחה|ate|log meal)/i.test(text.trim())) {
    const decided = new Map<string, boolean>();
    const candidates = [...text.matchAll(/\sו-?(?!\d)(\S+(?:\s+\S+){0,3})/g)].map((match) => match[1] ?? '').filter(Boolean).slice(0, MAX_MEAL_ITEMS);
    for (const candidate of candidates) {
      try {
        const result = await context.foodDiscovery.discover(candidate, 1);
        decided.set(candidate, result.status !== 'no-match');
      } catch { /* unresolved candidates fall back to conservative non-split */ }
    }
    plausibility = (query) => {
      for (const [candidate, verdict] of decided) if (query.startsWith(candidate) || candidate.startsWith(query)) return verdict;
      return false;
    };
  }
  const intent = localIntent(text, localDate, plausibility);
  return 'tool' in intent ? runAssistantTool(intent, context) : intent;
}
