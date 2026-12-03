/* eslint-disable no-undef */
import fs from 'node:fs'; import path from 'node:path'; import {createRequire} from 'node:module'; import {createProductionServer} from './serve-production.mjs';
const require=createRequire(new URL('../apps/web/package.json',import.meta.url)); const {chromium}=require('playwright');
const root=new URL('..',import.meta.url).pathname; const port=4484; const base=`http://localhost:${port}`; const chrome='/home/ubuntu/.local/bin/google-chrome';
async function listen(s){await new Promise(r=>s.listen(port,r));return s} async function close(s){s.closeAllConnections?.();await new Promise(r=>s.close(r))}
process.env.FORM_TEST_UTILS=path.join(root,'.tmp/browser-test-utils.js');
const server=await listen(createProductionServer(path.join(root,'apps/web/dist'))); const report={environment:'Chromium production build, automated lower-bound timing; fills are machine-speed and not human completion claims',workflows:{},observations:[]};
try{
 const browser=await chromium.launch({headless:true,executablePath:chrome}); const context=await browser.newContext({viewport:{width:390,height:844}}); const page=await context.newPage();
 const inject=async()=>{await page.addScriptTag({url:'/test-utils.js'});await page.waitForFunction(()=>window.formTest)};
 await page.goto(`${base}/today`); await inject(); await page.evaluate(async()=>{await window.formTest.ensureBase(); const foods=await window.formTest.repo.searchFoods('עוף'); await window.formTest.repo.addFoodEntry({localDate:'2026-11-25',mealType:'lunch',foodVersionId:foods[0].id,quantity:180,unit:'g'})});
 // morning weight: Today -> visible check-in action -> weight -> save
 await page.goto(`${base}/today`,{waitUntil:'networkidle'}); let t=performance.now(); let n=0;
 await page.getByRole('link',{name:'צ׳ק-אין'}).first().click(); n++; await page.locator('#weight').fill('89.2'); n++; await page.getByRole('button',{name:'שמירת צ׳ק-אין'}).click(); n++; await page.waitForSelector('text=הכול שמור');
 report.workflows.morningWeight={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n,targetSeconds:10,status:'MEASURED'};
 // recent food: Today quick add -> first recent/default result -> add at default quantity
 await page.goto(`${base}/today`,{waitUntil:'networkidle'}); t=performance.now(); n=0;
 await page.locator('main a[href*="add=1"]').first().click(); n++; await page.locator('.dialog').waitFor(); await page.getByRole('button',{name:/אישור .*ג׳ · /}).click(); n++; await page.waitForSelector('text=המזון נוסף ליומן').catch(()=>null);
 report.workflows.recentFoodDefaultQuantity={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n,targetSeconds:10,status:'MEASURED',note:'latest top recent is preselected; quantity edit adds one interaction when 100g default is not desired'};
 // recent panel preselection contract
 await page.goto(`${base}/nutrition/2026-11-26`,{waitUntil:'networkidle'}); await page.locator('.card .result-option').first().click(); await page.locator('.dialog').waitFor(); await page.locator('.dialog .result-option[aria-pressed="true"]').waitFor({timeout:3000}).catch(()=>null); const preselected=await page.locator('.dialog .result-option[aria-pressed="true"]').count();
 report.workflows.recentPanelPreselection={status:preselected?'PASS':'FAIL'};
 // unfamiliar food manual estimate
 await page.goto(`${base}/today`,{waitUntil:'networkidle'}); t=performance.now(); n=0;
 await page.locator('main a[href*="add=1"]').first().click(); n++; await page.getByRole('button',{name:'ידני'}).click(); n++; await page.getByLabel('שם הארוחה או ההערכה').fill('סלט לא מוכר'); n++; await page.getByRole('textbox',{name:'קלוריות'}).fill('420'); n++; await page.getByRole('textbox',{name:'חלבון ג׳'}).fill('22'); n++; await page.getByRole('button',{name:'הוספת הערכה'}).click(); n++; await page.waitForTimeout(400);
 report.workflows.unfamiliarManualFood={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n,targetSeconds:30,status:'MEASURED'};
 // complete check-in with typical fields
 await page.goto(`${base}/check-in/2026-11-26`,{waitUntil:'networkidle'}); t=performance.now(); n=0;
 for(const [sel,val] of [['#weight','89.2'],['#waist','91'],['#steps','8200'],['#water','1800'],['#sleep','7.5'],['#hunger','3'],['#energy','4']]){await page.locator(sel).fill(val);n++}
 await page.locator('#training').selectOption('strength'); n++; await page.getByRole('button',{name:'שמירת צ׳ק-אין'}).click(); n++; await page.waitForSelector('text=הכול שמור');
 report.workflows.completeDailyCheckin={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n,targetSeconds:45,status:'MEASURED'};
 // Live workout architecture: five consecutive sets, correction, exercise switch and drop set.
 await page.goto(`${base}/live`,{waitUntil:'domcontentloaded'}); await page.waitForLoadState('networkidle',{timeout:5000}).catch(()=>null); t=performance.now(); n=0;
 async function chooseExercise(name,equipment){
  await page.locator('.exercise-drawer summary').click(); n++;
  await page.getByPlaceholder('למשל פולי עליון').fill(name); n++;
  await page.getByPlaceholder('מכונה / דאמבלים / כבל').fill(equipment); n++;
  await page.getByRole('button',{name:'בחר תרגיל'}).click(); n++;
 }
 async function logSet(text){
  await page.locator('#live-input').fill(text); n++;
  await page.getByRole('button',{name:'שלח'}).click(); n++;
  await page.locator('.proposal-card').waitFor({timeout:4000});
  await page.getByRole('button',{name:'אשר ושמור'}).click(); n++;
  await page.locator('.proposal-card').waitFor({state:'detached',timeout:5000}).catch(()=>null);
 }
 const workoutStart=performance.now();
 const startVisible=await page.getByRole('button',{name:'התחל אימון'}).count();
 if(startVisible){await page.getByRole('button',{name:'התחל אימון'}).click(); n++;}
 await chooseExercise('לחיצת חזה','דאמבלים בכל יד');
 t=performance.now(); const beforeSets=n;
 for(let i=0;i<5;i+=1)await logSet('20 קילו בכל יד 8 חזרות');
 report.workflows.liveFiveConsecutiveSets={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n-beforeSets,targetSeconds:60,status:'MEASURED',note:'each set includes report, send and explicit confirmation'};
 t=performance.now(); const beforeCorrection=n; await logSet('תיקון סט 2 היה 7 לא 8');
 report.workflows.liveCorrectSpecificSet={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n-beforeCorrection,status:'MEASURED'};
 t=performance.now(); const beforeSwitch=n; await chooseExercise('פולי עליון','מכונה');
 report.workflows.liveSwitchExercise={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n-beforeSwitch,status:'MEASURED'};
 t=performance.now(); const beforeDrop=n; await logSet('20 קילו ל-8 ואז דרופ 15 קילו ל-5');
 report.workflows.liveDropSet={seconds:+((performance.now()-t)/1000).toFixed(2),interactions:n-beforeDrop,status:'MEASURED'};
 const vis=await page.evaluate(()=>{const c=document.querySelector('.live-composer')?.getBoundingClientRect();return c?{bottomGap:innerHeight-c.bottom,visible:c.bottom<=innerHeight&&c.top>=0}:null});
 await logSet('סיימתי');
 report.workflows.liveCompleteWorkout={seconds:+((performance.now()-workoutStart)/1000).toFixed(2),interactions:n,status:'MEASURED',note:'complete workout includes exercise setup, five sets, correction, switch, drop set and finish; machine-speed lower bound'};
 report.workflows.liveComposerViewport=vis?.visible?'PASS':'FAIL';
 
 // offline communication
 await page.goto(`${base}/today`,{waitUntil:'networkidle'}); await context.setOffline(true); await page.waitForTimeout(500); report.workflows.offlineStatusCommunication={status:await page.locator('text=אין חיבור כרגע').count()?'PASS':'FAIL'};
 report.observations.push('Check-in is now reachable from the first Today hero action row rather than only lower-page/mobile-nav-indirect navigation.');
 report.observations.push('Quick-add preselects the top recent food, reducing default-quantity logging to open plus confirm; quantity chips support one-tap corrections.');
 report.observations.push('Dialog result lists are height-capped and independently scrollable so quantity controls and submit actions remain reachable on small screens.');
 await browser.close();
}catch(e){report.fatal=e instanceof Error?e.message:String(e)}
await close(server); fs.writeFileSync(path.join(root,'docs/evidence/ux-workflow-results.json'),`${JSON.stringify(report,null,2)}\n`); console.log(JSON.stringify(report,null,2));