// Shared authoritative conversational meal parsing for every capture interface.
// Food plausibility is injected so domain never depends on the catalog package;
// both the Nutrition conversation and the assistant must use these primitives
// instead of maintaining separate segmentation rules.
export type MealTypeKey = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'other';

export function mealTypeFromText(text: string): MealTypeKey {
  if (/breakfast|בוקר/i.test(text)) return 'breakfast';
  if (/dinner|ערב/i.test(text)) return 'dinner';
  if (/snack|חטיף|ביניים/i.test(text)) return 'snack';
  if (/lunch|צהריים/i.test(text)) return 'lunch';
  return 'other';
}

const quantityPattern = /(?:^|\s)\d+(?:[.,]\d+)?\s*(?:גרם|גר׳|g|grams?)(?:\s|$)/i;
const compositionOnly = /^(?:skin|עור|oil|שמן|salt|מלח|vanilla|וניל)(?:\s|$)/i;

export function parseQuantityAndName(partRaw: string): { name: string; quantityG: number | null } {
  const part = partRaw.trim()
    .replace(/^(אכלתי|ate|הוסף|add)\s+/i, '')
    .replace(/(לאכילה)?\s*(ל)?ארוחת\s*(בוקר|צהריים|ערב)|for\s+(breakfast|lunch|dinner|snack)/gi, '')
    .trim();
  const before = part.match(/^(\d+(?:[.,]\d+)?)\s*(גרם|גר׳|g|grams?)\s+(.+)$/i);
  if (before?.[3]) return { quantityG: Number((before[1] ?? '0').replace(',', '.')), name: before[3].trim() };
  const after = part.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(גרם|גר׳|g|grams?)$/i);
  if (after?.[1]) return { quantityG: Number((after[2] ?? '0').replace(',', '.')), name: after[1].trim() };
  return { quantityG: null, name: part };
}

function splitAtVavConjunctions(part: string, isPlausibleFood: (query: string) => boolean): string[] {
  if (!part) return [];
  const tokens = part.split(/\s+/);
  const pieces: string[] = [];
  let current: string[] = [];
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
      if (!compositionOnly.test(strippedRemainder) && isPlausibleFood(strippedRemainder)) {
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

function splitAtGrammaticalConjunctions(part: string, isPlausibleFood: (query: string) => boolean): string[] {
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
      if (rebuilt.length > 1) return rebuilt.flatMap(piece => splitAtVavConjunctions(piece.trim(), isPlausibleFood)).filter(Boolean);
    }
  }
  return splitAtVavConjunctions(part, isPlausibleFood);
}

// Split a free-text meal into item segments. Hebrew ו conjunction is never stripped
// blindly: וופל is a food name, וביצים is conjunction+food, וניל is a composition modifier.
export function splitMealItems(text: string, isPlausibleFood: (query: string) => boolean): string[] {
  const explicitPieces = text.trim().split(/\n|\+|,| וגם | and also /i).map(part => part.trim()).filter(Boolean);
  return explicitPieces.flatMap(part => splitAtGrammaticalConjunctions(part, isPlausibleFood));
}
