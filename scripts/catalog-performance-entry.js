/* global performance, PerformanceObserver, setInterval, clearInterval, setTimeout, Blob, navigator, Worker, fetch, Response, DecompressionStream */
import { FoodSearchIndex, FormDatabase, FormRepository } from '@form/data';
import { foodVersionSchema } from '@form/contracts';
import { calculateConsumed } from '@form/domain';

const stamp = '2026-01-01T00:00:00.000Z';
const id = (number) => `ee000000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`;
const repo = new FormRepository(new FormDatabase('catalog-performance'));
const packageId = 'usda-fdc-core-2026-01';
const assetPath = `/catalog/${packageId}.jsonl.gz`;
const expectedDays = 1095;
const expectedMeals = 7;
const products = [
  ['Chicken breast roasted', 'חזה עוף צלוי'],
  ['Rice white cooked', 'אורז לבן מבושל'],
  ['Hummus commercial', 'חומוס'],
  ['Olive oil', 'שמן זית'],
  ['Fish salmon raw', 'סלמון נא'],
  ['Yogurt plain', 'יוגורט']
];
const exerciseNames = ['Bench press', 'Squat', 'Cable row', 'Deadlift', 'Overhead press'];
const capabilities = {
  longTasks: globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask') ?? false,
  heap: Boolean(performance.memory)
};

async function measure(operation) {
  const tasks = [];
  const observer = capabilities.longTasks ? new PerformanceObserver((list) => tasks.push(...list.getEntries())) : null;
  observer?.observe({ type: 'longtask' });
  const start = performance.now();
  const heapBeforeBytes = performance.memory?.usedJSHeapSize ?? null;
  let lastTick = start;
  let maxTimerDelayMs = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    maxTimerDelayMs = Math.max(maxTimerDelayMs, now - lastTick - 16);
    lastTick = now;
  }, 16);
  try {
    const value = await operation();
    const end = performance.now();
    const heapAfterBytes = performance.memory?.usedJSHeapSize ?? null;
    maxTimerDelayMs = Math.max(maxTimerDelayMs, end - lastTick - 16);
    clearInterval(timer);
    // Long Task entries are queued after a task finishes.
    await new Promise((resolve) => setTimeout(resolve, 30));
    if (observer) tasks.push(...observer.takeRecords());
    return {
      elapsedMs: end - start, maxTimerDelayMs, heapBeforeBytes, heapAfterBytes,
      longTasksMs: observer ? tasks.filter((task) => task.startTime < end && task.startTime + task.duration > start)
        .map((task) => task.duration) : null,
      value
    };
  } finally {
    clearInterval(timer);
    observer?.disconnect();
  }
}

const approxBytes = (text) => new Blob([text]).size;

async function storage() {
  const estimate = await navigator.storage?.estimate?.() ?? {};
  return { originBytes: estimate.usage ?? null, indexedDbBytes: estimate.usageDetails?.indexedDB ?? null };
}

function generatedJsonl(size) {
  const chunks = [];
  let chunk = [];
  for (let i = 0; i < size; i++) {
    const [name, he] = products[i % products.length];
    chunk.push(JSON.stringify({
      id: id(i), foodId: id(i + size),
      source: { id: id(i + size * 2), provider: 'synthetic', license: 'synthetic-fixture', attribution: null, externalId: String(i) },
      name: `${name} ${i}`, brand: i % 2 ? `Synthetic brand ${i % 23}` : null,
      aliases: [`${he} ${i}`, he, `scalefixture${i}`],
      preparationState: 'unknown', basis: 'per-100g',
      nutrients: { kcal: 110 + i % 150, proteinG: 6 + i % 19, carbG: 12, fatG: 9, fiberG: 3 },
      servingGrams: 100, createdAt: stamp, updatedAt: stamp, version: 1, sourceVersion: 'synthetic-v1'
    }));
    if (chunk.length === 512) {
      chunks.push(chunk.join('\n'));
      chunk = [];
    }
  }
  if (chunk.length) chunks.push(chunk.join('\n'));
  return chunks.join('\n') + '\n';
}

function runWorker(url) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(url, { type: 'module' });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      repo.invalidateCatalogCache();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || 'Worker startup error')); };
    worker.postMessage(repo.db.name);
  });
}

async function fillHistory(foods) {
  const workouts = [];
  for (let begin = 0; begin < expectedDays; begin += 31) {
    const entries = [], days = [], measurements = [], checkins = [];
    for (let day = begin; day < Math.min(begin + 31, expectedDays); day++) {
      const localDate = new Date(Date.UTC(2023, 0, 1 + day)).toISOString().slice(0, 10);
      const base = { localDate, createdAt: stamp, updatedAt: stamp, version: 1 };
      for (let meal = 0; meal < expectedMeals; meal++) {
        const food = foods[(day * 3 + meal) % foods.length];
        const quantity = 40 + ((day * 3 + meal * 47) % 220);
        entries.push({ ...base, id: id(1_000_000 + day * expectedMeals + meal),
          mealType: ['breakfast', 'breakfast', 'lunch', 'lunch', 'snack', 'dinner', 'dinner'][meal],
          source: 'catalog', foodVersionId: food.id, labelSnapshot: food.name.slice(0, 200), quantity, unit: 'g', basis: 'mass-grams',
          nutrientSnapshot: calculateConsumed(food, quantity, 'mass-grams'), confidence: 'provider', deletedAt: null });
      }
      days.push({ ...base, id: id(2_000_000 + day), completionState: 'complete', completionRevision: 1, foodRevision: 7, completedAt: stamp, zone: 'Asia/Jerusalem' });
      if (day % 2 === 0) measurements.push({ ...base, id: id(3_000_000 + day), type: 'weight', value: 85 + (day % 50) * 0.1,
        unit: 'kg', measuredAt: `${localDate}T06:30:00Z`, source: 'manual', externalSampleId: null, preferred: true, deletedAt: null });
      const trained = [0, 2, 4].includes(day % 7);
      checkins.push({ ...base, id: id(4_000_000 + day), steps: 6000 + day % 2700, waterMl: 1750 + day % 500,
        sleepMinutes: 360 + day % 120, trainingStatus: trained ? 'strength' : 'rest', hunger1to5: 3, energy1to5: 4, notes: null });
      if (trained) workouts.push({ id: id(5_000_000 + day), localDate, title: 'Synthetic resistance session', phase: 'maintenance',
        exercises: exerciseNames.map((name, ex) => ({ name, equipment: 'machine', unit: 'kg', multiplier: 1,
          sets: [0, 1, 2].map((set) => ({ kind: 'working', segments: [{ load: 10 + (ex * 5) + (day % 8) + set, reps: 8 + day % 4 }] })) })) });
    }
    await repo.db.transaction('rw', [repo.db.foodEntries, repo.db.diaryDays, repo.db.measurements, repo.db.dailyCheckins], async () => {
      await repo.db.foodEntries.bulkAdd(entries);
      await repo.db.diaryDays.bulkAdd(days);
      await repo.db.measurements.bulkAdd(measurements);
      await repo.db.dailyCheckins.bulkAdd(checkins);
    });
  }
  // Seed the historical representation so export exercises production canonical migration.
  await repo.db.meta.put({ key: 'workouts-v1', value: workouts });
  return { days: expectedDays, meals: expectedDays * expectedMeals, workouts: workouts.length };
}

function compactCandidate(bundle, packageRowIds) {
  const references = new Set([
    ...bundle.foodEntries.map((entry) => entry.foodVersionId),
    ...bundle.recipes.flatMap((recipe) => recipe.ingredients.map((item) => item.foodVersionId)),
    ...bundle.mealTemplates.flatMap((template) => template.items.map((item) => item.foodVersionId))
  ]);
  return { ...bundle, foodVersions: bundle.foodVersions.filter((row) => references.has(row.id) || !packageRowIds.has(row.id)) };
}

globalThis.runCatalogPerformance = async ({ size, workerUrl, rounds, repeatActivation }) => {
  const phases = {};
  const phase = async (name, operation) => {
    try {
      phases[name] = await measure(operation);
    } catch (error) {
      throw new Error(`${name}: ${error.message}`, { cause: error });
    }
  };
  let jsonl;
  const before = await storage();
  async function loadFixture() {
    let compressed;
    await phase('load', async () => {
      const response = await fetch(assetPath, { cache: 'no-store' });
      if (!response.ok) throw new Error(`Catalog fetch failed: ${response.status}`);
      compressed = await response.arrayBuffer();
      return { bytes: compressed.byteLength };
    });
    await phase('decode', async () => {
      jsonl = await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      return jsonl.length;
    });
  }
  if (size === 13649) {
    if (!workerUrl) await loadFixture();
  } else {
    await phase('generate', () => { jsonl = generatedJsonl(size); return jsonl.length; });
  }
  const actualId = size === 13649 ? packageId : `performance-${size}`;
  await phase('activation', () => workerUrl ? runWorker(workerUrl) : repo.activateCatalogPackage(jsonl, actualId));
  if (phases.activation.value.activated !== size || phases.activation.value.quarantined !== 0) throw new Error('Unexpected activation result');
  const afterActivation = await storage();
  const afterRepeat = repeatActivation ? await (async () => {
    await phase('reactivation', () => workerUrl ? runWorker(workerUrl) : repo.activateCatalogPackage(jsonl, actualId));
    if (phases.reactivation.value.activated !== size || await repo.db.foodVersions.count() !== size) throw new Error('Unexpected reactivation result');
    return storage();
  })() : null;
  const queries = size === 13649
    ? ['חומוס', 'chicken breast', 'rice', 'שמן זית', 'hummus', 'chikcen', 'xqzvnohit']
    : ['חומוס', 'chicken breast', 'rice', 'שמן זית', `scalefixture${size - 1}`, 'chikcen', 'xqzvnohit'];
  const search = async (query) => ({ query, ids: (await repo.searchFoods(query)).map((food) => food.id) });
  await phase('coldSearch', () => search(queries[0]));
  if (!phases.coldSearch.value.ids.length) throw new Error('Expected Hebrew search results');
  const warm = [];
  for (let round = 0; round < rounds; round++) {
    for (const query of queries) warm.push(await measure(() => search(query)));
  }
  const foods = await repo.listFoods();
  const seedFoods = foods.filter((food, index) => index % Math.floor(foods.length / 24) === 0).slice(0, 24);
  await phase('seedHistory', () => fillHistory(seedFoods));
  const afterHistory = await storage();

  let bundle, full, compact;
  await phase('export', async () => {
    bundle = await repo.exportBundle();
    return { foods: bundle.foodVersions.length, meals: bundle.foodEntries.length, workouts: bundle.workouts?.length,
      canonicalWorkouts: bundle.canonicalWorkouts?.sessions.length };
  });
  if (phases.export.value.meals !== phases.seedHistory.value.meals || phases.export.value.workouts !== phases.seedHistory.value.workouts ||
      phases.export.value.canonicalWorkouts !== phases.seedHistory.value.workouts) throw new Error('Unexpected export history counts');
  await phase('serialize', () => { full = JSON.stringify(bundle); return full.length; });
  await phase('preview', async () => {
    const { valid, bytes, errors } = await repo.previewImport(full);
    return { valid, bytes, errors };
  });
  full = undefined;

  // Isolated proposal: omit only fixture membership, keep every referenced snapshot.
  await phase('compactSerialize', () => {
    const candidate = compactCandidate(bundle, new Set(foods.map((food) => food.id)));
    compact = JSON.stringify(candidate);
    return { foodVersions: candidate.foodVersions.length, bytes: approxBytes(compact) };
  });
  const restore = new FormRepository(new FormDatabase('catalog-performance-restore'));
  await phase('compactRestore', async () => {
    const { counts } = await restore.importBundle(compact, 'replace-all');
    const entries = await restore.db.foodEntries.toArray();
    const prior = new Map(bundle.foodEntries.map((row) => [row.id, row]));
    const restoredFoods = new Set(await restore.db.foodVersions.toCollection().primaryKeys());
    if (entries.length !== prior.size || entries.some((row) => !restoredFoods.has(row.foodVersionId) ||
      JSON.stringify(row.nutrientSnapshot) !== JSON.stringify(prior.get(row.id)?.nutrientSnapshot)) ||
      (await restore.listCanonicalWorkouts()).length !== phases.seedHistory.value.workouts) throw new Error('Compact benchmark restore lost data');
    return counts;
  });

  // Run isolated diagnostics last so fixture parsing and index builds cannot warm repository samples.
  if (workerUrl) await loadFixture();
  const packageBytes = approxBytes(jsonl);
  let parsed;
  await phase('parse', () => { parsed = jsonl.trimEnd().split('\n').map((line) => JSON.parse(line)); return parsed.length; });
  await phase('validate', () => parsed.reduce((n, row) => n + Number(foodVersionSchema.safeParse(row).success), 0));
  parsed = undefined;
  if (phases.validate.value !== size) throw new Error('Diagnostic validation did not see all rows');
  await phase('buildIndex', () => new FoodSearchIndex(foods).barcodeCollisionCount());
  repo.db.close();
  restore.db.close();
  return { capabilities, packageBytes, phases, warm, storage: { before, afterActivation, afterRepeat, afterHistory } };
};
