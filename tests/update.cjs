// Real Chromium Service Worker update tests (localhost HTTP, real SW + real Cache Storage).
// Covers: first install, verified journal, offline reload, automatic upgrade, downgrade refusal,
// duplicate triggers, safe in-battle deferral, 404 failure + resume, body timeout + resume, reload mid-download.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSiteServer } = require('./support/site-server.cjs');
const { makeRelease, removeRelease, workspace } = require('./support/make-release.cjs');

const BASE_VERSION = JSON.parse(fs.readFileSync(path.join(workspace, 'version.json'), 'utf8')).version;
const NEXT_VERSION = BASE_VERSION.replace(/(\d+)$/, (m) => String(Number(m) + 1));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
function markError(page, list, label) {
  page.on('pageerror', (e) => list.push(label + ': ' + e.message));
}
async function waitForCache(page, version, timeout = 45000) {
  await page.waitForFunction(async (version) => {
    if (!('caches' in window)) return false;
    const name = 'pulse-strike-v' + version;
    if (!(await caches.has(name))) return false;
    const cache = await caches.open(name);
    const meta = await cache.match(new URL('./__ps_meta__', location.origin + '/').href);
    if (!meta) return false;
    const m = await meta.json().catch(() => null);
    return !!(m && m.committed && m.verified === m.total);
  }, version, { timeout });
}
async function cacheInventory(page, version) {
  return page.evaluate(async (version) => {
    const name = 'pulse-strike-v' + version;
    if (!(await caches.has(name))) return null;
    const cache = await caches.open(name);
    const keys = await cache.keys();
    const out = [];
    for (const req of keys) {
      const r = await cache.match(req);
      const buf = await r.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', buf);
      out.push({ url: req.url, size: buf.byteLength, sha256: Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('') });
    }
    return out;
  }, version);
}
async function assertCacheMatchesManifest(page, releaseDir, version) {
  const manifest = JSON.parse(fs.readFileSync(path.join(releaseDir, 'update-manifest.json'), 'utf8'));
  assert.equal(manifest.version, version);
  const inv = await cacheInventory(page, version);
  assert(inv, 'cache missing for ' + version);
  const byUrl = new Map(inv.map((x) => [x.url, x]));
  for (const f of manifest.files) {
    const expected = new URL(f.url, 'http://127.0.0.1/').href.replace('http://127.0.0.1/', '');
    const hit = inv.find((x) => new URL(x.url).pathname === '/' + expected.split('?')[0] && new URL(x.url).search === (expected.includes('?') ? '?' + expected.split('?')[1] : ''));
    assert(hit, 'missing cached file ' + f.url);
    assert.equal(hit.size, f.size, 'size mismatch ' + f.url);
    assert.equal(hit.sha256, f.sha256, 'sha mismatch ' + f.url);
  }
  return manifest.files.length;
}
async function installBase(context, server) {
  const page = await context.newPage();
  const errors = [];
  markError(page, errors, 'base');
  await page.goto(server.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction((v) => window.__PS_APP_VERSION__ === v, BASE_VERSION, { timeout: 15000 });
  await waitForCache(page, BASE_VERSION);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await waitIdle(page);
  return { page, errors };
}
async function waitIdle(page, timeout = 15000) {
  await page.waitForFunction(() => {
    const s = window.PulseUpdater && window.PulseUpdater.getSnapshot();
    return s && s.phase === 'idle' && s.lastCheckOk === true && !s.activeTask;
  }, null, { timeout });
}
async function openManager(page) {
  await page.evaluate(() => window.PulsePWA && window.PulsePWA.openManager('update'));
  await page.locator('#ps-pwa-modal[open] #ps-update-panel').waitFor({ timeout: 5000 });
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  const server = await createSiteServer({ root: workspace });
  let targetDir = null;
  try {
    // ---------- A. first install, verification, offline reload ----------
    const ctxA = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    let sentCRLF = false;
    server.setHandler((req, res, url) => {
      if (url.pathname !== '/boundary-ui.css') return false;
      sentCRLF = true;
      res.writeHead(200, { 'Content-Type': 'text/css' });
      res.end(fs.readFileSync(path.join(workspace, 'boundary-ui.css'), 'utf8').replace(/\r?\n/g, '\r\n'));
      return true;
    });
    const { page: a, errors: errA } = await installBase(ctxA, server);
    server.setHandler(null);
    assert(sentCRLF);
    const manifest0 = JSON.parse(fs.readFileSync(path.join(workspace, 'update-manifest.json'), 'utf8'));
    assert.equal(await assertCacheMatchesManifest(a, workspace, BASE_VERSION), manifest0.files.length);
    const meta0 = await a.evaluate(async () => {
      const c = await caches.open('pulse-strike-v' + window.__PS_APP_VERSION__);
      return (await (await c.match(new URL('./__ps_meta__', location.origin + '/').href)).json());
    });
    assert.equal(meta0.version, BASE_VERSION);
    assert.equal(meta0.committed, true);
    assert.equal(meta0.verified, meta0.total);
    console.log('A1 first install: all manifest files written + re-read verified', meta0.total, 'files');

    await ctxA.setOffline(true);
    await a.reload({ waitUntil: 'domcontentloaded' });
    await a.waitForFunction((v) => window.__PS_APP_VERSION__ === v && !!document.querySelector('.fhome'), BASE_VERSION, { timeout: 12000 });
    assert((await a.locator('body').innerText()).includes('焦土战线'));
    console.log('A2 offline reload served from committed cache');
    await ctxA.setOffline(false);
    await a.reload({ waitUntil: 'domcontentloaded' });
    await waitForCache(a, BASE_VERSION);
    await waitIdle(a);
    await a.waitForTimeout(1400);
    let navA = 0;
    a.on('framenavigated', (f) => { if (f === a.mainFrame()) navA++; });
    await a.waitForTimeout(600);
    assert.equal(navA, 0, 'no reload loop while already latest');

    // Manager shows version/update panel and no dangerous old "force clear" button.
    await openManager(a);
    const panelText = await a.locator('#ps-update-panel').innerText();
    assert(panelText.includes('v' + BASE_VERSION));
    assert(panelText.includes('已是最新') || panelText.includes('检查更新'));
    assert.equal(await a.locator('[data-pwa="force-update"]').count(), 0);
    assert.equal(await a.locator('#ps-update-panel [data-upd="repair"]').count(), 1);
    await a.locator('#ps-pwa-modal [data-pwa="close-modal"]').click();
    console.log('A3 manager panel + repair link present; old race-prone force-clear removed');

    // ---------- B. real upgrade to a newer version, duplicate triggers ----------
    targetDir = makeRelease(NEXT_VERSION, { build: 'test-next', notes: '测试更新：实时联机与更新器回归' });
    server.setRoot(targetDir);
    await a.evaluate(() => {
      window.__updSnaps = [];
      try { sessionStorage.removeItem('__updSnaps'); } catch {}
      window.PulseUpdater.onStateChange((s) => {
        window.__updSnaps.push({
          phase: s.phase, verified: s.progress.verified, total: s.progress.total, reused: s.progress.reused,
          waitingForSafe: s.waitingForSafe, target: s.target && s.target.version, error: s.error && s.error.code
        });
        try { sessionStorage.setItem('__updSnaps', JSON.stringify(window.__updSnaps)); } catch {}
      });
    });
    let navB = 0;
    a.on('framenavigated', (f) => { if (f === a.mainFrame()) navB++; });
    await a.evaluate(() => { Promise.all([window.PulseUpdater.checkNow(), window.PulseUpdater.checkNow(), window.PulseUpdater.retry()]); });
    await a.waitForFunction((v) => window.__PS_APP_VERSION__ === v, NEXT_VERSION, { timeout: 45000 });
    await waitForCache(a, NEXT_VERSION);
    await waitIdle(a).catch(() => {});
    await a.waitForTimeout(1200);
    assert.equal(navB, 1, 'exactly one reload for concurrent update triggers');
    assert.equal(await a.locator('#ps-update-bar').isVisible().catch(() => false), false);
    const snaps = await a.evaluate(() => { try { return JSON.parse(sessionStorage.getItem('__updSnaps') || '[]'); } catch { return []; } });
    assert(snaps.some((s) => s.phase === 'downloading' || s.phase === 'writing' || s.phase === 'verifying'), 'progress phases were observed');
    assert(snaps.some((s) => s.error === null || s.error === undefined));
    assert.equal((await a.evaluate(() => window.PulseUpdater.getSnapshot().target)), null);
    await assertCacheMatchesManifest(a, targetDir, NEXT_VERSION);
    const keysAfter = await a.evaluate(() => caches.keys());
    assert(!keysAfter.includes('pulse-strike-v' + BASE_VERSION), 'previous version cache removed on activate');
    assert(keysAfter.includes('pulse-strike-v' + NEXT_VERSION));
    console.log('B upgrade complete: one reload, progress observed, old cache cleaned', snaps.length, 'snapshots');

    // Downgrade metadata must never cause a downgrade or reload loop.
    server.setRoot(workspace);
    await a.evaluate(() => window.PulseUpdater.checkNow());
    await a.waitForTimeout(1600);
    assert.equal(await a.evaluate(() => window.__PS_APP_VERSION__), NEXT_VERSION);
    assert.equal(await a.evaluate((v) => caches.keys().then((k) => k.includes('pulse-strike-v' + v)), NEXT_VERSION), true);
    console.log('C remote older version ignored (no downgrade)');
    await ctxA.close();

    // ---------- D. 404 failure keeps old version + partial files; retry resumes ----------
    server.setRoot(workspace);
    const ctxD = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const { page: d, errors: errD } = await installBase(ctxD, server);
    server.setRoot(targetDir);
    let failScript = true;
    server.setHandler((req, res, url) => {
      if (failScript && url.pathname === '/script.js' && url.searchParams.get('v') === NEXT_VERSION) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('missing test file'); return true;
      }
      return false;
    });
    await d.evaluate(() => window.PulseUpdater.checkNow());
    await d.waitForFunction(() => window.PulseUpdater.getSnapshot().phase === 'failed', null, { timeout: 30000 });
    const failedSnap = await d.evaluate(() => window.PulseUpdater.getSnapshot());
    assert.equal(failedSnap.error.code, 'http_404');
    assert.equal(await d.evaluate(() => window.__PS_APP_VERSION__), BASE_VERSION, 'failed update must not reload');
    const journalD = await d.evaluate(async (v) => {
      const c = await caches.open('pulse-strike-v' + v);
      const r = await c.match(new URL('./__ps_progress__', location.origin + '/').href);
      const meta = await c.match(new URL('./__ps_meta__', location.origin + '/').href);
      return { progress: r ? await r.json() : null, hasMeta: !!meta };
    }, NEXT_VERSION);
    assert(journalD.progress && journalD.progress.state === 'failed');
    assert(journalD.progress.verified > 0 && journalD.progress.verified < journalD.progress.total, 'partial progress must be kept below total');
    assert.equal(journalD.hasMeta, false, 'uncommitted cache must not have meta');
    assert.equal(await d.evaluate((v) => caches.keys().then((k) => k.includes('pulse-strike-v' + v)), BASE_VERSION), true);
    await d.locator('#ps-update-bar').waitFor({ state: 'visible', timeout: 3000 });
    assert((await d.locator('#ps-update-bar').innerText()).includes('更新未完成'));
    assert.equal(await d.locator('#ps-update-bar [data-upd="retry"]').isEnabled(), true);
    await d.waitForTimeout(400);
    const beforeRetry = journalD.progress.verified;
    failScript = false;
    server.setHandler(null);
    await d.locator('#ps-update-bar [data-upd="retry"]').click();
    await d.waitForFunction((v) => window.__PS_APP_VERSION__ === v, NEXT_VERSION, { timeout: 45000 });
    await waitForCache(d, NEXT_VERSION);
    await d.waitForTimeout(900);
    const progressAfter = await d.evaluate(async (v) => {
      const c = await caches.open('pulse-strike-v' + v);
      const r = await c.match(new URL('./__ps_progress__', location.origin + '/').href);
      return r ? r.json() : null;
    }, NEXT_VERSION);
    assert(progressAfter && progressAfter.reused >= beforeRetry, 'retry should reuse already verified files; reused=' + (progressAfter && progressAfter.reused) + ' before=' + beforeRetry);
    console.log('D 404 failure: old version kept, partial files preserved (' + beforeRetry + '/' + journalD.progress.total + '), retry resumed with reused=' + progressAfter.reused);
    await ctxD.close();

    // ---------- E. stalled response body (old code could hang at 19/19) ----------
    server.setHandler(null);
    server.setRoot(workspace);
    const ctxE = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const { page: e, errors: errE } = await installBase(ctxE, server);
    targetDir = targetDir || makeRelease(NEXT_VERSION);
    // Shorten only this test copy's SW timeouts. sw.js is not in the manifest, so hashes stay valid.
    {
      const swp = path.join(targetDir, 'sw.js');
      let sw = fs.readFileSync(swp, 'utf8');
      sw = sw.replace("Math.max(500, Number(SW_PARAMS.get('file_timeout')) || 18000)", "Math.max(500, Number(SW_PARAMS.get('file_timeout')) || 1100)");
      sw = sw.replace("Math.max(0, Math.min(3, Number(SW_PARAMS.get('file_retries')) || 2))", "Math.max(0, Math.min(3, Number(SW_PARAMS.get('file_retries')) || 0))");
      fs.writeFileSync(swp, sw);
    }
    server.setRoot(targetDir);
    let stall = true;
    const openStalls = [];
    server.setHandler((req, res, url) => {
      if (stall && url.pathname === '/network-diagnostics.js' && url.searchParams.get('v') === NEXT_VERSION) {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
        res.write('/* headers sent, body intentionally stalled */');
        openStalls.push(res);
        return true;
      }
      return false;
    });
    await e.evaluate(() => window.PulseUpdater.checkNow());
    await e.waitForFunction(() => window.PulseUpdater.getSnapshot().phase === 'failed', null, { timeout: 30000 });
    const snapE = await e.evaluate(() => window.PulseUpdater.getSnapshot());
    assert.equal(snapE.error.code, 'timeout');
    assert.equal(await e.evaluate(() => window.__PS_APP_VERSION__), BASE_VERSION);
    const journalE = await e.evaluate(async (v) => {
      const c = await caches.open('pulse-strike-v' + v);
      const r = await c.match(new URL('./__ps_progress__', location.origin + '/').href);
      return r ? r.json() : null;
    }, NEXT_VERSION);
    assert(journalE && journalE.verified < journalE.total, 'must not report all verified while body is stalled');
    console.log('E stalled body: failed with timeout, verified ' + journalE.verified + '/' + journalE.total + ', old page kept');
    for (const r of openStalls) { try { r.destroy(); } catch {} }
    stall = false;
    server.setHandler(null);
    await e.locator('#ps-update-bar [data-upd="retry"]').click();
    await e.waitForFunction((v) => window.__PS_APP_VERSION__ === v, NEXT_VERSION, { timeout: 45000 });
    await waitForCache(e, NEXT_VERSION);
    console.log('E retry after stalled-body fix succeeded');
    await ctxE.close();

    // ---------- F. safe in-battle deferral ----------
    server.setRoot(workspace);
    const ctxF = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const { page: f, errors: errF } = await installBase(ctxF, server);
    // Restore normal timeout defaults in target SW (test E changed it). sw.js is not manifested.
    {
      const swp = path.join(targetDir, 'sw.js');
      let sw = fs.readFileSync(swp, 'utf8');
      sw = sw.replace('|| 1100)', '|| 18000)');
      sw = sw.replace("Math.abs(0)",
        "Math.abs(0)");
      fs.writeFileSync(swp, sw);
    }
    server.setRoot(targetDir);
    await f.evaluate(() => { window.__origFrontierState = window.__psGetFrontierState; window.__psGetFrontierState = () => ({ menu: 'game', inBattle: true, training: false, playing: false, hasRoom: true }); });
    let navF = 0;
    f.on('framenavigated', (fr) => { if (fr === f.mainFrame()) navF++; });
    await f.evaluate(() => window.PulseUpdater.checkNow());
    await f.waitForFunction(() => { const s = window.PulseUpdater.getSnapshot(); return s.phase === 'activating' && s.waitingForSafe; }, null, { timeout: 45000 });
    await f.waitForTimeout(1200);
    assert.equal(navF, 0, 'must not reload during battle');
    assert.equal(await f.evaluate(() => window.__PS_APP_VERSION__), BASE_VERSION);
    await openManager(f);
    assert((await f.locator('#ps-update-panel').innerText()).includes('本局结束后'));
    await f.locator('#ps-pwa-modal [data-pwa="close-modal"]').click();
    await f.evaluate(() => { window.__psGetFrontierState = () => ({ menu: 'home', inBattle: false, training: false, playing: false, hasRoom: false }); window.dispatchEvent(new CustomEvent('ps:screen-change', { detail: { menu: 'home' } })); });
    await f.waitForFunction((v) => window.__PS_APP_VERSION__ === v, NEXT_VERSION, { timeout: 30000 });
    await waitForCache(f, NEXT_VERSION);
    assert.equal(navF, 1);
    console.log('F in-battle update deferred without reload; activated after returning home');
    await ctxF.close();

    // ---------- G. reload while download is in progress, then resume ----------
    server.setRoot(workspace);
    const ctxG = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const { page: g, errors: errG } = await installBase(ctxG, server);
    server.setRoot(targetDir);
    server.setDelay(220);
    await g.evaluate(() => window.PulseUpdater.checkNow());
    await g.waitForFunction(async (v) => {
      const c = await caches.open('pulse-strike-v' + v);
      const r = await c.match(new URL('./__ps_progress__', location.origin + '/').href);
      if (!r) return false;
      const p = await r.json();
      return p.verified >= 2 && p.verified < p.total;
    }, NEXT_VERSION, { timeout: 30000 });
    await g.reload({ waitUntil: 'domcontentloaded' });
    await g.waitForFunction((v) => window.__PS_APP_VERSION__ === v, NEXT_VERSION, { timeout: 60000 });
    server.setDelay(0);
    await waitForCache(g, NEXT_VERSION);
    const progressG = await g.evaluate(async (v) => {
      const c = await caches.open('pulse-strike-v' + v);
      return (await (await c.match(new URL('./__ps_progress__', location.origin + '/').href)).json());
    }, NEXT_VERSION);
    assert(progressG && progressG.verified === progressG.total, 'reload mid-download must finish with all files verified');
    console.log('G reload mid-download resumed; reused=' + progressG.reused + ', final verified=' + progressG.verified + '/' + progressG.total);
    await ctxG.close();

    // H. V8.3.0 regression: manifest generated from CRLF, Git served LF.
    server.setHandler(null);
    server.setRoot(workspace);
    const ctxH = await browser.newContext();
    const { page: h, errors: errH } = await installBase(ctxH, server);
    const file = path.join(targetDir, 'boundary-ui.css');
    const manifestFile = path.join(targetDir, 'update-manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile));
    const css = fs.readFileSync(file, 'utf8');
    const windows = Buffer.from(css.replace(/\r?\n/g, '\r\n'));
    assert(windows.length > Buffer.byteLength(css));
    const entry = manifest.files.find(f => f.url.startsWith('./boundary-ui.css?'));
    entry.size = windows.length;
    entry.sha256 = require('node:crypto').createHash('sha256').update(windows).digest('hex');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    fs.writeFileSync(file, windows);
    for (const args of [[], ['--check']]) {
      const result = require('node:child_process').spawnSync(process.execPath,
        [path.join(targetDir, 'tools/build-update-manifest.cjs'), ...args], { cwd: targetDir, encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /boundary-ui\.css: CRLF/);
    }
    // Same size after EOL conversion, one wrong character. Must not commit.
    fs.writeFileSync(file, (css[0] === 'x' ? 'y' : 'x') + css.slice(1));
    server.setRoot(targetDir);
    await h.evaluate(() => window.PulseUpdater.checkNow());
    await h.waitForFunction(() => window.PulseUpdater.getSnapshot().phase === 'failed', null, { timeout: 30000 });
    assert.equal(await h.evaluate(() => window.PulseUpdater.getSnapshot().error.code), 'hash_mismatch');
    assert.equal(await h.evaluate(() => window.__PS_APP_VERSION__), BASE_VERSION);
    await assertCacheMatchesManifest(h, workspace, BASE_VERSION);
    fs.writeFileSync(file, css);
    await h.locator('#ps-update-bar [data-upd="retry"]').click();
    await h.waitForFunction(v => window.__PS_APP_VERSION__ === v, NEXT_VERSION, { timeout: 45000 });
    await waitForCache(h, NEXT_VERSION);
    await assertCacheMatchesManifest(h, targetDir, NEXT_VERSION);
    // A later cache miss must apply exactly the same validation.
    const refill = await h.evaluate(async ({ url, version }) => {
      const cache = await caches.open('pulse-strike-v' + version);
      if (!await cache.delete(url)) throw Error('missing CSS');
      return (await fetch(url)).status;
    }, { url: entry.url, version: NEXT_VERSION });
    assert.equal(refill, 200);
    await assertCacheMatchesManifest(h, targetDir, NEXT_VERSION);
    assert.deepEqual(errH, []);
    await ctxH.close();
    console.log('H CSS both EOL directions, corrupt content rejected, resume and refill verified');


    assert.deepEqual(errF, []); assert.deepEqual(errD, []); assert.deepEqual(errE, []); assert.deepEqual(errG, []);
    console.log('UPDATE TESTS OK');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    if (targetDir) removeRelease(targetDir);
  }
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
