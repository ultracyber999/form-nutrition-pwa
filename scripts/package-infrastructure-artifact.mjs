/* eslint-disable no-undef */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const kind = process.argv[2];
if (kind !== 'static-local' && kind !== 'connected') throw new Error('Expected static-local or connected');
const root = fileURLToPath(new URL('..', import.meta.url));
const dist = path.join(root, 'apps/web/dist');
const output = path.join(root, '.tmp', `${kind}-site`);
const required = ['index.html', 'sw.js', 'manifest.webmanifest'];
for (const file of required) {
  if (!fs.existsSync(path.join(dist, file))) throw new Error(`Build the web bundle first. Missing ${file}`);
}

const entries = [];
function collect(relative = '') {
  for (const entry of fs.readdirSync(path.join(dist, relative), { withFileTypes: true })) {
    const name = entry.name;
    const file = path.posix.join(relative, name);
    if (name.startsWith('.') || name === 'api' || name === 'test-utils.js' || name.endsWith('.map')) continue;
    if (entry.isDirectory()) {
      collect(file);
      continue;
    }
    if (!entry.isFile() || /\.(?:tsx?|jsx|jsonl)$/i.test(name)) throw new Error(`Unexpected release file ${file}`);
    entries.push(file);
  }
}
collect();
if (!required.every(file => entries.includes(file))) throw new Error('Release is missing required regular files');
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
const inventory = entries.sort().map(file => {
  const target = path.join(output, file);
  const content = fs.readFileSync(path.join(dist, file));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  return { file, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') };
});
fs.writeFileSync(path.join(root, '.tmp', `${kind}-integrity.json`), JSON.stringify({ kind, files: inventory }, null, 2) + '\n');
console.log(JSON.stringify({ kind, files: inventory.length, directory: path.relative(root, output) }));
