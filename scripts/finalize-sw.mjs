/* eslint-disable no-undef */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = new URL('..', import.meta.url).pathname;
const dist = path.join(root, 'apps/web/dist');
const swPath = path.join(dist, 'sw.js');
if (!fs.existsSync(swPath)) throw new Error('dist/sw.js missing; run vite build first');
const files = [];
function walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    if (fs.statSync(file).isDirectory()) walk(file);
    else if (path.relative(dist, file) !== 'sw.js') files.push(file);
  }
}
walk(dist);
files.sort();
const source = fs.readFileSync(path.join(root, 'apps/web/public/sw.js'), 'utf8');
const assets = files.map((file) => `/${path.relative(dist, file).split(path.sep).join('/')}`)
  .filter((file) => !file.endsWith('.map') && file !== '/test-utils.js');
const catalog = assets.filter((file) => file.startsWith('/catalog/'));
const shell = assets.filter((file) => !file.startsWith('/catalog/'));
function contentVersion(paths, salt = '') {
  const hash = crypto.createHash('sha256').update(salt);
  for (const file of paths) hash.update(file).update('\0').update(fs.readFileSync(path.join(dist, file))).update('\0');
  return hash.digest('hex').slice(0, 12);
}
const version = contentVersion(shell, source);
const catalogVersion = contentVersion(catalog);
const next = source
  .replace('form-shell-v1', `form-shell-build-${version}`)
  .replace('form-catalog-v1', `form-catalog-build-${catalogVersion}`)
  .replace('__FORM_PRECACHE__', JSON.stringify(['/', '/today', ...shell]))
  .replace('__FORM_CATALOG_PRECACHE__', JSON.stringify(catalog));
fs.writeFileSync(swPath, next);
console.log(`service-worker-cache=form-shell-build-${version} catalog-cache=form-catalog-build-${catalogVersion}`);
