// Legacy upgrade tests with the REAL old pwa.js/sw.js from V7.0.0 and V8.0.0.2.
// 1) Repair entry /api/hub?repair=1 bypasses the old SW navigation interception and self-heals.
// 2) Old pwa's own update path migrates via the new SW's legacy auto-skip (V8.0.0.2).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSiteServer } = require('./support/site-server.cjs');
const { makeLegacySite, removeLegacySite } = require('./support/legacy-site.cjs');
const { workspace } = require('./support/make-release.cjs');
const BASE_VERSION = JSON.parse(fs.readFileSync(path.join(workspace, 'version.json'), 'utf8')).version;

async function waitUntil(fn, timeout = 40000, interval = 250) {
  const end = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < end) {
    try { if (await fn()) return; } catch (e) { lastErr = e; }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw lastErr || new Error('waitUntil timeout');
}
async function waitOldReady(page, version, timeout = 30000) {
  await waitUntil(() => page.evaluate(async (version) => {
    if (!navigator.serviceWorker.controller) return false;
    const keys = await caches.keys();
    return keys.includes('pulse-strike-v' + version);
  }, version), timeout);
  await page.waitForTimeout(1500); // old pwa reloads once on first controllerchange
  await waitUntil(() => page.evaluate(async (version) => {
    return !!navigator.serviceWorker.controller && (await caches.keys()).includes('pulse-strike-v' + version);
  }, version), timeout);
}
async function setSentinels(page) {
  await page.evaluate(() => {
    localStorage.setItem('ps.front2.name', JSON.stringify('旧版存档甲'));
    localStorage.setItem('ps.front2.sound', 'true');
    localStorage.setItem('ps.front8.solo', JSON.stringify({ g: { round: 7 }, token: 'saved-token' }));
    localStorage.setItem('ps.repair-sentinel', 'keep-me');
  });
}
async function checkSentinels(page, oldVersion, label) {
  const out = await page.evaluate(() => ({
    name: localStorage.getItem('ps.front2.name'), sound: localStorage.getItem('ps.front2.sound'),
    solo: localStorage.getItem('ps.front8.solo'), sentinel: localStorage.getItem('ps.repair-sentinel'),
    appVersion: window.__PS_APP_VERSION__,
    controller: !!navigator.serviceWorker.controller
  }));
  const cacheKeys = await page.evaluate(() => caches.keys());
  assert.equal(JSON.parse(out.name), '旧版存档甲', label + ': nickname/save preserved');
  assert.equal(out.sound, 'true', label + ': settings preserved');
  assert.equal(JSON.parse(out.solo).token, 'saved-token', label + ': solo save preserved');
  assert.equal(out.sentinel, 'keep-me', label + ': unrelated localStorage preserved');
  assert.equal(out.appVersion, BASE_VERSION, label + ': new app version loaded');
  assert(cacheKeys.includes('pulse-strike-v' + BASE_VERSION), label + ': new cache committed');
  assert(!cacheKeys.includes('pulse-strike-v' + oldVersion), label + ': old cache cleaned only after new commit');
  assert(out.controller, label + ': page is controlled by new SW');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  // Old v7.0 sw stalls indefinitely when asset responses carry Cache-Control: no-store; use normal caching for legacy.
  const server = await createSiteServer({ root: workspace, noStore: false });
  let legacyDir = null;
  try {
    for (const version of ['7.0.0', '8.0.0.2']) {
      console.log('--- legacy', version, 'repair via /api/hub?repair=1 ---');
      legacyDir = makeLegacySite(version);
      server.setRoot(legacyDir);
      server.setHandler(null);
      const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      page.setDefaultTimeout(12000);
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push('old/repair: ' + e.message));
      await page.goto(server.url, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction((v) => window.__PS_APP_VERSION__ === v, version, { timeout: 15000 });
      await waitOldReady(page, version);
      await setSentinels(page);
      // Proof on a controlled client: the old SW swallows a normal navigation to /repair.html.
      // (The server root is still the legacy fixture, so only the old SW can supply this old page.)
      await page.goto(server.url + 'repair.html', { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(350);
      const probeTitle = await page.title();
      assert(probeTitle.includes('旧版焦土战线'), 'old SW should intercept /repair.html (got ' + probeTitle + ')');
      console.log('direct /repair.html is intercepted by old SW as expected; now switch origin to new release');
      // Switch the same origin to the new release; old SW keeps controlling and intercepts old pages.
      server.setRoot(workspace);
      server.setHandler((req, res, url) => {
        if (url.pathname === '/api/hub' && url.searchParams.get('repair') === '1') {
          const body = fs.readFileSync(path.join(workspace, 'repair.html'));
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-PS-Repair': '1' });
          res.end(body); return true;
        }
        return false;
      });
      await page.goto(server.url + 'api/hub?repair=1', { waitUntil: 'domcontentloaded' });
      await page.locator('h1').filter({ hasText: '更新救援' }).waitFor({ timeout: 10000 });
      assert.equal(await page.locator('#status').innerText(), '尚未开始。保持联网，点击「开始修复」。');
      await page.locator('#start').click();
      try {
        await page.waitForFunction((v) => window.__PS_APP_VERSION__ === v && !!document.querySelector('.fhome'), BASE_VERSION, { timeout: 90000 });
      } catch (e) {
        const log = await page.evaluate(() => document.getElementById('log')?.textContent + '\nSTATUS:' + document.getElementById('status')?.textContent + '\nURL:' + location.href).catch(() => 'no repair DOM');
        console.error('REPAIR FAILED STATE:\n' + log);
        throw e;
      }
      await page.waitForTimeout(1300);
      await checkSentinels(page, version, 'repair ' + version);
      const control = await page.evaluate(async () => {
        const r = await navigator.serviceWorker.getRegistration();
        const ch = new MessageChannel();
        const v = await new Promise((resolve) => { ch.port1.onmessage = (e) => resolve(e.data && e.data.version); r.active.postMessage({ type: 'GET_SW_VERSION' }, [ch.port2]); setTimeout(() => resolve(null), 1500); });
        return { active: v, scope: r.scope };
      });
      assert.equal(control.active, BASE_VERSION);
      console.log('repair', version, 'OK: redirected to v' + BASE_VERSION + ', old cache gone, localStorage preserved');
      assert.deepEqual(pageErrors, []);
      await ctx.close();
      removeLegacySite(legacyDir); legacyDir = null;
    }

    // Old updater's normal path (V8.0.0.2 -> current): new SW's legacy auto-skip + old pwa controllerchange reload.
    console.log('--- legacy 8.0.0.2 normal updater migration ---');
    legacyDir = makeLegacySite('8.0.0.2');
    server.setRoot(legacyDir);
    server.setHandler(null);
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__PS_APP_VERSION__ === '8.0.0.2', null, { timeout: 15000 });
    await waitOldReady(page, '8.0.0.2');
    await setSentinels(page);
    server.setRoot(workspace);
    await page.evaluate(() => window.PulsePWA.checkForUpdates());
    await page.waitForFunction((v) => window.__PS_APP_VERSION__ === v && !!document.querySelector('.fhome'), BASE_VERSION, { timeout: 60000 });
    await page.waitForTimeout(1000);
    await checkSentinels(page, '8.0.0.2', 'old updater migration 8.0.0.2');
    console.log('old pwa migration 8.0.0.2 OK');
    await ctx.close();
    removeLegacySite(legacyDir); legacyDir = null;

    console.log('REPAIR / LEGACY UPGRADE TESTS OK');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    if (legacyDir) removeLegacySite(legacyDir);
  }
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
