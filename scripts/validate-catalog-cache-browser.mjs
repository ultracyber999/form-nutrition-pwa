/* eslint-disable no-undef */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProductionServer } from './serve-production.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const playwright = require('playwright');
const dist = path.resolve(process.env.FORM_DIST ?? path.join(root, 'apps/web/dist'));
const baselineDist = process.env.FORM_BENCH_BASELINE_DIST;
const engines = (process.env.FORM_BENCH_ENGINES ?? 'chromium,webkit').split(',');
const catalog = '/catalog/usda-fdc-core-2026-01.jsonl.gz';
const manifest = '/catalog/usda-fdc-core-2026-01-manifest.json';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'form-catalog-cache-'));
const changedShell = 'form-shell-build-aa0000000000';
const changedCatalog = 'form-catalog-build-cc0000000000';

async function verify(engine, artifactDir, splitCatalog) {
  const production = createProductionServer(artifactDir).listeners('request')[0];
  const worker = fs.readdirSync(path.join(artifactDir, 'assets')).find((asset) => /^bundled-catalog\.worker-.*\.js$/.test(asset));
  const sw = fs.readFileSync(path.join(artifactDir, 'sw.js'), 'utf8');
  const variants = [
    sw,
    sw.replace(/form-shell-build-[a-f0-9]{12}/, changedShell),
    sw.replace(/form-shell-build-[a-f0-9]{12}/, 'form-shell-build-bb0000000000')
      .replace(/form-catalog-build-[a-f0-9]{12}/, changedCatalog)
  ];
  const expectedGzipSha256 = createHash('sha256').update(fs.readFileSync(path.join(artifactDir, catalog))).digest('hex');
  const requests = [0, 0, 0];
  const durations = [];
  let revision = 0;
  const server = createServer((request, response) => {
    if (request.url === '/verify') {
      response.setHeader('content-type', 'text/html');
      response.end('<!DOCTYPE html><meta charset="utf-8"><title>Cache verification</title>');
    } else if (request.url === '/sw.js') {
      response.writeHead(200, { 'content-type': 'application/javascript', 'cache-control': 'no-store' });
      response.end(variants[revision]);
    } else if (request.url === catalog || request.url === manifest) {
      if (request.url === catalog) requests[revision] += 1;
      // Force any network request to reach this counter, independently of the HTTP cache.
      response.writeHead(200, { 'content-type': request.url === catalog ? 'application/gzip' : 'application/json', 'cache-control': 'no-store' });
      fs.createReadStream(path.join(artifactDir, request.url)).pipe(response);
    } else production(request, response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let context;
  try {
    context = await playwright[engine].launchPersistentContext(fs.mkdtempSync(path.join(work, `${engine}-`)), { headless: true });
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/verify`);
    await page.evaluate(async () => {
      await caches.open('other-app-cache');
      const start = performance.now();
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      await navigator.serviceWorker.ready;
      return start;
    }).then(async (start) => {
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      durations.push(await page.evaluate((started) => performance.now() - started, start));
    });
    assert.equal(requests[0], 1, 'Initial install fetches the pinned package');
    const initialCaches = await page.evaluate(() => caches.keys());
    const initialCatalogCache = initialCaches.find((key) => key.startsWith('form-catalog-build-'));
    assert.equal(Boolean(initialCatalogCache), splitCatalog);

    const installRevision = async (number, expectedCache) => {
      revision = number;
      const start = await page.evaluate(async () => {
        const started = performance.now();
        const registration = await navigator.serviceWorker.getRegistration();
        await registration.update();
        return started;
      });
      await page.waitForFunction(async (name) => (await caches.keys()).includes(name), expectedCache);
      await page.waitForFunction(async () => (await caches.keys()).filter((key) => key.startsWith('form-shell-')).length === 1);
      durations.push(await page.evaluate((started) => performance.now() - started, start));
    };
    await installRevision(1, changedShell);
    assert.equal(requests[1], splitCatalog ? 0 : 1, 'Shell-only update catalog requests');
    if (splitCatalog) {
      assert((await page.evaluate(() => caches.keys())).includes(initialCatalogCache), 'Shell update preserves the catalog cache');
      await installRevision(2, changedCatalog);
      assert.equal(requests[2], 1, 'New catalog revision reloads the package');
      const caches = await page.evaluate(() => globalThis.caches.keys());
      assert(caches.includes('other-app-cache') && !caches.includes(initialCatalogCache), 'Upgrade cleans only obsolete FORM caches');
    }

    // Stop the entire HTTP server so this also works in WebKit builds with no offline emulation.
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    const offline = await page.evaluate(async ({ catalogPath, manifestPath, workerPath }) => {
      const gzip = await (await fetch(catalogPath)).arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', gzip);
      const gzipSha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
      const { rowCount } = await (await fetch(manifestPath)).json();
      if (!workerPath) return { gzipSha256, rowCount };
      const activation = await new Promise((resolve, reject) => {
        const worker = new Worker(workerPath, { type: 'module' });
        worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || 'Offline worker failed')); };
        worker.onmessage = ({ data }) => {
          worker.terminate();
          if (data.error) reject(new Error(data.error)); else resolve(data.result);
        };
        worker.postMessage('form-offline-cache-verification');
      });
      return { gzipSha256, rowCount, activation };
    }, { catalogPath: catalog, manifestPath: manifest, workerPath: worker ? `/assets/${worker}` : null });
    assert.equal(offline.gzipSha256, expectedGzipSha256);
    assert.equal(offline.rowCount, 13649);
    if (splitCatalog) assert.equal(offline.activation?.activated, 13649, 'Worker activates from the offline precache');
    return { requests, durationsMs: durations, offline };
  } finally {
    await context?.close();
    if (server.listening) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
}

const results = {};
const failures = [];
try {
  for (const engine of engines) {
    try {
      assert(['chromium', 'webkit'].includes(engine));
      results[engine] = {};
      if (baselineDist) results[engine].baseline = await verify(engine, path.resolve(baselineDist), false);
      results[engine].splitCatalog = await verify(engine, dist, true);
    } catch (error) {
      failures.push({ engine, error: error.message });
    }
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify({ results, failures }, null, 2));
if (failures.length) process.exitCode = 1;
