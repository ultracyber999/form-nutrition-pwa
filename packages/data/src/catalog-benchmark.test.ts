import 'fake-indexeddb/auto';
import { writeFileSync,mkdirSync,readFileSync,existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { describe,it,expect } from 'vitest';
import { FormRepository } from './repository';
import { cookedChicken100g } from '@form/test-data';

function uuid(index:number,salt=0){const hex=(index+salt).toString(16).padStart(12,'0');return `00000000-0000-4000-8000-${hex}`;}
function row(index:number){
 return {...cookedChicken100g,id:uuid(index),foodId:uuid(index,100000),name:`Synthetic Food ${index}`,brand:`Bench ${index%100}`,aliases:[`bench-${index}`,`מזון-${index}`],source:{...cookedChicken100g.source,id:uuid(index,200000),provider:'synthetic' as const,externalId:`bench-${index}`},createdAt:'2026-11-28T00:00:00.000Z',updatedAt:'2026-11-28T00:00:00.000Z'};
}
describe('synthetic catalog scale benchmark evidence',()=>{
 it.runIf(process.env.RUN_CATALOG_BENCHMARK==='1')('benchmarks indexed repository food search at 1k 10k and 100k synthetic rows',async()=>{
  const results=[];
  for(const size of [1000,10000,100000]){
   const repo=new FormRepository();
   const rows=Array.from({length:size},(_,index)=>row(index));
   const insertStart=performance.now();await repo.db.foodVersions.bulkAdd(rows);const insertMs=performance.now()-insertStart;
   const coldStart=performance.now();const cold=await repo.searchFoods(`bench-${size-1}`);const coldMs=performance.now()-coldStart;
   const warmStart=performance.now();const warm=await repo.searchFoods(`bench-${size-2}`);const warmMs=performance.now()-warmStart;
   expect(cold.length).toBeGreaterThan(0);expect(warm.length).toBeGreaterThan(0);
   results.push({rows:size,insertMs:Number(insertMs.toFixed(3)),coldQueryIncludingIndexBuildMs:Number(coldMs.toFixed(3)),warmIndexedQueryMs:Number(warmMs.toFixed(3))});
   await repo.db.delete();
  }
  mkdirSync('../../docs/evidence',{recursive:true});
  writeFileSync('../../docs/evidence/food-catalog-search-benchmark.json',JSON.stringify({generatedAt:new Date().toISOString(),method:'fake-indexeddb FormRepository.bulkAdd plus FormRepository.searchFoods in-process inverted-token index; no production or personal data',results},null,2));
  console.log(JSON.stringify(results));
 },120000);
 it.runIf(process.env.RUN_CATALOG_BENCHMARK==='1')('validates atomic activation at the 100k synthetic IndexedDB scale limit',async()=>{
  const path='../../.tmp/catalog-benchmark/catalog-100000-normalized.jsonl';
  if(!existsSync(path))throw new Error('100k normalized synthetic catalog missing; run ETL benchmark generation first');
  const jsonl=readFileSync(path,'utf8');
  const repo=new FormRepository();
  const start=performance.now();
  const result=await repo.activateCatalogPackage(jsonl,'bench-100k-activation');
  const activationMs=performance.now()-start;
  expect(result.activated).toBe(100000);
  expect(await repo.db.foodVersions.count()).toBe(100000);
  writeFileSync('../../docs/evidence/food-catalog-activation-benchmark.json',JSON.stringify({generatedAt:new Date().toISOString(),method:'fake-indexeddb FormRepository.activateCatalogPackage with schema validation, rollback snapshot and atomic transaction; no production or personal data',rows:result.activated,activationMs:Number(activationMs.toFixed(3))},null,2));
  await repo.db.delete();
 },120000);
});
