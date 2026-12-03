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
