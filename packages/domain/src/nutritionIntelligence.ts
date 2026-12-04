import type {
  DiaryDay, FoodEntry, FoodVersion, MicronutrientKey, MicronutrientSnapshot, Recipe
} from '@form/contracts';
import { nutrientRegistry } from '@form/contracts';
import { dateRange } from './dates';
import { nutrientKeys, recipePortionFactor, recipeTotalNutrients, scaleNutrients, sumEntryNutrients } from './nutrition';
import { resolveRecipeIngredient } from './recipeIngredientResolution';

// Match the pinned USDA nutrient IDs exactly. Distinct vitamers and nutrient definitions
// cannot be added together by name or by sharing a unit.
// Single authoritative source: the contracts nutrient registry. Adapters, ETL,
// projection and UI all consume the same registry instead of duplicating literals.
export const trackedMicronutrients = Object.fromEntries(
  Object.entries(nutrientRegistry).map(([key, entry]) => [key, { id: entry.usdaFdc.id, unit: entry.canonicalUnit }])
) as Record<MicronutrientKey, { id: number; unit: string }>;

const microKeys = Object.keys(trackedMicronutrients) as MicronutrientKey[];
const massUnitInMg = new Map([['g', 1000], ['mg', 1], ['µg', .001], ['μg', .001], ['mcg', .001], ['ug', .001]]);

export function foodMicronutrientsPerBasis(food: FoodVersion): MicronutrientSnapshot {
  const snapshot: MicronutrientSnapshot = { componentCount: 1, values: {} };
  if (food.source.provider !== 'usda-fdc') return snapshot;
  for (const key of microKeys) {
    const { id, unit } = trackedMicronutrients[key];
    const detail = food.micronutrients?.[`fdc-${id}`];
    if (!detail || detail.amount === null || !Number.isFinite(detail.amount) || detail.amount < 0
      || (detail.sourceId != null && detail.sourceId !== id)) continue;
    const factor = massUnitInMg.get(detail.unit.trim().toLowerCase());
    if (factor === undefined) continue;
    snapshot.values[key] = { knownAmount: detail.amount * (factor / (massUnitInMg.get(unit) ?? 1)), knownComponents: 1 };
  }
  return snapshot;
}

function scaleMicronutrients(snapshot: MicronutrientSnapshot, factor: number): MicronutrientSnapshot {
  const values: MicronutrientSnapshot['values'] = {};
  for (const key of microKeys) {
    const value = snapshot.values[key];
    if (value) values[key] = { ...value, knownAmount: value.knownAmount * factor };
  }
  return { componentCount: snapshot.componentCount, values };
}

function sumMicronutrients(contributions: Array<MicronutrientSnapshot | undefined>): MicronutrientSnapshot {
  const result: MicronutrientSnapshot = { componentCount: 0, values: {} };
  for (const contribution of contributions) {
    result.componentCount += contribution?.componentCount ?? 1;
    for (const key of microKeys) {
      const value = contribution?.values[key];
      if (!value) continue;
      const previous = result.values[key];
      result.values[key] = {
        knownAmount: (previous?.knownAmount ?? 0) + value.knownAmount,
        knownComponents: (previous?.knownComponents ?? 0) + value.knownComponents
      };
    }
  }
  return result;
}

export function foodPortionMicronutrients(food: FoodVersion, quantity: number): MicronutrientSnapshot {
  return scaleMicronutrients(foodMicronutrientsPerBasis(food), food.basis === 'per-100g' ? quantity / 100 : quantity);
}

export function recipePortionSnapshot(recipe: Recipe, portion: { grams?: number; servings?: number }) {
  const factor = recipePortionFactor(recipe, portion);
  const contributions = recipe.ingredients.flatMap((ingredient) => {
    const { nutrientWeightG } = resolveRecipeIngredient(ingredient);
    if (nutrientWeightG === 0) return [];
    if (nutrientWeightG === null || !ingredient.micronutrientsPer100g) return [undefined];
    return [scaleMicronutrients(ingredient.micronutrientsPer100g, nutrientWeightG / 100)];
  });
  return {
    nutrientSnapshot: scaleNutrients(recipeTotalNutrients(recipe), factor),
    micronutrientSnapshot: scaleMicronutrients(sumMicronutrients(contributions.length ? contributions : [undefined]), factor)
  };
}

function micronutrientCoverage(entries: FoodEntry[]) {
  const combined = sumMicronutrients(entries.map((entry) => entry.micronutrientSnapshot));
  return microKeys.map((key) => {
    const data = combined.values[key];
    const knownComponents = data?.knownComponents ?? 0;
    return {
      key,
      unit: trackedMicronutrients[key].unit,
      knownAmount: data?.knownAmount ?? null,
      knownComponents,
      componentCount: combined.componentCount,
      availability: knownComponents === 0 ? 'unavailable' as const
        : knownComponents === combined.componentCount ? 'complete' as const : 'partial' as const
    };
  });
}

// Authoritative arbitrary-period analysis with explicit inclusive date boundaries.
// nutritionInsights remains the 7-day specialization used by existing screens.
export function nutritionPeriodAnalysis(startDate: string, endDate: string, entries: FoodEntry[], diaryDays: DiaryDay[]) {
  const lengthDays = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
  const dates = dateRange(endDate, lengthDays);
  const grouped = new Map(dates.map((date) => [date, [] as FoodEntry[]]));
  for (const entry of entries) {
    if (entry.deletedAt === null && entry.localDate >= startDate && entry.localDate <= endDate) grouped.get(entry.localDate)?.push(entry);
  }
  const diaryByDate = new Map(diaryDays.map((day) => [day.localDate, day]));
  function summarize(date: string) {
    const active = grouped.get(date) ?? [];
    const diary = diaryByDate.get(date);
    const completion: DiaryDay['completionState'] = !active.length ? 'missing' : diary?.completionState === 'complete'
      && diary.completionRevision === diary.foodRevision ? 'complete' : 'partial';
    return { date, completion, totals: sumEntryNutrients(active), micronutrients: micronutrientCoverage(active) };
  }
  const days = dates.map(summarize);
  const completeDays = days.filter((day) => day.completion === 'complete');
  const averages = nutrientKeys.map((key) => {
    const eligible = completeDays.filter((day) => day.totals.complete[key]);
    return { key, dayCount: eligible.length, average: eligible.length
      ? eligible.reduce((sum, day) => sum + day.totals.totals[key], 0) / eligible.length : null };
  });
  return {
    startDate,
    endDate,
    inclusiveDays: lengthDays,
    days,
    summary: {
      loggedDays: days.filter((day) => day.completion !== 'missing').length,
      confirmedDays: completeDays.length,
      partialDays: days.filter((day) => day.completion === 'partial').length,
      missingDays: days.filter((day) => day.completion === 'missing').length,
      averages,
      micronutrients: micronutrientCoverage(days.flatMap((day) => grouped.get(day.date) ?? []))
    }
  };
}

export function nutritionInsights(asOf: string, entries: FoodEntry[], diaryDays: DiaryDay[]) {
  const dates = dateRange(asOf, 7);
  const grouped = new Map(dates.map((date) => [date, [] as FoodEntry[]]));
  for (const entry of entries) {
    if (entry.deletedAt === null) grouped.get(entry.localDate)?.push(entry);
  }
  const diaryByDate = new Map(diaryDays.map((day) => [day.localDate, day]));
  function summarize(date: string) {
    const active = grouped.get(date) ?? [];
    const diary = diaryByDate.get(date);
    const completion: DiaryDay['completionState'] = !active.length ? 'missing' : diary?.completionState === 'complete'
      && diary.completionRevision === diary.foodRevision ? 'complete' : 'partial';
    return { date, completion, totals: sumEntryNutrients(active), micronutrients: micronutrientCoverage(active) };
  }
  const daily = summarize(asOf);
  const days = [...dates.slice(0, -1).map(summarize), daily];
  const completeDays = days.filter((day) => day.completion === 'complete');
  const averages = nutrientKeys.map((key) => {
    const eligible = completeDays.filter((day) => day.totals.complete[key]);
    return { key, dayCount: eligible.length, average: eligible.length
      ? eligible.reduce((sum, day) => sum + day.totals.totals[key], 0) / eligible.length : null };
  });
  return {
    daily,
    weekly: {
      loggedDays: days.filter((day) => day.completion !== 'missing').length,
      confirmedDays: completeDays.length,
      averages,
      micronutrients: micronutrientCoverage(dates.flatMap((date) => grouped.get(date) ?? []))
    }
  };
}

function confirmedGramEntries(entries: FoodEntry[], asOf: string) {
  return entries.filter((entry) => entry.deletedAt === null && entry.localDate <= asOf
      && entry.foodVersionId && entry.basis === 'mass-grams' && entry.unit === 'g'
      && (entry.source === 'catalog' || entry.source === 'custom-food' || entry.portionConfirmedAt !== undefined))
    .sort(mostRecentConfirmation);
}

function mostRecentConfirmation(a: FoodEntry, b: FoodEntry) {
  return Date.parse(b.portionConfirmedAt ?? b.createdAt) - Date.parse(a.portionConfirmedAt ?? a.createdAt) || b.id.localeCompare(a.id);
}

export function confirmedPortionHistory(entries: FoodEntry[], foodVersionId: string, asOf: string) {
  return confirmedGramEntries(entries.filter((entry) => entry.foodVersionId === foodVersionId), asOf);
}

export function confirmedRecipePortionHistory(entries: FoodEntry[], recipeVersionId: string, asOf: string) {
  return entries.filter((entry) => entry.deletedAt === null && entry.localDate <= asOf && entry.recipeVersionId === recipeVersionId
      && entry.portionConfirmedAt !== undefined && (entry.unit === 'g' || entry.unit === 'serving'))
    .sort(mostRecentConfirmation);
}

export function recentConfirmedFoods(entries: FoodEntry[], asOf: string) {
  const foods = new Map<string, { foodVersionId: string; count: number; latest: FoodEntry }>();
  for (const entry of confirmedGramEntries(entries, asOf)) {
    const id = entry.foodVersionId;
    if (!id) continue;
    const previous = foods.get(id);
    if (previous) previous.count += 1;
    else foods.set(id, { foodVersionId: id, latest: entry, count: 1 });
  }
  return [...foods.values()].sort((a, b) => b.count - a.count);
}

export function latestRecipeVersions(recipes: Recipe[]): Recipe[] {
  const latest = new Map<string, Recipe>();
  for (const recipe of recipes) {
    if (recipe.deletedAt !== null) continue;
    const key = recipe.revision?.recipeId ?? recipe.id;
    const previous = latest.get(key);
    const order = (recipe.revision?.number ?? 1) - (previous?.revision?.number ?? 1);
    if (!previous || order > 0 || (order === 0 && recipe.id.localeCompare(previous.id) > 0)) latest.set(key, recipe);
  }
  return [...latest.values()];
}

export function latestPreviousMeal(entries: FoodEntry[], before: string, mealType: FoodEntry['mealType']) {
  const matching = entries.filter((entry) => entry.deletedAt === null && entry.localDate < before && entry.mealType === mealType);
  const sourceDate = matching.reduce((latest, entry) => entry.localDate > latest ? entry.localDate : latest, '');
  return sourceDate ? { sourceDate, entries: matching.filter((entry) => entry.localDate === sourceDate) } : null;
}

// ——— §34 adaptive nutrition target review (policy nutrition-review-v1) ———
// Conservative advisory-only review. Never a validated energy-expenditure model:
// suggestions derive from the owner's weight trend vs their declared goal under
// adequate logging coverage. Product policy bounds, not physiological rules.

export type NutritionReviewInput = {
  referenceDate: string;
  goalType: 'weight-loss' | 'weight-gain' | 'maintenance' | 'recomposition' | 'other' | 'unknown';
  weighIns: Array<{ localDate: string; valueKg: number }>;
  completeLogDays: number;
  partialLogDays: number;
  observationDays: number;
  currentKcal: number;
  lastTargetChangeDate: string | null;
};

export type NutritionReview = {
  status: 'insufficient-evidence' | 'no-change-indicated' | 'suggest-decrease' | 'suggest-increase' | 'review-cadence-limited';
  proposedKcal: number | null;
  reasons: string[];
  missingEvidence: string[];
  policyVersion: 'nutrition-review-v1';
  bounds: { maxAdjustmentPct: number; minObservationDays: number; minWeighIns: number; minCompleteLogRatio: number; cadenceDays: number };
};

const REVIEW_BOUNDS = { maxAdjustmentPct: 10, minObservationDays: 14, minWeighIns: 8, minCompleteLogRatio: 0.6, cadenceDays: 14 } as const;

function daysBetween(a: string, b: string): number {
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000);
}

export function adaptiveNutritionReview(input: NutritionReviewInput): NutritionReview {
  const base = { proposedKcal: null, policyVersion: 'nutrition-review-v1' as const, bounds: REVIEW_BOUNDS };
  const missing: string[] = [];
  if (input.observationDays < REVIEW_BOUNDS.minObservationDays) missing.push(`נדרשים לפחות ${REVIEW_BOUNDS.minObservationDays} ימי תצפית (כרגע ${input.observationDays})`);
  const distinctWeighIns = new Set(input.weighIns.map((row) => row.localDate)).size;
  if (distinctWeighIns < REVIEW_BOUNDS.minWeighIns) missing.push(`נדרשות ${REVIEW_BOUNDS.minWeighIns} שקילות בימים נפרדים (כרגע ${distinctWeighIns})`);
  const logCoverage = input.completeLogDays / Math.max(1, input.observationDays);
  if (logCoverage < REVIEW_BOUNDS.minCompleteLogRatio) missing.push(`נדרש כיסוי רישום מלא של ${Math.round(REVIEW_BOUNDS.minCompleteLogRatio * 100)}% לפחות (כרגע ${Math.round(logCoverage * 100)}%) — רישום חלקי אינו ראיה לאיזון קלורי`);
  if (missing.length > 0) return { ...base, status: 'insufficient-evidence', reasons: ['evidence_requirements_not_met'], missingEvidence: missing };
  // Cadence: targets never change rapidly — a recent change suppresses further review.
  if (input.lastTargetChangeDate && daysBetween(input.lastTargetChangeDate, input.referenceDate) < REVIEW_BOUNDS.cadenceDays) {
    return { ...base, status: 'review-cadence-limited', reasons: ['recent_target_change_within_cadence_window'], missingEvidence: [] };
  }
  // Weight trend: linear slope over the observation window, kg/week.
  const sorted = [...input.weighIns].sort((a, b) => a.localDate.localeCompare(b.localDate));
  const first = sorted[0];
  const last = sorted.at(-1);
  if (!first || !last || first.localDate === last.localDate) {
    return { ...base, status: 'insufficient-evidence', reasons: ['single_weigh_in_never_drives_change'], missingEvidence: ['נדרש טווח שקילות מורחב'] };
  }
  const windowWeeks = Math.max(1, daysBetween(first.localDate, last.localDate) / 7);
  const slopeKgPerWeek = (last.valueKg - first.valueKg) / windowWeeks;
  const threshold = 0.1; // kg/week noise floor — documented product policy
  const moving = Math.abs(slopeKgPerWeek) >= threshold;
  const direction = slopeKgPerWeek < 0 ? 'losing' : slopeKgPerWeek > 0 ? 'gaining' : 'flat';
  // Advisory logic: suggest review only when observed trend contradicts the declared goal direction.
  const wantsLoss = input.goalType === 'weight-loss' || input.goalType === 'recomposition';
  const wantsGain = input.goalType === 'weight-gain';
  const maxStep = Math.round(input.currentKcal * (REVIEW_BOUNDS.maxAdjustmentPct / 100) / 10) * 10;
  if (wantsLoss && (direction === 'flat' || direction === 'gaining') && moving) {
    return { ...base, status: 'suggest-decrease', proposedKcal: Math.max(800, input.currentKcal - Math.max(100, maxStep)), reasons: ['weight_trend_flat_or_rising_despite_loss_goal_under_logged_coverage'], missingEvidence: [] };
  }
  if (wantsLoss && direction === 'flat' && !moving) {
    return { ...base, status: 'suggest-decrease', proposedKcal: Math.max(800, input.currentKcal - Math.max(100, maxStep)), reasons: ['weight_stable_despite_loss_goal_sustained_window'], missingEvidence: [] };
  }
  if (wantsGain && direction !== 'gaining') {
    return { ...base, status: 'suggest-increase', proposedKcal: input.currentKcal + Math.max(100, maxStep), reasons: ['weight_not_rising_despite_gain_goal_under_logged_coverage'], missingEvidence: [] };
  }
  return { ...base, status: 'no-change-indicated', reasons: ['weight_trend_consistent_with_goal'], missingEvidence: [] };
}
