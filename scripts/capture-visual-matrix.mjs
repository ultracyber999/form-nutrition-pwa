/* eslint-disable no-undef */
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium, webkit } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const engineName = process.env.BROWSER_ENGINE ?? 'chromium';
const engine = engineName === 'webkit' ? webkit : chromium;
const outDir = `/home/ubuntu/repos/form/docs/evidence/visual-matrix-${engineName}`;
fs.mkdirSync(outDir, { recursive: true });
const routes=[['today','/today'],['nutrition','/nutrition/2026-11-26'],['checkin','/check-in/2026-11-26'],['progress','/progress'],['coach','/coach'],['settings','/settings']];
const widths=[320,390,768,1440], themes=['dark','light'];
const browser=await engine.launch(engineName==='chromium'?{executablePath:'/home/ubuntu/.local/bin/google-chrome',headless:true}:{headless:true});
const context=await browser.newContext();
const page=await context.newPage();
await page.goto('http://localhost:4173/today');
await page.addScriptTag({ url: '/test-utils.js' }).catch(() => null);
if (await page.evaluate(() => Boolean(window.formTest))) {
  await page.evaluate(async () => {
    await window.formTest.ensureBase();
    const foods = await window.formTest.repo.searchFoods('עוף');
    if (foods[0] && (await window.formTest.repo.listFoodEntries()).length === 0) {
      await window.formTest.repo.addFoodEntry({ localDate: '2026-11-26', mealType: 'lunch', foodVersionId: foods[0].id, quantity: 180, unit: 'g' });
      for (let day = 0; day < 7; day += 1) {
        const date = new Date(Date.UTC(2026, 10, 20 + day)).toISOString().slice(0, 10);
        await window.formTest.repo.saveMeasurement({ type: 'weight', value: 91.8 - day * 0.18, unit: 'kg', measuredAt: `${date}T06:30:00+02:00`, localDate: date, source: 'manual', externalSampleId: null });
      }
      await window.formTest.repo.saveCheckin({ localDate: '2026-11-26', steps: 6840, waterMl: 1800, sleepMinutes: 444, trainingStatus: 'strength', hunger1to5: 2, energy1to5: 4, notes: null });
    }
  });
}
await page.goto('http://localhost:4173/settings');
const importFile = process.env.FORM_IMPORT_FILE;
if (importFile) {
  await page.locator('input[type=file]').first().setInputFiles(importFile);
  await page.getByRole('button',{name:'החלפה מלאה'}).click({force:true});
  await page.waitForTimeout(1200);
}
const cdp=engineName==='chromium'?await context.newCDPSession(page):null;
for (const width of widths) for (const theme of themes) {
 if(cdp)await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:width<768?844:900,deviceScaleFactor:1,mobile:width<768});
 else await page.setViewportSize({width,height:width<768?844:900});
 for (const [name,route] of routes) {
  await page.goto('http://localhost:4173'+route,{waitUntil:'domcontentloaded',timeout:15000}).catch(()=>{});
  await page.evaluate(t=>localStorage.setItem('form.theme',t),theme);
  await page.reload({waitUntil:'networkidle'}).catch(()=>{}); await page.waitForTimeout(250);
  if(cdp){const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });fs.writeFileSync(`${outDir}/${name}-${width}-${theme}.png`, Buffer.from(shot.data, 'base64'));}
  else await page.screenshot({path:`${outDir}/${name}-${width}-${theme}.png`});
 }
}
console.log(`captured seeded exact-width matrix ${engineName}`);
await browser.close();
