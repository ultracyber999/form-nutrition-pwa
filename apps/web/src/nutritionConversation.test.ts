import {describe,expect,it,vi} from 'vitest';
import {getFoodDiscoveryService} from '@form/data';
import {cookedChicken100g} from '@form/test-data';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import type {FoodVersion} from '@form/contracts';
import {buildMealDraftFromNamedItems,getMealDraftCommitItems,parseConversationalMeal,parseFoodCorrectionIntent,rankFoods,updateMealDraftItem} from './nutritionConversation';

const runtimeFoods=gunzipSync(fs.readFileSync(new URL('../public/catalog/usda-fdc-core-2026-01.jsonl.gz',import.meta.url))).toString('utf8').trim().split('\n').map(line=>JSON.parse(line) as FoodVersion);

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

 it('PF-01 conversational drafts select plain foods or require confirmation on the real USDA package',()=>{
  const foods=runtimeFoods;
  expect(foods).toHaveLength(13_649);
  const rice=parseConversationalMeal('אכלתי 150 גרם אורז מבושל',foods);
  expect(rice.items[0]?.food?.name.toLowerCase()).toContain('rice');
  expect(rice.items[0]?.food?.name.toLowerCase()).not.toContain('cream of rice');
  const oil=parseConversationalMeal('אכלתי 10 גרם שמן זית',foods);
  expect(oil.items[0]?.food?.name.toLowerCase()).toMatch(/^(oil, olive|olive oil)/);
  expect(oil.items[0]?.food?.name.toLowerCase()).not.toContain('mayonnaise');
 });
 it('reuses one scored discovery result per item in a mixed full-catalog draft',()=>{
  const spy=vi.spyOn(getFoodDiscoveryService(runtimeFoods),'discover');
  try {
   const draft=parseConversationalMeal('אכלתי 150 גרם אורז מבושל + 180 גרם חזה עוף',runtimeFoods);
   expect(spy.mock.calls).toEqual([['אורז מבושל',30],['חזה עוף',30]]);
   expect(draft.items[0]).toMatchObject({identityStatus:'resolved',quantityG:150});
   expect(draft.items[1]).toMatchObject({identityStatus:'ambiguous',quantityG:180,food:null});
   expect(draft.items[1]?.alternatives.some(food=>food.preparationState==='raw')).toBe(true);
   expect(draft.items[1]?.alternatives.some(food=>food.preparationState==='cooked')).toBe(true);
   expect(getMealDraftCommitItems(draft)).toBeNull();
   const chicken=draft.items[1]?.alternatives.find(food=>food.preparationState==='raw');
   expect(chicken).toBeDefined();
   const selected=updateMealDraftItem(draft,1,{foodId:chicken!.id});
   expect(selected.items[1]).toMatchObject({identityStatus:'selected',food:chicken});
   expect(selected.unresolved).toEqual([]);
   expect(getMealDraftCommitItems(selected)).toEqual([
    {foodVersionId:draft.items[0]?.food?.id,quantity:150},
    {foodVersionId:chicken?.id,quantity:180},
   ]);
  } finally {
   spy.mockRestore();
  }
 });

 it('blocks all commit inputs if any row is unmatched, ambiguous or has invalid grams',()=>{
  const foods=[cookedChicken100g];
  const unmatched=parseConversationalMeal('180g cooked chicken breast + 100g unknown xqz',foods);
  expect(unmatched.items[1]).toMatchObject({identityStatus:'no-match',food:null,alternatives:[]});
  expect(getMealDraftCommitItems(unmatched)).toBeNull();
  expect(getMealDraftCommitItems(updateMealDraftItem(unmatched,1,{foodId:cookedChicken100g.id}))).toBeNull();
  const typo=parseConversationalMeal('180g chiken breast',foods);
  expect(typo.items[0]).toMatchObject({identityStatus:'ambiguous',food:null});
  expect(getMealDraftCommitItems(typo)).toBeNull();
  const invalid=parseConversationalMeal('5001g cooked chicken breast',foods);
  expect(invalid.items[0]).toMatchObject({identityStatus:'resolved'});
  expect(getMealDraftCommitItems(invalid)).toBeNull();
  expect(getMealDraftCommitItems(updateMealDraftItem(invalid,0,{quantityG:180}))).toEqual([
   {foodVersionId:cookedChicken100g.id,quantity:180},
  ]);
 });

 it('RC4 context-aware segmentation does not split vav-prefixed food names or composition phrases',()=>{
  const vanilla=parseConversationalMeal('אכלתי 150 גרם יוגורט וניל',runtimeFoods);
  expect(vanilla.items).toHaveLength(1);
  expect(vanilla.items[0]?.name).toContain('וניל');
  const waffle=parseConversationalMeal('אכלתי 30 גרם וופל',runtimeFoods);
  expect(waffle.items).toHaveLength(1);
  expect(waffle.items[0]?.name).toBe('וופל');
  const skin=parseConversationalMeal('100g chicken breast with skin',runtimeFoods);
  expect(skin.items).toHaveLength(1);
  expect(skin.items[0]?.name).toContain('skin');
});

it('RC4 generic שמן stays ambiguous instead of resolving to almond oil',()=>{
  const draft=parseConversationalMeal('אכלתי 10 גרם שמן',runtimeFoods);
  expect(draft.items).toHaveLength(1);
  expect(draft.items[0]?.identityStatus).not.toBe('resolved');
});

it('RC3 multi-item scenarios split Hebrew conjunctions and preserve fail-closed ambiguity',()=>{
  const draft=parseConversationalMeal('אכלתי 150 גרם אורז מבושל עם 180 גרם חזה עוף מבושל ו-2 ביצים קשות',runtimeFoods);
  expect(draft.items).toHaveLength(3);
  expect(draft.items[0]).toMatchObject({quantityG:150,identityStatus:'resolved'});
  expect(draft.items[1]?.quantityG).toBe(180);
  expect(draft.items[2]?.quantityG).toBeNull();
  expect(draft.items[0]?.food?.name.toLowerCase()).toContain('rice');
  expect(getMealDraftCommitItems(draft)).toBeNull();
  const english=parseConversationalMeal('150g cooked rice with 180g cooked chicken breast and 100g cucumber',runtimeFoods);
  expect(english.items).toHaveLength(3);
  expect(english.items[0]?.food?.name.toLowerCase()).toContain('rice');
 });
 it('requires an explicit catalog selection for named suggestions from meal images',()=>{
  const draft=buildMealDraftFromNamedItems([{name:'cooked chicken breast',quantityG:120,sourceText:'cooked chicken breast'}],'lunch',[cookedChicken100g],true);
  expect(draft.items[0]).toMatchObject({identityStatus:'ambiguous',food:null,alternatives:[cookedChicken100g]});
  expect(getMealDraftCommitItems(draft)).toBeNull();
 });

 it('refuses to create a partial draft when the item limit is exceeded',()=>{
  const input=Array.from({length:13},()=>'20g cooked chicken breast').join(' + ');
  const draft=parseConversationalMeal(input,[cookedChicken100g]);
  expect(draft.items).toEqual([]);
  expect(draft.unresolved).toHaveLength(1);
  expect(getMealDraftCommitItems(draft)).toBeNull();
 });

});

describe('food correction intent parsing',()=>{
 it('parses latest-entry Hebrew hyphenated corrections without capturing a negative quantity',()=>{
  expect(parseFoodCorrectionIntent('תקן את הרישום האחרון ל-200 גרם')).toEqual({target:{kind:'latest'},quantity:200});
 });
 it('parses explicit food-label corrections and rejects ambiguous non-corrections',()=>{
  expect(parseFoodCorrectionIntent('תקן את חזה עוף ל-180 גרם')).toEqual({target:{kind:'label',label:'חזה עוף'},quantity:180});
  expect(parseFoodCorrectionIntent('אכלתי 200 גרם חזה עוף')).toBeNull();
 });
});
