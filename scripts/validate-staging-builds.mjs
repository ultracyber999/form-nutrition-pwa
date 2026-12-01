/* eslint-disable no-undef */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createProductionServer } from './serve-production.mjs';
const { chromium, webkit } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const root=new URL('..',import.meta.url).pathname;
const engineName=process.env.BROWSER_ENGINE??'chromium';
const buildA=process.env.STAGING_BUILD_A??`${root}/.tmp/staging-build-a`;
const buildB=process.env.STAGING_BUILD_B??`${root}/apps/web/dist`;
const port=4619;
const report={environment:`${engineName}; upgrade/rollback between two distinct production builds; service worker enabled; synthetic only`,buildA,buildB,checks:{}};
function check(name,pass,details={}){report.checks[name]={status:pass?'PASS':'FAIL',...details};}
async function listen(server){await new Promise(resolve=>server.listen(port,resolve));}
async function close(server){await new Promise(resolve=>server.close(resolve));}
function cacheName(dist){return fs.readFileSync(`${dist}/sw.js`,'utf8').match(/const CACHE = '([^']+)/)?.[1]??'';}
async function retryGoto(page,url){for(let n=0;n<8;n+=1){try{await page.goto(url,{waitUntil:'domcontentloaded',timeout:10000});return;}catch{await new Promise(resolve=>setTimeout(resolve,500));}}throw new Error('navigation retry exhausted');}
let browser,server;
try{
 if(!fs.existsSync(`${buildA}/index.html`)||!fs.existsSync(`${buildB}/index.html`))throw new Error('both distinct build directories are required');
 const nameA=cacheName(buildA),nameB=cacheName(buildB);
 check('twoDistinctBuildFingerprints',Boolean(nameA&&nameB&&nameA!==nameB),{nameA,nameB});
 const engine=engineName==='webkit'?webkit:chromium;
 browser=await engine.launch({headless:true,...(engineName==='chromium'?{executablePath:process.env.CHROME_PATH??'/home/ubuntu/.local/bin/google-chrome'}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 process.env.FORM_TEST_UTILS=`${root}/.tmp/browser-test-utils.js`;
 const page=await context.newPage();
 const inject=async()=>{await page.addScriptTag({url:'/test-utils.js'});await page.waitForFunction(()=>window.formTest);};
 server=createProductionServer(buildA);await listen(server);
 await retryGoto(page,`http://localhost:${port}/nutrition/2026-11-25`);
 await inject();
 await page.waitForFunction(()=>navigator.serviceWorker?.controller!==null,null,{timeout:15000});
 const seeded=await page.evaluate(async()=>{await window.formTest.ensureBase();const foods=await window.formTest.repo.listFoods();const chicken=foods.find(row=>row.nutrients.kcal===165&&row.nutrients.proteinG===31)??foods[0];const entry=await window.formTest.repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:chicken.id,quantity:180,unit:'g'});return{kcal:entry.nutrientSnapshot.kcal,protein:entry.nutrientSnapshot.proteinG,cache:(await caches.keys()).join(',')};});
 check('initialBuildServiceWorkerAndSyntheticState',Math.round(seeded.kcal)===297&&Math.round(seeded.protein)===56&&seeded.cache.includes(nameA),seeded);
 await page.goto(`http://localhost:${port}/nutrition/2026-11-25`,{waitUntil:'domcontentloaded'});await page.waitForTimeout(800);await inject();
 const backup=await page.evaluate(async()=>JSON.stringify(await window.formTest.repo.exportBundle()));
 await context.setOffline(true);
 await page.goto(`http://localhost:${port}/nutrition/2026-11-25`,{waitUntil:'domcontentloaded',timeout:8000}).catch(()=>null);await page.waitForTimeout(1800);
 const offline=await page.evaluate(async()=>{
  const native=await new Promise(resolve=>{const open=indexedDB.open('form-local');open.onsuccess=()=>{try{const db=open.result;const tx=db.transaction(['profiles','foodEntries'],'readonly');const profiles=tx.objectStore('profiles').count();const entries=tx.objectStore('foodEntries').count();tx.oncomplete=()=>resolve({profiles:profiles.result,entries:entries.result});tx.onerror=()=>resolve({error:String(tx.error)});}catch(error){resolve({error:String(error)});}};open.onerror=()=>resolve({error:String(open.error)});setTimeout(()=>resolve({timeout:true}),1500);});
  return{body:document.body.innerText.length,text:document.body.innerText.slice(0,1000),native,href:location.href};
 });
 check('genuineOfflineNavigationRestoresExistingUserState',offline.body>100&&(offline.text.includes('297')||offline.text.includes('55.8')||offline.text.includes('Cooked')||offline.text.includes('עוף')),offline);
 await context.setOffline(false);
 await inject();
 const restored=await page.evaluate(async(text)=>{const repo=window.formTest.repo;await repo.clearLocalData();await repo.importBundle(text,'replace-all');const rows=await repo.entriesForDate('2026-11-25');return{rows:rows.length,kcal:rows[0]?.nutrientSnapshot.kcal??0};},backup);
 check('backupRestoreRoundTripInInitialBuild',restored.rows>0&&Math.round(restored.kcal)===297,restored);
 await close(server);server=createProductionServer(buildB);await listen(server);
 await page.evaluate(async()=>{const registration=await navigator.serviceWorker.getRegistration();if(registration)await registration.update();}).catch(()=>null);
 await retryGoto(page,`http://localhost:${port}/nutrition/2026-11-25`);await page.waitForTimeout(1000);
 await page.evaluate(async()=>{const registration=await navigator.serviceWorker.getRegistration();if(registration)await registration.update();}).catch(()=>null);
 await retryGoto(page,`http://localhost:${port}/nutrition/2026-11-25`);await page.waitForTimeout(1200);await inject();
 const upgraded=await page.evaluate(async()=>{const rows=await window.formTest.repo.entriesForDate('2026-11-25');return{keys:await caches.keys(),rows:rows.length,kcal:rows[0]?.nutrientSnapshot.kcal??0};});
 check('upgradeToDistinctBuildPreservesExistingUserState',upgraded.keys.includes(nameB)&&!upgraded.keys.includes(nameA)&&upgraded.rows>0&&Math.round(upgraded.kcal)===297,{...upgraded,expected:nameB});
 const api=await page.evaluate(async()=>{const lookup=await fetch('/api/food-lookup?gtin=7290000000008&consent=true');const mini=await fetch('/api/minimax-live',{method:'POST',body:'{}'});return{lookup:lookup.status,mini:mini.status,lookupText:await lookup.text()};});
 check('staticArtifactExternalApisAbsentIncludingOpenFoodFacts',api.lookup===404&&api.mini===404,api);
 const hygiene=await page.evaluate(async()=>({testUtilsCached:await caches.match('/test-utils.js').then(Boolean),keys:await caches.keys()}));
 check('testUtilitiesExcludedFromArtifactAndServiceWorkerCache',!fs.existsSync(`${buildB}/test-utils.js`)&&!hygiene.testUtilsCached,hygiene);
 await close(server);server=createProductionServer(buildA);await listen(server);
 await page.evaluate(async()=>{const registration=await navigator.serviceWorker.getRegistration();if(registration)await registration.update();}).catch(()=>null);
 await retryGoto(page,`http://localhost:${port}/nutrition/2026-11-25`);await page.waitForTimeout(1000);
 await page.evaluate(async()=>{const registration=await navigator.serviceWorker.getRegistration();if(registration)await registration.update();}).catch(()=>null);
 await retryGoto(page,`http://localhost:${port}/nutrition/2026-11-25`);await page.waitForTimeout(1200);await inject();
 const rollback=await page.evaluate(async()=>{const rows=await window.formTest.repo.entriesForDate('2026-11-25');return{keys:await caches.keys(),rows:rows.length,kcal:rows[0]?.nutrientSnapshot.kcal??0};});
 check('rollbackToPriorDistinctBuildPreservesExistingUserState',rollback.keys.includes(nameA)&&!rollback.keys.includes(nameB)&&rollback.rows>0&&Math.round(rollback.kcal)===297,{...rollback,expected:nameA});
 const headers=await page.evaluate(async()=>{const response=await fetch('/');return{permissions:response.headers.get('permissions-policy'),csp:response.headers.get('content-security-policy')};});
 check('securityHeadersPreserved',headers.permissions?.includes('camera=(self)')===true&&headers.csp?.includes("connect-src 'self'")===true,headers);
 await page.screenshot({path:`${root}/docs/evidence/staging-build-validation-${engineName}.png`,fullPage:true});
 await context.close();
}catch(error){report.fatal=error instanceof Error?error.message:String(error);}
finally{if(browser)await browser.close().catch(()=>null);if(server)server.close();}
report.summary={total:Object.keys(report.checks).length,passed:Object.values(report.checks).filter(row=>row.status==='PASS').length,failed:Object.values(report.checks).filter(row=>row.status==='FAIL').length};
fs.writeFileSync(`${root}/docs/evidence/staging-build-validation-${engineName}.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify(report.summary));
if(report.fatal||report.summary.failed)process.exit(1);
