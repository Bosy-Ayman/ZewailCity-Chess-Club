// Stamp the built service worker with this build's id, so a deploy gets a new cache name and
// installed users move to the new shell instead of keeping the old one.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const target = path.join(__dirname, '..', 'build', 'sw.js');
if (!fs.existsSync(target)) {
  console.error('stamp-sw: build/sw.js is missing, nothing to stamp');
  process.exit(1);
}

let id = process.env.BUILD_ID;
if (!id) {
  try { id = execSync('git rev-parse --short HEAD', { cwd: path.join(__dirname, '..') }).toString().trim(); } catch (_) { id = ''; }
}
if (!id) id = String(Date.now());
const version = `${id}-${Date.now().toString(36)}`;

const current = fs.readFileSync(target, 'utf8');
// A fresh build carries the placeholder; stamping an already-stamped file replaces the value it
// carries, so the script is safe to run twice.
const stamped = current.includes('__BUILD_VERSION__')
  ? current.replace(/__BUILD_VERSION__/g, version)
  : current.replace(/const VERSION = '[^']*';/, `const VERSION = '${version}';`);
fs.writeFileSync(target, stamped);
fs.writeFileSync(path.join(__dirname, '..', 'build', 'sw-version.txt'), version);
console.log('stamp-sw: service worker version', version);
