import type { FoodEntry, FoodVersion } from '@form/contracts';
import { getFoodDiscoveryService } from '@form/data';

type IdentityStatus = 'resolved' | 'ambiguous' | 'no-match' | 'selected';

export type MealDraftItem = {
  food: FoodVersion | null;
  identityStatus: IdentityStatus;
  quantityG: number | null;
  sourceText: string;
  name: string;
  alternatives: FoodVersion[];
};

export type MealDraft = { items: MealDraftItem[]; mealType: FoodEntry['mealType']; unresolved: string[] };

export function rankFoods(needle: string, foods: readonly FoodVersion[]): FoodVersion[] {
  return getFoodDiscoveryService(foods).discover(needle, 6).matches.map(match => match.food);
}

function mealType(text: string): FoodEntry['mealType'] {
  if (/breakfast|בוקר/i.test(text)) return 'breakfast';
  if (/dinner|ערב/i.test(text)) return 'dinner';
  if (/snack|חטיף/i.test(text)) return 'snack';
  return 'lunch';
}

function parsePart(partRaw: string): { name: string; quantityG: number | null } {
  const part = partRaw.trim()
    .replace(/^(אכלתי|ate|הוסף|add)\s+/i, '')
    .replace(/(לאכילה)?\s*(ל)?ארוחת\s*(בוקר|צהריים|ערב)|for\s+(breakfast|lunch|dinner|snack)/gi, '')
    .trim();
  const before = part.match(/^(-?\d+(?:\.\d+)?)\s*(גרם|גר׳|g|grams?)\s+(.+)$/i);
  if (before?.[3]) return { quantityG: Number(before[1]), name: before[3].trim() };
  const after = part.match(/^(.+?)\s+(-?\d+(?:\.\d+)?)\s*(גרם|גר׳|g|grams?)$/i);
  if (after?.[1]) return { quantityG: Number(after[2]), name: after[1].trim() };
  return { quantityG: null, name: part };
}

function validQuantity(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0 && value <= 5000;
}

function unresolvedItems(items: MealDraftItem[]): string[] {
  return items.flatMap(item => {
    const messages: string[] = [];
    if (!validQuantity(item.quantityG)) messages.push(item.name + ': כמות לא תקינה או חסרה');
    if (item.identityStatus === 'no-match') messages.push(item.name + ': לא נמצא מזון תואם בקטלוג המקומי');
    if (item.identityStatus === 'ambiguous') messages.push(item.name + ': יש לבחור את המזון המתאים');
    return messages;
  });
}

export function parseConversationalMeal(text: string, foods: readonly FoodVersion[]): MealDraft {
  const cleaned = text.trim();
  const meal = mealType(cleaned);
  const pieces = cleaned.split(/\n|\+|,| וגם | and also /i).map(part => part.trim()).filter(Boolean);
  if (cleaned.length > 1000 || pieces.length > 12) {
    return { items: [], mealType: meal, unresolved: ['הטיוטה ארוכה מדי. אפשר לנתח עד 12 רכיבים ועד 1,000 תווים בכל פעם.'] };
  }
  return buildMealDraftFromNamedItems(pieces.map(sourceText => ({ ...parsePart(sourceText), sourceText })), meal, foods);
}

export function buildMealDraftFromNamedItems(
  input: Array<{ name: string; quantityG: number | null; sourceText: string }>,
  meal: FoodEntry['mealType'],
  foods: readonly FoodVersion[],
  requireSelection = false,
): MealDraft {
  const discovery = getFoodDiscoveryService(foods);
  const items = input.map((item): MealDraftItem => {
    const result = discovery.discover(item.name, 30);
    const status = requireSelection && result.status === 'resolved' ? 'ambiguous' : result.status;
    const shortlisted = new Set(result.matches.slice(0, 6));
    // Represent both raw and cooked when several variants crowd the first page.
    if (result.status === 'ambiguous') {
      for (const method of ['raw', 'cooked'] as const) {
        const option = result.matches.find(match => match.preparation.includes(method));
        if (option) shortlisted.add(option);
      }
    }
    return {
      ...item,
      food: status === 'resolved' ? result.matches[0]?.food ?? null : null,
      identityStatus: status,
      alternatives: [...shortlisted].map(match => match.food),
    };
  });
  return { items, mealType: meal, unresolved: unresolvedItems(items) };
}

export function updateMealDraftItem(
  draft: MealDraft,
  index: number,
  update: { foodId: string } | { quantityG: number | null },
): MealDraft {
  const items = draft.items.map((item, itemIndex): MealDraftItem => {
    if (itemIndex !== index) return item;
    if ('quantityG' in update) return { ...item, quantityG: update.quantityG };
    const food = item.alternatives.find(candidate => candidate.id === update.foodId) ?? null;
    return { ...item, food, identityStatus: food ? 'selected' : item.alternatives.length ? 'ambiguous' : 'no-match' };
  });
  return { ...draft, items, unresolved: unresolvedItems(items) };
}

export function getMealDraftCommitItems(draft: MealDraft): Array<{ foodVersionId: string; quantity: number }> | null {
  if (!draft.items.length) return null;
  const inputs: Array<{ foodVersionId: string; quantity: number }> = [];
  for (const item of draft.items) {
    if (!item.food || (item.identityStatus !== 'resolved' && item.identityStatus !== 'selected')
      || !item.alternatives.some(candidate => candidate.id === item.food?.id) || !validQuantity(item.quantityG)) return null;
    inputs.push({ foodVersionId: item.food.id, quantity: item.quantityG });
  }
  return inputs;
}

export type FoodCorrectionIntent={kind:'latest'}|{kind:'label';label:string};
export function parseFoodCorrectionIntent(text:string):{target:FoodCorrectionIntent;quantity:number}|null{
 const quantityPattern='(\\d+(?:\\.\\d+)?)\\s*(?:גרם|g|grams?)';
 const latest=text.match(new RegExp(`(?:תקן|תיקון|correct)(?:\\s+את)?(?:\\s+הרישום)?\\s+האחרון\\s+(?:ל|to)\\s*-?\\s*${quantityPattern}`,'i'));
 if(latest?.[1])return {target:{kind:'latest'},quantity:Number(latest[1])};
 const labelled=text.match(new RegExp(`(?:תקן|תיקון|correct)\\s+את\\s+(.+?)\\s+(?:ל|to)\\s*-?\\s*${quantityPattern}`,'i'));
 const label=labelled?.[1]?.trim();
 if(labelled?.[2]&&label)return {target:{kind:'label',label},quantity:Number(labelled[2])};
 return null;
}
