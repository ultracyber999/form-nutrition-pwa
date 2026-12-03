import 'fake-indexeddb/auto';
import {describe,expect,it} from 'vitest';
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import path from 'node:path';
import {foodVersionSchema} from '@form/contracts';
import {FoodSearchIndex} from './food-search';
import {FormDatabase} from './db';
import {FormRepository} from './repository';

const catalogPath=path.resolve(__dirname,'../../../docs/evidence/real-food-catalog/usda-foundation-2026-10-29/normalized.jsonl');
const rows=fs.readFileSync(catalogPath,'utf8').trim().split('\n').map(line=>JSON.parse(line) as unknown);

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
 it('never treats FDC IDs as GTIN barcodes',()=>{
  const index=new FoodSearchIndex(foods);
  expect(index.lookupBarcode('321358')).toBeNull();
  expect(index.search('321358')).toHaveLength(0);
  expect(index.barcodeCollisionCount()).toBe(0);
 });

 it('PF-01/02 token-aware semantic retrieval handles preparation, plain food and compositional queries',()=>{
  const index=new FoodSearchIndex(foods);
  const cookedRice=index.search('אורז מבושל',10);
  expect(cookedRice[0]?.name.toLowerCase()).toContain('rice');
  expect(cookedRice[0]?.name.toLowerCase()).not.toContain('chicken');
  expect(cookedRice[0]?.preparationState).not.toBe('raw');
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
   const started=performance.now();
   const activation=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01');
   const activationMs=performance.now()-started;
   expect(activation.activated).toBe(manifest.rowCount);
   expect(activation.quarantined).toBe(0);
   const foods=await repo.listFoods();
   const indexStarted=performance.now();const index=new FoodSearchIndex(foods);const indexMs=performance.now()-indexStarted;
   const searchStarted=performance.now();for(const query of ['חומוס','chicken breast','rice','שמן זית'])index.search(query,30);const searchMs=(performance.now()-searchStarted)/4;
   fs.writeFileSync(path.resolve(__dirname,'../../../docs/evidence/real-food-search-benchmark.json'),JSON.stringify({generatedAt:new Date().toISOString(),method:'fake-indexeddb repository activation plus FoodSearchIndex over compressed bundled USDA core artifact; not physical-device evidence',rows:foods.length,activationMs:Number(activationMs.toFixed(3)),indexConstructionMs:Number(indexMs.toFixed(3)),meanWarmSearchMs:Number(searchMs.toFixed(3)),queries:['חומוס','chicken breast','rice','שמן זית']},null,2));
  }finally{await repo.db.delete();}
 },20000);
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
