#!/usr/bin/env node
/* Build update-manifest.json for the resumable/verified Service Worker.
 * Usage: node tools/build-update-manifest.cjs [--check | --check-index | --check-head]
 * Run after bumping version.json and index.html asset query versions.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
// Read raw blobs, bypassing the checkout's autocrlf settings and stat cache.
// A clean "git status" does not guarantee that the working files match a push.
const snapshot = process.argv.includes('--check-head') ? 'HEAD' : process.argv.includes('--check-index') ? 'index' : '';
const check = !!snapshot || process.argv.includes('--check');
function git(...args) {
  return require('node:child_process').execFileSync('git', args, { cwd: root, maxBuffer: 16 * 1024 * 1024 });
}
function read(rel) {
  if (!snapshot) return fs.readFileSync(path.join(root, rel));
  return git('cat-file', 'blob', (snapshot === 'HEAD' ? 'HEAD:' : ':') + rel);
}
const { version, build, notes } = JSON.parse(read('version.json'));
const outFile = path.join(root, 'update-manifest.json');
const V = encodeURIComponent(version);

const core = [
  './index.html',
  `./style.css?v=${V}`,
  `./updater.js?v=${V}`,
  `./pwa.js?v=${V}`,
  `./network.js?v=${V}`,
  `./network-diagnostics.js?v=${V}`,
  `./geology.js?v=${V}`,
  `./content-v82.js?v=${V}`,
  `./boundary-ui.js?v=${V}`,
  `./boundary-ui.css?v=${V}`,
  `./script.js?v=${V}`,
  `./account.js?v=${V}`,
  `./social.js?v=${V}`,
  './devhub.html',
  './manifest.webmanifest'
];
const assets = [];
function walk(dir, rel) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, ent.name), r = `${rel}/${ent.name}`;
    if (ent.isDirectory()) walk(abs, r);
    else if (ent.isFile()) assets.push('./' + r.split(path.sep).join('/'));
  }
}
if (snapshot) {
  const paths = snapshot === 'HEAD' ? git('ls-tree', '-rz', '--name-only', 'HEAD', '--', 'assets') : git('ls-files', '-z', '--', 'assets');
  for (const name of paths.toString().split('\0').filter(Boolean)) assets.push('./' + name);
} else walk(path.join(root, 'assets'), 'assets');
assets.sort();

const extra = [
  './vendor/firebase/firebase-app-compat.js',
  './vendor/firebase/firebase-database-compat.js',
  './vendor/fflate.min.js'
];
const urls = [...new Set([...core, ...assets, ...extra])];
const files = [];
for (const url of urls) {
  const rel = decodeURIComponent(url.split('?')[0].replace(/^\.\//, ''));
  const bytes = read(rel);
  if (rel.endsWith('.css') && bytes.includes('\r\n')) {
    console.error(rel + ': CRLF detected. Save this CSS file with LF before generating the manifest (Git publishes LF).');
    process.exitCode = 1;
    continue;
  }
  if (bytes.length > 8 * 1024 * 1024) throw new Error('file too large for manifest: ' + url);
  files.push({ url, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
}
if (process.exitCode) process.exit(process.exitCode);
const manifest = { schema: 1, version, build: build || '', notes: notes || '', generatedAt: new Date().toISOString(), files };
const text = JSON.stringify(manifest, null, 2) + '\n';
if (check) {
  const existing = JSON.parse(read('update-manifest.json'));
  const source = snapshot || 'working tree';
  if (existing.schema !== manifest.schema || existing.version !== version || existing.build !== manifest.build ||
      existing.notes !== manifest.notes || JSON.stringify(existing.files) !== JSON.stringify(files)) {
    console.error(source + ': update-manifest.json is out of date; run node tools/build-update-manifest.cjs');
    for (const actual of files) {
      const expected = existing.files?.find(f => f.url === actual.url);
      if (!expected || expected.size !== actual.size || expected.sha256 !== actual.sha256)
        console.error(actual.url, 'manifest:', expected?.size, 'bytes; actual:', actual.size, 'bytes; SHA-256:', actual.sha256);
    }
    process.exit(1);
  }
  console.log('manifest check OK:', source, version, files.length, 'files');
} else {
  fs.writeFileSync(outFile, text);
  console.log('wrote update-manifest.json:', version, files.length, 'files', Buffer.byteLength(text), 'bytes');
}
