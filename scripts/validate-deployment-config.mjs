/* eslint-disable no-undef */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = new URL('..', import.meta.url).pathname;
const report = { checks: {} };
const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const dist = path.join(root, '.tmp/connected-site');
const staticLocal = path.join(root, '.tmp/static-local-site');
const sw = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
const files = fs.readdirSync(path.join(dist, 'assets')).filter((file) => !file.endsWith('.map'));

function sourceToRegExp(source) {
  if (source.endsWith('(.*)')) {
    const prefix = source.slice(0, -4).replace(/[.*+?^${}|[\]\\]/g, '\\$&');
    return new RegExp(`^${prefix}.*$`);
  }
  return new RegExp(`^${source.replace(/[.*+?^${}|[\]\\]/g, '\\$&')}$`);
}
function effectiveHeader(pathname, key) {
  let value = null;
  for (const entry of config.headers ?? []) {
    if (!sourceToRegExp(entry.source).test(pathname)) continue;
    const header = entry.headers.find((row) => row.key.toLowerCase() === key.toLowerCase());
    if (header) value = header.value;
  }
  return value;
}

report.checks.vercelBuildShape = {
  status: config.installCommand?.includes('--frozen-lockfile') && config.buildCommand === 'corepack pnpm --filter @form/web build && node scripts/package-infrastructure-artifact.mjs connected' && config.outputDirectory === '.tmp/connected-site' ? 'PASS' : 'FAIL',
  installCommand: config.installCommand,
  buildCommand: config.buildCommand,
  outputDirectory: config.outputDirectory
};
const spaRule = config.rewrites?.find(rule => rule.destination === '/index.html');
const spa = spaRule && new RegExp(`^${spaRule.source}$`);
report.checks.spaRewrite = { status: spa?.test('/today') && !spa.test('/api') && !spa.test('/api/account') ? 'PASS' : 'FAIL', rewrites: config.rewrites };
report.checks.securityHeaders = {
  status: ['content-security-policy', 'x-content-type-options', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy', 'strict-transport-security'].every((key) => effectiveHeader('/today', key)) ? 'PASS' : 'FAIL',
  csp: effectiveHeader('/today', 'content-security-policy')
};
report.checks.cachePolicy = {
  status: effectiveHeader('/sw.js', 'cache-control')?.includes('no-store') && effectiveHeader('/manifest.webmanifest', 'cache-control') === 'no-cache' && effectiveHeader('/assets/index-test.js', 'cache-control')?.includes('immutable') && effectiveHeader('/today', 'cache-control') === 'no-cache' && effectiveHeader('/api/health', 'cache-control') === 'no-store' ? 'PASS' : 'FAIL',
  sw: effectiveHeader('/sw.js', 'cache-control'),
  manifest: effectiveHeader('/manifest.webmanifest', 'cache-control'),
  asset: effectiveHeader('/assets/index-test.js', 'cache-control'),
  spaRoute: effectiveHeader('/today', 'cache-control')
};
report.checks.compiledAssetPrecache = {
  status: files.length > 0 && files.every((file) => sw.includes(`/assets/${file}`)) ? 'PASS' : 'FAIL',
  assets: files
};
function cleanArtifact(directory, kind) {
  const actual = fs.readdirSync(directory, { recursive: true, withFileTypes: true });
  const blocked = actual.filter(entry => entry.name === 'api' || entry.name === 'test-utils.js' || entry.name.endsWith('.map') || entry.isSymbolicLink());
  const inventory = JSON.parse(fs.readFileSync(path.join(root, '.tmp', `${kind}-integrity.json`), 'utf8'));
  return blocked.length === 0 && inventory.files.length === actual.filter(entry => entry.isFile()).length &&
    inventory.files.every(entry => {
      const bytes = fs.readFileSync(path.join(directory, entry.file));
      return entry.bytes === bytes.length && entry.sha256 === createHash('sha256').update(bytes).digest('hex');
    }) &&
    !fs.readFileSync(path.join(directory, 'sw.js'), 'utf8').includes('https://');
}
report.checks.staticRuntimeBoundary = { status: cleanArtifact(staticLocal, 'static-local') ? 'PASS' : 'FAIL' };
report.checks.connectedStaticBoundary = { status: cleanArtifact(dist, 'connected') ? 'PASS' : 'FAIL' };
fs.writeFileSync(path.join(root, '.tmp/deployment-config-validation-results.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report.checks, null, 2));
if (Object.values(report.checks).some((check) => check.status !== 'PASS')) process.exitCode = 1;
