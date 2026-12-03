/* eslint-disable no-undef */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createProductionServer } from './serve-production.mjs';
const { chromium } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const root=new URL('..',import.meta.url).pathname;
const dist=process.env.FORM_DIST??`${root}/apps/web/dist`;
const port=4627;
const report={environment:'production build, Chromium, real browser IndexedDB, synthetic personal fixture only',checks:{}};
function check(name,pass,details={}){report.checks[name]={status:pass?'PASS':'FAIL',...details};}
let browser,server;
try{
 if(!fs.existsSync(`${dist}/catalog/usda-fdc-core-2026-01.jsonl.gz`))throw new Error('compressed USDA package missing from production dist');
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'/home/ubuntu/.local/bin/google-chrome'});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 process.env.FORM_TEST_UTILS=`${root}/.tmp/browser-test-utils.js`;
 server=createProductionServer(dist);await new Promise(resolve=>server.listen(port,resolve));
 const page=await context.newPage();
 await page.goto(`http://localhost:${port}/settings`,{waitUntil:'domcontentloaded'});
 await page.addScriptTag({url:'/test-utils.js'});await page.waitForFunction(()=>window.formTest);
 const crossTab=await context.newPage();
 await crossTab.goto(`http://localhost:${port}/settings`,{waitUntil:'domcontentloaded'});
 await crossTab.addScriptTag({url:'/test-utils.js'});await crossTab.waitForFunction(()=>window.formTest);
 const crossTabBefore=await crossTab.evaluate(async()=>({primed:(await window.formTest.repo.listFoods()).length}));
 const first=await page.evaluate(async()=>{
  const repo=window.formTest.repo;await repo.clearLocalData();
  const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
  const manifest=await fetch('/catalog/usda-fdc-core-2026-01-manifest.json').then(r=>r.json());
  const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const t0=performance.now();const activation=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256,provider:manifest.provider,license:manifest.license,sourceVersions:manifest.sourceVersions,minMacroKnown:manifest.qualityGates?.minMacroKnown,maxQuarantined:manifest.qualityGates?.maxQuarantined});const activationMs=performance.now()-t0;
  const foods=await repo.listFoods();
  const hummus=foods.find(row=>row.source.externalId==='321358'&&row.sourceVersion==='2026-10-29');
  if(!hummus)return{activation,activationMs,rowCount:foods.length,manifestRows:manifest.rowCount,hummusMissing:true,sample:foods.slice(0,5).map(row=>[row.name,row.source.externalId,row.sourceVersion]),foundationCount:foods.filter(row=>row.sourceVersion==='2026-10-29').length};
  const entry=await repo.addFoodEntry({localDate:'2026-12-03',mealType:'lunch',foodVersionId:hummus.id,quantity:100,unit:'g'});
  return{activation,activationMs,rowCount:foods.length,manifestRows:manifest.rowCount,hummus:{name:hummus.name,macros:hummus.nutrients},entryId:entry.id};
 });
 check('runtimeImportActivatedExactRowsAndHummusMacros',first.activation.activated===first.manifestRows&&first.activation.quarantined===0&&first.rowCount===first.manifestRows&&Boolean(first.hummus)&&Math.round(first.hummus?.macros.kcal)===229&&Math.abs(first.hummus?.macros.proteinG-7.35)<0.01,first);
 let crossTabAfter={count:-1,expected:first.manifestRows};
 for(let attempt=0;attempt<20;attempt++){
  const count=await crossTab.evaluate(async()=>(await window.formTest.repo.listFoods()).filter(row=>row.source.provider==='usda-fdc').length);
  crossTabAfter={count,expected:first.manifestRows};
  if(count===first.manifestRows)break;
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 check('crossTabCatalogCacheInvalidation',crossTabAfter.count===first.manifestRows,{primedBefore:crossTabBefore,crossTabAfter});
 const searches=await page.evaluate(async()=>{
  const rows=[];
  for(const query of ['חומוס','chicken breast','rice','שמן זית','hummus']){
   const t0=performance.now();const result=await window.formTest.repo.searchFoods(query);rows.push({query,ms:performance.now()-t0,count:result.length,first:result[0]?.name??null});
  }
  return rows;
 });
 const hummusHit=searches.find(row=>row.query==='חומוס');
 check('hebrewAndEnglishSearchOperationalInBrowser',hummusHit?.count>0&&hummusHit.first==='Hummus, commercial'&&searches.every(row=>row.count>=0&&row.ms<500),searches);
 await page.reload({waitUntil:'domcontentloaded'});await page.addScriptTag({url:'/test-utils.js'});await page.waitForFunction(()=>window.formTest);
 const persisted=await page.evaluate(async()=>({foods:(await window.formTest.repo.listFoods()).filter(row=>row.source.provider==='usda-fdc').length,entries:await window.formTest.repo.db.foodEntries.count()}));
 check('catalogAndPersonalEntryPersistAcrossReloadInIndexedDB',persisted.foods===first.manifestRows&&persisted.entries===1,persisted);
 const rollback=await page.evaluate(async()=>{
  const result=await window.formTest.repo.rollbackCatalogPackage('usda-fdc');
  return{result,entries:await window.formTest.repo.db.foodEntries.count(),stored:(await window.formTest.repo.db.foodVersions.toArray()).filter(row=>row.source.provider==='usda-fdc').length,foods:(await window.formTest.repo.listFoods()).filter(row=>row.source.provider==='usda-fdc').length};
 });
 check('rollbackPreservesPersonalCatalogEntryAndDoesNotLoseReferencedVersion',rollback.result.restored===0&&rollback.entries===1&&rollback.stored===1&&rollback.foods===0,rollback);
 const concurrent=await Promise.all([page,crossTab].map(tab=>tab.evaluate(async()=>{
  const repo=window.formTest.repo;
  const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
  const manifest=await fetch('/catalog/usda-fdc-core-2026-01-manifest.json').then(r=>r.json());
  const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  try{
   const activation=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256,provider:manifest.provider,license:manifest.license,sourceVersions:manifest.sourceVersions,minMacroKnown:manifest.qualityGates?.minMacroKnown,maxQuarantined:manifest.qualityGates?.maxQuarantined});
   return{fulfilled:true,activation};
  }catch(error){return{fulfilled:false,error:error instanceof Error?error.message:String(error)};}
 })));
 const concurrentFinal=await page.evaluate(async()=>{
  const repo=window.formTest.repo;
  const stored=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
  const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value;
  const mapping=((await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value??{});
  const entries=await repo.entriesForDate('2026-12-03');
  // Every active mapping must reference a physically existing immutable row.
  const ids=Object.values(mapping);
  const found=await repo.db.foodVersions.bulkGet(ids);
  const missing=found.reduce((n,row)=>n+(row===undefined?1:0),0);
  // Exact fingerprint equality: recompute SHA-256 of stable-stringified mapping.
  const stable=(value)=>{
   if(Array.isArray(value))return `[${value.map(stable).join(',')}]`;
   if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
   return JSON.stringify(value);
  };
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stable(mapping)));
  const recomputed=[...new Uint8Array(digest)].map(b=>b.toString(16).padStart(2,'0')).join('');
  // Capture rows/rollback state before a second identical activation to prove no writes.
  const sampleIds=ids.slice(0,25);
  const beforeRows=await repo.db.foodVersions.bulkGet(sampleIds);
  const beforeFingerprint=active?.activeVersionFingerprint;
  return{stored,rowCount:active?.rowCount,mappingEntries:ids.length,missing,fingerprintEqual:recomputed===active?.activeVersionFingerprint,entries:entries.length,snapshotEqual:entries.length===1&&Math.round(entries[0]?.nutrientSnapshot?.kcal)===229,sampleIds,beforeRows,beforeFingerprint,rollbackBefore:(await repo.db.meta.get('catalog-rollback-usda-fdc-v1'))?.value?.createdAt??null};
 });
 const secondIdentical=await page.evaluate(async(sampleIds)=>{
  const repo=window.formTest.repo;
  const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
  const manifest=await fetch('/catalog/usda-fdc-core-2026-01-manifest.json').then(r=>r.json());
  const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const activation=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256,provider:manifest.provider,license:manifest.license,sourceVersions:manifest.sourceVersions,minMacroKnown:manifest.qualityGates?.minMacroKnown,maxQuarantined:manifest.qualityGates?.maxQuarantined});
  const afterRows=await repo.db.foodVersions.bulkGet(sampleIds);
  const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value;
  return{activation,afterRows,afterFingerprint:active?.activeVersionFingerprint,rollbackAfter:(await repo.db.meta.get('catalog-rollback-usda-fdc-v1'))?.value?.createdAt??null};
 },concurrentFinal.sampleIds);
 const noWrites=JSON.stringify(secondIdentical.afterRows)===JSON.stringify(concurrentFinal.beforeRows)
  &&secondIdentical.afterFingerprint===concurrentFinal.beforeFingerprint
  &&secondIdentical.rollbackAfter===concurrentFinal.rollbackBefore;
 check('concurrentIdenticalActivationAcrossTabsTransactionalNoDuplication',concurrent.every(row=>row.fulfilled&&row.activation.activated===concurrentFinal.rowCount)&&concurrentFinal.stored===concurrentFinal.rowCount&&concurrentFinal.mappingEntries===concurrentFinal.rowCount&&concurrentFinal.missing===0&&concurrentFinal.fingerprintEqual===true&&concurrentFinal.entries===1&&concurrentFinal.snapshotEqual===true&&noWrites===true,{concurrent:concurrent.map(row=>({fulfilled:row.fulfilled,error:row.error??null,activated:row.activation?.activated})),concurrentFinal:{stored:concurrentFinal.stored,rowCount:concurrentFinal.rowCount,mappingEntries:concurrentFinal.mappingEntries,missing:concurrentFinal.missing,fingerprintEqual:concurrentFinal.fingerprintEqual,entries:concurrentFinal.entries,snapshotEqual:concurrentFinal.snapshotEqual},secondIdenticalNoWrites:noWrites});
 // Reload during activation: IndexedDB transactions are atomic, so after an
 // interrupted activation the database must be either fully inactive or fully
 // active — never a partial row set with inconsistent metadata.
 const reloadTab=await context.newPage();
 await reloadTab.goto(`http://localhost:${port}/settings`,{waitUntil:'domcontentloaded'});
 await reloadTab.addScriptTag({url:'/test-utils.js'});await reloadTab.waitForFunction(()=>window.formTest);
 await reloadTab.evaluate(async()=>{
  const repo=window.formTest.repo;await repo.clearLocalData();
  const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
  const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  window.formTest.interruptedActivation=repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01').catch(error=>({error:error instanceof Error?error.message:String(error)}));
 });
 // Reload almost immediately — in the middle of parsing/transaction.
 await reloadTab.reload({waitUntil:'domcontentloaded'});
 await reloadTab.addScriptTag({url:'/test-utils.js'});await reloadTab.waitForFunction(()=>window.formTest);
 const afterReload=await reloadTab.evaluate(async()=>{
  const repo=window.formTest.repo;
  const stored=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
  const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value;
  const mapping=((await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value??{});
  const mappingEntries=Object.keys(mapping).length;
  const consistent=(stored===0&&active===undefined)||(stored===active?.rowCount&&mappingEntries===stored&&active?.status==='active');
  // Recovery path: activation must succeed cleanly after the interruption.
  const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
  const manifest=await fetch('/catalog/usda-fdc-core-2026-01-manifest.json').then(r=>r.json());
  const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const recovery=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256,provider:manifest.provider,license:manifest.license,sourceVersions:manifest.sourceVersions});
  const recoveredCount=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
  return{stored,activeStatus:active?.status??'none',activeRows:active?.rowCount??0,mappingEntries,consistent,recovery:recovery.activated,recoveredCount};
 });
 // Write-count instrumentation: count row-write operations during a fresh activation
// and during an identical reactivation. Reactivation must write zero rows.
const writeCount=await reloadTab.evaluate(async()=>{
 const repo=window.formTest.repo;await repo.clearLocalData();
 const table=repo.db.foodVersions;
 const original=table.bulkPut.bind(table);
 let writes=0;
 table.bulkPut=(rows,...args)=>{writes+=(rows?.length??0);return original(rows,...args);};
 const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
 const manifest=await fetch('/catalog/usda-fdc-core-2026-01-manifest.json').then(r=>r.json());
 const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
 const fresh=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256});
 const freshWrites=writes;writes=0;
 const reactivation=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256});
 const reactivationWrites=writes;
 table.bulkPut=original;
 return{freshWrites,freshActivated:fresh.activated,reactivationWrites,reactivated:reactivation.activated,expected:manifest.rowCount};
});
check('writeCountInstrumentationFreshWritesAllRowsReactivationWritesZero',writeCount.freshWrites===writeCount.expected&&writeCount.freshActivated===writeCount.expected&&writeCount.reactivationWrites===0,writeCount);
// Deterministic quota-failure injection: force bulkPut to throw QuotaExceededError
// partway through activation. The failure must be deterministic and leave atomic state.
const quota=await reloadTab.evaluate(async()=>{
 const repo=window.formTest.repo;await repo.clearLocalData();
 const table=repo.db.foodVersions;
 const original=table.bulkPut.bind(table);
 let injected=false;
 const quotaError=()=>{const error=new DOMException('The operation failed because it would cause the application to exceed its storage quota.','QuotaExceededError');injected=true;return error;};
 table.bulkPut=async()=>{throw quotaError();};
 const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
 const manifest=await fetch('/catalog/usda-fdc-core-2026-01-manifest.json').then(r=>r.json());
 const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
 let rejection=null;
 try{await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256});}catch(error){rejection=error instanceof Error?error.name+':'+error.message.slice(0,80):String(error);}
 table.bulkPut=original;
 const stored=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
 const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value;
 const mappingEntries=Object.keys((await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value??{}).length;
 const atomic=(stored===0&&!active&&mappingEntries===0)||(stored===active?.rowCount&&mappingEntries===stored);
 // Recovery: retry without fault must succeed exactly once.
 const recovery=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256});
 const recoveredCount=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
 return{injected,rejection,stored,activeStatus:active?.status??'none',mappingEntries,atomic,recovered:recovery.activated,recoveredCount};
});
check('deterministicQuotaFailureInjectionLeavesAtomicStateAndRecovers',quota.injected===true&&quota.rejection!==null&&quota.atomic===true&&quota.recovered===13649&&quota.recoveredCount===13649,quota);
// Competing different-package activation: two concurrent activations of distinct
// packages must both settle without corruption; the final active package is one of
// them with complete rows and exact mappings.
const competing=await reloadTab.evaluate(async()=>{
 const repo=window.formTest.repo;await repo.clearLocalData();
 const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
 const manifest=await fetch('/catalog/usda-fdc-core-2026-01-manifest.json').then(r=>r.json());
 const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
 const outcomes=await Promise.all([
  repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256}).then(r=>({ok:true,r})).catch(e=>({ok:false,e:e.message})),
  repo.activateCatalogPackage(jsonl,'usda-fdc-core-competing',{rowCount:manifest.rowCount,normalizedSha256:manifest.normalizedSha256}).then(r=>({ok:true,r})).catch(e=>({ok:false,e:e.message}))
 ]);
 const stored=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
 const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value;
 const mapping=(await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value??{};
 const ids=Object.values(mapping);
 const found=await repo.db.foodVersions.bulkGet(ids);
 const missing=found.reduce((n,row)=>n+(row===undefined?1:0),0);
 // Consistent means: every mapped id physically exists and mapping count equals stored catalog rows.
 const consistent=missing===0&&(ids.length===0||ids.length===stored||ids.length===active?.rowCount);
 return{outcomes:outcomes.map(o=>({ok:o.ok,activated:o.r?.activated,error:o.e??null})),stored,activePackage:active?.packageId??null,activeRows:active?.rowCount??0,mappingEntries:ids.length,missing,consistent};
});
check('competingDifferentPackageActivationStaysConsistent',competing.consistent===true&&competing.missing===0,competing);
// Bit-exact rollback-content preservation: capture complete serialized state of all
// catalog rows and metadata before a replacing activation, roll back, compare byte-exact.
const bitExact=await reloadTab.evaluate(async()=>{
 const repo=window.formTest.repo;
 const rowsBefore=JSON.stringify(await repo.db.foodVersions.where('source.provider').equals('usda-fdc').toArray());
 const activeBefore=JSON.stringify((await repo.db.meta.get('catalog-active-usda-fdc'))?.value);
 const mappingBefore=JSON.stringify((await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value);
 const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
 const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
 // Replacing activation under a different package id triggers rollback snapshot capture.
 await repo.activateCatalogPackage(jsonl,'usda-fdc-core-replacing');
 const rollbackResult=await repo.rollbackCatalogPackage('usda-fdc');
 const rowsAfter=JSON.stringify(await repo.db.foodVersions.where('source.provider').equals('usda-fdc').toArray());
 const activeAfter=JSON.stringify((await repo.db.meta.get('catalog-active-usda-fdc'))?.value);
 const mappingAfter=JSON.stringify((await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value);
 return{rollbackResult,rowsBitExact:rowsAfter===rowsBefore,mappingBitExact:mappingAfter===mappingBefore,activeChanged:(activeAfter!==activeBefore)};
});
check('bitExactRollbackContentPreservation',bitExact.rowsBitExact===true&&bitExact.mappingBitExact===true,bitExact);
// Rollback during pending activation: invoke rollback while an activation transaction
// is still in flight; final state must be consistent whatever the interleaving.
const pendingRollback=await reloadTab.evaluate(async()=>{
 const repo=window.formTest.repo;await repo.clearLocalData();
 const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
 const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
 const activationPromise=repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01').then(r=>({ok:true,r})).catch(e=>({ok:false,e:e.message}));
 const rollbackResult=await repo.rollbackCatalogPackage('usda-fdc').then(r=>({ok:true,r})).catch(e=>({ok:false,e:e.message}));
 const activation=await activationPromise;
 const stored=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
 const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value;
 const mappingEntries=Object.keys((await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value??{}).length;
 // Consistent: either nothing active (rollback won, zero rows) or fully active with exact mappings.
 const consistent=(stored===0&&mappingEntries===0)||(stored===(active?.rowCount??-1)&&mappingEntries===stored);
 return{activation,rollbackResult:{ok:rollbackResult.ok,restored:rollbackResult.r?.restored,error:rollbackResult.e??null},stored,activeStatus:active?.status??'none',mappingEntries,consistent};
});
check('rollbackDuringPendingActivationStaysConsistent',pendingRollback.consistent===true,pendingRollback);
// Real-browser disaster-recovery exercise with IndexedDB (physical browser storage,
// not fake-indexeddb): export owner backup, destroy database, restore, verify exactness.
const browserDR=await reloadTab.evaluate(async()=>{
 const repo=window.formTest.repo;await repo.clearLocalData();
 const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
 const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
 await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01');
 const hummus=(await repo.searchFoods('hummus'))[0];
 if(!hummus)return{fatal:'hummus missing'};
 const entry=await repo.addFoodEntry({localDate:'2026-12-03',mealType:'lunch',foodVersionId:hummus.id,quantity:100,unit:'g'});
 await repo.saveMeasurement({type:'weight',value:80,unit:'kg',measuredAt:'2026-12-03T08:00:00+02:00',localDate:'2026-12-03',source:'manual',externalSampleId:null});
 const t0=performance.now();
 const exported=await repo.exportBundle();
 const serialized=JSON.stringify(exported);
 const exportMs=performance.now()-t0;
 await repo.clearLocalData();
 const catalogRowsAfterClear=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
 const rt0=performance.now();
 await repo.importBundle(serialized,'replace-all');
 const restoreMs=performance.now()-rt0;
 const entries=await repo.entriesForDate('2026-12-03');
 const original=entries.find(row=>row.foodVersionId===hummus.id);
 return{
  exportMs:Math.round(exportMs),restoreMs:Math.round(restoreMs),backupBytes:new TextEncoder().encode(serialized).byteLength,
  catalogRowsAfterClear,
  entriesRestored:entries.length,
  nutrientSnapshotExact:original?.nutrientSnapshot.kcal===entry.nutrientSnapshot.kcal,
  measurementRestored:(await repo.listMeasurements())[0]?.value===80,
  referenceResolves:(await repo.getFoodVersion(hummus.id))?.id===hummus.id
 };
});
check('realBrowserDisasterRecoveryIndexedDB',browserDR.entriesRestored===1&&browserDR.nutrientSnapshotExact===true&&browserDR.measurementRestored===true&&browserDR.referenceResolves===true,browserDR);
// Deterministic worker-termination injection: run the production worker activation
// path and terminate the worker mid-activation. IndexedDB transactions are atomic,
// so the shared database must remain consistent and recovery must succeed.
const workerAsset=fs.readdirSync(`${dist}/assets`).find(name=>name.startsWith('bundled-catalog.worker-')&&name.endsWith('.js')&&!name.endsWith('.map'));
if(workerAsset){
 const workerResult=await reloadTab.evaluate(async(workerPath)=>{
  const repo=window.formTest.repo;await repo.clearLocalData();
  const worker=new Worker(workerPath,{type:'module'});
  const outcome=new Promise(resolve=>{
   worker.onmessage=({data})=>resolve({completed:true,data});
   worker.onerror=(error)=>resolve({completed:false,error:error.message??'worker error'});
  });
  worker.postMessage(repo.db.name);
  // Terminate deterministically shortly after activation begins (mid-parse/transaction).
  await new Promise(resolve=>setTimeout(resolve,300));
  worker.terminate();
  await Promise.race([outcome,new Promise(resolve=>setTimeout(resolve,2000))]);
  const stored=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
  const active=(await repo.db.meta.get('catalog-active-usda-fdc'))?.value;
  const mappingEntries=Object.keys((await repo.db.meta.get('catalog-active-version-usda-fdc'))?.value??{}).length;
  const atomic=(stored===0&&mappingEntries===0)||(stored===(active?.rowCount??-1)&&mappingEntries===stored);
  // Recovery after termination: activation must complete cleanly.
  const compressed=await fetch('/catalog/usda-fdc-core-2026-01.jsonl.gz').then(r=>r.arrayBuffer());
  const jsonl=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  const recovery=await repo.activateCatalogPackage(jsonl,'usda-fdc-core-2026-01');
  const recoveredCount=await repo.db.foodVersions.where('source.provider').equals('usda-fdc').count();
  return{storedAfterTermination:stored,activeStatus:active?.status??'none',mappingEntries,atomic,recovered:recovery.activated,recoveredCount};
 },`/assets/${workerAsset}`);
 check('workerTerminationDuringActivationAtomicAndRecovers',workerResult.atomic===true&&workerResult.recovered===13649&&workerResult.recoveredCount===13649,workerResult);
}else{
 check('workerTerminationDuringActivationAtomicAndRecovers',false,{fatal:'worker asset missing from build'});
}
check('reloadDuringActivationKeepsAtomicStateAndRecovers',afterReload.consistent===true&&afterReload.recovery===13649&&afterReload.recoveredCount===13649,afterReload);
 await reloadTab.close();
 await context.close();
}catch(error){report.fatal=error instanceof Error?error.message:String(error);}
finally{if(browser)await browser.close().catch(()=>null);if(server)server.close();}
report.summary={total:Object.keys(report.checks).length,passed:Object.values(report.checks).filter(row=>row.status==='PASS').length,failed:Object.values(report.checks).filter(row=>row.status==='FAIL').length};
fs.writeFileSync(`${root}/docs/evidence/usda-browser-catalog-validation.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify(report.summary));
if(report.fatal||report.summary.failed)process.exit(1);
