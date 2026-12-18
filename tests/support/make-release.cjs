// Build a temporary copy of the app with a different version + matching update manifest for SW tests.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const workspace = path.resolve(__dirname, '../..');
function copyApp(dest) {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const skip = new Set(['tests', 'MobileHost', 'Pulse-Strike-LAN.apk', '.git', 'node_modules']);
  for (const ent of fs.readdirSync(workspace, { withFileTypes: true })) {
    if (skip.has(ent.name) || ent.name.endsWith('.zip')) continue;
    fs.cpSync(path.join(workspace, ent.name), path.join(dest, ent.name), { recursive: true });
  }
  return dest;
}
function makeRelease(version, opts = {}) {
  const srcVersion = JSON.parse(fs.readFileSync(path.join(workspace, 'version.json'), 'utf8')).version;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-release-'));
  copyApp(dir);
  const files = ['sw.js', 'index.html', 'updater.js', 'pwa.js', 'network.js', 'account.js', 'social.js'];
  for (const f of files) {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) continue;
    let s = fs.readFileSync(p, 'utf8');
    s = s.replaceAll(`'${srcVersion}'`, `'${version}'`).replaceAll(`"${srcVersion}"`, `"${version}"`).replaceAll(`=${srcVersion}`, `=${version}`).replaceAll(`v=${srcVersion}`, `v=${version}`);
    fs.writeFileSync(p, s);
  }
  fs.writeFileSync(path.join(dir, 'version.json'), JSON.stringify({ version, build: opts.build || 'test-next', notes: opts.notes || '测试更新版本' }) + '\n');
  execFileSync(process.execPath, [path.join(dir, 'tools/build-update-manifest.cjs')], { cwd: dir, stdio: 'pipe' });
  return dir;
}
function removeRelease(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
module.exports = { makeRelease, removeRelease, workspace, copyApp };
