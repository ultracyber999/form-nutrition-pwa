import 'fake-indexeddb/auto';
import {describe,expect,it} from 'vitest';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import path from 'node:path';
import {foodVersionSchema} from '@form/contracts';
import {FoodSearchIndex, type PreparationMethod} from './food-search';
import {FormDatabase} from './db';
import {FormRepository} from './repository';

const catalogPath=path.resolve(__dirname,'../../../docs/evidence/real-food-catalog/usda-foundation-2026-10-29/normalized.jsonl');
const rows=fs.readFileSync(catalogPath,'utf8').trim().split('\n').map(line=>JSON.parse(line) as unknown);


let cachedJsonl:string|null=null;
function jsonlStatic():string{
 if(cachedJsonl===null)cachedJsonl=gunzipSync(fs.readFileSync(path.resolve(__dirname,'../../../apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz'))).toString('utf8');
 return cachedJsonl;
}

describe('real USDA Foundation catalog release gate',()=>{
 const foods=rows.map((row,index)=>{
  const parsed=foodVersionSchema.safeParse(row);
  if(!parsed.success)throw new Error(`row ${index+1} failed runtime schema: ${parsed.error.issues[0]?.message}`);
  return parsed.data;
 });
 it('accepts every normalized row against the runtime schema without treating structural acceptance as nutritional completeness',()=>{
  expect(foods).toHaveLength(424);
  const usableAllMacros=foods.filter(food=>['kcal','proteinG','carbG','fatG','fiberG'].every(key=>typeof food.nutrients[key as keyof typeof food.nutrients]==='number')).length;
  expect(usableAllMacros).toBeLessThan(foods.length);
  expect(foods.filter(food=>(food.qualityIssues??[]).some(issue=>issue.startsWith('negative_source_')))).toHaveLength(10);
 });
 it('preserves the independently reviewed hummus macro regression case per 100g',()=>{
  const hummus=foods.find(food=>food.source.externalId==='321358');
  expect(hummus?.nutrients).toMatchObject({kcal:229,proteinG:7.35,carbG:14.9,fatG:17.1,fiberG:5.4});
  expect(hummus?.energySelection?.selectedFdcId).toBe(1008);
  expect(hummus?.micronutrients?.['fdc-1003']?.sourceNumber).toBe('203');
 });
 it('compact runtime rows expose explicit projection identity linked to the full immutable version',()=>{
  const compressed=fs.readFileSync(path.resolve(__dirname,'../../../apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz'));
  const compact=gunzipSync(compressed).toString('utf8').trim().split('\n').map(line=>JSON.parse(line) as (typeof foods)[number]);
  const first=compact.find(food=>food.source.externalId==='321358'&&food.sourceVersion==='2026-10-29');
  expect(first?.projection?.kind).toBe('compact-runtime');
  expect(first?.projection?.fullVersionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(first?.id).not.toBe(first?.projection?.fullVersionId);
  expect(first?.foodId).toBe(foods.find(food=>food.source.externalId==='321358')?.foodId);
 });
 it('never treats FDC IDs as GTIN barcodes',()=>{
  const index=new FoodSearchIndex(foods);
  expect(index.lookupBarcode('321358')).toBeNull();
  expect(index.search('321358')).toHaveLength(0);
  expect(index.barcodeCollisionCount()).toBe(0);
 });

 it('PF-01/02 token-aware semantic retrieval handles preparation, plain food and compositional queries',()=>{
  const index=new FoodSearchIndex(foods);
  expect(index.discover('אורז מבושל')).toMatchObject({status:'no-match',matches:[]});
  const chicken=index.search('chicken breast cooked',10);
  expect(chicken.length).toBeGreaterThan(0);
  expect(chicken[0]?.name.toLowerCase()).toContain('chicken');
  expect(chicken[0]?.name.toLowerCase()).toContain('breast');
  expect(chicken[0]?.name.toLowerCase()).not.toMatch(/breaded|nuggets|tenders/);
  const olive=index.search('שמן זית',10);
  expect(olive[0]?.name.toLowerCase()).toMatch(/^oil, olive/);
  const rice=index.search('אורז',10);
  expect(rice[0]?.name.toLowerCase()).not.toContain('cream of rice');
 });

 it('answers reviewed Hebrew golden queries against actual catalog rows',()=>{
  const index=new FoodSearchIndex(foods);
  const cases:Array<[string,string]>=[
   ['חומוס','Hummus, commercial'],['חזה עוף','Chicken, broiler or fryers, breast'],['בננה','Bananas'],['שמן זית','olive'],['ביצה','egg whole'],['חלב','Milk'],['ברוקולי','Broccoli'],['בצל','Onions'],['פרמזן','parmesan'],['טונה','tuna'],['קוטג','cottage'],['אפרסק','Peaches'],['תאנים','Figs'],['שום','Garlic'],['קמח מלא','whole wheat']
  ];
  let top5=0;
  for(const [query,expected] of cases){
   const result=index.search(query,5);
   if(result.some(food=>food.name.toLowerCase().includes(expected.toLowerCase())))top5+=1;
   else throw new Error(`golden query ${query} missed ${expected}; got ${result.map(food=>food.name).join('|')}`);
  }
  expect(top5/cases.length).toBe(1);
  expect(index.search('חומוס',10)[0]?.name).toBe('Hummus, commercial');
 });
 it(' activates the compressed bundled USDA core catalog artifact with real row counts',async()=>{
  const repo=new FormRepository(new FormDatabase('real-usda-combined-catalog-a'),()=>new Date('2026-01-02T10:00:00Z'));
  try{
   const compressed=fs.readFileSync(path.resolve(__dirname,'../../../apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz'));
   const jsonl=gunzipSync(compressed).toString('utf8');
   const lines=jsonl.trim().split('\n').length;
   const manifest=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../apps/web/public/catalog/usda-fdc-core-2026-01-manifest.json'),'utf8')) as {rowCount:number};
   expect(lines).toBe(manifest.rowCount);
   const activation=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01');
   expect(activation.activated).toBe(13_649);
   expect(activation.quarantined).toBe(0);
   expect(await repo.listFoods()).toHaveLength(13_649);

   const cases: Array<{ queries: string[]; accepts: RegExp; forbids: RegExp; preparation?: PreparationMethod; ambiguous?: boolean }> = [
    {queries: ['אורז מבושל', 'cooked rice'], accepts: /^rice,/, forbids: /cream|cereal|vermicelli|fried|dry|milk|butter|honey/, preparation: 'cooked'},
    {queries: ['חזה עוף נא', 'raw chicken breast'], accepts: /^chicken,.*breast/, forbids: /breaded|tenders|nuggets|flour|batter|coated/, preparation: 'raw'},
    {queries: ['חזה עוף מטוגן', 'fried chicken breast'], accepts: /^chicken,.*breast.*fried/, forbids: /breaded|tenders|nuggets|flour|batter|coated/, preparation: 'fried'},
    {queries: ['ביצה', 'egg'], accepts: /^eggs?,.*whole/, forbids: /white|yolk|noodles|powder/, ambiguous: true},
    {queries: ['חלב', 'milk'], accepts: /^milk,/, forbids: /human|goat|powder|condensed|evaporated|chocolate|malted/},
    {queries: ['לחם מלא', 'whole wheat bread', 'whole bread'], accepts: /^bread,.*whole/, forbids: /pita|sandwich|pudding|raisin/},
    {queries: ['תפוח אדמה', 'potato'], accepts: /^potato(?:es)?,/, forbids: /sweet|chips|hash|mashed|salad|patty/, ambiguous: true},
    {queries: ['180 גרם חזה עוף', '180g chicken breast'], accepts: /^chicken.*breast/, forbids: /breaded|tenders|nuggets|flour|batter|coated/, ambiguous: true},
    {queries: ['עוף לא מבושל', 'uncooked chicken'], accepts: /^chicken/, forbids: /breaded|tenders|nuggets|flour|batter|coated/, ambiguous: true, preparation: 'raw'},
   ];
   for (const {queries, accepts, forbids, preparation, ambiguous} of cases) {
    for (const query of queries) {
     const result = await repo.discoverFoods(query, 5);
     expect(result.status, query).toBe(ambiguous ? 'ambiguous' : 'resolved');
     expect(result.candidateCount, query).toBeLessThan(200);
     expect(result.matches.length, query).toBeGreaterThan(0);
     for (const match of result.matches) {
      expect(match.food.name.toLowerCase(), query).toMatch(accepts);
      expect(match.food.name.toLowerCase(), query).not.toMatch(forbids);
      if (preparation) expect(match.preparation, query).toContain(preparation);
     }
    }
   }
   expect((await repo.searchFoods('שמן זית'))[0]?.name.toLowerCase()).toMatch(/^(oil, olive|olive oil)/);
   expect((await repo.searchFoods('חומוס'))[0]?.name).toBe('Hummus, commercial');
  }finally{await repo.db.delete();}
 },20000);

 it('exports a portable owner backup without unreferenced official catalog rows and restores exact references',async()=>{
  const repo=new FormRepository(new FormDatabase('portable-backup-source'),()=>new Date('2026-01-02T10:00:00Z'));
  const restore=new FormRepository(new FormDatabase('portable-backup-restore'),()=>new Date('2026-01-02T10:00:00Z'));
  try{
   const compressed=fs.readFileSync(path.resolve(__dirname,'../../../apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz'));
   const jsonl=gunzipSync(compressed).toString('utf8');
   await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01');
   const hummus=(await repo.searchFoods('חומוס'))[0];
   expect(hummus?.name).toBe('Hummus, commercial');
   const entry=await repo.addFoodEntry({localDate:'2026-01-02',mealType:'lunch',foodVersionId:hummus!.id,quantity:100,unit:'g'});
   await repo.saveTemplateFromEntries('hummus lunch',[entry.id]);
   await repo.saveMeasurement({type:'weight',value:80,unit:'kg',measuredAt:'2026-01-02T08:00:00+02:00',localDate:'2026-01-02',source:'manual',externalSampleId:null});
   await repo.saveCheckin({localDate:'2026-01-02',steps:8000,waterMl:2000,sleepMinutes:430,trainingStatus:'rest',hunger1to5:2,energy1to5:4,notes:null});
   const exported=await repo.exportBundle();
   expect(exported.schemaVersion).toBe(2);
   expect(exported.catalogPackages?.[0]).toMatchObject({provider:'usda-fdc',packageId:'usda-fdc-core-2026-01',restoration:'reinstall-verified-package'});
   expect(exported.foodVersions.filter(food=>food.source.provider==='usda-fdc')).toHaveLength(1);
   expect(exported.foodVersions.some(food=>food.id===hummus!.id&&food.micronutrients)).toBe(true);
   const serialized=JSON.stringify(exported);
   expect(new TextEncoder().encode(serialized).byteLength).toBeLessThan(20*1024*1024);
   await restore.importBundle(serialized,'replace-all');
   const restoredEntries=await restore.entriesForDate('2026-01-02');
   expect(restoredEntries).toHaveLength(1);
   expect(restoredEntries[0]?.nutrientSnapshot).toEqual(entry.nutrientSnapshot);
   expect(restoredEntries[0]?.micronutrientSnapshot).toEqual(entry.micronutrientSnapshot);
   expect((await restore.listTemplates())[0]?.name).toBe('hummus lunch');
   expect((await restore.listMeasurements())[0]?.value).toBe(80);
   expect(await restore.getFoodVersion(hummus!.id)).toMatchObject({id:hummus!.id,name:hummus!.name});
   // Duplicate replace restores are idempotent and corrupted input does not replace valid owner state.
   await restore.importBundle(serialized,'replace-all');
   expect(await restore.entriesForDate('2026-01-02')).toHaveLength(1);
   await expect(restore.importBundle('{bad json','replace-all')).rejects.toThrow('invalid JSON');
   expect(await restore.entriesForDate('2026-01-02')).toHaveLength(1);
  }finally{await repo.db.delete();await restore.db.delete();}
 },30000);

 it('RC4-R01 replace-all restore degrades incomplete catalog metadata and reinstall recovers exact state',async()=>{
  const repo=new FormRepository(new FormDatabase('rc4-r01-restore-consistency'),()=>new Date('2026-01-02T10:00:00Z'));
  try{
   const compressed=fs.readFileSync(path.resolve(__dirname,'../../../apps/web/public/catalog/usda-fdc-core-2026-01.jsonl.gz'));
   const jsonl=gunzipSync(compressed).toString('utf8');
   const verification={rowCount:13649,provider:'usda-fdc',license:'CC0-1.0',sourceVersions:['2026-10-29','2018-04','2024-10-31']};
   await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',verification);
   const hummus=(await repo.searchFoods('חומוס'))[0];
   const entry=await repo.addFoodEntry({localDate:'2026-01-02',mealType:'lunch',foodVersionId:hummus!.id,quantity:100,unit:'g'});
   expect((await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count())).toBe(13649);
   const exported=await repo.exportBundle();
   // Reproduce: replace-all restore into the SAME populated database. Unreferenced rows
   // are cleared; metadata must not keep claiming complete activation.
   await repo.importBundle(JSON.stringify(exported),'replace-all');
   const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value as Record<string,unknown>;
   expect(active.status).toBe('degraded');
   expect(active.missingRows).toBe(13648);
   expect(await repo.verifiedActiveCatalogPackage('usda-fdc')).toBeNull();
   expect(await repo.db.meta.get('catalog-rollback-usda-fdc-v1')).toBeUndefined();
   const remaining=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
   expect(remaining).toBe(1);
   // Reinstall the official package: exact rows, references, snapshots and mapping restored.
   await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',verification);
   expect((await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count())).toBe(13649);
   const restoredActive=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value as Record<string,unknown>;
   expect(restoredActive.status).toBe('active');
   expect(typeof restoredActive.activeVersionFingerprint).toBe('string');
   const mapping=(await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value as Record<string,string>;
   expect(Object.keys(mapping)).toHaveLength(13649);
   expect(mapping[hummus!.foodId]).toBe(hummus!.id);
   const entries=await repo.entriesForDate('2026-01-02');
   expect(entries).toHaveLength(1);
   expect(entries[0]?.nutrientSnapshot).toEqual(entry.nutrientSnapshot);
   expect(await repo.verifiedActiveCatalogPackage('usda-fdc')).toMatchObject({status:'active',rowCount:13649});
  }finally{await repo.db.delete();}
 },40000);

 it('recipe engine numerical regression against real USDA rows with independent calculation',async()=>{
  const repo=new FormRepository(new FormDatabase('real-usda-recipe-regression'),()=>new Date('2026-01-02T10:00:00Z'));
  try{
   await repo.activateCatalogPackage(jsonlStatic(),'usda-fdc-core-2026-01');
   const foods=await repo.listFoods();
   const hummus=foods.find(row=>row.source.externalId==='321358'&&row.sourceVersion==='2026-10-29');
   const chicken=foods.find(row=>/chicken, broiler or fryers, breast/i.test(row.name)&&row.preparationState==='cooked');
   expect(hummus&&chicken).toBeTruthy();
   const hummusEntry=await repo.addFoodEntry({localDate:'2026-01-02',mealType:'lunch',foodVersionId:hummus!.id,quantity:200,unit:'g'});
   const chickenEntry=await repo.addFoodEntry({localDate:'2026-01-02',mealType:'lunch',foodVersionId:chicken!.id,quantity:150,unit:'g'});
   const recipe=await repo.saveRecipeFromEntries({
    name:'חומוס עם עוף',yieldG:320,servingCount:2,
    ingredients:[
     {entryId:hummusEntry.id,expectedVersion:1,quantityG:200,measurement:{kind:'edible'},preparationState:hummus!.preparationState},
     {entryId:chickenEntry.id,expectedVersion:1,quantityG:150,measurement:{kind:'edible'},preparationState:chicken!.preparationState}
    ]
   });
   // Independent calculation: totals are exact per-100g scaling of immutable source rows.
   const expectedKcal100=(hummus!.nutrients.kcal!*2+chicken!.nutrients.kcal!*1.5);
   const portion=await repo.addRecipePortionToDiary(recipe.id,'2026-01-02','dinner',{grams:80});
   const factor=80/320;
   expect(portion.nutrientSnapshot.kcal).toBeCloseTo(expectedKcal100*factor,6);
   expect(portion.nutrientSnapshot.proteinG).toBeCloseTo((hummus!.nutrients.proteinG!*2+chicken!.nutrients.proteinG!*1.5)*factor,6);
   expect(portion.nutrientSnapshot.fatG).toBeCloseTo((hummus!.nutrients.fatG!*2+chicken!.nutrients.fatG!*1.5)*factor,6);
   // Serving-based portion: 1 of 2 servings is exactly half the total.
   const servingPortion=await repo.addRecipePortionToDiary(recipe.id,'2026-01-02','dinner',{servings:1});
   expect(servingPortion.nutrientSnapshot.kcal).toBeCloseTo(expectedKcal100/2,6);
   // Editing the recipe creates a new immutable version; history never mutates.
   const v2=await repo.saveRecipeFromEntries({name:'חומוס עם עוף מעודכן',yieldG:320,servingCount:2,previousVersionId:recipe.id});
   expect(v2.revision?.number).toBe(2);
   expect((await repo.db.foodEntries.get(portion.id))?.nutrientSnapshot).toEqual(portion.nutrientSnapshot);
   expect((await repo.listRecipeVersions(recipe.id)).map(row=>row.id)).toEqual([v2.id,recipe.id]);
  }finally{await repo.db.delete();}
 },30000);

 it('imports, activates, searches and rolls back the real package in IndexedDB without losing references',async()=>{
  const repo=new FormRepository(new FormDatabase('real-usda-catalog-a'),()=>new Date('2026-01-02T10:00:00Z'));
  try{
   const jsonl=fs.readFileSync(catalogPath,'utf8');
   const activation=await repo.activateCatalogPackage(jsonl,'usda-foundation-2026-10-29');
   expect(activation).toMatchObject({activated:424,quarantined:0});
   const found=await repo.searchFoods('חומוס');
   expect(found[0]?.source.externalId).toBe('321358');
   const rollback=await repo.rollbackCatalogPackage('usda-fdc');
   expect(rollback.restored).toBe(0);
  }finally{await repo.db.delete();}
 });
});
