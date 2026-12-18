// Real-browser network E2E:
// A) Realtime path: fake Firebase compat SDK + in-memory shared backend (REST initial writes + SSE value listener + SDK transactions),
//    3 guests join, concurrent separate chat, simultaneous lock, round sync, hidden-information check, diagnostics.
// B) Automatic fallback: Firebase SDK load fails -> PSSync REST polling + ETag CAS, 2 players, chat, offline/online recovery.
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(fn, timeout = 20000, interval = 120) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { if (await fn()) return; } catch (e) { last = e; } await sleep(interval); }
  throw last || new Error('waitUntil timeout');
}
const click = (page, cmd) => page.locator(`[data-f="${cmd}"]:visible`).first().click();
async function newClient(browser, server, { mode, restMock, adapter, name }) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  // REST for frontier_v6 goes to the same backend as the fake SDK (realtime mode), or to restMock (fallback mode).
  await ctx.route(/^https:\/\/pulsestrikeonline-default-rtdb\.firebaseio\.com\//, adapter ? (r) => adapter.routeHandler(r) : (r) => restMock.mock(r));
  if (mode === 'realtime') {
    await ctx.route('**/vendor/firebase/firebase-app-compat.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_SDK }));
    await ctx.route('**/vendor/firebase/firebase-database-compat.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE_SDK }));
  } else {
    await ctx.route('**/vendor/firebase/**', (r) => r.abort());
  }
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(name + ': ' + e.message));
  await page.goto(server.url, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.fhome');
  await page.addStyleTag({ content: '#ps-update-bar{display:none!important}' });
  await page.evaluate(() => { try { window.PulseUpdater && window.PulseUpdater.dismissFailure(); } catch {} });
  if (mode === 'fallback') {
    await page.evaluate(() => window.PSSync.configure({ sdkTimeoutMs: 650, firstFrameTimeoutMs: 1400, fflateTimeoutMs: 1500, pollIntervalMs: 350, pollErrorDelays: [500, 1000], pollErrorMaxMs: 1000 }));
  }
  return { ctx, page, errors, name };
}
async function createRoom(c) {
  await click(c.page, 'online');
  await c.page.locator('#fname').fill(c.name);
  await click(c.page, 'create');
  await c.page.locator('.fseats').waitFor({ timeout: 15000 });
  return c.page.evaluate(() => window.__psCurrentRoomInfo().code);
}
async function joinRoom(c, code) {
  await click(c.page, 'online');
  await c.page.locator('#fname').fill(c.name);
  await c.page.locator('#fcode').fill(code);
  await click(c.page, 'join');
  await c.page.locator('.fseats').waitFor({ timeout: 15000 });
}
async function waitDiag(page, pred, timeout = 15000) {
  let d;
  await waitUntil(async () => { d = await page.evaluate(() => window.PSSync.getDiagnostics()); return pred(d); }, timeout);
  return d;
}
async function readyIfNeeded(p) {
  const btn = p.locator('[data-f="ready"]:visible').first();
  await btn.waitFor({ timeout: 8000 });
  const txt = (await btn.innerText()).trim();
  if (txt.includes('准备就绪')) await btn.click();
}
async function sendChat(pages, messages) {
  await Promise.all(pages.map((p) => click(p, 'roomChat')));
  for (const p of pages) await p.locator('#frInput').waitFor({ timeout: 5000 });
  for (let i = 0; i < pages.length; i++) await pages[i].fill('#frInput', messages[i]);
  await Promise.all(pages.map((p) => p.click('#frForm button')));
  for (let i = 0; i < pages.length; i++) {
    await pages[i].waitForFunction((msgs) => {
      const el = document.getElementById('frMessages');
      return el && msgs.every((t) => el.textContent.includes(t));
    }, messages, { timeout: 12000 });
  }
  for (const p of pages) {
    const close = p.locator('#frPane [data-f="frClose"]');
    if (await close.count()) await close.last().click();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  const server = await createSiteServer({ root: workspace });
  const allErrors = [];
  try {
    // ================= A. realtime, 3 players =================
    const backend = createFakeFirebaseBackend();
    const restGeneric = createRestMock();
    const adapter = createBackendRestAdapter(backend, restGeneric);
    server.setHandler((req, res, url) => backend.handle(req, res, url));
    const a = await newClient(browser, server, { mode: 'realtime', adapter, restMock: restGeneric, name: '甲' });
    const b = await newClient(browser, server, { mode: 'realtime', adapter, restMock: restGeneric, name: '乙' });
    const c = await newClient(browser, server, { mode: 'realtime', adapter, restMock: restGeneric, name: '丙' });
    const pages = [a, b, c].map((x) => x.page);
    const code = await createRoom(a);
    console.log('realtime room', code);
    await joinRoom(b, code);
    await joinRoom(c, code);
    await waitUntil(async () => (await a.page.locator('.fseats > div').count()) >= 3, 12000);
    for (const p of pages) {
      const d = await waitDiag(p, (d) => d.watching && d.state === 'connected' && d.transport === 'realtime' && d.sdkLoaded, 15000);
      assert.equal(d.fallback, false);
      assert.equal(d.roomId, code);
    }
    console.log('A1 3 players joined; all watches connected via realtime SDK (sdkLoaded=true)');

    // Diagnostics UI contract: host attributes and explicit "not a ping" note inside the Shadow DOM.
    const ui = await a.page.evaluate(() => {
      const host = document.getElementById('ps-net-diag');
      if (!host) return null;
      const root = host.shadowRoot;
      return { state: host.dataset.state, transport: host.dataset.transport, color: host.dataset.color, watching: host.dataset.watching, pos: host.dataset.pos, text: root ? root.textContent : '', hasRetry: !!(root && root.querySelector('[data-psnet-retry]')) };
    });
    assert(ui, 'diagnostics host missing');
    assert.equal(ui.watching, '1');
    assert.equal(ui.transport, 'realtime');
    assert.equal(ui.state, 'connected');
    assert.equal(ui.color, 'green');
    assert(ui.text.includes('应用请求耗时，非 Ping'));
    assert(ui.hasRetry);
    console.log('A2 diagnostics UI: green/realtime/connected, explicit app-RTT-not-Ping note, retry control present');

    // Separate chat writes must not change the compressed state revision.
    const sPath = 'frontier_v6/' + code + '/s';
    const revBeforeChat = backend.revOf(sPath);
    await sendChat(pages, ['甲：你好 <>&', '乙：收到', '丙：第三家'])
    console.log('A3 concurrent 3-player chat delivered; all three clients see all messages');
    assert.equal(backend.revOf(sPath), revBeforeChat, 'chat writes must not touch room state s');
    assert.equal(backend.get(sPath).startsWith('PSGZ1:'), true, 'state stored compressed');
    console.log('A4 chat separate from state: s revision unchanged; stored state is PSGZ1 compressed');

    // Lobby: all ready, bless resets ready, all ready again, leader starts.
    await readyIfNeeded(b.page); await readyIfNeeded(c.page);
    await a.page.getByText('已就绪', { exact: true }).waitFor({ timeout: 8000 });
    await click(a.page, 'bless');
    await b.page.getByText('机缘已关闭', { exact: true }).waitFor({ timeout: 8000 });
    for (const p of [b.page, c.page]) {
      await p.waitForFunction(() => { const btn = document.querySelector('[data-f="ready"]'); return !!btn && btn.offsetParent !== null && btn.textContent.includes('准备就绪'); }, null, { timeout: 8000 }).catch(() => {});
      await readyIfNeeded(p);
    }
    await a.page.getByText('已就绪', { exact: true }).waitFor({ timeout: 8000 });
    await click(a.page, 'start');
    for (const p of pages) await p.locator('#fbig').waitFor({ timeout: 15000 });
    console.log('A5 lobby start with three humans OK');

    // Simultaneous actions over realtime SDK transactions.
    const txBefore = backend.transactions;
    await click(a.page, 'lock');
    await a.page.locator('#fWait').waitFor({ timeout: 8000 });
    await click(b.page, 'lock');
    await b.page.locator('#fWait').waitFor({ timeout: 8000 });
    const tLock = Date.now();
    await click(c.page, 'lock');
    for (const p of pages) await p.locator('.fbrief b').filter({ hasText: '第 2 回合' }).waitFor({ timeout: 12000 });
    const syncMs = Date.now() - tLock;
    assert(backend.transactions > txBefore, 'locks should use realtime transactions');
    console.log('A6 all 3 lock concurrently -> round 2 on all; last-lock-to-all-visible ~' + syncMs + 'ms; SDK transactions +' + (backend.transactions - txBefore));

    // Hidden information: view returned for B must not expose A's/C's token/order.
    const viewB = await b.page.evaluate(async () => {
      const r = JSON.parse(localStorage.getItem('ps.front8.resume'));
      return window.PSSync.request(r.id, r.token, { type: 'poll' });
    });
    assert(viewB && viewB.me);
    assert.equal(viewB.units.some((u) => 'token' in u), false, 'F.view must not expose tokens');
    for (const u of viewB.units) if (u.id !== viewB.me) assert.equal('order' in u, false, 'opponent order hidden');
    console.log('A7 F.view still hides tokens and opponent orders through the new transport');
    for (const x of [a, b, c]) allErrors.push(...x.errors);
    for (const x of [a, b, c]) await x.ctx.close();
    backend.close();
    console.log('REALTIME E2E OK');

    // ================= B. automatic fallback when Firebase SDK is unavailable =================
    server.setHandler(null);
    const rest = createRestMock();
    const f1 = await newClient(browser, server, { mode: 'fallback', restMock: rest, name: '丁' });
    const f2 = await newClient(browser, server, { mode: 'fallback', restMock: rest, name: '戊' });
    const codeF = await createRoom(f1);
    console.log('fallback room', codeF);
    await joinRoom(f2, codeF);
    for (const x of [f1, f2]) {
      const d = await waitDiag(x.page, (d) => d.watching && d.fallback && d.transport === 'polling', 20000);
      assert.equal(d.fallback, true);
      assert.equal(d.transport, 'polling');
      assert(d.fallbackReason, 'fallback reason should be recorded');
    }
    console.log('B1 SDK failed to load -> automatic REST polling fallback (no manual mode switch)');

    // Sync via polling; chat uses REST POST and does not change state PUT count for chat.
    const putsBefore = rest.statePuts;
    await sendChat([f1.page, f2.page], ['轮询甲', '轮询乙']);
    assert.equal(rest.chatPosts >= 2, true);
    assert.equal(rest.statePuts, putsBefore, 'REST chat must not PUT room state');
    console.log('B2 polling fallback: chat delivered via POST c.json, no state PUT for chat');

    // Offline B, then online again and ensure it catches up after the leader changes state.
    await f2.ctx.setOffline(true);
    await sleep(900);
    await click(f1.page, 'bless');
    await sleep(900);
    await f2.ctx.setOffline(false);
    await waitDiag(f2.page, (d) => d.watching && d.fallback && d.transport === 'polling' && d.online === true, 15000);
    await f2.page.locator('#front').getByText('机缘已关闭', { exact: true }).waitFor({ timeout: 15000 });
    console.log('B3 offline -> online reconnect: missed bless event caught up via REST polling');

    // Fallback diagnostics host should be yellow (degraded) and say polling.
    const fui = await f1.page.evaluate(() => {
      const host = document.getElementById('ps-net-diag');
      return host ? { color: host.dataset.color, transport: host.dataset.transport, text: host.shadowRoot ? host.shadowRoot.textContent : '' } : null;
    });
    assert(fui && fui.transport === 'polling');
    assert.equal(fui.color, 'yellow');
    assert(fui.text.includes('应用请求耗时，非 Ping'));
    console.log('B4 fallback diagnostics: yellow/polling with app-RTT note');
    for (const x of [f1, f2]) allErrors.push(...x.errors);
    for (const x of [f1, f2]) await x.ctx.close();
    console.log('FALLBACK E2E OK');

    assert.deepEqual(allErrors, [], 'no uncaught page errors');
    console.log('NETWORK E2E TESTS OK');
  } finally {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }
})().catch((e) => { console.error(e.stack || e); process.exitCode = 1; });
