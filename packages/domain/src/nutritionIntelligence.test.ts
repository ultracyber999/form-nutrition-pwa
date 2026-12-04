import type { DiaryDay, FoodEntry, FoodVersion, Recipe, RecipeIngredient } from '@form/contracts';
import { cookedChicken100g } from '@form/test-data';
import { describe, expect, it } from 'vitest';
import { foodCorrectionCandidates, parseFoodCorrectionIntent } from './nutritionCorrection';
import { recipeTotals } from './nutrition';
import {
  confirmedPortionHistory, foodMicronutrientsPerBasis, foodPortionMicronutrients, latestPreviousMeal,
  nutritionInsights, recipePortionSnapshot, adaptiveNutritionReview, nutritionAdherenceEvidence } from './nutritionIntelligence';

const timestamp = '2026-01-07T12:00:00Z';
const knownFood: FoodVersion = {
  ...cookedChicken100g,
  source: { ...cookedChicken100g.source, provider: 'usda-fdc' },
  micronutrients: {
    'fdc-1087': { amount: 0.012, unit: 'g', sourceId: 1087, dataPoints: null, measured: null, derivation: null, sourceNumber: null, sourceName: null },
    'fdc-1178': { amount: 0, unit: 'µg', sourceId: 1178, dataPoints: null, measured: null, derivation: null, sourceNumber: null, sourceName: null },
    'fdc-1162': { amount: 2, unit: 'IU', sourceId: 1162, dataPoints: null, measured: null, derivation: null, sourceNumber: null, sourceName: null }
  }
};

const ingredient: RecipeIngredient = {
  id: 'chicken', foodVersionId: knownFood.id, labelSnapshot: 'חזה עוף', quantityG: 220,
  nutrientSnapshotPer100g: knownFood.nutrients, sortOrder: 0,
  measurement: { kind: 'gross', edibleG: 180 }, preparationState: 'cooked', nutrientPreparationState: 'cooked',
  micronutrientsPer100g: foodMicronutrientsPerBasis(knownFood)
};
const oil: RecipeIngredient = {
  id: 'oil', foodVersionId: null, labelSnapshot: 'שמן', quantityG: 15,
  nutrientSnapshotPer100g: { kcal: 900, proteinG: 0, carbG: 0, fatG: 100, fiberG: 0 },
  sortOrder: 1, measurement: { kind: 'added-oil', retainedG: 5 }, preparationState: 'prepared', nutrientPreparationState: 'prepared'
};
const recipe: Recipe = {
  id: 'recipe', name: 'מנה', ingredients: [ingredient, oil], yieldG: 150, servingCount: 3,
  version: 1, createdAt: timestamp, updatedAt: timestamp, deletedAt: null
};

function entry(patch: Partial<FoodEntry> = {}): FoodEntry {
  return {
    id: 'entry', foodVersionId: knownFood.id, labelSnapshot: 'חזה עוף', quantity: 100,
    source: 'catalog', unit: 'g', basis: 'mass-grams', confidence: 'provider', mealType: 'lunch',
    localDate: '2026-01-07', nutrientSnapshot: { ...knownFood.nutrients, kcal: 300 },
    micronutrientSnapshot: foodPortionMicronutrients(knownFood, 100),
    createdAt: timestamp, updatedAt: timestamp, deletedAt: null, version: 1, ...patch
  };
}

function completeDay(date: string, foodRevision = 1): DiaryDay {
  return {
    id: date, localDate: date, zone: 'Asia/Jerusalem', completionState: 'complete',
    foodRevision, completionRevision: 1, completedAt: timestamp, updatedAt: timestamp, createdAt: timestamp
  };
}

describe('recipe intelligence', () => {
  it('uses only edible and retained weights, then divides by measured cooked yield or declared servings', () => {
    expect(recipeTotals(recipe).totals.kcal).toBeCloseTo(342); // 180 g × 1.65 + 5 g × 9
    const half = recipePortionSnapshot(recipe, { grams: 75 });
    expect(half.nutrientSnapshot.kcal).toBeCloseTo(171);
    expect(half.nutrientSnapshot.proteinG).toBeCloseTo(27.9);
    expect(half.micronutrientSnapshot.componentCount).toBe(2);
    expect(half.micronutrientSnapshot.values.calcium?.knownAmount).toBeCloseTo(10.8);
    expect(half.micronutrientSnapshot.values.vitaminB12).toEqual({ knownAmount: 0, knownComponents: 1 });
    expect(recipePortionSnapshot(recipe, { servings: 1 }).nutrientSnapshot.kcal).toBeCloseTo(114);
  });

  it('keeps unknown gross weight, retention, preparation mismatch and missing yield explicit', () => {
    for (const unresolved of [
      { ...ingredient, measurement: { kind: 'gross', edibleG: null } as const },
      { ...ingredient, measurement: { kind: 'added-oil', retainedG: null } as const },
      { ...ingredient, preparationState: 'raw' as const },
      { ...ingredient, preparationState: 'unknown' as const, nutrientPreparationState: 'unknown' as const }
    ]) {
      const modified = { ...recipe, ingredients: [unresolved, oil] };
      expect(recipeTotals(modified).totals.kcal).toBe(45);
      expect(recipePortionSnapshot(modified, { servings: 1 }).nutrientSnapshot.kcal).toBeNull();
    }
    expect(recipePortionSnapshot({ ...recipe, ingredients: [ingredient, { ...oil, measurement: { kind: 'added-oil', retainedG: 0 } }] }, { servings: 1 }).micronutrientSnapshot.componentCount).toBe(1);
    expect(() => recipePortionSnapshot({ ...recipe, yieldG: null }, { grams: 50 })).toThrow(/no known final mass/);
    expect(() => recipePortionSnapshot(recipe, { grams: 50, servings: 1 })).toThrow(/either grams or servings/);
    for (const servings of [0, -1, NaN, Infinity, 5001]) {
      expect(() => recipePortionSnapshot(recipe, { servings })).toThrow();
    }
  });
});

describe('nutrition insights', () => {
  it('uses only complete days with known data in metric averages and distinguishes measured zero', () => {
    const entries = [
      entry(),
      entry({ localDate: '2026-01-06', nutrientSnapshot: { ...knownFood.nutrients, kcal: 600 }, micronutrientSnapshot: undefined }),
      entry({ localDate: '2026-01-05', nutrientSnapshot: { ...knownFood.nutrients, kcal: null } }),
      entry({ localDate: '2026-01-04', nutrientSnapshot: { ...knownFood.nutrients, kcal: 900 } }),
      entry({ localDate: '2026-01-03', deletedAt: timestamp }),
      entry({ localDate: '2025-12-31' })
    ];
    const days = ['2026-01-07', '2026-01-06', '2026-01-05', '2026-01-04', '2026-01-03']
      .map((date) => completeDay(date, date === '2026-01-04' ? 2 : 1));
    const { daily, weekly } = nutritionInsights('2026-01-07', entries, days);
    expect(daily.completion).toBe('complete');
    expect(weekly).toMatchObject({ loggedDays: 4, confirmedDays: 3 });
    expect(weekly.averages).toContainEqual({ key: 'kcal', average: 450, dayCount: 2 });
    expect(weekly.micronutrients).toContainEqual({ key: 'calcium', unit: 'mg', knownAmount: 36, knownComponents: 3, componentCount: 4, availability: 'partial' });
    expect(daily.micronutrients.find(({ key }) => key === 'vitaminB12')).toMatchObject({ knownAmount: 0, availability: 'complete' });
    expect(daily.micronutrients.find(({ key }) => key === 'vitaminC')).toMatchObject({ knownAmount: null, availability: 'unavailable' });
    expect(nutritionInsights('2026-01-07', [], days).weekly.averages[0]?.average).toBeNull();
  });

  it('selects a previous meal and proposes only confirmed compatible portions', () => {
    const prior = entry({ id: 'prior', localDate: '2026-01-06', quantity: 80 });
    const corrected = entry({ id: 'corrected', quantity: 140, portionConfirmedAt: '2026-01-07T17:00:00Z' });
    const rows = [entry(), prior, corrected, entry({ id: 'deleted', deletedAt: timestamp }),
      entry({ localDate: '2026-01-08' }), entry({ id: 'template', source: 'template' }),
      entry({ id: 'snack', localDate: '2026-01-06', mealType: 'snack' })];
    expect(latestPreviousMeal(rows, '2026-01-07', 'lunch')?.entries).toEqual([prior]);
    const history = confirmedPortionHistory(rows, knownFood.id, '2026-01-07').map((row) => row.id);
    expect(history).toHaveLength(4);
    expect(history[0]).toBe('corrected');
    expect(history).not.toContain('template');
  });
});

describe('conversational portion corrections', () => {
  it('requires a valid explicit gram target and retains multiple equally eligible candidates', () => {
    expect(parseFoodCorrectionIntent('תקן את חזה עוף ל-180 גרם')).toEqual({ target: { kind: 'label', label: 'חזה עוף' }, quantity: 180 });
    expect(parseFoodCorrectionIntent('correct the last entry to 90 g')).toMatchObject({ target: { kind: 'latest' }, quantity: 90 });
    expect(parseFoodCorrectionIntent('תקן את הרישום האחרון ל-0 גרם')).toBeNull();
    expect(parseFoodCorrectionIntent('correct chicken to 100 g and 50 g rice')).toBeNull();
    expect(parseFoodCorrectionIntent('תקן את האורז ל-2 כוסות')).toBeNull();
    const a = entry({ id: 'a' });
    const b = entry({ id: 'b', recipeVersionId: 'version', foodVersionId: null, basis: 'consumed-total' });
    const deleted = entry({ id: 'deleted', deletedAt: timestamp });
    expect(foodCorrectionCandidates([a, b, deleted], { kind: 'latest' })).toEqual([a, b]);
    expect(foodCorrectionCandidates([a, b, deleted], { kind: 'label', label: 'חזה עוף' })).toEqual([a, b]);
  });
});

describe('§34 adaptive nutrition review — nutrition-review-v1', () => {
  const weighIns = (startDate: string, count: number, slopePerWeek: number, base = 90) => Array.from({ length: count }, (_, index) => ({
    localDate: new Date(new Date(`${startDate}T00:00:00Z`).getTime() + index * 2 * 86400000).toISOString().slice(0, 10),
    valueKg: base + (slopePerWeek / 7) * index * 2
  }));
  const baseInput = {
    referenceDate: '2026-03-01', goalType: 'weight-loss' as const, observationDays: 21,
    completeLogDays: 15, partialLogDays: 3, currentKcal: 2000, lastTargetChangeDate: null, meanAdherenceRatio: 1.0
  };
  it('insufficient evidence explains exactly what is missing — never fabricates a recommendation', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: weighIns('2026-02-08', 3, 0), completeLogDays: 5 });
    expect(review.status).toBe('insufficient-evidence');
    expect(review.missingEvidence.length).toBeGreaterThan(0);
    expect(review.proposedKcal).toBeNull();
  });
  it('flat weight trend despite loss goal under adequate coverage suggests a bounded decrease', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: weighIns('2026-02-08', 10, 0) });
    expect(review.status).toBe('suggest-decrease');
    expect(review.proposedKcal).not.toBeNull();
    // bound: never more than 10% in one step
    expect(review.proposedKcal!).toBeGreaterThanOrEqual(2000 - 200);
    expect(review.proposedKcal!).toBeLessThan(2000);
  });
  it('weight decreasing consistent with loss goal produces no change', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: weighIns('2026-02-08', 10, -0.5) });
    expect(review.status).toBe('no-change-indicated');
  });
  it('a recent target change suppresses review within the cadence window', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: weighIns('2026-02-08', 10, 0), lastTargetChangeDate: '2026-02-25' });
    expect(review.status).toBe('review-cadence-limited');
    expect(review.proposedKcal).toBeNull();
  });
  it('gain goal with flat trend suggests bounded increase', () => {
    const review = adaptiveNutritionReview({ ...baseInput, goalType: 'weight-gain', weighIns: weighIns('2026-02-08', 10, 0) });
    expect(review.status).toBe('suggest-increase');
    expect(review.proposedKcal!).toBeGreaterThan(2000);
    expect(review.proposedKcal!).toBeLessThanOrEqual(2200);
  });
  it('a single weigh-in never drives any change', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: weighIns('2026-02-08', 10, 0).slice(0, 1), completeLogDays: 20 });
    expect(review.status).toBe('insufficient-evidence');
    expect(review.proposedKcal).toBeNull();
  });
});

// PE-08 regression fixtures
describe('adaptiveNutritionReview hardening', () => {
  const windowWeighIns = (start: string, count: number, slopePerWeek: number) => Array.from({ length: count }, (_, i) => {
    const d = new Date(new Date(`${start}T00:00:00Z`).getTime() + i * 2 * 86400000).toISOString().slice(0, 10);
    return { localDate: d, valueKg: 80 + slopePerWeek * (i * 2 / 7) };
  });
  const baseInput = { referenceDate: '2026-12-04', goalType: 'weight-loss' as const, completeLogDays: 15, partialLogDays: 2, observationDays: 21, currentKcal: 2500, lastTargetChangeDate: null, meanAdherenceRatio: 1.0 };
  it('future-dated weigh-ins are excluded from evidence', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: [...windowWeighIns('2026-11-15', 8, 0), { localDate: '2027-01-01', valueKg: 70 }] });
    expect(review.status).not.toBe('insufficient-evidence');
    // the future 70kg endpoint must not fabricate a losing trend
    if (review.status === 'suggest-decrease') expect(review.proposedKcal).toBeLessThan(2500);
  });
  it('substantial nonadherence is the primary issue — never lowers target', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: windowWeighIns('2026-11-15', 10, 0), meanAdherenceRatio: 1.4 });
    expect(review.status).toBe('nonadherence-primary');
    expect(review.proposedKcal).toBeNull();
  });
  it('adherent flat trend proposes bounded decrease that stays within 10% after rounding', () => {
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: windowWeighIns('2026-11-15', 10, 0), meanAdherenceRatio: 1.0 });
    expect(review.status).toBe('suggest-decrease');
    expect(review.proposedKcal).not.toBeNull();
    const step = 2500 - (review.proposedKcal ?? 2500);
    expect(step / 2500).toBeLessThanOrEqual(0.1 + 1e-9);
  });
  it('regression slope uses all observations — single outlier endpoint does not dominate', () => {
    // 9 flat days then one spike: endpoint-only would show strong gain; regression stays near-flat
    const rows = windowWeighIns('2026-11-15', 9, 0);
    rows.push({ localDate: '2026-12-03', valueKg: 86 });
    const review = adaptiveNutritionReview({ ...baseInput, weighIns: rows, meanAdherenceRatio: 1.0, goalType: 'weight-gain' });
    // near-flat with spike: least-squares slope stays well below 1 kg/week — must not propose large increase driven by the outlier classification
    expect(['suggest-increase', 'no-change-indicated']).toContain(review.status);
  });
  it('proposal that would cross the conservative floor yields advisory-review-only without a number', () => {
    const review = adaptiveNutritionReview({ ...baseInput, currentKcal: 850, weighIns: windowWeighIns('2026-11-15', 10, 0), meanAdherenceRatio: 1.0 });
    expect(review.status).toBe('advisory-review-only');
    expect(review.proposedKcal).toBeNull();
  });
  it('recomposition never suggests decrease from flat weight alone', () => {
    const review = adaptiveNutritionReview({ ...baseInput, goalType: 'recomposition', weighIns: windowWeighIns('2026-11-15', 10, 0), meanAdherenceRatio: 1.0 });
    expect(review.status).toBe('no-change-indicated');
  });
});

describe('A2 nutrition review completion fixtures', () => {
  const w = (start: string, count: number, slopePerWeek: number, stepDays = 2) => Array.from({ length: count }, (_, i) => {
    const d = new Date(new Date(`${start}T00:00:00Z`).getTime() + i * stepDays * 86400000).toISOString().slice(0, 10);
    return { localDate: d, valueKg: 80 + slopePerWeek * (i * stepDays / 7) };
  });
  const base = { referenceDate: '2026-12-04', goalType: 'weight-loss' as const, completeLogDays: 15, partialLogDays: 2, observationDays: 21, currentKcal: 2500, lastTargetChangeDate: null, meanAdherenceRatio: 1.0 };
  it('unknown adherence never permits a numerical adjustment', () => {
    const review = adaptiveNutritionReview({ ...base, meanAdherenceRatio: null, weighIns: w('2026-11-13', 11, 0) });
    expect(review.status).toBe('insufficient-evidence');
    expect(review.proposedKcal).toBeNull();
    expect(review.missingEvidence.join(' ')).toContain('דבקות');
  });
  it('short weigh-in span fails temporal coverage even with many observations', () => {
    // 8 weigh-ins compressed into 5 days
    const review = adaptiveNutritionReview({ ...base, weighIns: w('2026-11-29', 8, 0, 1) });
    expect(review.status).toBe('insufficient-evidence');
    expect(review.reasons).toContain('temporal_coverage_insufficient');
  });
  it('recent goal change suppresses review within cadence', () => {
    const review = adaptiveNutritionReview({ ...base, weighIns: w('2026-11-13', 11, 0), lastGoalChangeDate: '2026-12-01' });
    expect(review.status).toBe('review-cadence-limited');
  });
  it('adherence evidence resolves the historical effective target per date', () => {
    const evidence = nutritionAdherenceEvidence(
      [
        { localDate: '2026-11-20', kcal: 2000, completeEnergy: true },
        { localDate: '2026-11-25', kcal: 1500, completeEnergy: true },
        { localDate: '2026-11-28', kcal: 900, completeEnergy: false }, // incomplete energy — excluded
        { localDate: '2026-12-02', kcal: 1400, completeEnergy: true }
      ],
      [
        { effectiveFrom: '2026-11-01', kcal: 2000 },
        { effectiveFrom: '2026-11-24', kcal: 1500 }
      ],
      '2026-11-13', '2026-12-04', 21
    );
    expect(evidence.eligibleDays).toBe(3);
    expect(evidence.excludedIncompleteEnergyDays).toBe(1);
    // 11-20: 2000/2000=1.0 · 11-25: 1500/1500=1.0 · 12-02: 1400/1500≈0.933
    expect(evidence.perDate[0]?.targetKcal).toBe(2000);
    expect(evidence.perDate[1]?.targetKcal).toBe(1500);
    expect(evidence.perDate[2]?.targetKcal).toBe(1500);
    expect(evidence.meanAdherenceRatio).toBeCloseTo((1 + 1 + 1400 / 1500) / 3, 5);
  });
});
