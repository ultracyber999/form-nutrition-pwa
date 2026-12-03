import type { FormRepository } from '@form/data';

const PACKAGE_ID = 'usda-fdc-core-2026-01';
const MAX_CATALOG_CHARACTERS = 100_000_000;

type Manifest = {
  rowCount: number;
  normalizedSha256: string;
  gzipSha256: string;
  compressedBytes?: number;
  provider?: string;
  license?: string;
  sourceVersions?: string[];
  qualityGates?: { minMacroKnown?: Record<string, number>; maxQuarantined?: number };
};

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function loadBundledCatalog(repo: FormRepository) {
  const manifestResponse = await fetch(`/catalog/${PACKAGE_ID}-manifest.json`);
  if (!manifestResponse.ok) throw new Error('מניפסט חבילת USDA לא נמצא');
  const manifest = await manifestResponse.json() as Manifest;

  const response = await fetch(`/catalog/${PACKAGE_ID}.jsonl.gz`);
  if (!response.ok) throw new Error('קובץ חבילת USDA לא נמצא או לא נטען');
  const compressed = await response.arrayBuffer();
  if (manifest.compressedBytes !== undefined && compressed.byteLength !== manifest.compressedBytes) throw new Error('גודל חבילת USDA אינו תואם למניפסט המאומת');
  if (await sha256(compressed) !== manifest.gzipSha256) throw new Error('חתימת חבילת USDA אינה תואמת למניפסט המאומת');

  const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream());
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
  // Activation owns schema validation, normalized-content verification, quality gates and the atomic database transaction.
  return repo.activateCatalogPackage(chunks.join(''), PACKAGE_ID, {
    rowCount: manifest.rowCount,
    normalizedSha256: manifest.normalizedSha256,
    provider: manifest.provider ?? 'usda-fdc',
    license: manifest.license ?? 'CC0-1.0',
    sourceVersions: manifest.sourceVersions ?? [],
    ...(manifest.qualityGates?.minMacroKnown ? { minMacroKnown: manifest.qualityGates.minMacroKnown } : {}),
    ...(manifest.qualityGates?.maxQuarantined !== undefined ? { maxQuarantined: manifest.qualityGates.maxQuarantined } : {}),
  });
}
