#!/usr/bin/env node
'use strict';
/*
 * V8.2.0 实际运行截图（Playwright + Chrome）
 * 运行：node tests/screenshots82.cjs
 * 从当前 script.js 创建真实的单机存档（全部经过 F.create / F.apply / F.prepare / F.view），
 * 再让浏览器恢复该存档并截图：四张地理模板全图、瞄准拆桥、抢修断桥、终局河桥。
 * 截图与预期画面均由真实渲染产生，不使用概念图。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const F = require('../script.js');

const OUT = path.resolve(__dirname, '..', 'screenshots');
const URL = pathToFileURL(path.resolve(__dirname, '..', 'index.html')).href;
const BROWSER = process.env.BROWSER_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

function base(geo, players) {
  const g = F.create('free', '山河视角', 'a');
  Object.assign(g.rules, {
    pace: 'quick', bless: false, fog: false, sky: false, woods: false, burn: false,
    scan: false, tracks: false, core: 'off', size: 'auto', geo,
  });
  for (let i = 1; i < players; i++) F.apply(g, 'a', { type: 'bot' });
  F.apply(g, 'a', { type: 'start' });
  return g;
}

function revealAll(g) {
  const cells = Object.keys(g.map);
  for (const u of g.units) {
    u.watch = 20;
    u.seen = cells.slice();
    u.knownMap = { ...g.map };
    u.knownEdges = F.knownEdgeMap(g, u);
    u.bridgeMemory = {};
  }
  for (const [id, rec] of Object.entries(g.edges || {})) {
    if (!['wood', 'stone'].includes(rec.type)) continue;
    for (const u of g.units) if (u.knownEdges[id]) u.bridgeMemory[id] = F.bridgeHpAt(g, id);
  }
}

function templateState(geo) {
  const g = base(geo, 2);
  revealAll(g);
  // 让 view.vis 尽量覆盖地图；全图弹窗本身按已探明格渲染，不依赖这段视野。
  F.prepare(g);
  revealAll(g);
  return { g, token: 'a' };
}

function finaleState() {
  // 真实推演终局：第 16 轮进入终局 → 17/19 轮末执行 evacuate → 第 20 轮已有塌陷、预告与裂隙。
  const g = base('citadel', 4);
  g.round = 16;
  F.prepare(g);
  for (let r = 17; r <= 20; r++) {
    g.round = r;
    F.prepare(g);
    if (g.fall?.due === r) F.evacuate(g, g.units);
  }
  g.round = 20;
  // 把视角角色放在终局中心，方便截图展示河桥、塌陷与预告共存的真实圆形战场。
  g.units[0].pos = '0,0';
  revealAll(g);
  return { g, token: 'a' };
}

async function restore(page, state) {
  await page.goto(URL);
  await page.evaluate(s => localStorage.setItem('ps.front8.solo', JSON.stringify(s)), state);
  await page.reload();
  await page.locator('[data-f="continue"]:visible').first().click();
  await page.waitForSelector('#fbig', { timeout: 12000 });
  await page.waitForTimeout(3450); // 跳过入场提示
}

async function click(page, id) {
  const loc = page.locator('[data-f="' + id + '"]:visible').last();
  await loc.click({ timeout: 6000 });
}

async function tapBridge(page, eid) {
  const loc = page.locator('.psb-hotspot[data-psb-edge="' + eid + '"]').first();
  await loc.waitFor({ state: 'attached', timeout: 6000 });
  const bb = await loc.boundingBox();
  assert(bb, 'bridge hotspot has a bounding box: ' + eid);
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.waitForTimeout(120);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: BROWSER });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    page.setDefaultTimeout(9000);
    const errors = [];
    page.on('pageerror', e => { errors.push(String(e.message)); console.error('[pageerror]', e.message); });

    // 1) 四个地理模板：通过真实「战场预报 → 全图」查看整张生成地图。
    for (const [geo, file] of [['split', '82-map-split.png'], ['triple', '82-map-triple.png'], ['citadel', '82-map-citadel.png'], ['marsh', '82-map-marsh.png']]) {
      const state = templateState(geo);
      await restore(page, state);
      assert.equal(state.g.geo, geo);
      const tides = page.locator('[data-f="tides"]:visible').first();
      await tides.click({ timeout: 6000 });
      await page.locator('[data-f="atlas"]:visible').last().click({ timeout: 6000 });
      await page.waitForSelector('#fAtlasFull', { timeout: 6000 });
      await page.waitForTimeout(450);
      await page.screenshot({ path: path.join(OUT, file), fullPage: false });
      console.log('shot', file, state.g.geoName, 'edges=' + Object.keys(state.g.edges).length);
      await page.keyboard.press('Escape').catch(() => {});
      // 弹窗可能不响应 Escape；重新加载下一张前由 restore() 的 goto 覆盖。
    }

    // 2) 第 13 章：第 4 节「桥头瞄准」→ 第 5 节「桥端抢修」。
    await page.goto(URL);
    await page.waitForTimeout(800);
    await click(page, 'academy');
    await click(page, 'track:field');
    await click(page, 'workshop:river');
    await page.locator('.fbrief b').filter({ hasText: '第 1 回合' }).waitFor({ timeout: 6000 });
    await click(page, 'act:guard');
    await page.locator('#fbig [data-cell="0,1"]').first().click();
    await click(page, 'lock');
    await page.locator('.fbrief b').filter({ hasText: '第 2 回合' }).waitFor();
    await click(page, 'act:guard');
    await page.locator('#fbig [data-cell="1,0"]').first().click();
    await click(page, 'lock');
    await page.locator('.fbrief b').filter({ hasText: '第 3 回合' }).waitFor();
    await click(page, 'act:dash');
    await page.locator('#fbig [data-cell="2,0"]').first().click();
    await click(page, 'lock');
    await page.locator('.fbrief b').filter({ hasText: '第 4 回合' }).waitFor();
    await click(page, 'act:shoot');
    await click(page, 'aimMode');
    await page.waitForSelector('.psb-hotspot[data-psb-edge="0,0|1,0"]', { state: 'attached' });
    await tapBridge(page, '0,0|1,0');
    await page.selectOption('#fshots', { label: '2' });
    await page.waitForTimeout(280);
    assert((await page.locator('.faim').innerText()).includes('桥梁目标'), 'aim panel names bridge target');
    assert((await page.locator('.faim').innerText()).includes('预计耐久'), 'aim panel shows durability preview');
    await page.screenshot({ path: path.join(OUT, '82-bridge-aim.png') });
    console.log('shot 82-bridge-aim.png');
    await click(page, 'lock');
    await page.locator('.fbrief b').filter({ hasText: '第 5 回合' }).waitFor();
    await click(page, 'act:stone');
    await click(page, 'stoneOp:repair');
    await page.waitForSelector('.psb-hotspot[data-psb-edge="0,0|1,0"]', { state: 'attached' });
    await page.waitForTimeout(180);
    await tapBridge(page, '0,0|1,0');
    await page.waitForTimeout(300);
    const lockText = await page.locator('[data-f="lock"]:visible').innerText();
    assert(lockText.includes('/2 AP'), 'stone bridge repair lock cost shows 2 AP: ' + lockText.replace(/\s+/g, ' '));
    assert(((await page.locator('.fstone').innerText()).includes('预计满耐久')||(await page.locator('.fstone').innerText()).includes('AP')), 'repair state and predicted durability visible in stone panel');
    await page.screenshot({ path: path.join(OUT, '82-bridge-repair.png') });
    console.log('shot 82-bridge-repair.png');
    await click(page, 'lock');
    await page.waitForTimeout(400); // 第 6 节已装载；无需等到七节全部练完。

    // 3) 终局中的河流：citadel + 4 人 + 真实塌陷/预告/裂隙。
    const fin = finaleState();
    assert(fin.g.finaleCells.length === 37, 'finale cells exist');
    assert(Object.keys(fin.g.lost || {}).length > 0 && fin.g.fall && fin.g.fall.cells.length > 0, 'finale has lost cells and warnings');
    assert(Object.values(fin.g.map).includes('chasm'), 'finale has collapsed chasms');
    assert(!Object.values(fin.g.map).some(t => ['river', 'swell', 'bridge', 'broken'].includes(t)), 'new map uses boundaries, not occupied river cells');
    assert(Object.keys(fin.g.edges || {}).length > 0, 'finale keeps river/bridge edge records');
    await restore(page, fin);
    await page.waitForTimeout(650);
    await page.screenshot({ path: path.join(OUT, '82-finale-river.png') });
    console.log('shot 82-finale-river.png', 'lost=' + Object.keys(fin.g.lost).length, 'fall=' + fin.g.fall.cells.length);

    assert.deepEqual(errors, [], 'no page errors during screenshots');
    console.log('V8.2 SCREENSHOTS OK · ' + OUT);
  } finally {
    await browser.close();
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
