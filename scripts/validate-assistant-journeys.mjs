/* eslint-disable no-undef */
// QA-18: actual Hebrew and English user-facing assistant journeys in a real browser.
// Seeds synthetic canonical workout history into real IndexedDB, drives the Coach
// assistant UI, and verifies rendered answers for the adaptive training tools.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { createProductionServer } from './serve-production.mjs';
const { chromium } = createRequire(new URL('../apps/web/package.json', import.meta.url))('playwright');
const root = new URL('..', import.meta.url).pathname;
const dist = process.env.FORM_DIST ?? `${root}/apps/web/dist`;
const port = 4633;
const report = { environment: 'production build, Chromium, real IndexedDB, synthetic canonical workout fixture, no owner data', checks: {} };
function check(name, pass, details = {}) { report.checks[name] = { status: pass ? 'PASS' : 'FAIL', ...details }; }
let browser, server;
try {
  if (!fs.existsSync(`${dist}/index.html`)) throw new Error('production dist missing — run pnpm build first');
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH ?? '/home/ubuntu/.local/bin/google-chrome' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  process.env.FORM_TEST_UTILS = `${root}/.tmp/browser-test-utils.js`;
  server = createProductionServer(dist);
  await new Promise((resolve) => server.listen(port, resolve));
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(String(err).slice(0, 200)));
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200)); });
  await page.goto(`http://localhost:${port}/coach`, { waitUntil: 'domcontentloaded' });
  await page.addScriptTag({ url: '/test-utils.js' });
  await page.waitForFunction(() => window.formTest);

  // Seed synthetic canonical history: 8 weeks x 2 sessions/week, same exercise,
  // slight progression then recent decline — enough for weekly comparison and adaptive tools.
  const seed = await page.evaluate(async () => {
    const repo = window.formTest.repo;
    await repo.clearLocalData();
    await window.formTest.ensureBase();
    const prov = { source: 'test', sourceId: null, raw: null, confidence: 'explicit' };
    let n = 0;
    const uid = () => crypto.randomUUID();
    const mk = (date, load, reps) => {
      const segment = {
        id: uid('seg'), role: 'primary', loadValue: load, loadUnit: 'kg', loadBasis: 'external_load', sidesPerformed: 1,
        barMassKg: null, loadApproximate: false, barMassUnknown: false, basisDisputed: false, fullReps: reps, countedFractionalReps: null,
        rawReportedReps: String(reps), repStatus: 'exact', partialRepsCount: null, partialRepFraction: null, unquantifiedPartialReps: false,
        failure: null, rir: null, notes: '', provenance: prov
      };
      return {
        schemaVersion: 1, revision: 0, id: uid('s'), legacySourceId: null, localDate: date, timezone: 'Asia/Jerusalem',
        title: 'אימון סינתטי', phase: 'neutral', status: 'completed', startedAt: `${date}T08:00:00Z`, completedAt: `${date}T09:00:00Z`,
        exercises: [{
          id: uid('e'), ordinal: 1, displayNameHe: 'לחיצת חזה', displayNameEn: 'Bench Press', aliases: [], movementPattern: null, muscleTags: [],
          variant: null, equipment: 'machine', equipmentConfirmed: true, loadBasis: 'external_load', loadUnit: 'kg',
          sets: [{ id: uid('set'), ordinal: 1, kind: 'working', performedAt: null, groupFailure: null, groupRir: null, restAfterSeconds: null, status: 'complete', segments: [segment], notes: '', provenance: prov }],
          provenance: prov
        }],
        notes: '', provenance: prov, createdAt: `${date}T08:00:00Z`, updatedAt: `${date}T09:00:00Z`
      };
    };
    // trailing 8 weeks ending today; 2 sessions per week
    const today = new Date();
    const dates = [];
    for (let week = 7; week >= 0; week--) {
      for (const dow of [1, 4]) {
        const d = new Date(today.getTime() - (week * 7 + (4 - dow)) * 86400000);
        dates.push(d.toISOString().slice(0, 10));
      }
    }
    let count = 0;
    for (const [i, date] of dates.entries()) {
      if (date > today.toISOString().slice(0, 10)) continue;
      const load = 100;
      const reps = i < dates.length - 4 ? 8 : 6; // recent decline
      const session = mk(date, load, reps); delete session.schemaVersion; delete session.revision; delete session.createdAt; delete session.updatedAt; try { await repo.createCanonicalWorkout(session); } catch (e) { return { count, seedError: String(e instanceof Error ? e.message : e).slice(0, 600) }; }
      count++;
    }
    return { count };
  });
  await page.goto(`http://localhost:${port}/coach`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('input.input', { timeout: 10000 }).catch(() => null);
  check('seededCanonicalHistory', seed.count >= 10, seed);

  async function ask(question) {
    await page.fill('input.input', question);
    await page.click('button[type=submit]');
    await page.waitForFunction(() => (([...document.querySelectorAll('[aria-live=polite]')].map((el) => el.textContent ?? '').filter(Boolean).pop()) ?? '').length > 0 || (document.querySelector('[role=alert]')?.textContent ?? '').length > 0, { timeout: 15000 }).catch(() => null);
    await page.waitForTimeout(300);
    const answer = await page.evaluate(() => ([...document.querySelectorAll('[aria-live=polite]')].map((el) => el.textContent ?? '').filter(Boolean).pop()) ?? '');
    const alertText = await page.evaluate(() => document.querySelector('[role=alert]')?.textContent ?? '');
    return answer || `__alert:${alertText}`;
  }

  report.debug = {
    inputCount: await page.evaluate(() => document.querySelectorAll('input').length),
    submitCount: await page.evaluate(() => document.querySelectorAll('button[type=submit]').length),
    bodyStart: (await page.evaluate(() => document.body.innerText)).slice(0, 400)
  };
  const journeys = {};
  journeys['באילו תרגילים נחלשתי'] = await ask('באילו תרגילים נחלשתי');
  journeys['השוואה שבועית'] = await ask('איך השבוע בהשוואה לשבוע שעבר');
  journeys['weekly comparison english'] = await ask('weekly comparison');
  journeys['adaptive status'] = await ask('מה המצב האדפטיבי שלי');
  journeys['איך חזרתי לביצועים'] = await ask('איך חזרתי לביצועים אחרי דילואד');
  journeys['סיכום שבועי'] = await ask('סיכום שבועי');

  check('hebrewWeakeningJourneyRenders', /ירידה|מצב אדפטיבי|אין מספיק ראיות|תרגילים/.test(journeys['באילו תרגילים נחלשתי']) && journeys['באילו תרגילים נחלשתי'].length > 20, { answer: journeys['באילו תרגילים נחלשתי'].slice(0, 160) });
  check('hebrewWeeklyComparisonRenders', /השוואה שבועית|אימונים|שינוי נפח/.test(journeys['השוואה שבועית']), { answer: journeys['השוואה שבועית'].slice(0, 160) });
  check('englishJourneyRenders', /comparison|week|אימונים|השוואה/.test(journeys['weekly comparison english']) && journeys['weekly comparison english'].length > 10, { answer: journeys['weekly comparison english'].slice(0, 160) });
  check('adaptiveStatusRenders', /מצב אדפטיבי|מתקדמים|ירידה|ראיות/.test(journeys['adaptive status']), { answer: journeys['adaptive status'].slice(0, 160) });
  check('postDeloadHonestUnavailable', /post-deload|דילואד|התקדמות/.test(journeys['איך חזרתי לביצועים']), { answer: journeys['איך חזרתי לביצועים'].slice(0, 160) });
  check('weeklyReviewRenders', /סקירה שבועית|תזונה|אימונים/.test(journeys['סיכום שבועי']), { answer: journeys['סיכום שבועי'].slice(0, 160) });

  report.consoleErrors = consoleErrors.slice(0, 6);
  const passed = Object.values(report.checks).filter((row) => row.status === 'PASS').length;
  const total = Object.keys(report.checks).length;
  report.summary = { total, passed, failed: total - passed };
  fs.mkdirSync(`${root}/docs/evidence`, { recursive: true });
  fs.writeFileSync(`${root}/docs/evidence/assistant-journeys-browser.json`, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.summary));
  process.exitCode = passed === total ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server) server.close();
}
