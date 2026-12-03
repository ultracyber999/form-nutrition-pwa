import type { FoodEntry } from '@form/contracts';

export type FoodCorrectionIntent = { kind: 'latest' } | { kind: 'label'; label: string };
export type FoodPortionCorrection = { target: FoodCorrectionIntent; quantity: number };

const correctionCommand = /^(?:תקן|תיקון|correct)(?:\s|$)/i;
const correctionPattern = /^(?:תקן|תיקון|correct)\s+(?:את\s+)?(.+?)\s+(?:ל\s*[-־]?\s*|to\s+)(\d+(?:\.\d+)?)\s*(?:גרם|grams?|g)\s*\.?$/i;

export function isFoodCorrectionCommand(text: string) {
  return correctionCommand.test(text.trim());
}

export function parseFoodCorrectionIntent(text: string): FoodPortionCorrection | null {
  const match = correctionPattern.exec(text.trim());
  const label = match?.[1]?.trim();
  const quantity = Number(match?.[2]);
  if (!label || !Number.isFinite(quantity) || quantity <= 0 || quantity > 5000) return null;
  const target: FoodCorrectionIntent = /^(?:הרישום\s+)?האחרון$|^(?:the\s+)?(?:last|latest)(?:\s+entry)?$/i.test(label)
    ? { kind: 'latest' } : { kind: 'label', label };
  return { target, quantity };
}

export function canCorrectEntryPortion(entry: FoodEntry) {
  return entry.basis !== 'consumed-total' ? entry.foodVersionId !== null : entry.recipeVersionId !== undefined;
}

function normalizeLabel(label: string) {
  return label.normalize('NFKC').toLocaleLowerCase('he-IL').replace(/[׳'"’`.,()-]+/g, '').replace(/\s+/g, ' ').trim();
}

export function foodCorrectionCandidates(entries: FoodEntry[], target: FoodCorrectionIntent) {
  const eligible = entries.filter((entry) => entry.deletedAt === null && entry.unit === 'g' && canCorrectEntryPortion(entry))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (target.kind === 'latest') {
    const latest = eligible[0];
    return latest ? eligible.filter((entry) => Date.parse(entry.createdAt) === Date.parse(latest.createdAt)) : [];
  }
  const label = normalizeLabel(target.label);
  if (!label) return [];
  const exact = eligible.filter((entry) => normalizeLabel(entry.labelSnapshot) === label);
  return exact.length ? exact : eligible.filter((entry) => normalizeLabel(entry.labelSnapshot).includes(label));
}
