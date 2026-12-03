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

const quantityPattern = /(?:^|\s)\d+(?:[.,]\d+)?\s*(?:גרם|גר׳|g|grams?)(?:\s|$)/i;
const compositionOnly = /^(?:skin|עור|oil|שמן|salt|מלח|vanilla|וניל)(?:\s|$)/i;

function splitAtGrammaticalConjunctions(part: string, foods: readonly FoodVersion[]): string[] {
  // "with/and/עם" start a new item only when the following segment carries its own
  // quantity. Composition phrases like "with skin" stay inside the food query.
  if (/\s+(עם|with|and)\s+/i.test(part)) {
    const chunks = part.split(/\s+(?:עם|with|and)\s+/i);
    if (chunks.length > 1) {
      const rebuilt: string[] = [chunks[0] ?? ''];
      for (const piece of chunks.slice(1)) {
        if (quantityPattern.test(piece)) rebuilt.push(piece);
        else rebuilt[rebuilt.length - 1] = `${rebuilt[rebuilt.length - 1]} with ${piece}`;
      }
      if (rebuilt.length > 1) return rebuilt.flatMap(piece => splitAtVavConjunctions(piece.trim(), foods)).filter(Boolean);
    }
  }
  return splitAtVavConjunctions(part, foods);
}

function splitAtVavConjunctions(part: string, foods: readonly FoodVersion[]): string[] {
  if (!part) return [];

  // Hebrew conjunction ו attaches to the next word. Never strip it blindly:
  // וופל is a food name; וביצים is a conjunction plus food. Split only before an
  // explicit quantity or when the vav-stripped remainder matches catalog food
  // and is not a composition-only modifier (וניל).
  const tokens = part.split(/\s+/);
  const pieces: string[] = [];
  let current: string[] = [];
  const discovery = getFoodDiscoveryService(foods);
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index] ?? '';
    const strippedToken = token.replace(/^ו-?/, '');
    const canBeConjunction = index > 0 && token.startsWith('ו') && strippedToken !== token;
    if (canBeConjunction) {
      if (/^ו-?\d/.test(token)) {
        if (current.length) pieces.push(current.join(' '));
        current = [strippedToken];
        continue;
      }
      const strippedRemainder = [strippedToken, ...tokens.slice(index + 1)].join(' ');
      if (!compositionOnly.test(strippedRemainder) && discovery.discover(strippedRemainder, 1).status !== 'no-match') {
        if (current.length) pieces.push(current.join(' '));
        current = [strippedToken];
        continue;
      }
    }
    current.push(token);
  }
  if (current.length) pieces.push(current.join(' '));
  return pieces.map(piece => piece.trim()).filter(Boolean);
}

export function parseConversationalMeal(text: string, foods: readonly FoodVersion[]): MealDraft {
  const cleaned = text.trim();
  const meal = mealType(cleaned);
  const explicitPieces = cleaned.split(/\n|\+|,| וגם | and also /i).map(part => part.trim()).filter(Boolean);
  const pieces = explicitPieces.flatMap(part => splitAtGrammaticalConjunctions(part, foods));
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

export { parseFoodCorrectionIntent, type FoodCorrectionIntent } from '@form/domain';
