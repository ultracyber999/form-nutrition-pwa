/* eslint-disable no-undef */
// RC4 release packaging: reproducible artifact manifest for the static artifact,
// private source maps and git bundle. Fail-closed: refuses to package when the
// working tree is dirty, the build fingerprint is missing, or CI evidence is absent.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const dist = path.join(root, 'apps/web/dist');
const outDir = process.env.FORM_RELEASE_OUT ?? root;
const fail = (message) => { console.error(`release-gate: ${message}`); process.exit(1); };

if (!fs.existsSync(dist)) fail('dist missing — run pnpm build first');
const dirty = execSync('git status --porcelain', { cwd: root }).toString().trim();
if (dirty) fail(`working tree not clean:\n${dirty}`);
const commit = execSync('git rev-parse HEAD', { cwd: root }).toString().trim();
const sw = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
const fingerprint = sw.match(/form-shell-build-[0-9a-f]+/)?.[0];
if (!fingerprint) fail('build fingerprint missing from service worker — not a production build');
const ciLogs = fs.readdirSync(path.join(root, 'docs/evidence')).filter((f) => f.endsWith('-ci.log'));
if (!ciLogs.length) fail('raw CI evidence missing');

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const run = (cmd) => execSync(cmd, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });

// Static artifact: production dist without source maps.
const stage = path.join(outDir, '.release-stage');
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
run(`cp -r ${dist} ${stage}/dist`);
const maps = [];
for (const file of execSync(`find ${stage}/dist -name '*.map'`).toString().trim().split('\n').filter(Boolean)) {
  maps.push(path.relative(`${stage}/dist`, file));
}
const mapsTar = path.join(outDir, 'form-release-sourcemaps.tar.gz');
if (maps.length) {
  fs.writeFileSync(`${stage}/maps.list`, maps.join('\n'));
  run(`cd ${stage}/dist && tar -czf ${mapsTar} -T ${stage}/maps.list`);
  run(`find ${stage}/dist -name '*.map' -delete`);
}
const staticTar = path.join(outDir, 'form-release-static.tar.gz');
run(`tar -czf ${staticTar} -C ${stage} dist`);
fs.rmSync(stage, { recursive: true, force: true });

const bundle = path.join(outDir, 'form-release-source.bundle');
run(`git bundle create ${bundle} HEAD`);

// Reproducible manifest: every artifact with sha256, byte size and content inventory.
const inventory = execSync(`tar -tzf ${staticTar} | sort`).toString().trim().split('\n');
const manifest = {
  release: process.env.FORM_RELEASE_NAME ?? 'pe-final',
  commit,
  buildFingerprint: fingerprint,
  createdFrom: 'clean working tree, verified production build, raw CI log present',
  artifacts: {
    static: { file: path.basename(staticTar), sha256: sha256(staticTar), bytes: fs.statSync(staticTar).size, fileCount: inventory.length },
    sourcemaps: maps.length ? { file: path.basename(mapsTar), sha256: sha256(mapsTar), bytes: fs.statSync(mapsTar).size, mapCount: maps.length, distribution: 'private — never ship in the static artifact' } : null,
    gitBundle: { file: path.basename(bundle), sha256: sha256(bundle), bytes: fs.statSync(bundle).size }
  },
  staticInventorySha256: crypto.createHash('sha256').update(inventory.join('\n')).digest('hex'),
  hygiene: {
    sourceMapsInStatic: inventory.filter((entry) => entry.endsWith('.map')).length,
    testUtilsInStatic: inventory.filter((entry) => entry.includes('test-utils')).length,
    serverlessApiInStatic: inventory.filter((entry) => entry.includes('/api/')).length
  }
};
if (manifest.hygiene.sourceMapsInStatic !== 0) fail('source maps leaked into static artifact');
if (manifest.hygiene.testUtilsInStatic !== 0) fail('test utilities leaked into static artifact');
if (manifest.hygiene.serverlessApiInStatic !== 0) fail('server API implementation leaked into static artifact');
if (inventory.some((entry) => /secret|credential|\.env/i.test(entry))) fail('credential-like path in static artifact');
fs.writeFileSync(path.join(outDir, 'form-release-manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ commit, fingerprint, static: manifest.artifacts.static.sha256, maps: manifest.artifacts.sourcemaps?.sha256 ?? null, bundle: manifest.artifacts.gitBundle.sha256 }));
