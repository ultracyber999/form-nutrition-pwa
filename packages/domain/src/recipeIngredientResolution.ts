import type { RecipeIngredient } from '@form/contracts';

export function resolveRecipeIngredient(ingredient: RecipeIngredient): {
  edibleG: number | null;
  nutrientWeightG: number | null;
} {
  const { measurement, quantityG, preparationState, nutrientPreparationState } = ingredient;
  if (!measurement) return { edibleG: quantityG, nutrientWeightG: quantityG };

  const edibleG = measurement.kind === 'gross' ? measurement.edibleG
    : measurement.kind === 'added-oil' ? measurement.retainedG : quantityG;
  const matchingPreparation = preparationState !== undefined
    && preparationState !== 'unknown' && preparationState === nutrientPreparationState;
  return { edibleG, nutrientWeightG: matchingPreparation || edibleG === 0 ? edibleG : null };
}
