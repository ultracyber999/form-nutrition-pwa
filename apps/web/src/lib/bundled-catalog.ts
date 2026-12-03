import type { FormRepository } from '@form/data';

export type CatalogActivation = Awaited<ReturnType<FormRepository['activateCatalogPackage']>>;
export type CatalogWorkerResult = { result: CatalogActivation } | { error: string };

export async function activateBundledCatalog(repo: FormRepository): Promise<CatalogActivation> {
  if (typeof Worker === 'undefined') {
    const { loadBundledCatalog } = await import('./load-bundled-catalog');
    return loadBundledCatalog(repo);
  }

  const worker = new Worker(new URL('./bundled-catalog.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<CatalogActivation>((resolve, reject) => {
      worker.onmessage = ({ data }: MessageEvent<CatalogWorkerResult>) => {
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.result);
      };
      worker.onerror = () => reject(new Error('טעינת תהליך הקטלוג נכשלה'));
      worker.onmessageerror = () => reject(new Error('קריאת תוצאת ההפעלה נכשלה'));
      worker.postMessage(repo.db.name);
    });
  } finally {
    // The worker may have committed before the page received the result.
    repo.invalidateCatalogCache();
    worker.terminate();
  }
}
