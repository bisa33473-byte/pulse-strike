// Local simulated-latency benchmark: ready command -> other player's UI shows "已就绪".
// Realtime = fake Firebase compat SDK + in-memory backend; Polling = automatic fallback disabled realtime, 1350ms REST polling.
// These are LAB SIMULATIONS on localhost, not public-network measurements. Latency = artificial delay per backend/REST request.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSiteServer } = require('./support/site-server.cjs');
const { createFakeFirebaseBackend } = require('./support/fake-firebase-backend.cjs');
const { createRestMock } = require('./support/rest-mock.cjs');
const { createBackendRestAdapter } = require('./support/backend-rest-adapter.cjs');
const { workspace } = require('./support/make-release.cjs');
const FAKE_SDK = fs.readFileSync(path.join(__dirname, 'support/fake-firebase-sdk.js'), 'utf8');
const LATENCIES = [50, 200, 500, 1000];
const SAMPLES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (p, id) => p.locator(`[data-f="${id}"]:visible`).first().click();
async function waitUntil(fn, timeout = 20000, interval = 100) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { if (await fn()) return; } catch (e) { last = e; } await sleep(interval); }
  throw last || new Error('waitUntil timeout');
}
async function setupPair(browser, server, { mode, nameA, nameB }) {
  const backend = mode === 'realtime' ? createFakeFirebaseBackend() : null;
  const rest = createRestMock();
  if (backend) server.setHandler((req, res, url) => backend.handle(req, res, url)); else server.setHandler(null);
  const adapter = backend ? createBackendRestAdapter(backend, rest) : null;
  async function client(name) {
    const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    await ctx.route(/^https:\/\/pulsestrikeonline-default-rtdb\.firebaseio\.com\//, adapter ? (r) => adapter.routeHandler(r) : (r) => rest.mock(r));
    if (mode === 'realtime') {
      await ctx.route('**/vendor/firebase/firebase-app-compat.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_SDK }));
      await ctx.route('**/vendor/firebase/firebase-database-compat.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_SDK }));
    } else {
      await ctx.route('**/vendor/firebase/**', (r) => r.abort());
    }
    const page = await ctx.newPage(); page.setDefaultTimeout(10000);
    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.fhome');
    await page.addStyleTag({ content: '#ps-update-bar{display:none!important}' });
    await page.evaluate(() => { try { window.PulseUpdater && window.PulseUpdater.dismissFailure(); } catch {} });
    if (mode === 'polling') await page.evaluate(() => window.PSSync.configure({ disableRealtime: true, pollIntervalMs: 1350, pollErrorDelays: [2700, 5400] }));
    await click(page, 'online'); await page.locator('#fname').fill(name);
    return { ctx, page };
  }
  const A = await client(nameA), B = await client(nameB);
  await click(A.page, 'create'); await A.page.locator('.fseats').waitFor({ timeout: 15000 });
  const code = await A.page.evaluate(() => window.__psCurrentRoomInfo().code);
  await B.page.locator('#fcode').fill(code); await click(B.page, 'join'); await B.page.locator('.fseats').waitFor({ timeout: 15000 });
  await waitUntil(async () => (await A.page.locator('.fseats > div').count()) >= 2, 12000);
  if (mode === 'realtime') {
    for (const x of [A, B]) await waitUntil(async () => { const d = await x.page.evaluate(() => window.PSSync.getDiagnostics()); return d.watching && d.transport === 'realtime' && d.state === 'connected'; }, 15000);
  } else {
    for (const x of [A, B]) await waitUntil(async () => { const d = await x.page.evaluate(() => window.PSSync.getDiagnostics()); return d.watching && d.fallback && d.transport === 'polling'; }, 15000);
  }
  return { A, B, backend, rest, code };
}
async function isReady(page) {
  return page.evaluate(() => { const el = document.querySelector('#front'); return !!el && /已就绪/.test(el.innerText); });
}
async function waitReady(page, want, timeout = 20000) {
  await waitUntil(async () => (await isReady(page)) === want, timeout, 40);
}
async function measure({ A, B, mode, backend, rest }) {
  const out = [];
  for (const L of LATENCIES) {
    if (backend) backend.setLatency(L); else rest.setDelay(L);
    const times = [];
    for (let s = 0; s < SAMPLES; s++) {
      if (await isReady(A.page)) { await click(B.page, 'ready'); await waitReady(A.page, false, 15000); await sleep(120); }
      const t0 = Date.now();
      await click(B.page, 'ready');
      await waitReady(A.page, true, 20000);
      times.push(Date.now() - t0);
      await click(B.page, 'ready');
      await waitReady(A.page, false, 20000);
      await sleep(120);
    }
    const sorted = times.slice().sort((a, b) => a - b);
    out.push({ latencyMs: L, samplesMs: times, medianMs: sorted[Math.floor(sorted.length / 2)], minMs: sorted[0], maxMs: sorted[sorted.length - 1] });
    console.log(mode, 'L=' + L, 'ms ->', times.join('/'), 'median', sorted[Math.floor(sorted.length / 2)]);
  }
  if (backend) backend.setLatency(0); else rest.setDelay(0);
  return out;
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  const server = await createSiteServer({ root: workspace });
  const result = { note: '本地模拟：fake Firebase/内存后端；latency 为每次后端/REST 请求的人工延迟；从玩家B点击“准备就绪”到玩家A页面显示“已就绪”的墙钟时间，包含 Playwright 点击与 UI 渲染开销。非公网/真机数据。', date: new Date().toISOString(), version: '8.1.0', modes: {} };
  try {
    // ---- realtime ----
    const r = await setupPair(browser, server, { mode: 'realtime', nameA: '甲', nameB: '乙' });
    result.modes.realtime = await measure({ ...r, mode: 'realtime' });
    const s = r.backend.get('frontier_v6/' + r.code + '/s');
    const net = require('../network.js')._internals;
    const raw = JSON.stringify(net.decodeState(s));
    result.realtimePayload = { encodedChars: s.length, rawJsonBytes: Buffer.byteLength(raw), encodedPrefix: s.slice(0, 6) };
    console.log('state payload: encoded', s.length, 'chars; raw JSON', Buffer.byteLength(raw), 'bytes');
    for (const x of [r.A, r.B]) await x.ctx.close();
    r.backend.close();
    // ---- automatic polling fallback (same 1350ms interval as the legacy poller) ----
    const p = await setupPair(browser, server, { mode: 'polling', nameA: '丙', nameB: '丁' });
    result.modes.polling = await measure({ ...p, mode: 'polling' });
    for (const x of [p.A, p.B]) await x.ctx.close();
    // ---- payload samples from the real engine (not timed here) ----
    const { makeRelease, removeRelease } = require('./support/make-release.cjs');
    result.payloadNote = '编码/状态样本与聊天负载：R2/R21/R41 的 gzip+base64 实测见 NETWORK_TEST_REPORT.md；本轮不把它们与 fake SSE 的字节数混为真实线上流量。';
    fs.writeFileSync(path.join(__dirname, 'network-bench-results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log('wrote tests/network-bench-results.json');
    console.log('NETWORK BENCH OK');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
