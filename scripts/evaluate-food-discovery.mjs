/* eslint-disable no-undef */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { FoodDiscoveryService } from '../packages/data/src/food-search.ts';

const catalogDir = new URL('../apps/web/public/catalog/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('usda-fdc-core-2026-01-manifest.json', catalogDir)));
const compressed = readFileSync(new URL('usda-fdc-core-2026-01.jsonl.gz', catalogDir));
if (createHash('sha256').update(compressed).digest('hex') !== manifest.gzipSha256) {
  throw new Error('Catalog gzip hash differs from the pinned runtime manifest');
}
const foods = gunzipSync(compressed).toString('utf8').trim().split('\n').map(line => JSON.parse(line));
if (foods.length !== 13_649 || foods.length !== manifest.rowCount) throw new Error('Expected the complete 13,649-row runtime package');

const evaluationPath = process.env.FOOD_EVAL_DATA ?? './data/food-search-evaluation.json';
const data = JSON.parse(readFileSync(new URL(evaluationPath, import.meta.url)));
const rows = [];
const queries = new Set();
for (const group of data.groups) {
  const accepts = group.acceptable.map(pattern => new RegExp(pattern, 'iu'));
  const forbids = group.forbidden.map(pattern => new RegExp(pattern, 'iu'));
  if (accepts.length && !foods.some(food => accepts.some(pattern => pattern.test(food.name))
    && !forbids.some(pattern => pattern.test(food.name)))) {
    throw new Error(`No acceptable catalog row for ${group.id}`);
  }
  for (const pair of group.queries) {
    for (const lang of ['en', 'he']) {
      const query = pair[lang];
      if (typeof query !== 'string' || !query.trim() || queries.has(query)) throw new Error(`Missing or duplicate query in ${group.id}: ${query}`);
      queries.add(query);
      rows.push({ query, lang, accepts, forbids, status: group.status, preparation: group.preparation });
    }
  }
}
if (rows.length < 50) throw new Error('Expected at least 150 distinct reviewed queries');

const buildStarted = performance.now();
const service = new FoodDiscoveryService(foods);
const indexMs = performance.now() - buildStarted;
for (const row of rows) service.discover(row.query, 5);
const elapsed = [];
const failures = [];
const emptyStats = () => ({
  queries: 0, positive: 0, top1: 0, top5: 0, preparationQueries: 0, preparationCorrect: 0,
  ambiguityQueries: 0, ambiguityDetected: 0, falseAmbiguity: 0, statusCorrect: 0,
  negativeQueries: 0, negativeWithMatches: 0, falsePreselection: 0, forbiddenInTop5: 0, maxCandidates: 0,
});
const counts = { all: emptyStats(), en: emptyStats(), he: emptyStats() };
for (const row of rows) {
  const start = performance.now();
  const result = service.discover(row.query, 5);
  elapsed.push(performance.now() - start);
  const forbidden = match => row.forbids.some(pattern => pattern.test(match.food.name));
  const acceptable = match => !!match && !forbidden(match) && row.accepts.some(pattern => pattern.test(match.food.name));
  const hasForbidden = result.matches.some(forbidden);
  const top1 = acceptable(result.matches[0]);
  const top5 = result.matches.some(acceptable);
  const prepCorrect = top1 && !!result.matches[0]?.preparation.includes(row.preparation);
  for (const stats of [counts.all, counts[row.lang]]) {
    stats.queries++;
    stats.maxCandidates = Math.max(stats.maxCandidates, result.candidateCount);
    if (row.accepts.length) {
      stats.positive++;
      if (top1) stats.top1++;
      if (top5) stats.top5++;
    } else {
      stats.negativeQueries++;
      if (result.matches.length) stats.negativeWithMatches++;
    }
    if (row.preparation) {
      stats.preparationQueries++;
      if (prepCorrect) stats.preparationCorrect++;
    }
    if (row.status === 'ambiguous') {
      stats.ambiguityQueries++;
      if (result.status === 'ambiguous') stats.ambiguityDetected++;
    } else if (result.status === 'ambiguous') {
      stats.falseAmbiguity++;
    }
    if (result.status === row.status) stats.statusCorrect++;
    if (result.status === 'resolved' && (!top1 || row.status !== 'resolved' || (row.preparation && !prepCorrect))) stats.falsePreselection++;
    if (hasForbidden) stats.forbiddenInTop5++;
  }
  const misses = [
    row.accepts.length && !top1 ? 'top1' : null,
    row.accepts.length && !top5 ? 'top5' : null,
    hasForbidden ? 'forbidden' : null,
    row.preparation && !prepCorrect ? 'preparation' : null,
    row.status !== result.status ? 'status' : null,
  ].filter(Boolean);
  if (misses.length) failures.push({
    query: row.query, misses, expectedStatus: row.status, status: result.status,
    top: result.matches.map(match => match.food.name),
  });
}

elapsed.sort((a, b) => a - b);
const percentile = fraction => Number(elapsed[Math.ceil(elapsed.length * fraction) - 1].toFixed(4));
console.log(JSON.stringify({
  node: process.version, packageId: manifest.packageId, corpus: data.description,
  corpusPath: evaluationPath,
  catalogRows: foods.length, counts, indexMs: Number(indexMs.toFixed(3)),
  warmMs: { p50: percentile(0.50), p95: percentile(0.95), p99: percentile(0.99), max: percentile(1) },
  failures,
}, null, 2));

if (process.argv.includes('--check') && (counts.all.falsePreselection || counts.all.negativeWithMatches || counts.all.forbiddenInTop5
  || counts.all.ambiguityDetected !== counts.all.ambiguityQueries || counts.all.preparationCorrect !== counts.all.preparationQueries
  || counts.all.top1 / counts.all.positive < 0.95 || counts.all.top5 / counts.all.positive < 0.98)) process.exitCode = 1;
