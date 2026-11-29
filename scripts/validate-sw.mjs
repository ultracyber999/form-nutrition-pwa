/* eslint-disable no-undef */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createProductionServer } from './serve-production.mjs';
const { chromium, webkit } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const root=new URL('..',import.meta.url).pathname;
const engineName=process.env.BROWSER_ENGINE??'chromium';
const server=createProductionServer();const port=4611;await new Promise(resolve=>server.listen(port,resolve));
const report={environment:`${engineName} production build, service worker enabled, synthetic data only`,checks:{}};
function check(name,pass,details={}){report.checks[name]={status:pass?'PASS':'FAIL',...details};}
let browser;
try{
 fs.copyFileSync(`${root}/.tmp/browser-test-utils.js`,`${root}/apps/web/dist/test-utils.js`);
 const engine=engineName==='webkit'?webkit:chromium;
 browser=await engine.launch({headless:true,...(engineName==='chromium'?{executablePath:process.env.CHROME_PATH??'/home/ubuntu/.local/bin/google-chrome'}:{})});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const page=await context.newPage();
 await page.goto(`http://localhost:${port}/nutrition/2026-11-25`,{waitUntil:'domcontentloaded'});
 const inject=async()=>{await page.addScriptTag({url:'/test-utils.js'});await page.waitForFunction(()=>window.formTest);};
 await inject();
 await page.waitForFunction(()=>navigator.serviceWorker?.controller!==null,null,{timeout:15000}).catch(()=>null);
 await page.evaluate(()=>fetch('/test-utils.js')).catch(()=>null);
 check('serviceWorkerControlsProductionPage',await page.evaluate(()=>navigator.serviceWorker?.controller!==null));
 const seeded=await page.evaluate(async()=>{await window.formTest.ensureBase();const repo=window.formTest.repo;const foods=await repo.listFoods();const chicken=foods.find(row=>row.name.includes('Chicken')||row.name.includes('ערוף')||row.name.includes('עוף'))??foods[0];const entry=await repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:chicken.id,quantity:180,unit:'g'});return{qty:entry.quantity,kcal:entry.nutrientSnapshot.kcal,protein:entry.nutrientSnapshot.proteinG};});
 check('syntheticChickenFactSeeded',seeded.qty===180&&Math.round(seeded.kcal)===297&&Math.round(seeded.protein)===56,seeded);
 await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(500);
 await inject();
 const warm=await page.evaluate(async()=>{const rows=await window.formTest.repo.entriesForDate('2026-11-25');return{count:rows.length,kcal:rows[0]?.nutrientSnapshot.kcal??0,protein:rows[0]?.nutrientSnapshot.proteinG??0};});
 check('warmLaunchRendersPersistedNutrition',warm.count>0&&Math.round(warm.kcal)===297&&Math.round(warm.protein)===56,warm);
 const backup=await page.evaluate(async()=>JSON.stringify(await window.formTest.repo.exportBundle()));
 await context.setOffline(true);
 await page.goto(`http://localhost:${port}/nutrition/2026-11-25`,{waitUntil:'domcontentloaded'}).catch(()=>null);await page.waitForTimeout(1200);
 const offlineText=await page.locator('body').innerText();
 check('offlineColdNavigationUsesServiceWorkerShell',offlineText.length>100,{length:offlineText.length,excerpt:offlineText.slice(0,100)});
 await inject();
 const offlineData=await page.evaluate(async()=>{const rows=await window.formTest.repo.entriesForDate('2026-11-25');return{count:rows.length,kcal:rows[0]?.nutrientSnapshot.kcal??0,protein:rows[0]?.nutrientSnapshot.proteinG??0};});
 check('offlineNutritionDataPersistsAcrossReload',offlineData.count>0&&Math.round(offlineData.kcal)===297&&Math.round(offlineData.protein)===56,offlineData);
 await context.setOffline(false);
 await inject();
 const restore=await page.evaluate(async(text)=>{const repo=window.formTest.repo;await repo.clearLocalData();await repo.importBundle(text,'replace-all');const entries=await repo.entriesForDate('2026-11-25');return{entries:entries.length,quantity:entries[0]?.quantity??0,kcal:entries[0]?.nutrientSnapshot.kcal??0};},backup);
 check('backupClearRestoreRoundTrip',restore.entries>0&&restore.quantity===180&&Math.round(restore.kcal)===297,restore);
 const swState=await page.evaluate(async()=>{const registration=await navigator.serviceWorker.getRegistration();return{active:Boolean(registration?.active),scope:registration?.scope??'',cacheKeys:await caches.keys()};});
 check('serviceWorkerUpgradeLifecycleStateAvailable',swState.active&&swState.cacheKeys.length>0,swState);
 const headers=await page.evaluate(async()=>{const response=await fetch('/');return{permissions:response.headers.get('permissions-policy'),csp:response.headers.get('content-security-policy')};});
 check('securityHeadersCameraSelfAndNoWildcardConnect',headers.permissions?.includes('camera=(self)')===true&&headers.csp?.includes("connect-src 'self'")===true,headers);
 const api=await page.evaluate(async()=>{const response=await fetch('/api/minimax-live',{method:'POST',body:'{}'});return{status:response.status,text:await response.text()};});
 check('cloudProviderRouteDeniedInStaticStaging',api.status===404&&api.text.includes('api_not_available'),{httpStatus:api.status});
 const swFile=`${root}/apps/web/dist/sw.js`;const originalSw=fs.readFileSync(swFile,'utf8');
 try{
  fs.writeFileSync(swFile,originalSw.replace('form-shell-build-','form-shell-upgrade-'));
  await page.evaluate(async()=>{(await navigator.serviceWorker.getRegistration())?.update()});await page.waitForTimeout(1200);await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(1500);await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(1000);await inject();
  const upgraded=await page.evaluate(async()=>{try{return{keys:await caches.keys(),rows:(await window.formTest.repo.entriesForDate('2026-11-25')).length};}catch{return{keys:[],rows:0};}});
  check('serviceWorkerUpgradePreservesLocalData',upgraded.keys.some(key=>key.includes('form-shell-upgrade-'))&&upgraded.rows>0,upgraded);
 }finally{fs.writeFileSync(swFile,originalSw);}
 await page.evaluate(async()=>{(await navigator.serviceWorker.getRegistration())?.update()});await page.waitForTimeout(1200);await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(1500);await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(1000);await inject();
 const rollback=await page.evaluate(async()=>({keys:await caches.keys(),rows:(await window.formTest.repo.entriesForDate('2026-11-25')).length,kcal:(await window.formTest.repo.entriesForDate('2026-11-25'))[0]?.nutrientSnapshot.kcal??0}));
 check('serviceWorkerRollbackPreservesLocalData',rollback.keys.some(key=>key.includes('form-shell-build-'))&&!rollback.keys.some(key=>key.includes('form-shell-upgrade-'))&&rollback.rows>0&&Math.round(rollback.kcal)===297,rollback);
 report.artifacts={screenshot:`docs/evidence/sw-validation-${engineName}.png`};await page.screenshot({path:`${root}/docs/evidence/sw-validation-${engineName}.png`,fullPage:true});
 await context.close();
}catch(error){report.fatal=error instanceof Error?error.message:String(error);}
finally{if(browser)await browser.close().catch(()=>null);server.close();}
report.summary={total:Object.keys(report.checks).length,passed:Object.values(report.checks).filter(row=>row.status==='PASS').length,failed:Object.values(report.checks).filter(row=>row.status==='FAIL').length};
fs.writeFileSync(`${root}/docs/evidence/sw-validation-${engineName}.json`,JSON.stringify(report,null,2));
console.log(JSON.stringify(report.summary));
if(report.fatal||report.summary.failed)process.exit(1);
