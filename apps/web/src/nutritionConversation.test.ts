import {describe,expect,it} from 'vitest';
import {cookedChicken100g} from '@form/test-data';
import {parseConversationalMeal,rankFoods} from './nutritionConversation';

describe('conversational nutrition parsing',()=>{
 it('parses multi-item Hebrew quantities without inventing food or nutrients',()=>{
  const draft=parseConversationalMeal('אכלתי 180 גרם חזה עוף + 100 גרם אורז לארוחת צהריים',[cookedChicken100g]);
  expect(draft.mealType).toBe('lunch');
  expect(draft.items[0]).toMatchObject({quantityG:180});
  expect(draft.items[0]?.food?.id).toBe(cookedChicken100g.id);
  expect(draft.items[1]?.food).toBeNull();
  expect(draft.unresolved.join(' ')).toContain('אורז');
 });
 it('supports English order and typo-tolerant aliases while keeping unmatched rows explicit',()=>{
  const food={...cookedChicken100g,aliases:['chicken breast']};
  expect(rankFoods('chiken breast',[food])[0]?.id).toBe(food.id);
  expect(parseConversationalMeal('180g chicken breast for dinner',[food]).items[0]).toMatchObject({quantityG:180});
 });
});
