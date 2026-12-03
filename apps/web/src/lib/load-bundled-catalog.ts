import type { FormRepository } from '@form/data';

const PACKAGE_ID = 'usda-fdc-core-2026-01';
const MAX_CATALOG_CHARACTERS = 100_000_000;

export async function loadBundledCatalog(repo: FormRepository) {
  const response = await fetch(`/catalog/${PACKAGE_ID}.jsonl.gz`);
  if (!response.ok || !response.body) throw new Error('קובץ חבילת USDA לא נמצא או לא נטען');

  const stream = response.body.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream());
  const reader = stream.getReader();
  const chunks: string[] = [];
  let characters = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      characters += value.length;
      if (characters > MAX_CATALOG_CHARACTERS) {
        await reader.cancel();
        throw new Error('חבילת הקטלוג חורגת ממגבלת הגודל');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  // Activation owns validation and the atomic database transaction.
  return repo.activateCatalogPackage(chunks.join(''), PACKAGE_ID);
}
