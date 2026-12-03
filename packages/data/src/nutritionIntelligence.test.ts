import 'fake-indexeddb/auto';
import type { FoodVersion } from '@form/contracts';
import { confirmedRecipePortionHistory } from '@form/domain';
import { cookedChicken100g } from '@form/test-data';
import { describe, expect, it } from 'vitest';
import { FormDatabase } from './db';
import { FormRepository } from './repository';

const date = '2026-01-07';
const nextDay = '2026-01-08';
let sequence = 0;
const repository = () => new FormRepository(new FormDatabase(`nutrition-intelligence-${++sequence}`),
  () => new Date('2026-01-07T13:00:00Z'));

const localFood: FoodVersion = {
  ...cookedChicken100g,
  source: { ...cookedChicken100g.source, provider: 'usda-fdc' },
  micronutrients: {
    'fdc-1087': { amount: 12, unit: 'mg', dataPoints: 1, derivation: null, measured: true, sourceId: 1087, sourceNumber: null, sourceName: null }
  }
};

async function logFood(repo: FormRepository, quantity = 200) {
  await repo.db.foodVersions.put(localFood);
  return repo.addFoodEntry({ localDate: date, mealType: 'breakfast', foodVersionId: localFood.id, quantity, unit: 'g' });
}

describe('nutrition intelligence persistence', () => {
  it('pins immutable recipe versions across revision, logging, backup restore and correction', async () => {
    const repo = repository();
    const food = await logFood(repo);
    const v1 = await repo.saveRecipeFromEntries({
      name: 'מתכון בדיקה', yieldG: 150, servingCount: 3,
      ingredients: [{ entryId: food.id, expectedVersion: 1, quantityG: 200, preparationState: 'cooked', measurement: { kind: 'gross', edibleG: 180 } }]
    });
    const portion = await repo.addRecipePortionToDiary(v1.id, date, 'lunch', { grams: 75 });
    expect(portion).toMatchObject({ recipeVersionId: v1.id, quantity: 75, unit: 'g', portionConfirmedAt: '2026-01-07T13:00:00.000Z' });
    expect(portion.nutrientSnapshot.kcal).toBeCloseTo(148.5);
    expect(portion.micronutrientSnapshot?.values.calcium?.knownAmount).toBeCloseTo(10.8);
    const revisions = await Promise.allSettled([
      repo.saveRecipeFromEntries({ name: 'גרסה שנייה', yieldG: 120, servingCount: 2, previousVersionId: v1.id }),
      repo.saveRecipeFromEntries({ name: 'גרסה מתנגשת', yieldG: 120, servingCount: 2, previousVersionId: v1.id })
    ]);
    const [winner] = revisions.filter((result) => result.status === 'fulfilled');
    expect(revisions.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(revisions.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'stale-recipe' } });
    const v2 = winner!.value;
    expect(v2.revision).toEqual({ recipeId: v1.id, number: 2, previousVersionId: v1.id });
    expect(await repo.listRecipeVersions(v1.id)).toEqual([v2, v1]);
    expect(await repo.listRecipes()).toEqual([v2]);
    expect(await repo.db.foodEntries.get(portion.id)).toEqual(portion);
    expect((await repo.addRecipePortionToDiary(v2.id, nextDay, 'lunch', { servings: 1 })).nutrientSnapshot.kcal).toBeCloseTo(148.5);

    const restored = repository();
    await restored.importBundle(JSON.stringify(await repo.exportBundle()), 'replace-all');
    expect(await restored.listRecipeVersions(v1.id)).toEqual([v2, v1]);
    expect(await restored.db.foodEntries.get(portion.id)).toEqual(portion);
    await restored.markDayComplete(date);
    const corrected = await restored.correctFoodPortion(portion.id, portion.version, 50);
    expect(corrected.nutrientSnapshot.kcal).toBeCloseTo(99);
    expect(corrected.micronutrientSnapshot?.values.calcium?.knownAmount).toBeCloseTo(7.2);
    expect((await restored.getNutritionInsights(date)).daily.completion).toBe('partial');
    await expect(restored.correctFoodPortion(portion.id, portion.version, 50)).rejects.toMatchObject({ code: 'stale-entry' });
    expect(await restored.correctFoodPortion(portion.id, corrected.version, 50)).toEqual(corrected);
    const template = await restored.saveTemplateFromEntries('תבנית בדיקה', [corrected.id]);
    const [copied] = await restored.addTemplateToDiary(template.id, nextDay, 'lunch');
    expect(copied).toMatchObject({ recipeVersionId: v1.id, nutrientSnapshot: corrected.nutrientSnapshot, micronutrientSnapshot: corrected.micronutrientSnapshot });
    expect(confirmedRecipePortionHistory(await restored.listFoodEntries(), v1.id, nextDay)).toEqual([corrected]);
    repo.db.close();
    restored.db.close();
  });

  it('repeats a selected meal atomically, preserving snapshots and refusing stale previews', async () => {
    const repo = repository();
    const food = await logFood(repo);
    const manual = await repo.addManualEntry({ localDate: date, mealType: 'breakfast', label: 'הערכה', nutrients: { ...localFood.nutrients, kcal: 77 } });
    const otherMeal = await repo.addManualEntry({ localDate: date, mealType: 'lunch', label: 'צהריים', nutrients: localFood.nutrients });
    const input = { sourceDate: date, localDate: nextDay, mealType: 'breakfast' as const, expectedEntries: [food, manual] };
    const changed = await repo.correctFoodPortion(food.id, 1, 100);
    await expect(repo.repeatMeal(input)).rejects.toMatchObject({ code: 'stale-meal' });
    expect(await repo.entriesForDate(nextDay)).toEqual([]);
    expect(await repo.diaryDay(nextDay)).toBeNull();
    const repeated = await repo.repeatMeal({ ...input, expectedEntries: [changed, manual] });
    expect(repeated).toHaveLength(2);
    expect(repeated.map((entry) => entry.nutrientSnapshot.kcal).sort()).toEqual([165, 77]);
    expect(repeated.find((entry) => entry.labelSnapshot === changed.labelSnapshot)).toMatchObject({
      micronutrientSnapshot: { values: { calcium: { knownAmount: 12, knownComponents: 1 } } }
    });
    expect(repeated.some((entry) => entry.labelSnapshot === otherMeal.labelSnapshot)).toBe(false);
    expect((await repo.getNutritionInsights(nextDay)).daily.micronutrients[0]).toMatchObject({ knownAmount: 12, availability: 'partial' });
    expect((await repo.diaryDay(nextDay))?.completionState).toBe('partial');
    repo.db.close();
  });

  it('rejects invalid weighed recipe drafts and reads compatible legacy data without rewriting it', async () => {
    const repo = repository();
    const entry = await logFood(repo);
    const legacy = { ...entry };
    delete legacy.micronutrientSnapshot;
    await repo.db.foodEntries.put(legacy);
    expect((await repo.getNutritionInsights(date)).daily.micronutrients[0]).toMatchObject({ knownAmount: 24, availability: 'complete' });
    expect((await repo.db.foodEntries.get(entry.id))?.micronutrientSnapshot).toBeUndefined();
    const base = {
      name: 'מתכון בדיקה', yieldG: null, servingCount: 1,
      ingredients: [{ entryId: entry.id, expectedVersion: 1, quantityG: 100, preparationState: 'cooked' as const, measurement: { kind: 'gross' as const, edibleG: 101 } }]
    };
    await expect(repo.saveRecipeFromEntries(base)).rejects.toMatchObject({ code: 'invalid-recipe' });
    expect(await repo.listRecipes()).toEqual([]);
    const valid = await repo.saveRecipeFromEntries({ ...base, ingredients: base.ingredients.map((ingredient) => ({
      ...ingredient, measurement: { kind: 'gross', edibleG: null }
    })) });
    const unknown = await repo.addRecipePortionToDiary(valid.id, date, 'lunch', { servings: 1 });
    expect(unknown.nutrientSnapshot.kcal).toBeNull();
    expect(unknown.micronutrientSnapshot).toEqual({ componentCount: 1, values: {} });
    repo.db.close();
  });
});
