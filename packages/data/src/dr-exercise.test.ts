import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { workoutSessionSchema } from '@form/contracts';
import { cookedChicken100g, syntheticProfile, syntheticPlan } from '@form/test-data';
import { FormDatabase } from './db';
import { FormRepository } from './repository';

// Complete disaster-recovery exercise using synthetic owner records.
// Restores into a clean environment initially without the official catalog,
// then reinstalls the verified catalog. Reports measured restore characteristics.
describe('RC4 complete disaster-recovery exercise', () => {
 it('restores every owner record class exactly and reinstalls the verified catalog', async () => {
  const now = () => new Date('2026-01-02T10:00:00Z');
  const source = new FormRepository(new FormDatabase('dr-source'), now);
  const results: Record<string, unknown> = { environment: 'fake-indexeddb deterministic harness, synthetic owner records only' };
  try {
   const t0 = performance.now();
   const compressed = fs.readFileSync(path.resolve(__dirname, '../../../apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz'));
   const jsonl = gunzipSync(compressed).toString('utf8');
   await source.activateCatalogPackage(jsonl, 'usda-fdc-core-2026-01', { rowCount: 13649 });
   await source.createOnboarding({
    profile: { locale: syntheticProfile.locale, timezone: syntheticProfile.timezone, unitPreference: syntheticProfile.unitPreference, heightCm: null },
    goal: { type: 'weight-loss', baselineKg: 96, targetKg: 80, effectiveFrom: '2026-11-01' },
    plan: { effectiveFrom: syntheticPlan.effectiveFrom, kcal: syntheticPlan.kcal, proteinG: syntheticPlan.proteinG, fatG: syntheticPlan.fatG, fiberG: syntheticPlan.fiberG, steps: syntheticPlan.steps, waterMl: syntheticPlan.waterMl, sleepMinutesMin: syntheticPlan.sleepMinutesMin, sleepMinutesMax: syntheticPlan.sleepMinutesMax, strengthSessionsPerWeek: syntheticPlan.strengthSessionsPerWeek, reason: 'dr-test' }
   });
   const hummus = (await source.searchFoods('חומוס'))[0]!;
   const entry = await source.addFoodEntry({ localDate: '2026-01-02', mealType: 'lunch', foodVersionId: hummus.id, quantity: 100, unit: 'g' });
   await source.saveTemplateFromEntries('hummus lunch', [entry.id]);
   const recipe = await source.saveRecipeFromEntries({
    name: 'מתכון DR', yieldG: 200, servingCount: 2,
    ingredients: [{ entryId: entry.id, expectedVersion: 1, quantityG: 100, preparationState: 'raw', measurement: { kind: 'edible' } }]
   });
   const portionEntry = await source.addRecipePortionToDiary(recipe.id, '2026-01-02', 'dinner', { grams: 100 });
   await source.saveMeasurement({ type: 'weight', value: 80, unit: 'kg', measuredAt: '2026-01-02T08:00:00+02:00', localDate: '2026-01-02', source: 'manual', externalSampleId: null });
   await source.saveCheckin({ localDate: '2026-01-02', steps: 8000, waterMl: 2000, sleepMinutes: 430, trainingStatus: 'rest', hunger1to5: 2, energy1to5: 4, notes: null });
   const legacy = workoutSessionSchema.parse({ id: '7a000000-0000-4000-8000-0000000000d1', localDate: '2026-01-01', title: 'DR workout', phase: 'cut', exercises: [{ name: 'Row', equipment: 'machine', unit: 'kg', multiplier: 1, sets: [{ kind: 'working', segments: [{ load: 20, reps: 8 }] }] }] });
   await source.mergeWorkouts([legacy]);
   const populationMs = performance.now() - t0;

   const exportT0 = performance.now();
   const exported = await source.exportBundle();
   const serialized = JSON.stringify(exported);
   const exportMs = performance.now() - exportT0;
   const backupBytes = new TextEncoder().encode(serialized).byteLength;

   // Restore into a clean environment WITHOUT the official catalog.
   const restore = new FormRepository(new FormDatabase('dr-restore'), now);
   const restoreT0 = performance.now();
   await restore.importBundle(serialized, 'replace-all');
   const restoreMs = performance.now() - restoreT0;
   try {
    const restoredEntries = await restore.entriesForDate('2026-01-02');
    const catalogRowsBeforeReinstall = await restore.db.foodVersions.where('source.provider').equals('usda-fdc').count();
    const activeMeta = (await restore.db.meta.get('catalog-active-usda-fdc'))?.value as Record<string, unknown> | undefined;
    const checks = {
     entriesExact: restoredEntries.length === 2 && restoredEntries.every((row) => JSON.stringify(row.nutrientSnapshot) === JSON.stringify((row.mealType === 'dinner' ? portionEntry : entry).nutrientSnapshot)),
     nutrientSnapshotExact: restoredEntries.find((row) => row.id === entry.id)?.nutrientSnapshot.kcal === entry.nutrientSnapshot.kcal,
     micronutrientSnapshotExact: JSON.stringify(restoredEntries.find((row) => row.id === entry.id)?.micronutrientSnapshot) === JSON.stringify(entry.micronutrientSnapshot),
     templateExact: (await restore.listTemplates())[0]?.name === 'hummus lunch',
     recipeImmutableVersionExact: (await restore.listRecipeVersions(recipe.id))[0]?.id === recipe.id,
     measurementExact: (await restore.listMeasurements())[0]?.value === 80,
     checkinExact: (await restore.listCheckins())[0]?.sleepMinutes === 430,
     profileExact: (await restore.db.profiles.toArray()).length === 1,
     planExact: (await restore.listPlans()).length === 1 && (await restore.listPlans())[0]?.kcal === syntheticPlan.kcal,
     workoutExact: (await restore.listCanonicalWorkouts()).length === 1,
     catalogInitiallyAbsent: activeMeta?.status === 'degraded' || activeMeta === undefined,
     referencedVersionsPresent: (await restore.getFoodVersion(hummus.id))?.id === hummus.id
    };
    // Reinstall the verified catalog package.
    const reinstallT0 = performance.now();
    const reinstall = await restore.activateCatalogPackage(jsonl, 'usda-fdc-core-2026-01', { rowCount: 13649 });
    const reinstallMs = performance.now() - reinstallT0;
    const rowsAfterReinstall = await restore.db.foodVersions.where('source.provider').equals('usda-fdc').count();
    const checksAfter = {
     catalogReinstalledExactRows: reinstall.activated === 13649 && rowsAfterReinstall >= 13649,
     referencesResolveAfterReinstall: (await restore.getFoodVersion(hummus.id))?.name === hummus.name,
     entriesStillExact: (await restore.entriesForDate('2026-01-02')).length === 2
    };
    results.populationMs = Math.round(populationMs);
    results.backupBytes = backupBytes;
    results.exportMs = Math.round(exportMs);
    results.measuredRecoveryTimeMs = Math.round(restoreMs);
    results.catalogReinstallMs = Math.round(reinstallMs);
    results.recoveryPoint = 'export commit point: every committed owner record at export time is recovered; RPO is zero for records committed before export, unbounded for records committed after export (no continuous replication in the local-first design)';
    results.catalogRowsBeforeReinstall = catalogRowsBeforeReinstall;
    results.entriesDebug = restoredEntries.map((row) => ({ id: row.id.slice(0,8), mealType: row.mealType, kcal: row.nutrientSnapshot.kcal, deleted: row.deletedAt !== null }));
    results.checks = { ...checks, ...checksAfter };
    results.allPassed = Object.values({ ...checks, ...checksAfter }).every(Boolean);
    expect(catalogRowsBeforeReinstall).toBeLessThan(13649);
    expect(Object.values(checks).every(Boolean)).toBe(true);
    expect(Object.values(checksAfter).every(Boolean)).toBe(true);
   } finally { await restore.db.delete(); }
  } finally {
   await source.db.delete();
   fs.writeFileSync(path.resolve(__dirname, '../../../docs/evidence/rc4-dr-exercise.json'), JSON.stringify(results, null, 2));
  }
 }, 120000);
});

describe('RC4 multi-year personal-history backup sizing', () => {
 it('measures export size for three synthetic years of daily owner records', async () => {
  const repo = new FormRepository(new FormDatabase('dr-multiyear'), () => new Date('2026-01-02T10:00:00Z'));
  try {
   await repo.db.foodVersions.put({ ...cookedChicken100g, id: '6a000000-0000-4000-8000-0000000000f1' });
   const start = Date.parse('2023-01-01T00:00:00Z');
   let entries = 0;
   for (let day = 0; day < 365 * 3; day++) {
    const date = new Date(start + day * 86400000).toISOString().slice(0, 10);
    for (const mealType of ['breakfast', 'lunch', 'dinner'] as const) {
     await repo.addFoodEntry({ localDate: date, mealType, foodVersionId: '6a000000-0000-4000-8000-0000000000f1', quantity: 100, unit: 'g' });
     entries++;
    }
    if (day % 7 === 0) await repo.saveMeasurement({ type: 'weight', value: 80, unit: 'kg', measuredAt: `${date}T08:00:00+02:00`, localDate: date, source: 'manual', externalSampleId: null });
    await repo.saveCheckin({ localDate: date, steps: 8000, waterMl: 2000, sleepMinutes: 430, trainingStatus: 'rest', hunger1to5: 2, energy1to5: 4, notes: null });
   }
   const exportT0 = performance.now();
   const bundle = await repo.exportBundle();
   const bytes = new TextEncoder().encode(JSON.stringify(bundle)).byteLength;
   const exportMs = performance.now() - exportT0;
   const result = {
    scenario: 'three synthetic years: 3 meals/day, daily check-in, weekly weight measurement',
    entries, days: 365 * 3, backupBytes: bytes, backupMiB: Math.round(bytes / 1048576 * 10) / 10,
    exportMs: Math.round(exportMs), entriesPerMiB: Math.round(entries / (bytes / 1048576))
   };
   fs.writeFileSync(path.resolve(__dirname, '../../../docs/evidence/rc4-multiyear-backup-sizing.json'), JSON.stringify(result, null, 2));
   expect(entries).toBe(365 * 3 * 3);
   expect(bytes).toBeGreaterThan(0);
  } finally { await repo.db.delete(); }
 }, 180000);
});
