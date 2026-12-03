import { FormDatabase, FormRepository } from '@form/data';
import type { CatalogWorkerResult } from './bundled-catalog';
import { loadBundledCatalog } from './load-bundled-catalog';

function report(message: CatalogWorkerResult) {
  self.postMessage(message);
}

async function activate(dbName: string) {
  const repo = new FormRepository(new FormDatabase(dbName));
  try {
    report({ result: await loadBundledCatalog(repo) });
  } catch (error) {
    report({ error: error instanceof Error ? error.message : String(error) });
  } finally {
    repo.db.close();
  }
}

self.addEventListener('message', (event: MessageEvent<string>) => void activate(event.data), { once: true });
