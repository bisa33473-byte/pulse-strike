// Builds a tiny synthetic legacy site that runs the REAL pwa.js + sw.js from V7.0.0 or V8.0.0.2.
// This is enough to reproduce the old cache-first navigation interception and the old updater state machine.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const VERSIONS = { '7.0.0': 'v700', '8.0.0.2': 'v8002' };
function makeLegacySite(version) {
  const folder = VERSIONS[version];
  if (!folder) throw new Error('unsupported legacy version ' + version);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-legacy-' + folder + '-'));
  const legacyDir = path.join(__dirname, '..', 'legacy', folder);
  fs.copyFileSync(path.join(legacyDir, 'sw.js'), path.join(dir, 'sw.js'));
  fs.copyFileSync(path.join(legacyDir, 'pwa.js'), path.join(dir, 'pwa.js'));
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>旧版焦土战线 V${version}</title><script>window.__PS_APP_VERSION__="${version}";</script><style>body{background:#061321;color:#eaf4fa;font-family:sans-serif;padding:24px}</style></head><body><div id="ps-pwa-root"></div><div id="front"><div class="fhome"></div></div><div id="field"><section class="legacy-home"><h1>旧版焦土战线 V${version}</h1><p>legacy fixture page</p></section></div><script src="./pwa.js?v=${version}" defer></script></body></html>`);
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ version, build: 'legacy-test', notes: '旧版测试存档' }) + '\n');
  const stubs = ['style.css', 'account.js', 'social.js', 'script.js', 'devhub.html', 'manifest.webmanifest',
    'assets/world-bg.webp', 'assets/icons/icon.svg', 'assets/icons/favicon-32.png', 'assets/icons/apple-touch-icon.png',
    'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/icon-maskable-192.png', 'assets/icons/icon-maskable-512.png',
    'vendor/firebase/firebase-app-compat.js', 'vendor/firebase/firebase-database-compat.js'];
  for (const rel of stubs) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, '\n');
  }
  return dir;
}
function removeLegacySite(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
module.exports = { makeLegacySite, removeLegacySite, VERSIONS };
