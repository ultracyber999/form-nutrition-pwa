/* eslint-disable no-undef */
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium, webkit } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const engineName = process.env.BROWSER_ENGINE ?? 'chromium';
const engine = engineName === 'webkit' ? webkit : chromium;
const outDir = process.env.VISUAL_MATRIX_OUT ?? `/home/ubuntu/repos/form/docs/evidence/visual-matrix-${engineName}`;
fs.rmSync(outDir,{recursive:true,force:true});fs.mkdirSync(outDir, { recursive: true });
const routes=[['onboarding','/onboarding'],['today','/today'],['nutrition','/nutrition/2026-11-26'],['training','/training'],['live','/live'],['history','/history'],['profile','/profile'],['progress','/progress'],['checkin','/check-in/2026-11-26'],['coach','/coach'],['settings','/settings']];
const widths=[320,375,390,430,768,1440], themes=['dark','light'];
const browser=await engine.launch(engineName==='chromium'?{executablePath:'/home/ubuntu/.local/bin/google-chrome',headless:true}:{headless:true});
async function seedContext(theme){
 const context=await browser.newContext();const page=await context.newPage();
 await page.goto('http://localhost:4173/today');
 await page.addScriptTag({url:'/test-utils.js'}).catch(()=>null);
 if(await page.evaluate(()=>Boolean(window.formTest)))await page.evaluate(async()=>{
  await window.formTest.ensureBase();
  const foods=await window.formTest.repo.searchFoods('עוף');
  if(foods[0]&&(await window.formTest.repo.listFoodEntries()).length===0){
   await window.formTest.repo.addFoodEntry({localDate:'2026-11-26',mealType:'lunch',foodVersionId:foods[0].id,quantity:180,unit:'g'});
   for(let day=0;day<7;day+=1){const date=new Date(Date.UTC(2026,10,20+day)).toISOString().slice(0,10);await window.formTest.repo.saveMeasurement({type:'weight',value:91.8-day*.18,unit:'kg',measuredAt:`${date}T06:30:00+02:00`,localDate:date,source:'manual',externalSampleId:null});}
   await window.formTest.repo.saveCheckin({localDate:'2026-11-26',steps:6840,waterMl:1800,sleepMinutes:444,trainingStatus:'strength',hunger1to5:2,energy1to5:4,notes:null});
  }
 });
 const importFile=process.env.FORM_IMPORT_FILE;
 if(importFile){await page.goto('http://localhost:4173/settings');await page.locator('input[type=file]').first().setInputFiles(importFile);await page.getByRole('button',{name:'החלפה מלאה'}).click({force:true});await page.waitForTimeout(1200);}
 await page.evaluate(t=>localStorage.setItem('form.theme',t),theme);await page.close();return context;
}
const contextEntries=await Promise.all(themes.map(async theme=>[theme,await seedContext(theme)]));
const contexts=Object.fromEntries(contextEntries);
async function captureJob(width,theme){
 const context=contexts[theme];const page=await context.newPage();
 const cdp=engineName==='chromium'?await context.newCDPSession(page):null;
 if(cdp)await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:width<768?844:900,deviceScaleFactor:1,mobile:width<768});else await page.setViewportSize({width,height:width<768?844:900});
 for(const [name,route] of routes){
  await page.goto('http://localhost:4173'+route,{waitUntil:'domcontentloaded',timeout:15000}).catch(()=>{});
  await page.waitForLoadState('networkidle',{timeout:5000}).catch(()=>{});await page.waitForTimeout(150);
  const metrics=await page.evaluate(()=>{
 const rows=[...document.querySelectorAll('main, main *')].map((el)=>{
  const style=getComputedStyle(el);
  const cls=String((el instanceof HTMLElement?el.className:''));if(cls.includes('sr-only'))return null;return {tag:el.tagName.toLowerCase(),cls:cls.slice(0,80),delta:el.scrollWidth-el.clientWidth,scrollable:/(auto|scroll)/.test(style.overflowX),scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};
 }).filter(row=>row!==null&&row.delta>1&&!row.scrollable&&!(row.tag==='input'&&row.delta<=25)).slice(0,12);
 return {scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth+1,intrinsicOverflowCount:rows.length,intrinsicOverflow:rows,text:document.body.innerText.slice(0,120)};
});
  fs.writeFileSync(`${outDir}/${name}-${width}-${theme}.json`,JSON.stringify(metrics));
  if(cdp){const shot=await cdp.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`${outDir}/${name}-${width}-${theme}.png`,Buffer.from(shot.data,'base64'));}
  else await page.screenshot({path:`${outDir}/${name}-${width}-${theme}.png`});
 }
 await page.close();
}
const jobs=widths.flatMap(width=>themes.map(theme=>({width,theme})));let cursor=0;const failures=[];
async function worker(){while(cursor<jobs.length){const job=jobs[cursor++];if(!job)break;try{await captureJob(job.width,job.theme);}catch(e){failures.push(`${job.width}-${job.theme}:${e instanceof Error?e.message:String(e)}`);}}}
await Promise.all(Array.from({length:6},()=>worker()));
if(failures.length)throw new Error(failures.join('\n'));
console.log(`captured seeded exact-width matrix ${engineName}: ${jobs.length*routes.length} captures`);
await browser.close();
