#!/usr/bin/env node
/* Build update-manifest.json for the resumable/verified Service Worker.
 * Usage: node tools/build-update-manifest.cjs [--check]
 * Run after bumping version.json and index.html asset query versions.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const { version, build, notes } = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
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
walk(path.join(root, 'assets'), 'assets');

const extra = [
  './vendor/firebase/firebase-app-compat.js',
  './vendor/firebase/firebase-database-compat.js',
  './vendor/fflate.min.js'
];
const urls = [...new Set([...core, ...assets, ...extra])];
const files = [];
for (const url of urls) {
  const filePath = path.join(root, decodeURIComponent(url.split('?')[0].replace(/^\.\//, '')));
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    console.error('MISSING FILE for manifest:', url);
    process.exitCode = 1;
    continue;
  }
  const bytes = fs.readFileSync(filePath);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('file too large for manifest: ' + url);
  files.push({ url, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
}
if (process.exitCode) process.exit(process.exitCode);
const manifest = { schema: 1, version, build: build || '', notes: notes || '', generatedAt: new Date().toISOString(), files };
const text = JSON.stringify(manifest, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (!fs.existsSync(outFile) || fs.readFileSync(outFile, 'utf8') !== text) {
    // generatedAt differs every run; compare semantic fields when checking existing manifests.
    const existing = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : null;
    const same = existing && existing.schema === manifest.schema && existing.version === manifest.version && existing.build === manifest.build && JSON.stringify(existing.files) === JSON.stringify(manifest.files);
    if (!same) { console.error('update-manifest.json is out of date; run node tools/build-update-manifest.cjs'); process.exit(1); }
  }
  console.log('manifest check OK:', version, files.length, 'files');
} else {
  fs.writeFileSync(outFile, text);
  console.log('wrote update-manifest.json:', version, files.length, 'files', Buffer.byteLength(text), 'bytes');
}
