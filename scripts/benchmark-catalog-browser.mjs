/* eslint-disable no-undef */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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
const env = process.env;
const source = path.resolve(env.FORM_BENCH_SOURCE ?? root);
const dist = path.resolve(env.FORM_DIST ?? path.join(root, 'apps/web/dist'));
const output = path.resolve(env.FORM_BENCH_OUTPUT ?? path.join(root, '.tmp/catalog-performance.json'));
const engines = (env.FORM_BENCH_ENGINES ?? 'chromium,webkit').split(',');
const sizes = (env.FORM_BENCH_SIZES ?? '13649,25000,100000').split(',').map(Number);
const trials = Number(env.FORM_BENCH_TRIALS ?? 3);
const rounds = Number(env.FORM_BENCH_ROUNDS ?? 3);
const useWorker = env.FORM_BENCH_WORKER === '1';
const repeatActivation = env.FORM_BENCH_REPEAT !== '0';
assert(engines.length && engines.every((engine) => ['chromium', 'webkit'].includes(engine)));
assert(sizes.length && sizes.every((size) => [13649, 25000, 100000].includes(size)));
for (const count of [trials, rounds]) assert(Number.isSafeInteger(count) && count > 0);

const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'catalog/usda-fdc-core-2026-01-manifest.json')));
const compressed = fs.readFileSync(path.join(dist, 'catalog/usda-fdc-core-2026-01.jsonl.gz'));
const sha = (value) => createHash('sha256').update(value).digest('hex');
assert.equal(sha(compressed), manifest.gzipSha256);
assert.equal(manifest.rowCount, 13649);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'form-catalog-benchmark-'));
const bundle = path.join(work, 'benchmark.js');
const esbuild = fs.readdirSync(path.join(root, 'node_modules/.pnpm')).find((name) => name.startsWith('esbuild@'));
assert(esbuild, 'Install the frozen workspace dependencies first');
execFileSync(path.join(root, 'node_modules/.pnpm', esbuild, 'node_modules/esbuild/bin/esbuild'), [
  path.join(root, 'scripts/catalog-performance-entry.js'),
  ...['data', 'contracts', 'domain', 'test-data'].map((pkg) => `--alias:@form/${pkg}=${path.join(source, 'packages', pkg, 'src/index.ts')}`),
  '--bundle', '--target=es2022', '--platform=browser', `--outfile=${bundle}`
], { stdio: 'inherit' });
const assets = fs.readdirSync(path.join(dist, 'assets'));
const worker = assets.find((asset) => /^bundled-catalog\.worker-.*\.js$/.test(asset));
if (useWorker && !worker) throw new Error('Build the worker-enabled production dist first');
const serve = createProductionServer(dist).listeners('request')[0];
const server = createServer((request, response) => {
  if (request.url === '/benchmark') {
    response.setHeader('content-type', 'text/html; charset=utf-8');
    response.end('<!DOCTYPE html><meta charset="utf-8"><title>Catalog benchmark</title><script src="/benchmark.js"></script>');
  } else if (request.url === '/benchmark.js') {
    response.setHeader('content-type', 'text/javascript');
    fs.createReadStream(bundle).pipe(response);
  } else {
    serve(request, response);
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const latency = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const pct = (p) => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(2));
  return { n: sorted.length, p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) };
};
function summarize(records) {
  const summarizePhase = (samples) => ({
    elapsedMs: latency(samples.map((phase) => phase.elapsedMs)),
    maxTimerDelayMs: latency(samples.map((phase) => phase.maxTimerDelayMs)),
    longTaskCount: samples[0].longTasksMs === null ? null : latency(samples.map((phase) => phase.longTasksMs.length)),
    longestLongTaskMs: samples[0].longTasksMs === null ? null : Math.max(0, ...samples.flatMap((phase) => phase.longTasksMs)),
    heapAfterBytes: samples[0].heapAfterBytes === null ? null : latency(samples.map((phase) => phase.heapAfterBytes))
  });
  const queries = records[0].warm.slice(0, 7).map((phase) => phase.value.query);
  const warm = records.flatMap((record) => record.warm);
  return {
    phases: Object.fromEntries(Object.keys(records[0].phases).map((name) => [name, summarizePhase(records.map((record) => record.phases[name]))])),
    warmSearch: summarizePhase(warm),
    warmByQuery: Object.fromEntries(queries.map((query) => [query, summarizePhase(warm.filter((phase) => phase.value.query === query))]))
  };
}

const report = {
  generatedAt: new Date().toISOString(),
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: source, encoding: 'utf8' }).trim(),
  repositoryBundleSha256: sha(fs.readFileSync(bundle)),
  workerSha256: useWorker ? sha(fs.readFileSync(path.join(dist, 'assets', worker))) : null,
  environment: { platform: os.platform(), release: os.release(), distro: fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="(.*)"$/m)?.[1],
    arch: os.arch(), cpu: os.cpus()[0].model, logicalCpus: os.cpus().length, availableParallelism: os.availableParallelism(),
    ramBytes: os.totalmem(), node: process.version, playwright: require('playwright/package.json').version, headless: true },
  configuration: { engines, sizes, trials, rounds, useWorker, repeatActivation, bundledGzipSha256: manifest.gzipSha256 },
  results: {}, failures: []
};
try {
  for (const engine of engines) {
    const cases = {};
    report.results[engine] = cases;
    for (const size of sizes) {
      const records = [];
      cases[size] = { records };
      for (let trial = 1; trial <= trials; trial++) {
        const profile = fs.mkdtempSync(path.join(work, `${engine}-${size}-`));
        let context;
        try {
          context = await playwright[engine].launchPersistentContext(profile, {
            headless: true,
            ...(engine === 'chromium' ? { args: ['--enable-precise-memory-info'] } : {})
          });
          await context.route('**/*', (route) => route.request().url().startsWith(`${origin}/`) ? route.continue() : route.abort());
          const page = context.pages()[0] ?? await context.newPage();
          await page.goto(`${origin}/benchmark`);
          const userAgent = await page.evaluate(() => navigator.userAgent);
          const record = await page.evaluate((options) => globalThis.runCatalogPerformance(options), {
            size, rounds, repeatActivation, workerUrl: size === 13649 && useWorker ? `/assets/${worker}` : null
          });
          // Store checksums of ordered results to make semantic comparisons reproducible.
          for (const sample of [record.phases.coldSearch, ...record.warm]) {
            const { query, ids } = sample.value;
            sample.value = { query, matches: ids.length, orderedIdsSha256: sha(JSON.stringify(ids)) };
          }
          records.push({ trial, userAgent, ...record });
          console.log(`${engine} ${size} trial ${trial} passed`);
        } catch (error) {
          report.failures.push({ engine, size, trial, error: error.message });
          console.error(`${engine} ${size} trial ${trial} failed: ${error.message}`);
          break;
        } finally {
          await context?.close();
          fs.rmSync(profile, { recursive: true, force: true });
        }
      }
      if (records.length) cases[size].summary = summarize(records);
    }
  }
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
}
if (report.failures.length) process.exitCode = 1;
