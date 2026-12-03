import type { FormRepository } from '@form/data';
import { OFFICIAL_USDA_MANIFEST_SHA256 } from './official-catalog-pin.generated';

const PACKAGE_ID = 'usda-fdc-core-2026-01';
const MAX_CATALOG_CHARACTERS = 100_000_000;
const MAX_CATALOG_COMPRESSED_BYTES = 25_000_000;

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
  const manifestBytes = await manifestResponse.arrayBuffer();
  if (await sha256(manifestBytes) !== OFFICIAL_USDA_MANIFEST_SHA256) throw new Error('מניפסט חבילת USDA אינו תואם את מהדורת המקור המאושרת');
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes)) as Manifest;
  if (!Number.isSafeInteger(manifest.rowCount) || manifest.rowCount <= 0 || manifest.rowCount > 200_000
    || typeof manifest.normalizedSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.normalizedSha256)
    || typeof manifest.gzipSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(manifest.gzipSha256)
    || (manifest.compressedBytes !== undefined && (!Number.isSafeInteger(manifest.compressedBytes) || manifest.compressedBytes <= 0 || manifest.compressedBytes > MAX_CATALOG_COMPRESSED_BYTES))
    || manifest.provider !== 'usda-fdc' || manifest.license !== 'CC0-1.0' || !Array.isArray(manifest.sourceVersions) || !manifest.sourceVersions.length) {
    throw new Error('מבנה מניפסט חבילת USDA אינו תקין');
  }

  const response = await fetch(`/catalog/${PACKAGE_ID}.jsonl.gz`);
  if (!response.ok) throw new Error('קובץ חבילת USDA לא נמצא או לא נטען');
  const compressed = await response.arrayBuffer();
  if (manifest.compressedBytes !== undefined && compressed.byteLength !== manifest.compressedBytes) throw new Error('גודל חבילת USDA אינו תואם למניפסט המאומת');
  if (await sha256(compressed) !== manifest.gzipSha256) throw new Error('חתימת חבילת USDA אינה תואמת למניפסט המאומת');

  // Early verified reactivation: when the exact verified package is already active,
  // skip decompression, parsing and rewriting entirely. Integrity is proven by the
  // stored active-version fingerprint, not by row counts.
  const alreadyActive = await repo.verifiedActiveCatalogPackage(manifest.provider ?? 'usda-fdc');
  if (alreadyActive?.packageId === PACKAGE_ID && alreadyActive.gzipSha256 === manifest.gzipSha256) {
    return {
      activated: typeof alreadyActive.rowCount === 'number' ? alreadyActive.rowCount : manifest.rowCount,
      quarantined: typeof alreadyActive.quarantined === 'number' ? alreadyActive.quarantined : 0,
      rollbackKey: `catalog-rollback-${manifest.provider ?? 'usda-fdc'}-v1`
    };
  }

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
    gzipSha256: manifest.gzipSha256,
    manifestSha256: OFFICIAL_USDA_MANIFEST_SHA256,
    provider: manifest.provider ?? 'usda-fdc',
    license: manifest.license ?? 'CC0-1.0',
    sourceVersions: manifest.sourceVersions ?? [],
    ...(manifest.qualityGates?.minMacroKnown ? { minMacroKnown: manifest.qualityGates.minMacroKnown } : {}),
    ...(manifest.qualityGates?.maxQuarantined !== undefined ? { maxQuarantined: manifest.qualityGates.maxQuarantined } : {}),
  });
}
