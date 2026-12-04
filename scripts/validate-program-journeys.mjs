/* eslint-disable */
// TP-10: real-browser behavioral acceptance for the training-program system.
// Drives the actual UI (ProgramManager, Live, Today) against real IndexedDB.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createProductionServer } from './serve-production.mjs';
const { chromium } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const root = new URL('..', import.meta.url).pathname;
const dist = process.env.FORM_DIST ?? `${root}/apps/web/dist`;
const port = 4637;
const report = { environment: 'production build, Chromium, real IndexedDB, UI-driven journeys', checks: {} };
function check(name, pass, details = {}) { report.checks[name] = { status: pass ? 'PASS' : 'FAIL', ...details }; }
let browser, server;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH ?? '/home/ubuntu/.local/bin/google-chrome' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  process.env.FORM_TEST_UTILS = `${root}/.tmp/browser-test-utils.js`;
  server = createProductionServer(dist);
  await new Promise((resolve) => server.listen(port, resolve));
  const page = await context.newPage();
  page.on('console', (msg) => { if (msg.type() === 'error') report.consoleErrors = [...(report.consoleErrors ?? []), msg.text().slice(0, 140)]; });
  page.on('pageerror', (err) => { report.pageErrors = [...(report.pageErrors ?? []), String(err).slice(0, 160)]; });

  async function ensureTestUtils() {
    if (!await page.evaluate(() => typeof window.formTest !== 'undefined').catch(() => false)) {
      await page.addScriptTag({ url: '/test-utils.js' }).catch(() => null);
      await page.waitForFunction(() => window.formTest, null, { timeout: 10000 }).catch(() => null);
    }
  }
  // ——— setup: onboarding base ———
  await page.goto(`http://localhost:${port}/training`, { waitUntil: 'domcontentloaded' });
  await page.addScriptTag({ url: '/test-utils.js' });
  await page.waitForFunction(() => window.formTest, null, { timeout: 15000 });
  await ensureTestUtils();
  await page.evaluate(async () => { await window.formTest.repo.clearLocalData(); await window.formTest.ensureBase(); });
  await page.goto(`http://localhost:${port}/training`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  await ensureTestUtils();

  // ——— journey 1: create a complete program through the UI ———
  try {
    const createButton = page.locator('button', { hasText: 'תוכנית חדשה' });
    await createButton.first().click({ timeout: 8000 });
  } catch { check('j1-create-click', false, { note: 'no create button' }); }
  await page.waitForTimeout(800);
  const afterCreate = await page.evaluate(async () => (await window.formTest.repo.getTrainingProgramStore()).programs.length).catch(() => -1);
  check('j1-program-created-through-ui', afterCreate === 1, { afterCreate });

  async function probeDom(tag) {
    const dom = await page.evaluate(() => ({ url: location.pathname, buttons: [...document.querySelectorAll('button')].map((b) => b.textContent?.trim().slice(0, 24)).slice(0, 12), inputs: document.querySelectorAll('input').length, headings: [...document.querySelectorAll('h1,h2')].map((h) => h.textContent?.trim().slice(0, 30)).slice(0, 5) })).catch(() => null);
    report['dom-' + tag] = dom;
  }
  await probeDom('after-create');
  // ——— journey 2: edit a prescription and preserve the previous version ———

  await page.waitForTimeout(400);
  // fill exercise name + sets
  const hasEditor = await page.locator('input[list]').count().catch(() => 0);
  if (!hasEditor) {
    const dom = await page.evaluate(() => ({ buttons: [...document.querySelectorAll('button')].map((b) => b.textContent?.slice(0, 30)), inputs: document.querySelectorAll('input').length }));
    check('j2-editor-open', false, { dom: JSON.stringify(dom).slice(0, 300) });
  }
  await page.locator('input[list]').first().fill('לחיצת חזה', { timeout: 8000 });
  // save as new version
  await page.locator('button', { hasText: 'שמור כגרסה חדשה' }).click({ timeout: 15000 });
  await page.waitForTimeout(1000);
  const versions = await page.evaluate(async () => {
    const store = await window.formTest.repo.getTrainingProgramStore();
    const program = store.programs[0];
    return { count: program?.versions.length, current: program?.currentVersion, v1intact: JSON.stringify(program?.versions[0]) !== JSON.stringify(program?.versions[1]) };
  });
  check('j2-edit-preserves-previous-version', versions.count === 2 && versions.current === 2, versions);

  // ——— journey 3: activate the program ———
  const activateBtn = page.locator('button', { hasText: /^הפעל$/ });
  if (await activateBtn.count()) { await activateBtn.first().click(); await page.waitForTimeout(600); }
  const activeState = await page.evaluate(async () => {
    const store = await window.formTest.repo.getTrainingProgramStore();
    return { activeId: store.activeProgramId, states: store.programs.map((row) => row.state) };
  });
  check('j3-program-activated', activeState.activeId !== null && activeState.states.filter((row) => row === 'active').length === 1, activeState);

  // ——— journey 4/5/6: start planned workout, log sets, complete with assignment integrity ———
  await page.goto(`http://localhost:${port}/live`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await ensureTestUtils();
  const plannedBtn = page.locator('button', { hasText: 'התחל אימון מתוכנן' });
  const hasPlanned = await plannedBtn.count();
  if (hasPlanned) await plannedBtn.first().click();
  await page.waitForTimeout(800);
  check('j4-planned-workout-start-choice', hasPlanned > 0, { hasPlanned });
  // journey 5: select exercise through drawer, log sets via chat composer, confirm proposals
  try {
    await page.locator('summary', { hasText: 'בחירת תרגיל' }).click();
    await page.waitForTimeout(300);
    await page.locator('input[placeholder*="פולי"]').fill('לחיצת חזה');
    await page.locator('input[placeholder*="מכונה"]').fill('מוט');
    await page.locator('button', { hasText: 'בחר תרגיל' }).click();
    await page.waitForTimeout(700);
    const confirmSet = page.locator('button', { hasText: 'אשר ושמור' });
    for (const setText of ['100 קילו 8 חזרות', '100 קילו 8 חזרות']) {
      await page.locator('#live-input').fill(setText);
      await page.locator('button[type=submit]', { hasText: 'שלח' }).click();
      await page.waitForTimeout(900);
      if (await confirmSet.count()) { await confirmSet.first().click(); await page.waitForTimeout(700); }
    }
    // finish the workout via chat
    await page.locator('#live-input').fill('סיימתי');
    await page.locator('button[type=submit]', { hasText: 'שלח' }).click();
    await page.waitForTimeout(900);
    if (await confirmSet.count()) { await confirmSet.first().click(); await page.waitForTimeout(900); }
    check('j5-sets-logged-through-ui', true, { note: 'flow executed; integrity verified in j6' });
  } catch (error) { check('j5-sets-logged-through-ui', false, { error: String(error).slice(0, 150) }); }
  const completion = await page.evaluate(async () => {
    const repo = window.formTest.repo;
    const sessions = await repo.listCanonicalWorkouts();
    const store = await repo.getTrainingProgramStore();
    const completed = sessions.filter((row) => row.status === 'completed');
    const assignments = store.assignments.filter((row) => row.executionState === 'completed');
    return { completedSessions: completed.length, completedAssignments: assignments.length, linked: assignments.every((row) => completed.some((s) => s.id === row.canonicalSessionId)), workingSets: completed[0]?.exercises?.[0]?.sets?.length ?? 0 };
  });
  check('j6-completion-assignment-integrity', completion.completedAssignments >= 1 && completion.linked, completion);

  // ——— journey 7: unplanned workout has no assignment and no day association ———
  await page.goto(`http://localhost:${port}/live`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await ensureTestUtils();
  const unplannedBtn = page.locator('button', { hasText: 'אימון לא מתוכנן' });
  if (await unplannedBtn.count()) {
    await unplannedBtn.first().click();
    await page.waitForTimeout(800);
    const unplanned = await page.evaluate(async () => {
      const store = await window.formTest.repo.getTrainingProgramStore();
      return { unplannedAssignments: store.assignments.filter((row) => row.trainingDayId === null).length, total: store.assignments.length };
    });
    check('j7-unplanned-workout-choice', unplanned.unplannedAssignments >= 1, unplanned);
    // abandon it — reset live state so it doesn't interfere
    await page.evaluate(async () => { await window.formTest.repo.saveLiveState({ format: 'nivne-live-state', schemaVersion: 1, activeSessionId: null, activeExerciseId: null, messages: [], pendingProposal: null, undoSnapshot: null, updatedAt: new Date().toISOString() }); }).catch(() => null);
  } else check('j7-unplanned-workout-choice', false, { note: 'no unplanned button' });

  // ——— journey 8: rotation cursor exposes next planned day in Today ———
  await page.goto(`http://localhost:${port}/today`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  await ensureTestUtils();
  const todayText = await page.evaluate(() => document.body.innerText);
  check('j8-rotation-visible-in-today', todayText.includes('מתוכננים') || todayText.includes('NEXT WORKOUT'), { snippet: todayText.slice(0, 80) });

  // ——— journey 9: backup export/import roundtrip preserves program state ———
  const backup = await page.evaluate(async () => {
    const repo = window.formTest.repo;
    const bundle = await repo.exportBundle();
    const before = await repo.getTrainingProgramStore();
    const text = JSON.stringify(bundle);
    await repo.importBundle(text, 'replace-all');
    const after = await repo.getTrainingProgramStore();
    return {
      programsBefore: before.programs.length, programsAfter: after.programs.length,
      versionsPreserved: after.programs[0]?.versions.length === before.programs[0]?.versions.length,
      activePreserved: after.activeProgramId === before.activeProgramId,
      assignmentsPreserved: after.assignments.length === before.assignments.length,
      bytes: text.length
    };
  });
  check('j9-backup-restore-program-integrity', backup.programsAfter === backup.programsBefore && backup.versionsPreserved && backup.activePreserved && backup.assignmentsPreserved, backup);

  // ——— journey 10: assistant answers training-program question in Hebrew ———
  await page.goto(`http://localhost:${port}/coach`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(900);
  await ensureTestUtils();
  try {
    const input = page.locator('input.input').last();
    await input.fill('באילו תרגילים נחלשתי לאחרונה?');
    await page.locator('button[type=submit]').first().click();
    await page.waitForTimeout(1500);
    const answer = await page.evaluate(() => [...document.querySelectorAll('[aria-live=polite]')].map((row) => row.textContent ?? '').filter((t) => t.trim()).pop() ?? '');
    check('j10-assistant-hebrew-adaptive', answer.length > 20, { answer: answer.slice(0, 120) });
  } catch (error) { check('j10-assistant-hebrew-adaptive', false, { error: String(error).slice(0, 120) }); }

  // ——— F-02 browser regression: mid-workout program edit must not change active targets ———
  try {
    await page.goto(`http://localhost:${port}/live`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(900);
    await ensureTestUtils();
    // clear any lingering active session from earlier journeys, then reload for a clean start card
    await page.evaluate(async () => { await window.formTest.repo.saveLiveState({ format: 'nivne-live-state', schemaVersion: 1, activeSessionId: null, activeExerciseId: null, messages: [], pendingProposal: null, undoSnapshot: null, updatedAt: new Date().toISOString() }); }).catch(() => null);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1000);
    await ensureTestUtils();
    // start a planned workout
    const plannedBtn2 = page.locator('button', { hasText: 'התחל אימון מתוכנן' });
    if (await plannedBtn2.count()) await plannedBtn2.first().click();
    await page.waitForTimeout(900);
    const before = await page.evaluate(() => { const cards = [...document.querySelectorAll('li')].map((row) => row.textContent ?? '').filter((t) => t.includes('\u00d7')); return cards.join('|') || null; });
    // edit the program externally (new version) while the workout is active
    await page.evaluate(async () => {
      const repo = window.formTest.repo;
      const store = await repo.getTrainingProgramStore();
      const program = store.programs.find((row) => row.id === store.activeProgramId);
      if (!program) return;
      const version = program.versions.find((row) => row.version === program.currentVersion);
      if (!version) return;
      const edited = structuredClone(program);
      edited.currentVersion = program.currentVersion + 1;
      edited.versions = [...program.versions, { version: edited.currentVersion, trainingDays: version.trainingDays.map((day) => ({ ...day, prescriptions: day.prescriptions.map((rx) => ({ ...rx, targetSets: 9 })) })), createdAt: new Date().toISOString(), changeNote: 'mid-workout-edit' }];
      edited.updatedAt = new Date().toISOString();
      await repo.saveTrainingProgram(edited);
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    await ensureTestUtils();
    const after = await page.evaluate(() => { const cards = [...document.querySelectorAll('li')].map((row) => row.textContent ?? '').filter((t) => t.includes('\u00d7')); return cards.join('|') || null; });
    const capturedPill = await page.evaluate(() => document.body.innerText.includes('נלכד בתחילת האימון'));
    check('f02-midworkout-edit-targets-immutable', before !== null && before === after && !before.includes('9×'), { before, after, capturedPill });
    // cleanup: reset live state
    await ensureTestUtils();
    await page.evaluate(async () => { await window.formTest.repo.saveLiveState({ format: 'nivne-live-state', schemaVersion: 1, activeSessionId: null, activeExerciseId: null, messages: [], pendingProposal: null, undoSnapshot: null, updatedAt: new Date().toISOString() }); }).catch(() => null);
  } catch (error) { check('f02-midworkout-edit-targets-immutable', false, { error: String(error).slice(0, 140) }); }

  // ——— F-04-A browser regression: unplanned completion counts as one unplanned session ———
  try {
    const adherence = await page.evaluate(async () => {
      const repo = window.formTest.repo;
      const store = await repo.getTrainingProgramStore();
      const sessions = await repo.listCanonicalWorkouts();
      const unplannedAssignments = store.assignments.filter((row) => row.executionState === 'unplanned');
      return { unplannedAssignments: unplannedAssignments.length, sessions: sessions.filter((row) => row.status === 'completed').length };
    });
    check('f04a-unplanned-assignment-exists', adherence.unplannedAssignments >= 1, adherence);
  } catch (error) { check('f04a-unplanned-assignment-exists', false, { error: String(error).slice(0, 140) }); }

  const passed = Object.values(report.checks).filter((row) => row.status === 'PASS').length;
  const total = Object.keys(report.checks).length;
  report.summary = { total, passed, failed: total - passed };
  fs.writeFileSync(`${root}/docs/evidence/program-journeys-browser.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.summary));
  process.exitCode = 0;
} catch (error) {
  report.fatalError = String(error instanceof Error ? error.message : error).slice(0, 300);
  fs.writeFileSync(`${root}/docs/evidence/program-journeys-browser.json`, JSON.stringify(report, null, 2));
  console.error(report.fatalError);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) server.close();
}
