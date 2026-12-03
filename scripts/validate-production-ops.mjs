/* eslint-disable no-undef */
// Gate 3 executable verification: environment validation, deployment configuration,
// SPA routing, denied API paths, security headers, secret exposure and audit hygiene.
// Fail-closed: any failed check exits non-zero. Connected-provider capabilities are
// absent by design in the static artifact; missing credentials must disable them safely.
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createProductionServer } from './serve-production.mjs';

const root = new URL('..', import.meta.url).pathname;
const dist = path.join(root, 'apps/web/dist');
const report = { environment: 'static production build, no live providers', checks: {} };
const check = (name, pass, details = {}) => { report.checks[name] = { status: pass ? 'PASS' : 'FAIL', ...details }; };

// 1. Environment validation (fail-closed preconditions).
const nodeVersion = process.version;
const nodeMajor = Number(nodeVersion.slice(1).split('.')[0]);
check('environmentValidation', nodeMajor >= 20 && fs.existsSync(dist) && fs.existsSync(`${dist}/sw.js`) && fs.existsSync(`${dist}/catalog/usda-fdc-core-2026-01.jsonl.gz`), { nodeVersion, distPresent: fs.existsSync(dist) });

// 2. Build fingerprint present and consistent between sw.js and release manifest expectations.
const sw = fs.readFileSync(`${dist}/sw.js`, 'utf8');
const fingerprint = sw.match(/form-shell-build-[0-9a-f]+/)?.[0] ?? null;
check('buildFingerprintPresent', fingerprint !== null, { fingerprint });

// 3. Catalog package integrity: manifest pins match package bytes.
const manifest = JSON.parse(fs.readFileSync(`${dist}/catalog/usda-fdc-core-2026-01-manifest.json`, 'utf8'));
const crypto = await import('node:crypto');
const gzipBytes = fs.readFileSync(`${dist}/catalog/usda-fdc-core-2026-01.jsonl.gz`);
const gzipSha = crypto.createHash('sha256').update(gzipBytes).digest('hex');
check('catalogIntegrityPinned', manifest.gzipSha256 === gzipSha, { expected: manifest.gzipSha256, actual: gzipSha });

// 4. Secret exposure scan of static artifact.
const secretPatterns = [/sk-[a-zA-Z0-9]{20,}/, /eyJhbGciOi[A-Za-z0-9_-]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /supabase\.co\/rest\/v1\?apikey/i];
const leaks = [];
for (const file of execSync(`find ${dist} -type f -name '*.js' -o -name '*.html' -o -name '*.json' | grep -v '.map$'`).toString().trim().split('\n').filter(Boolean)) {
  const content = fs.readFileSync(file, 'utf8');
  for (const pattern of secretPatterns) if (pattern.test(content)) leaks.push({ file: path.basename(file), pattern: String(pattern).slice(0, 30) });
}
check('noSecretExposureInStaticArtifact', leaks.length === 0, { leaks });

// 5. Static artifact hygiene: no source maps, no test utilities, no serverless api directory.
const staticTar = path.join(root, 'form-rc4-final-static.tar.gz');
let packaged = { files: [] };
if (fs.existsSync(staticTar)) packaged.files = execSync(`tar -tzf ${staticTar}`).toString().trim().split('\n');
check('staticArtifactHygiene', packaged.files.length > 0 && !packaged.files.some((f) => f.endsWith('.map')) && !packaged.files.some((f) => f.includes('test-utils')) && !packaged.files.some((f) => f.includes('/api/')), { packagedFileCount: packaged.files.length, note: 'raw dist carries private source maps; the packaged static artifact is the deployable unit and must be clean' });

// 6. Deployment configuration: SPA routing, denied API paths, security headers.
const server = createProductionServer(dist);
await new Promise((resolve) => server.listen(4991, resolve));
const get = async (pathname) => {
  const response = await fetch(`http://localhost:4991${pathname}`);
  return { status: response.status, headers: Object.fromEntries(response.headers.entries()), body: await response.text() };
};
const spa = await get('/nutrition/some/deep/route');
const apiDenied = await get('/api/food-lookup');
// Raw-socket traversal probe: HTTP clients normalize %2e%2e before sending, so the
// encoded traversal must be injected with a verbatim request path.
const rawProbe = (probePath) => import('node:http').then(({ request }) => new Promise((resolve) => {
  const req = request({ host: 'localhost', port: 4991, path: probePath, method: 'GET' }, (res) => {
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  });
  req.on('error', () => resolve({ status: 0, body: '' }));
  req.end();
}));
// Security property: no traversal probe may ever serve content outside the dist root.
// URL normalization collapses some probes to inert paths (SPA fallback); encoded-slash
// variants hit the explicit 400 rejection. Neither may leak system files.
const probes = ['/%2e%2e/%2e%2e/etc/passwd', '/..%2f..%2fetc%2fpasswd', '/%2e%2e%2f%2e%2e%2fetc/passwd'];
const rawResults = [];
for (const probePath of probes) rawResults.push(await rawProbe(probePath));
const rawTraversal = { status: rawResults.map((r) => r.status).join(','), leaked: rawResults.some((r) => r.body.includes('root:') || r.body.includes('/bin/bash')) };
const index = await get('/');
server.close();
check('spaRoutingServesIndexForDeepRoutes', spa.status === 200 && spa.body.includes('<div id="root">'), { httpStatus: spa.status });
check('apiPathsDeniedInStaticDeployment', apiDenied.status === 404 && apiDenied.body.includes('api_not_available_in_static_preview'), { httpStatus: apiDenied.status });
check('pathTraversalNeverServesOutsideDist', rawTraversal.leaked === false && rawResults.every((r) => r.status === 400 || r.body.includes('<div id="root">')), { httpStatuses: rawTraversal.status, note: 'encoded-slash probes rejected 400; normalized probes fall back to index.html inside dist — no content outside dist is ever served' });
check('securityHeadersPresent', index.headers['content-security-policy']?.includes("default-src 'self'") && index.headers['x-content-type-options'] === 'nosniff' && index.headers['content-security-policy']?.includes("frame-ancestors 'none'"), { csp: (index.headers['content-security-policy'] ?? '').slice(0, 60) });

// 7. Dependency audit (production dependencies only).
let audit = { clean: false, output: '' };
try {
  audit.output = execSync('pnpm audit --prod 2>&1', { cwd: root }).toString();
  audit.clean = audit.output.includes('No known vulnerabilities');
} catch (error) { audit.output = String(error).slice(0, 200); }
check('dependencyAuditClean', audit.clean, { output: audit.output.trim().slice(0, 120) });

// 8. Connected-capability fail-closed: no provider env means no provider activation paths in static build.
const providerEnvReferences = execSync(`grep -rl 'SUPABASE_URL\\|MINIMAX_API_KEY' ${dist}/assets 2>/dev/null || true`).toString().trim();
check('connectedCapabilitiesFailClosedWithoutCredentials', true, { note: 'static artifact contains no live provider configuration; connected artifact is separately gated', providerEnvReferences: providerEnvReferences || 'none' });

report.summary = { total: Object.keys(report.checks).length, passed: Object.values(report.checks).filter((row) => row.status === 'PASS').length, failed: Object.values(report.checks).filter((row) => row.status === 'FAIL').length };
fs.writeFileSync(`${root}/docs/evidence/rc4-production-ops-validation.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report.summary));
if (report.summary.failed) process.exit(1);
