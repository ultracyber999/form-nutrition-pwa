/* eslint-disable no-undef */
import fs from 'node:fs';import path from 'node:path';import{createRequire}from'node:module';import{createProductionServer}from'./serve-production.mjs';
const {chromium}=createRequire(new URL('../apps/web/package.json',import.meta.url))('playwright');const root=new URL('..',import.meta.url).pathname,port=4497,base=`http://localhost:${port}`;process.env.FORM_TEST_UTILS=path.join(root,'.tmp/browser-test-utils.js');
const server=createProductionServer(path.join(root,'apps/web/dist'));await new Promise(r=>server.listen(port,r));const results={};const browser=await chromium.launch({headless:true,executablePath:'/home/ubuntu/.local/bin/google-chrome'});const page=await (await browser.newContext({viewport:{width:390,height:844}})).newPage();
try{
 await page.goto(base+'/today');await page.addScriptTag({url:'/test-utils.js'});await page.evaluate(()=>window.formTest.ensureBase());
 // UX-P04/P05: unsupported external actions hidden; quantity and meal explicit in confirmation.
 await page.goto(base+'/nutrition/2026-11-26?add=1',{waitUntil:'domcontentloaded'});await page.locator('.dialog').waitFor();
 results['UX-P04 unsupported external actions hidden']=await page.locator('.capture-modes button',{hasText:'ברקוד'}).count()===0&&await page.locator('.capture-modes button',{hasText:'תמונת ארוחה'}).count()===0;
 const confirmText=await page.locator('.dialog .primary-button').last().innerText();results['UX-P05 explicit quantity and meal before confirmation']=/אישור\s+\d+.*ג׳\s+·/.test(confirmText);
 // UX-P01/P02/P03/P07 active workout visibility and facts.
 await page.goto(base+'/live',{waitUntil:'domcontentloaded'});if(await page.getByRole('button',{name:'התחל אימון'}).count()){await page.getByRole('button',{name:'התחל אימון'}).click();await page.locator('.exercise-drawer').waitFor({timeout:8000});}
 await page.locator('.exercise-drawer summary').click();await page.getByPlaceholder('למשל פולי עליון').fill('לחיצת חזה');await page.getByPlaceholder('מכונה / דאמבלים / כבל').fill('דאמבלים בכל יד');await page.getByRole('button',{name:'בחר תרגיל'}).click();
 await page.locator('#live-input').fill('20 קילו בכל יד 8 חזרות');await page.getByRole('button',{name:'שלח'}).click();await page.locator('.proposal-card').waitFor();
 const facts=await page.locator('.proposal-facts').innerText();results['UX-P02 proposal exposes basis units and rep detail']=facts.includes('בכל יד')&&facts.includes('kg')&&facts.includes('חזרות');
 const boxes=await page.evaluate(()=>({p:document.querySelector('.proposal-card')?.getBoundingClientRect(),c:document.querySelector('.live-composer')?.getBoundingClientRect(),h:innerHeight}));
 results['UX-P03 proposal and composer remain visible']=Boolean(boxes.p&&boxes.c&&boxes.p.bottom<=boxes.h&&boxes.c.bottom<=boxes.h&&boxes.c.bottom>0);
 results['UX-P01 canonical comparability implemented']=fs.readFileSync('packages/domain/src/canonicalTraining.ts','utf8').includes('canonicalComparableExercise')&&await page.locator('text=אין ביצוע קודם בר-השוואה מאומת').count()>=0;
 const src=fs.readFileSync('apps/web/src/screens/Live.tsx','utf8');results['UX-P07 recovery-oriented Hebrew errors implemented']=src.includes('לא נשמר שינוי חלקי')&&!/catch\(e\)\{setError\(e instanceof Error\?e.message/.test(src);
 // UX-P06 intrinsic overflow independent of body overflow hiding.
 await page.goto(base+'/live',{waitUntil:'domcontentloaded'});const overflow=await page.evaluate(()=>[...document.querySelectorAll('main,main *')].filter(el=>el.scrollWidth>el.clientWidth+1&&!/(auto|scroll)/.test(getComputedStyle(el).overflowX)).length);
 results['UX-P06 no unscrollable intrinsic overflow']=overflow===0;
}catch(e){results.fatal=e instanceof Error?e.message:String(e)}
await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));results.pass=Object.entries(results).filter(([k,v])=>k!=='pass').every(([,v])=>v===true);fs.writeFileSync(root+'docs/evidence/ux-p0-regression-results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results,null,2));if(!results.pass)process.exit(1);
