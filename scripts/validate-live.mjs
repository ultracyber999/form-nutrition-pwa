/* eslint-disable no-undef */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createProductionServer } from './serve-production.mjs';

const { chromium, webkit } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const root = new URL('..', import.meta.url).pathname;
const engineName = process.env.BROWSER_ENGINE ?? 'chromium';
const outDir = path.join(root, `docs/evidence/nivne-live-${engineName}`);
fs.mkdirSync(outDir, { recursive: true });
const port = 4597;
const base = `http://localhost:${port}`;
process.env.FORM_MOCK_API = '1';
const server = createProductionServer();
await new Promise((resolve) => server.listen(port, resolve));
const report = { environment: `${engineName} production build, real IndexedDB, mobile viewport, synthetic data only`, checks: {}, artifacts: {} };
let browser;
function check(name, pass, details = {}) { report.checks[name] = { ...details, status: pass ? 'PASS' : 'FAIL' }; }
async function shot(page, name) {
  const file = path.join(outDir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  report.artifacts[name] = path.relative(root, file);
}
try {
  fs.copyFileSync(`${root}/.tmp/browser-test-utils.js`, `${root}/apps/web/dist/test-utils.js`);
  const engine = engineName === 'webkit' ? webkit : chromium;
  browser = await engine.launch({ headless: true, ...(engineName === 'chromium' ? { executablePath: process.env.CHROME_PATH ?? '/home/ubuntu/.local/bin/google-chrome' } : {}) });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  const inject = async () => { await page.addScriptTag({ url: '/test-utils.js' }); await page.waitForFunction(() => window.formTest); };
  const nav = async (route) => { await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' }); await inject(); };
  await nav('/today');
  await page.evaluate(() => window.formTest.ensureBase());
  await nav('/live');

  await page.getByRole('button', { name: 'התחל אימון' }).click();
  await page.waitForTimeout(500);
  let body = await page.locator('body').innerText();
  check('startLocalWorkout', body.includes('אימון חדש נפתח') && body.includes('אין AI מוסמך'), { visible: body.includes('אימון חדש נפתח') });

  await page.locator('#live-input').fill('עוד');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(350);
  body = await page.locator('body').innerText();
  check('ambiguousMoreDoesNotBecomeProposal', body.includes('לא זיהיתי מספיק נתונים') && !body.includes('ממתין לאישור'), {});

  await page.locator('#live-input').fill('תרגיל פולי עליון במכונה');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(350);
  await shot(page, 'live-select-proposal');
  body = await page.locator('body').innerText();
  const selectionIsProposal = body.includes('ממתין לאישור') && body.includes('בחירת תרגיל: פולי עליון');
  await page.getByRole('button', { name: 'אשר ושמור' }).click();
  await page.waitForTimeout(600);
  body = await page.locator('body').innerText();
  check('conversationalExerciseSelectionRequiresConfirmation', selectionIsProposal && body.includes('נבחר תרגיל: פולי עליון'), { selectionIsProposal });

  async function sendAndConfirm(text, wait = 650) {
    await page.locator('#live-input').fill(text);
    await page.getByRole('button', { name: 'שלח' }).click();
    await page.waitForTimeout(350);
    await page.getByRole('button', { name: 'אשר ושמור' }).click();
    await page.waitForTimeout(wait);
  }
  await page.locator('#live-input').fill('20 קילו בכל יד 8 חזרות RIR 2');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(350);
  const competingTab = await context.newPage();
  await competingTab.goto(`${base}/live`, { waitUntil: 'networkidle' });
  await competingTab.addScriptTag({ url: '/test-utils.js' });
  await competingTab.waitForFunction(() => window.formTest);
  await Promise.allSettled([
    page.getByRole('button', { name: 'אשר ושמור' }).click(),
    competingTab.getByRole('button', { name: 'אשר ושמור' }).click()
  ]);
  await page.waitForTimeout(900);
  await competingTab.close();
  let data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    const segment = session.exercises[0].sets[0].segments[0];
    return { revision: session.revision, segment, exercise: session.exercises[0], pending: Boolean(live.pendingProposal), messages: live.messages.length };
  });
  check('concurrentTabConfirmDoesNotDuplicateSet', data.exercise.sets.length === 1, { sets: data.exercise.sets.length });
  check('explicitSetCommittedOnceAfterConfirmation', data.revision >= 2 && data.segment.loadValue === 20 && data.segment.loadBasis === 'per_hand' && data.segment.sidesPerformed === 2 && data.segment.fullReps === 8 && data.segment.rir === 2 && data.exercise.movementPattern === 'vertical_pull' && !data.pending, { revision: data.revision, segment: data.segment });
  await shot(page, 'live-first-set-receipt');

  await sendAndConfirm('עוד 7');
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    return { revision: session.revision, sets: session.exercises[0].sets.length, segment: session.exercises[0].sets[1].segments[0], undo: Boolean(live.undoSnapshot) };
  });
  check('inheritedLoadLabeledAndConfirmed', data.sets === 2 && data.segment.loadValue === 20 && data.segment.fullReps === 7 && data.segment.provenance.confidence === 'confirmed_context' && data.undo, { revision: data.revision, segment: data.segment });

  await sendAndConfirm('רגע בסט הקודם היה 6 לא 7');
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    return { reps: session.exercises[0].sets[1].segments[0].fullReps, sets: session.exercises[0].sets.length };
  });
  check('correctionVersionsLastSetWithoutDuplication', data.reps === 6 && data.sets === 2, data);



  await page.locator('#live-input').fill('20 קילו 8 חזרות RIR 99');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(350);
  body = await page.locator('body').innerText();
  check('outOfRangeRirRejectedBeforeProposal', body.includes('לא זיהיתי מספיק נתונים') && !body.includes('ממתין לאישור'), {});

  await sendAndConfirm('בטל את הסט האחרון');
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    return { reps: session.exercises[0].sets[1].segments[0].fullReps, sets: session.exercises[0].sets.length, undoCleared: live.undoSnapshot === null };
  });
  check('singleLevelUndoRestoresBeforeCorrection', data.reps === 7 && data.sets === 2 && data.undoCleared, data);

  await sendAndConfirm('תיקון סט 1 היה 5 לא 8');
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    return { first: session.exercises[0].sets[0].segments[0].fullReps, second: session.exercises[0].sets[1].segments[0].fullReps };
  });
  check('explicitCorrectionTargetsStableSetOrdinal', data.first === 5 && data.second === 7, data);
  await sendAndConfirm('תיקון סט 1 היה 8 לא 5');

  await sendAndConfirm('20 קילו 6 מלאות ועוד 4 חצאים');
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    const segment = session.exercises[0].sets[2].segments[0];
    return { segment, revision: session.revision };
  });
  check('partialRepsKeepFullAndCountedSemantics', data.segment.fullReps === 6 && data.segment.countedFractionalReps === 2 && data.segment.partialRepsCount === 4 && data.segment.partialRepFraction === 0.5 && data.segment.loadValue === 20, { segment: data.segment });

  await sendAndConfirm('20 קילו ל-6 ואז דרופ 15 קילו ל-4 הגעתי לכשל בסוף');
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    const set = session.exercises[0].sets[3];
    return { kind: set.kind, segments: set.segments.map((s) => ({ role: s.role, load: s.loadValue, reps: s.fullReps, failure: s.failure })) };
  });
  check('dropGroupPreservesSegmentsAndFinalFailure', data.kind === 'drop' && data.segments.length === 2 && data.segments[0].load === 20 && data.segments[0].reps === 6 && data.segments[1].load === 15 && data.segments[1].reps === 4 && data.segments[1].failure === true, data);


  await page.locator('#live-input').fill('15 קילו ל-4 ואז דרופ 20 קילו ל-6');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(600);
  body = await page.locator('body').innerText();
  check('ascendingDropRejectedBeforeProposal', body.includes('לא זיהיתי מספיק נתונים') && !body.includes('ממתין לאישור'), {});

  await page.locator('#live-input').fill('20 קילו חזרות לא ידוע');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(700);
  await page.getByRole('button', { name: 'אשר ושמור' }).waitFor();
  await page.getByRole('button', { name: 'אשר ושמור' }).waitFor();
  body = await page.locator('body').innerText();
  const unknownProposal = body.includes('ממתין לאישור');
  await shot(page, 'live-unknown-proposal');
  await page.getByRole('button', { name: 'אשר ושמור' }).click();
  await page.waitForTimeout(600);
  const afterUnknownBody = await page.locator('body').innerText();
  data = await page.evaluate(async (afterUnknownBody) => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    const set = session.exercises[0].sets.at(-1);
    return { proposal: Boolean(live.pendingProposal), reps: set?.segments[0]?.fullReps ?? null, setStatus: set?.status ?? null, bodyHadError: afterUnknownBody.includes('שמירת ההצעה נכשלה') ? afterUnknownBody.slice(0,500) : '' };
  }, afterUnknownBody);
  check('unknownRepetitionsPreservedAsUnknown', unknownProposal && data.reps === null && data.setStatus === 'incomplete', data);

  await page.reload({ waitUntil: 'networkidle' });
  await inject();
  body = await page.locator('body').innerText();
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    return { active: Boolean(live.activeSessionId), messages: live.messages.length, sets: session.exercises[0].sets.length, status: session.status };
  });
  check('interruptionRecoveryPersistsLocalContext', data.active && data.messages > 10 && data.sets === 5 && body.includes('פולי עליון'), data);

  await context.setOffline(true);
  await page.locator('#live-input').fill('כמה נפח?');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(450);
  body = await page.locator('body').innerText();
  check('offlineLocalQueryAndParserWork', body.includes('נפח רשום:') && body.includes('ק״ג×חזרות'), {});
  await page.locator('#live-input').fill('מה השיא?');
  await page.getByRole('button', { name: 'שלח' }).click();
  await page.waitForTimeout(450);
  body = await page.locator('body').innerText();
  check('deterministicPrQueryUsesCanonicalFacts', body.includes('שיאים מאומתים') && body.includes('פולי עליון'), {});
  await context.setOffline(false);

  const imagePath = path.join(os.tmpdir(), 'nivne-live-synthetic.png');
  fs.writeFileSync(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await page.locator('input[type="file"]').setInputFiles(imagePath);
  await page.waitForTimeout(450);
  body = await page.locator('body').innerText();
  check('imageWithoutConsentNotSentOrStored', body.includes('לא ניתנה הסכמה') && body.includes('התמונה לא נשלחה'), {});
  fs.rmSync(imagePath, { force: true });


  await page.route('**/api/minimax-live', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{"exerciseCandidates":[{"name":"חתירה בכבל","equipment":"כבל","confidence":0.62}],"uncertainty":"synthetic fixture"}' } }] }) });
  });
  page.once('dialog', (dialog) => void dialog.accept());
  fs.writeFileSync(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await page.locator('input[type="file"]').setInputFiles(imagePath);
  await page.waitForTimeout(700);
  body = await page.locator('body').innerText();
  const candidateVisible = body.includes('זיהוי ספק לא מאומת') && body.includes('חתירה בכבל');
  await page.getByRole('button', { name: 'אמת ובחר כמועמד' }).click();
  await page.waitForTimeout(250);
  const manualExerciseValue = await page.locator('input[placeholder="למשל פולי עליון"]').inputValue();
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = await window.formTest.repo.getCanonicalWorkout(live.activeSessionId);
    return { exerciseCount: session.exercises.length, sets: session.exercises[0].sets.length };
  });
  check('visionCandidateRequiresManualVerificationAndDoesNotPersistFacts', candidateVisible && manualExerciseValue === 'חתירה בכבל' && data.exerciseCount === 1 && data.sets === 5, { candidateVisible, manualExerciseValue, data });
  fs.rmSync(imagePath, { force: true });


  await sendAndConfirm('סיימתי');
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const sessions = await window.formTest.repo.listCanonicalWorkouts();
    const session = sessions.find((row) => row.status === 'completed');
    const exported = await window.formTest.repo.exportBundle();
    return { status: session?.status ?? null, liveActive: live.activeSessionId, canonicalInExport: exported.canonicalWorkouts?.sessions.length ?? 0 };
  });
  check('finishSessionAtomicAndCanonicalExportCompatible', data.status === 'completed' && data.liveActive === null && data.canonicalInExport >= 1, data);
  await shot(page, 'live-completed');

  await nav('/training');
  await page.getByRole('button', { name: 'שמור אימון אחרון כתבנית' }).click();
  await page.waitForTimeout(700);
  body = await page.locator('body').innerText();
  const templateVisible = body.includes('תבניות אימון') && body.includes('אימון פעיל');
  await page.getByRole('button', { name: 'פתח אימון' }).click();
  await page.waitForTimeout(900);
  data = await page.evaluate(async () => {
    const live = await window.formTest.repo.getLiveState();
    const session = live.activeSessionId ? await window.formTest.repo.getCanonicalWorkout(live.activeSessionId) : null;
    const templates = await window.formTest.repo.listWorkoutTemplates();
    return { status: session?.status ?? null, exercises: session?.exercises.length ?? 0, templateCount: templates.length, active: Boolean(live.activeSessionId) };
  });
  check('workoutTemplateCreatesCanonicalDraftWithoutCopyingSetFacts', templateVisible && data.status === 'draft' && data.exercises >= 1 && data.templateCount === 1 && data.active, data);
  await shot(page, 'training-template-started');

  await page.route('**/api/food-lookup*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'candidate', candidate: { name: 'Synthetic Barcode Product', brand: 'Fixture', gtin: '7290000000008', servingGrams: 30, nutrientsPer100g: { kcal: 250, proteinG: 12, carbG: 20, fatG: 8, fiberG: 3 }, provenance: { source: 'open-food-facts', sourceId: '7290000000008', license: 'ODbL-1.0 fixture', retrievedAt: '2026-01-01T00:00:00Z' }, requiresConfirmation: true } }) });
  });
  await nav('/nutrition/2026-11-26');
  await page.getByRole('button', { name: '+ הוספת אוכל' }).click();
  await page.getByRole('button', { name: 'ברקוד' }).click();
  await page.getByLabel('ברקוד GTIN/EAN/UPC').fill('7290000000008');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'חיפוש ברקוד' }).click();
  await page.getByText('Synthetic Barcode Product').waitFor();
  await shot(page, 'fuel-barcode-candidate');
  await page.getByRole('button', { name: 'אישור ושמירת מוצר' }).click();
  await page.waitForTimeout(700);
  data = await page.evaluate(async () => {
    const foods = await window.formTest.repo.listFoods();
    const food = foods.find((row) => row.name === 'Synthetic Barcode Product');
    return { found: Boolean(food), provider: food?.source.provider ?? null, externalId: food?.source.externalId ?? null, kcal: food?.nutrients.kcal ?? null };
  });
  check('barcodeLookupRequiresConsentAndCreatesReviewedProduct', data.found && data.provider === 'open-food-facts' && data.externalId === '7290000000008' && data.kcal === 250, data);


  await page.getByRole('button', { name: '+ הוספת אוכל' }).click();
  await page.getByRole('button', { name: 'תמונת ארוחה' }).click();
  await page.route('**/api/minimax-live', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{"items":[{"name":"חזה עוף","quantityG":180},{"name":"חזה עוף","quantityG":90}],"uncertainty":"synthetic meal fixture"}' } }] }) });
  });
  page.once('dialog', (dialog) => void dialog.accept());
  fs.writeFileSync(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await page.locator('section.dialog input[type="file"]').setInputFiles(imagePath);
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'אישור ושמירה אטומית' }).waitFor();
  body = await page.locator('body').innerText();
  const mealDraftVisible = await page.getByRole('button', { name: 'אישור ושמירה אטומית' }).isEnabled();
  await shot(page, 'fuel-meal-image-draft');
  await page.getByRole('button', { name: 'אישור ושמירה אטומית' }).click();
  await page.waitForTimeout(700);
  data = await page.evaluate(async () => (await window.formTest.repo.entriesForDate('2026-11-26')).filter((row) => row.deletedAt === null && row.foodVersionId).map((row) => ({ quantity: row.quantity, kcal: row.nutrientSnapshot.kcal })));
  check('mealImageCreatesReviewedAtomicDraftOnly', mealDraftVisible && data.some((row) => row.quantity === 180 && row.kcal !== null) && data.some((row) => row.quantity === 90 && row.kcal !== null), { mealDraftVisible, data });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);

  await page.getByRole('button', { name: '+ הוספת אוכל' }).click();
  await page.getByRole('button', { name: 'שיחה', exact: true }).click();
  await page.locator('textarea').fill('תקן את הרישום האחרון ל-200 גרם');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'ניתוח מקומי לטיוטה' }).click();
  await page.waitForTimeout(700);
  data = await page.evaluate(async () => {
    const entries = await window.formTest.repo.entriesForDate('2026-11-26');
    const row = entries.filter((entry) => entry.foodVersionId && entry.deletedAt === null).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return { quantity: row?.quantity ?? null, version: row?.version ?? null };
  });
  check('conversationalCorrectionUpdatesExistingEntryWithConfirmation', data.quantity === 200 && data.version >= 2, data);

  await page.getByRole('button', { name: '+ הוספת אוכל' }).click();
  await page.getByRole('button', { name: 'תווית' }).click();
  await page.route('**/api/minimax-live', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: '{"name":"Synthetic Label Product","basis":"per_100g","servingGrams":null,"nutrients":{"kcal":210,"proteinG":11,"carbG":18,"fatG":7,"fiberG":null},"ambiguousColumns":false,"uncertainty":"fiber unreadable"}' } }] }) });
  });
  page.once('dialog', (dialog) => void dialog.accept());
  fs.writeFileSync(imagePath, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await page.locator('section.dialog input[type="file"]').setInputFiles(imagePath);
  await page.waitForTimeout(800);
  body = await page.locator('body').innerText();
  const labelVisible = (await page.locator('.preview-box input').first().inputValue()) === 'Synthetic Label Product' && body.includes('fiber unreadable');
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.textContent?.includes('אישור ושמירה') && !button.disabled));
  await page.getByRole('button', { name: 'אישור ושמירה', exact: true }).click();
  await page.locator('section.dialog').waitFor({ state: 'detached', timeout: 5000 });
  data = await page.evaluate(async () => {
    const foods = await window.formTest.repo.db.foodVersions.toArray();
    const food = foods.find((row) => row.name === 'Synthetic Label Product');
    return { found: Boolean(food), provider: food?.source.provider ?? null, fiber: food?.nutrients.fiberG ?? null, kcal: food?.nutrients.kcal ?? null };
  });
  check('nutritionLabelExtractionRequiresConfirmationAndPreservesUnknownFiber', labelVisible && data.found && data.provider === 'minimax-vision' && data.fiber === null && data.kcal === 210, { labelVisible, data });
  fs.rmSync(imagePath, { force: true });


  await page.getByRole('button', { name: '+ הוספת אוכל' }).click();
  await page.getByRole('button', { name: 'שיחה', exact: true }).click();
  await page.locator('textarea').fill('אכלתי 180 גרם חזה עוף לארוחת צהריים');
  await page.getByRole('button', { name: 'ניתוח מקומי לטיוטה' }).click();
  await page.getByRole('button', { name: 'אישור ושמירה אטומית' }).waitFor();
  await shot(page, 'fuel-conversational-draft');
  await page.getByRole('button', { name: 'אישור ושמירה אטומית' }).click();
  await page.waitForTimeout(700);
  data = await page.evaluate(async () => {
    const entries = await window.formTest.repo.entriesForDate('2026-11-26');
    const entry = entries.filter((row) => row.foodVersionId && row.deletedAt === null).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return { count: entries.filter((row) => row.deletedAt === null).length, quantity: entry?.quantity ?? null, kcal: entry?.nutrientSnapshot.kcal ?? null, basis: entry?.basis ?? null };
  });
  check('conversationalMealDraftAtomicConfirmedDeterministic', data.count >= 1 && data.quantity === 180 && data.kcal !== null && data.basis === 'mass-grams', data);

  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const conflictSetup = await page.evaluate(async () => {
    const entries = await window.formTest.repo.entriesForDate('2026-11-26');
    const entry = entries.filter((row) => row.foodVersionId && row.deletedAt === null).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!entry) return { key: null };
    const remote = { ...entry, quantity: 220, version: 5, updatedAt: '2026-11-26T12:00:00.000Z' };
    await window.formTest.repo.applyPulledEntities([{ entity_type: 'foodEntry', entity_id: entry.id, version: 5, schema_version: 1, payload: remote, deleted_at: null, change_sequence: 99 }], '00000000-0000-4000-8000-000000000000');
    return { key: `foodEntry:${entry.id}`, entryId: entry.id };
  });
  await nav('/settings');
  await page.getByText('קונפליקטי סנכרון').waitFor();
  await shot(page, 'sync-conflict-resolution');
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'קבלת גרסת השרת' }).click();
  await page.waitForTimeout(700);
  data = await page.evaluate(async (entryId) => {
    const entries = await window.formTest.repo.entriesForDate('2026-11-26');
    const entry = entries.find((row) => row.id === entryId);
    return { quantity: entry?.quantity ?? null, pending: (await window.formTest.repo.listPendingSyncOperations()).some((row) => row.entityId === entryId), conflicts: (await window.formTest.repo.listSyncConflicts()).length };
  }, conflictSetup.entryId);
  check('syncConflictResolutionAcceptRemoteDiscardsPendingAndAppliesServer', data.quantity === 220 && data.pending === false && data.conflicts === 0, data);

  await context.close();
} catch (error) {
  report.fatal = error instanceof Error ? error.message : String(error);
} finally {
  if (browser) await browser.close().catch(() => null);
  server.close();
}
report.summary = { total: Object.keys(report.checks).length, passed: Object.values(report.checks).filter((row) => row.status === 'PASS').length, failed: Object.values(report.checks).filter((row) => row.status === 'FAIL').length };
fs.writeFileSync(path.join(outDir, `validation-report-${engineName}.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report.summary));
if (report.fatal || report.summary.failed) process.exit(1);
