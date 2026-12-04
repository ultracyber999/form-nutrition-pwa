import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { sumEntryNutrients } from '@form/domain';
import { cookedChicken100g, syntheticProfile, syntheticPlan } from '@form/test-data';
import { FormDatabase } from './db';
import { FormRepository } from './repository';
import { buildLegacyMigration } from './legacyMigration';

let sequence = 0;
function repository(name = `form-test-${++sequence}`): FormRepository {
  return new FormRepository(new FormDatabase(name), () => new Date('2026-11-25T08:00:00.000Z'));
}

async function onboarded(repo: FormRepository): Promise<void> {
  await repo.initializeCatalog();
  await repo.createOnboarding({
    profile: {
      locale: syntheticProfile.locale,
      timezone: syntheticProfile.timezone,
      unitPreference: syntheticProfile.unitPreference,
      heightCm: null
    },
    goal: {
      type: 'weight-loss',
      baselineKg: 96,
      targetKg: 80,
      effectiveFrom: '2026-11-01'
    },
    plan: {
      effectiveFrom: syntheticPlan.effectiveFrom,
      kcal: syntheticPlan.kcal,
      proteinG: syntheticPlan.proteinG,
      fatG: syntheticPlan.fatG,
      fiberG: syntheticPlan.fiberG,
      steps: syntheticPlan.steps,
      waterMl: syntheticPlan.waterMl,
      sleepMinutesMin: syntheticPlan.sleepMinutesMin,
      sleepMinutesMax: syntheticPlan.sleepMinutesMax,
      strengthSessionsPerWeek: syntheticPlan.strengthSessionsPerWeek,
      reason: 'test', policyVersion: 'test-v1'
    }
  });
}

describe('IndexedDB repository vertical slice', () => {
  beforeEach(() => {
    sequence += 1;
  });

  it('QA-01/M1: create plan → add 180g chicken → persist/reopen → export/restore identical totals', async () => {
    const name = `form-vertical-${Date.now()}-${Math.random()}`;
    const db = new FormDatabase(name);
    const repo = new FormRepository(db, () => new Date('2026-11-25T08:00:00.000Z'));
    await onboarded(repo);
    const entry = await repo.addFoodEntry({ localDate: '2026-11-25', mealType: 'lunch', foodVersionId: cookedChicken100g.id, quantity: 180, unit: 'g' });
    expect(entry.nutrientSnapshot.kcal).toBeCloseTo(297, 8);
    expect(entry.nutrientSnapshot.proteinG).toBeCloseTo(55.8, 8);

    db.close();
    const reopened = new FormRepository(new FormDatabase(name), () => new Date('2026-11-25T09:00:00.000Z'));
    const reloadedEntries = await reopened.entriesForDate('2026-11-25');
    const reloadedTotals = sumEntryNutrients(reloadedEntries);
    expect(reloadedTotals.totals.kcal).toBeCloseTo(297, 8);
    expect(reloadedTotals.totals.proteinG).toBeCloseTo(55.8, 8);

    const exported = await reopened.exportBundle();
    const restoreRepo = repository();
    await restoreRepo.importBundle(JSON.stringify(exported), 'replace-all');
    const restoredEntries = await restoreRepo.entriesForDate('2026-11-25');
    const restoredTotals = sumEntryNutrients(restoredEntries);
    expect(restoredTotals.totals.kcal).toBeCloseTo(reloadedTotals.totals.kcal, 8);
    expect(restoredTotals.totals.proteinG).toBeCloseTo(reloadedTotals.totals.proteinG, 8);
    reopened.db.close();
  });

  it('QA-05: completion is invalidated immediately by add/edit/delete and delete can be undone', async () => {
    const repo = repository();
    await onboarded(repo);
    const entry = await repo.addFoodEntry({ localDate: '2026-11-25', mealType: 'lunch', foodVersionId: cookedChicken100g.id, quantity: 180, unit: 'g' });
    const completed = await repo.markDayComplete('2026-11-25');
    expect(completed.completionState).toBe('complete');
    expect(completed.completionRevision).toBe(completed.foodRevision);

    await repo.updateFoodEntry(entry.id, { quantity: 200 });
    let day = await repo.diaryDay('2026-11-25');
    expect(day?.completionState).toBe('partial');
    expect(day?.completedAt).toBeNull();

    await repo.markDayComplete('2026-11-25');
    await repo.deleteFoodEntry(entry.id);
    day = await repo.diaryDay('2026-11-25');
    expect(day?.completionState).toBe('missing');
    await repo.undoDeleteFoodEntry(entry.id);
    const entries = await repo.entriesForDate('2026-11-25');
    expect(entries.filter((row) => row.deletedAt === null)).toHaveLength(1);
    day = await repo.diaryDay('2026-11-25');
    expect(day?.completionState).toBe('partial');
  });

  it('QA-03: manual unknown macros remain null and are not exported as fake zeroes', async () => {
    const repo = repository();
    await onboarded(repo);
    await repo.addManualEntry({
      localDate: '2026-11-25',
      mealType: 'dinner',
      label: 'ארוחה מוערכת',
      nutrients: { kcal: 500, proteinG: null, carbG: 40, fatG: 20, fiberG: null }
    });
    const entries = await repo.entriesForDate('2026-11-25');
    const totals = sumEntryNutrients(entries);
    expect(totals.totals.proteinG).toBe(0);
    expect(totals.unknownCounts.proteinG).toBe(1);
    const exported = await repo.exportBundle();
    expect(exported.foodEntries[0]?.nutrientSnapshot.proteinG).toBeNull();
  });

  it('QA-13: corrupt import fails before mutation and preserves existing data', async () => {
    const repo = repository();
    await onboarded(repo);
    await repo.addManualEntry({ localDate: '2026-11-25', mealType: 'other', label: 'existing', nutrients: { kcal: 100, proteinG: null, carbG: null, fatG: null, fiberG: null } });
    await expect(repo.importBundle('{bad json', 'replace-all')).rejects.toThrow('invalid JSON');
    expect((await repo.entriesForDate('2026-11-25')).length).toBe(1);
  });

  it('QA-14: repeated legacy import is idempotent by stable IDs', async () => {
    const legacy = {
      version: 1,
      settings: { start: 96, goal: 80, calories: 2300, protein: 170, fat: 75, fiber: 35, steps: 8000, water: 2500, training: 4, since: '2026-11-01', calSince: '2026-11-01' },
      days: {
        '2026-11-20': {
          food: [{ id: 'chicken', name: 'חזה עוף מבושל', k: 165, p: 31, c: 0, f: 3.6, fi: 0, q: 180, meal: 'צהריים' }],
          weight: 92,
          water: 1800,
          sleep: 7.5,
          complete: true
        }
      },
      custom: [],
      theme: 'dark'
    };
    const migration = buildLegacyMigration(legacy);
    expect(migration.report.entries).toBe(1);
    const repo = repository();
    const text = JSON.stringify(legacy);
    await repo.importLegacy(text, 'merge-skip-duplicates');
    const firstCounts = await repo.tableCounts();
    await repo.importLegacy(text, 'merge-skip-duplicates');
    const secondCounts = await repo.tableCounts();
    expect(secondCounts).toEqual(firstCounts);
    const entries = await repo.entriesForDate('2026-11-20');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.nutrientSnapshot.kcal).toBeCloseTo(297, 8);
  });

  it('empty day cannot be marked complete', async () => {
    const repo = repository();
    await onboarded(repo);
    await expect(repo.markDayComplete('2026-11-25')).rejects.toMatchObject({ code: 'empty-day' });
  });
});

describe('RC4 corrective integrity regressions', () => {
  it('F02: ordinary historical plan revisions are rejected; explicit correction workflow is audited', async () => {
    const repo = repository();
    await onboarded(repo);
    const base = { effectiveFrom: '2026-11-20', kcal: 2200, proteinG: 150, fatG: 70, fiberG: 30, steps: 8000, waterMl: 2500, sleepMinutesMin: 420, sleepMinutesMax: 540, strengthSessionsPerWeek: 4, reason: 'ordinary edit', policyVersion: 'form-plan-v1' };
    await expect(repo.createPlanRevision(base)).rejects.toMatchObject({ code: 'historical-plan-revision' });
    await expect(repo.createPlanRevision(base, { allowHistoricalCorrection: true })).rejects.toMatchObject({ code: 'historical-correction-reason-required' });
    const corrected = await repo.createPlanRevision({ ...base, reason: 'historical-correction: documented test correction' }, { allowHistoricalCorrection: true });
    expect(corrected.effectiveFrom).toBe('2026-11-20');
    await expect(repo.createPlanRevision({ ...base, effectiveFrom: corrected.effectiveFrom, reason: 'historical-correction: duplicate check' }, { allowHistoricalCorrection: true })).rejects.toMatchObject({ code: 'duplicate-plan-date' });
  });

  it('F03: invalid negative, fractional, out-of-range and malformed writes are rejected before persistence', async () => {
    const repo = repository();
    await onboarded(repo);
    const measurement = { type: 'weight' as const, value: -1, unit: 'kg' as const, measuredAt: '2026-11-25T08:00:00.000Z', localDate: '2026-11-25', source: 'manual' as const, externalSampleId: null };
    await expect(repo.saveMeasurement(measurement)).rejects.toMatchObject({ code: 'invalid-measurement' });
    await expect(repo.saveCheckin({ localDate: '2026-11-25', steps: 100.5, waterMl: null, sleepMinutes: null, trainingStatus: null, hunger1to5: null, energy1to5: null, notes: null })).rejects.toMatchObject({ code: 'invalid-checkin' });
    await expect(repo.addManualEntry({ localDate: '2026-11-25', mealType: 'other', label: 'bad', nutrients: { kcal: -1, proteinG: null, carbG: null, fatG: null, fiberG: null } })).rejects.toMatchObject({ code: 'invalid-entry' });
    expect((await repo.listMeasurements()).length).toBe(0);
    expect((await repo.listCheckins()).length).toBe(0);
    expect((await repo.listFoodEntries()).length).toBe(0);
  });

  it('F04: check-in, measurements and outbox commit atomically under failure injection', async () => {
    const repo = repository();
    await onboarded(repo);
    const originalAdd = repo.db.outbox.add.bind(repo.db.outbox);
    repo.db.outbox.add = (async () => Promise.reject(new Error('injected interruption'))) as unknown as typeof repo.db.outbox.add;
    await expect(repo.saveDailyCheckinBundle(
      { localDate: '2026-11-25', steps: 8000, waterMl: 2000, sleepMinutes: 420, trainingStatus: null, hunger1to5: 2, energy1to5: 4, notes: null },
      [{ type: 'weight', value: 90, unit: 'kg', measuredAt: '2026-11-25T08:00:00.000Z', localDate: '2026-11-25', source: 'manual', externalSampleId: null }]
    )).rejects.toThrow('injected interruption');
    repo.db.outbox.add = originalAdd;
    expect((await repo.listMeasurements()).length).toBe(0);
    expect((await repo.listCheckins()).length).toBe(0);
    expect(await repo.db.outbox.count()).toBe(3); // onboarding operations only
  });

  it('F07/F08: configured timezone reaches diary rows and replace-import retains recoverable backup metadata', async () => {
    const repo = repository();
    await onboarded(repo);
    repo.setTimeZone('America/New_York');
    await repo.addManualEntry({ localDate: '2026-11-25', mealType: 'other', label: 'zone test', nutrients: { kcal: 100, proteinG: null, carbG: null, fatG: null, fiberG: null } });
    expect((await repo.diaryDay('2026-11-25'))?.zone).toBe('America/New_York');
    const exported = await repo.exportBundle();
    const changed = { ...exported, foodEntries: [], exportedAt: '2026-11-25T09:00:00.000Z' };
    await repo.importBundle(JSON.stringify(changed), 'replace-all');
    const backup = await repo.getLastPreImportBackup();
    expect(backup?.foodEntries.length).toBe(1);
    expect((await repo.listFoodEntries()).length).toBe(0);
  });
});

describe('transactional synchronization pull application',()=>{
 const account='11111111-1111-4111-8111-111111111111';
 const measurement={id:'22222222-2222-4222-8222-222222222222',type:'weight',value:90,unit:'kg',measuredAt:'2026-11-25T08:00:00.000Z',localDate:'2026-11-25',source:'manual',externalSampleId:null,preferred:true,createdAt:'2026-11-25T08:00:00.000Z',updatedAt:'2026-11-25T08:00:00.000Z',deletedAt:null,version:1};
 it('applies ordered rows atomically and checkpoints only after commit',async()=>{
  const repo=repository();
  const result=await repo.applyPulledEntities([{entity_type:'measurement',entity_id:measurement.id,version:1,schema_version:1,payload:measurement,deleted_at:null,change_sequence:7}],account);
  expect(result).toMatchObject({applied:1,conflicts:0,cursor:'7'});
  expect((await repo.listMeasurements()).some((row)=>row.id===measurement.id)).toBe(true);
  await expect(repo.applyPulledEntities([{entity_type:'measurement',entity_id:measurement.id,version:2,schema_version:1,payload:{bad:true},deleted_at:null,change_sequence:8}],account)).rejects.toThrow();
  expect((await repo.listMeasurements()).find((row)=>row.id===measurement.id)?.value).toBe(90);
 });
 it('preserves pending local conflicts instead of overwriting them',async()=>{
  const repo=repository();await onboarded(repo);
  const entry=await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:100,unit:'g'});
  const remote={...entry,quantity:180,version:5};
  const result=await repo.applyPulledEntities([{entity_type:'foodEntry',entity_id:entry.id,version:5,schema_version:1,payload:remote,deleted_at:null,change_sequence:9}],account);
  expect(result.conflicts).toBe(1);
  expect((await repo.entriesForDate('2026-11-25')).find((row)=>row.id===entry.id)?.quantity).toBe(100);
 });
 it('applies tombstones and refuses account mixing without an explicit reset',async()=>{
  const repo=repository();
  await repo.applyPulledEntities([{entity_type:'measurement',entity_id:measurement.id,version:1,schema_version:1,payload:measurement,deleted_at:null,change_sequence:1}],account);
  await repo.applyPulledEntities([{entity_type:'measurement',entity_id:measurement.id,version:2,schema_version:1,payload:null,deleted_at:'2026-11-26T00:00:00.000Z',change_sequence:2}],account);
  expect((await repo.listMeasurements()).some((row)=>row.id===measurement.id)).toBe(false);
  await expect(repo.applyPulledEntities([], '33333333-3333-4333-8333-333333333333')).rejects.toThrow('different account');
 });
});


  it('fresh device pull version five causes subsequent local edit to use base version five',async()=>{
    const repo=repository();await onboarded(repo);const entry=await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:100,unit:'g'});
    for(const op of await repo.listPendingSyncOperations())await repo.db.outbox.delete(op.mutationId);
    const account='11111111-1111-4111-8111-111111111111';
    await repo.applyPulledEntities([{entity_type:'foodEntry',entity_id:entry.id,version:5,schema_version:1,payload:{...entry,quantity:150},deleted_at:null,change_sequence:9}],account);
    await repo.updateFoodEntry(entry.id,{quantity:180});
    const pending=(await repo.listPendingSyncOperations()).filter((row)=>row.entityId===entry.id).at(-1);
    expect(pending?.baseVersion).toBe(5);
  });


  it('acknowledgement ledger does not poison same-version pulled content comparison',async()=>{
    const repo=repository();await onboarded(repo);const entry=await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:100,unit:'g'});
    const account='11111111-1111-4111-8111-111111111111';const binding=await repo.ensureSyncAccountBinding(account);
    const op=(await repo.listPendingSyncOperations()).find((row)=>row.entityId===entry.id)!;
    await repo.markSyncOperationSent(op.mutationId,binding,{action:'applied',remoteVersion:6});
    const pulled={entity_type:'foodEntry' as const,entity_id:entry.id,version:6,schema_version:1,payload:entry,deleted_at:null,change_sequence:10};
    const result=await repo.applyPulledEntities([pulled],account,binding);
    expect(result.applied).toBe(1);
    const again=await repo.applyPulledEntities([{...pulled,change_sequence:11}],account,binding);
    expect(again.applied).toBe(0);
  });

describe('atomic conversational meal persistence',()=>{
 it('persists multiple reviewed catalog items atomically with outbox records',async()=>{
  const repo=repository();await onboarded(repo);
  const entries=await repo.addFoodEntriesAtomic([
   {localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:180,unit:'g'},
   {localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:100,unit:'g'}
  ]);
  expect(entries).toHaveLength(2);
  expect((await repo.entriesForDate('2026-11-25')).filter((row)=>row.deletedAt===null)).toHaveLength(2);
  expect((await repo.listPendingSyncOperations()).filter((row)=>entries.some((entry)=>entry.id===row.entityId))).toHaveLength(2);
 });
 it('does not partially persist a batch containing an invalid food reference',async()=>{
  const repo=repository();await onboarded(repo);
  await expect(repo.addFoodEntriesAtomic([
   {localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:180,unit:'g'},
   {localDate:'2026-11-25',mealType:'lunch',foodVersionId:'99999999-9999-4999-8999-999999999999',quantity:100,unit:'g'}
  ])).rejects.toThrow();
  expect((await repo.entriesForDate('2026-11-25')).filter((row)=>row.deletedAt===null)).toHaveLength(0);
 });
});

describe('large synchronization pagination application',()=>{
 it('applies more than 500 ordered records transactionally without losing rows and checkpoints max sequence',async()=>{
  const repo=repository();const account='11111111-1111-4111-8111-111111111111';
  const rows=[];
  for(let index=0;index<600;index+=1){
   const measurement={id:crypto.randomUUID(),type:'weight',value:80+(index%20)/10,unit:'kg',measuredAt:'2026-11-25T08:00:00.000Z',localDate:'2026-11-25',source:'manual',externalSampleId:null,preferred:false,createdAt:'2026-11-25T08:00:00.000Z',updatedAt:'2026-11-25T08:00:00.000Z',deletedAt:null,version:1};
   rows.push({entity_type:'measurement',entity_id:measurement.id,version:1,schema_version:1,payload:measurement,deleted_at:null,change_sequence:index+1});
  }
  for(const page of [rows.slice(0,500),rows.slice(500)]){
   const result=await repo.applyPulledEntities(page,account);
   expect(result.applied).toBe(page.length);
  }
  expect(await repo.getSyncCursor(account)).toBe('600');
  expect((await repo.listMeasurements()).length).toBe(600);
 });
});

describe('synchronization conflict resolution workflows',()=>{
 const measurement={id:'22222222-2222-4222-8222-222222222222',type:'weight',value:90,unit:'kg',measuredAt:'2026-11-25T08:00:00.000Z',localDate:'2026-11-25',source:'manual',externalSampleId:null,preferred:true,createdAt:'2026-11-25T08:00:00.000Z',updatedAt:'2026-11-25T08:00:00.000Z',deletedAt:null,version:1};
 const account='11111111-1111-4111-8111-111111111111';
 async function makeConflict(repo:FormRepository){
  await onboarded(repo);
  const entry=await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:100,unit:'g'});
  const remote={...entry,quantity:180,version:5};
  await repo.applyPulledEntities([{entity_type:'foodEntry',entity_id:entry.id,version:5,schema_version:1,payload:remote,deleted_at:null,change_sequence:9}],account);
  return {entry,key:`foodEntry:${entry.id}`,remote};
 }
 it('local resolution rebases the latest pending mutation onto the exact remote version',async()=>{
  const repo=repository();const {entry,key}=await makeConflict(repo);
  await repo.resolveSyncConflict(key,'local',account);
  const pending=(await repo.listPendingSyncOperations()).filter((row)=>row.entityId===entry.id).sort((a,b)=>b.localSequence-a.localSequence)[0];
  expect(pending?.baseVersion).toBe(5);
  expect((await repo.listSyncConflicts()).some((row)=>row.key===key)).toBe(false);
 });
 it('remote resolution discards the pending local mutation and applies the remote entity',async()=>{
  const repo=repository();const {entry,key}=await makeConflict(repo);
  await repo.resolveSyncConflict(key,'remote',account);
  expect((await repo.listPendingSyncOperations()).some((row)=>row.entityId===entry.id)).toBe(false);
  expect((await repo.entriesForDate('2026-11-25')).find((row)=>row.id===entry.id)?.quantity).toBe(180);
 });

 it('multiple remote conflict versions require exact non-superseded selection',async()=>{
   const repo=repository();await onboarded(repo);const entry=await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:cookedChicken100g.id,quantity:100,unit:'g'});
   const account='11111111-1111-4111-8111-111111111111';const key=`foodEntry:${entry.id}`;
   const make=(version:number,quantity:number,seq:number)=>({entity_type:'foodEntry' as const,entity_id:entry.id,version,schema_version:1,payload:{...entry,quantity},deleted_at:null,change_sequence:seq});
   await repo.applyPulledEntities([make(5,150,21)],account);
   await repo.applyPulledEntities([make(6,180,22)],account);
   await expect(repo.resolveSyncConflict(key,'remote',account)).rejects.toThrow('exact conflict selection');
   await expect(repo.resolveSyncConflict(key,'remote',account,5)).rejects.toThrow('newer remote conflict');
   await repo.resolveSyncConflict(key,'remote',account,6);
   expect((await repo.entriesForDate('2026-11-25')).find((row)=>row.id===entry.id)?.quantity).toBe(180);
 });
 it('remote resolution is atomic when the remote payload fails validation',async()=>{
  const repo=repository();const {entry,key}=await makeConflict(repo);
  const rows=((await repo.db.meta.get('nivne-sync-local-conflicts-v1'))?.value??[]) as Array<Record<string,unknown>>;
  await repo.db.meta.put({key:'nivne-sync-local-conflicts-v1',value:rows.map((row)=>row.key===key?{...row,remotePayload:{bad:true}}:row)});
  await expect(repo.resolveSyncConflict(key,'remote',account)).rejects.toThrow();
  expect((await repo.listPendingSyncOperations()).some((row)=>row.entityId===entry.id)).toBe(true);
  expect((await repo.listSyncConflicts()).some((row)=>row.key===key)).toBe(true);
  expect((await repo.entriesForDate('2026-11-25')).find((row)=>row.id===entry.id)?.quantity).toBe(100);
 });
 it('conflict resolution does not advance or regress the pull watermark',async()=>{
  const repo=repository();const {key}=await makeConflict(repo);
  expect(await repo.getSyncCursor(account)).toBe('9');
  await repo.resolveSyncConflict(key,'remote',account);
  expect(await repo.getSyncCursor(account)).toBe('9');
 });
 it('pull cursor remains monotonic when an older page arrives after a newer page',async()=>{
  const repo=repository();
  const base={entity_type:'measurement',version:1,schema_version:1,payload:measurement,deleted_at:null};
  await repo.applyPulledEntities([{...base,entity_id:measurement.id,change_sequence:20}],account);
  const older={...measurement,id:'44444444-4444-4444-8444-444444444444'};
  const result=await repo.applyPulledEntities([{...base,entity_id:older.id,payload:older,change_sequence:8}],account);
  expect(result.cursor).toBe('20');
  expect(await repo.getSyncCursor(account)).toBe('20');
 });
 it('rejects envelope payload id mismatch and malformed diary rows atomically',async()=>{
  const repo=repository();
  await expect(repo.applyPulledEntities([{entity_type:'measurement',entity_id:measurement.id,version:1,schema_version:1,payload:{...measurement,id:'55555555-5555-4555-8555-555555555555'},deleted_at:null,change_sequence:1}],account)).rejects.toThrow();
  expect((await repo.listMeasurements())).toHaveLength(0);
  await expect(repo.applyPulledEntities([{entity_type:'diaryDay',entity_id:'66666666-6666-4666-8666-666666666666',version:1,schema_version:1,payload:{id:'66666666-6666-4666-8666-666666666666'},deleted_at:null,change_sequence:2}],account)).rejects.toThrow();
 });
 it('does not allow metadata-only account reset while local data exists',async()=>{
  const repo=repository();await onboarded(repo);
  await expect(repo.resetSyncAccountIsolation()).rejects.toThrow();
 });
});

describe('catalog package activation quarantine and rollback',()=>{
 it('activates valid rows atomically, quarantines duplicates and rolls back exact prior provider state',async()=>{
  const repo=repository();
  const base={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',externalId:'one'},aliases:['synthetic one']};
  const duplicate={...base,id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',source:{...base.source,id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'}};
  const result=await repo.activateCatalogPackage([JSON.stringify(base),JSON.stringify(duplicate),'{"bad":true}'].join('\n'),'pkg-test');
  expect(result).toMatchObject({activated:1,quarantined:2});
  expect((await repo.listFoods()).filter((row)=>row.source.provider==='synthetic')).toHaveLength(1);
  const extra={...base,id:'ffffffff-ffff-4fff-8fff-ffffffffffff',source:{...base.source,id:'99999999-9999-4999-8999-999999999999',externalId:'two'},name:'second'};
  await repo.activateCatalogPackage(JSON.stringify(extra),'pkg-test-2');
  expect((await repo.listFoods()).filter((row)=>row.source.provider==='synthetic')[0]?.name).toBe('second');
  const rollback=await repo.rollbackCatalogPackage('synthetic');
  expect(rollback.restored).toBe(1);
  expect((await repo.listFoods()).filter((row)=>row.source.provider==='synthetic')[0]?.name).toBe(base.name);
 });
 it('refuses absent or corrupt rollback snapshots without deleting current provider rows',async()=>{
  const repo=repository();
  const row={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',externalId:'one'},sourceVersion:'synthetic-v1'};
  await repo.activateCatalogPackage(JSON.stringify(row),'pkg-protect');
  const before=await repo.listFoods();
  await repo.db.meta.delete('catalog-rollback-synthetic-v1');
  await expect(repo.rollbackCatalogPackage('synthetic')).rejects.toThrow();
  expect((await repo.listFoods()).filter((item)=>item.source.provider==='synthetic')).toHaveLength(1);
  await repo.db.meta.put({key:'catalog-rollback-synthetic-v1',value:{packageId:'corrupt',createdAt:'x',rows:[{bad:true}]}});
  await expect(repo.rollbackCatalogPackage('synthetic')).rejects.toThrow();
  expect((await repo.listFoods()).filter((item)=>item.source.provider==='synthetic')).toHaveLength(1);
  expect(before.length).toBeGreaterThan(0);
 });
 it('quarantines duplicate ids with different content and rejects user-provider replacement',async()=>{
  const repo=repository();
  const one={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',externalId:'one'},name:'one'};
  const two={...one,foodId:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',source:{...one.source,id:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',externalId:'two'},name:'two'};
  const result=await repo.activateCatalogPackage([JSON.stringify(one),JSON.stringify(two)].join('\n'),'pkg-duplicate-id');
  expect(result).toMatchObject({activated:1,quarantined:1});
  const userRow={...one,id:'ffffffff-ffff-4fff-8fff-ffffffffffff',source:{...one.source,provider:'user-label'}};
  await expect(repo.activateCatalogPackage(JSON.stringify(userRow),'pkg-user-provider')).rejects.toThrow();
 });
 it('concurrent same-provider activations remain transactional and leave a valid rollback snapshot',async()=>{
  const repo=repository();
  const make=(suffix:string,idSuffix:string)=>({...cookedChicken100g,id:`aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa${idSuffix}`,foodId:`bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb${idSuffix}`,source:{...cookedChicken100g.source,id:`cccccccc-cccc-4ccc-8ccc-cccccccc${idSuffix}`,provider:'synthetic' as const,externalId:suffix},name:`concurrent ${suffix}`});
  const one=make('one','aa01'),two=make('two','bb02');
  const results=await Promise.allSettled([
   repo.activateCatalogPackage(JSON.stringify(one),'pkg-concurrent-one'),
   repo.activateCatalogPackage(JSON.stringify(two),'pkg-concurrent-two')
  ]);
  expect(results.some((result)=>result.status==='fulfilled')).toBe(true);
  const rows=(await repo.listFoods()).filter((row)=>row.source.provider==='synthetic');
  expect(rows.length).toBeGreaterThanOrEqual(1);
  const snapshot=(await repo.db.meta.get('catalog-rollback-synthetic-v1'))?.value as {rows?:unknown}|undefined;
  expect(Array.isArray(snapshot?.rows)).toBe(true);
 });
 it('preserves referenced immutable food versions during catalog replacement',async()=>{
  const repo=repository();await onboarded(repo);
  const original={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',externalId:'one'},name:'original synthetic'};
  await repo.activateCatalogPackage(JSON.stringify(original),'pkg-original');
  await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:original.id,quantity:100,unit:'g'});
  const replacement={...original,id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',foodId:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',source:{...original.source,id:'ffffffff-ffff-4fff-8fff-ffffffffffff',externalId:'two'},name:'replacement synthetic'};
  await repo.activateCatalogPackage(JSON.stringify(replacement),'pkg-replacement');
  const rows=(await repo.listFoods()).filter((row)=>row.source.provider==='synthetic');
  expect(rows.some((row)=>row.id===original.id)).toBe(false);
  expect(rows.some((row)=>row.id===replacement.id)).toBe(true);
  expect(await repo.db.foodVersions.get(original.id)).toBeTruthy();
 });
 it('rejects overwriting an immutable version when micronutrient provenance content changes',async()=>{
  const repo=repository();
  const original={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',externalId:'micro-one'},micronutrients:{'fdc-1003':{amount:20,unit:'g',dataPoints:1,derivation:'Analytical',measured:true,sourceId:1003,sourceNumber:'203',sourceName:'Protein'}}};
  await repo.activateCatalogPackage(JSON.stringify(original),'pkg-micro-original');
  const changed={...original,micronutrients:{'fdc-1003':{amount:21,unit:'g',dataPoints:1,derivation:'Analytical',measured:true,sourceId:1003,sourceNumber:'203',sourceName:'Protein'}}};
  await expect(repo.activateCatalogPackage(JSON.stringify(changed),'pkg-micro-changed')).rejects.toThrow('overwrite immutable food version content');
 });
 it('separate immutable versions keep one active searchable version and preserve referenced rows',async()=>{
  const repo=repository();await onboarded(repo);
  const original={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',externalId:'same-external'},sourceVersion:'v1',name:'version one',servingGrams:null};
  await repo.activateCatalogPackage(JSON.stringify(original),'pkg-v1');
  await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:original.id,quantity:100,unit:'g'});
  const updated={...original,id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',sourceVersion:'v2',name:'version two',servingGrams:50};
  await repo.activateCatalogPackage(JSON.stringify(updated),'pkg-v2');
  const visible=await repo.listFoods();
  expect(visible.some((row)=>row.id===updated.id)).toBe(true);
  expect(visible.some((row)=>row.id===original.id)).toBe(false);
  expect(await repo.db.foodVersions.get(original.id)).toBeTruthy();
  await repo.addFoodEntry({localDate:'2026-11-25',mealType:'dinner',foodVersionId:updated.id,quantity:50,unit:'g'});
  await repo.rollbackCatalogPackage('synthetic');
  expect((await repo.listFoods()).some((row)=>row.id===original.id)).toBe(true);
  expect(await repo.db.foodVersions.get(updated.id)).toBeTruthy();
 });
 it('preserves meal-template and recipe references as historical-only rows during catalog replacement',async()=>{
  const repo=repository();await onboarded(repo);
  const original={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',externalId:'same-external'},sourceVersion:'v1',name:'referenced original'};
  await repo.activateCatalogPackage(JSON.stringify(original),'pkg-reference-v1');
  const entry=await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:original.id,quantity:100,unit:'g'});
  await repo.saveTemplateFromEntries('reference meal',[entry.id]);
  const now=new Date().toISOString();
  await repo.db.recipes.add({id:'abababab-abab-4bab-8bab-abababababab',name:'reference recipe',ingredients:[{id:'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',foodVersionId:original.id,labelSnapshot:original.name,quantityG:100,nutrientSnapshotPer100g:original.nutrients,sortOrder:0}],yieldG:100,servingCount:null,createdAt:now,updatedAt:now,deletedAt:null,version:1});
  const updated={...original,id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',sourceVersion:'v2',name:'referenced updated'};
  await repo.activateCatalogPackage(JSON.stringify(updated),'pkg-reference-v2');
  const visible=await repo.listFoods();
  expect(visible.some((row)=>row.id===updated.id)).toBe(true);
  expect(visible.some((row)=>row.id===original.id)).toBe(false);
  expect(await repo.db.foodVersions.get(original.id)).toBeTruthy();
 });
 it('verified reactivation of the same package is idempotent and does not rewrite rows or rollback snapshots',async()=>{
  const repo=repository();
  const row={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',license:'synthetic-fixture',externalId:'repeatable'},sourceVersion:'v1'};
  const jsonl=`${JSON.stringify(row)}\n`;
  const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(jsonl)))].map((byte)=>byte.toString(16).padStart(2,'0')).join('');
  const verification={normalizedSha256:hash,rowCount:1,provider:'synthetic',license:'synthetic-fixture',sourceVersions:['v1'],maxQuarantined:0};
  await repo.activateCatalogPackage(jsonl,'pkg-repeat',verification);
  const beforeRows=await repo.db.foodVersions.where('source.provider').equals('synthetic').toArray();
  const beforeSnapshot=(await repo.db.meta.get('catalog-rollback-synthetic-v1'))?.value;
  const repeated=await repo.activateCatalogPackage(jsonl,'pkg-repeat',verification);
  expect(repeated).toMatchObject({activated:1,quarantined:0});
  expect(await repo.db.foodVersions.where('source.provider').equals('synthetic').toArray()).toEqual(beforeRows);
  expect((await repo.db.meta.get('catalog-rollback-synthetic-v1'))?.value).toEqual(beforeSnapshot);
  expect((beforeSnapshot as {rows:unknown[]}).rows).toHaveLength(0);
 });
 it('trusted catalog verification enforces exact hash row count releases license and catastrophic-loss gates before activation',async()=>{
  const repo=repository();
  const row={...cookedChicken100g,id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',foodId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',source:{...cookedChicken100g.source,id:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',provider:'synthetic',license:'synthetic-fixture',externalId:'verified'},sourceVersion:'v1',nutrients:{...cookedChicken100g.nutrients,proteinG:null}};
  const jsonl=`${JSON.stringify(row)}\n`;
  const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(jsonl)))].map((byte)=>byte.toString(16).padStart(2,'0')).join('');
  const verification={normalizedSha256:hash,rowCount:1,provider:'synthetic',license:'synthetic-fixture',sourceVersions:['v1'],minMacroKnown:{kcal:1},maxQuarantined:0};
  await expect(repo.activateCatalogPackage(jsonl,'pkg-verified',verification)).resolves.toMatchObject({activated:1,quarantined:0});
  const second=repository();
  await expect(second.activateCatalogPackage(jsonl,'pkg-hash',{...verification,normalizedSha256:'0'.repeat(64)})).rejects.toThrow('content hash');
  await expect(second.activateCatalogPackage(jsonl,'pkg-rows',{...verification,rowCount:2})).rejects.toThrow('row count');
  await expect(second.activateCatalogPackage(jsonl,'pkg-license',{...verification,license:'CC0-1.0'})).rejects.toThrow('license');
  await expect(second.activateCatalogPackage(jsonl,'pkg-release',{...verification,sourceVersions:['v2']})).rejects.toThrow('source releases');
  await expect(second.activateCatalogPackage(jsonl,'pkg-macro',{...verification,minMacroKnown:{proteinG:1}})).rejects.toThrow('macro-availability');
 });

});

describe('A2 plan revision atomicity', () => {
  it('rejects stale proposals when the latest plan changed since review', async () => {
    const repo = repository();
    await onboarded(repo);
    const plans = await repo.listPlans();
    const latest = plans.at(-1);
    expect(latest).toBeTruthy();
    const revision = { effectiveFrom: '2026-12-05', kcal: 2300, proteinG: 150, fatG: 70, fiberG: 30, steps: 8000, waterMl: 2500, sleepMinutesMin: 420, sleepMinutesMax: 540, strengthSessionsPerWeek: 4, reason: 'test', policyVersion: 'test-v1' };
    // correct expected id succeeds
    const created = await repo.createPlanRevision({ ...revision, effectiveFrom: '2026-12-05' }, { expectedLatestPlanId: latest?.id ?? '' });
    expect(created.kcal).toBe(2300);
    // stale expected id rejected — nothing written
    await expect(repo.createPlanRevision({ ...revision, effectiveFrom: '2026-12-06' }, { expectedLatestPlanId: 'wrong-id' })).rejects.toThrow(/stale|target changed/);
    expect((await repo.listPlans()).filter((row) => row.effectiveFrom === '2026-12-06')).toHaveLength(0);
  });
  it('idempotent reconfirmation returns the existing plan without duplication', async () => {
    const repo = repository();
    await onboarded(repo);
    const revision = { effectiveFrom: '2026-12-07', kcal: 2400, proteinG: 150, fatG: 70, fiberG: 30, steps: 8000, waterMl: 2500, sleepMinutesMin: 420, sleepMinutesMax: 540, strengthSessionsPerWeek: 4, reason: 'adaptive-review idem-1 test', policyVersion: 'nutrition-review-v1' };
    const first = await repo.createPlanRevision(revision, { idempotencyKey: 'idem-1' });
    const again = await repo.createPlanRevision(revision, { idempotencyKey: 'idem-1' });
    expect(again.id).toBe(first.id);
    expect((await repo.listPlans()).filter((row) => row.effectiveFrom === '2026-12-07')).toHaveLength(1);
  });
});
