// V8.1.0 · PSSync 网络传输模块单元测试（完全离线，不触网）
// 运行：node tests/network-unit.cjs
'use strict';

const assert = require('node:assert/strict');
const F = require('../script.js');
const tk = require('./support/network-testkit.cjs');
const NET_PATH = require.resolve('../network.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TOKEN_A = 'a'.repeat(32);
const TOKEN_B = 'b'.repeat(32);
const ROOM = 'ABC123';
const DB_URL = 'https://fake.firebaseio.test';

class Hub {
 constructor() { this.map = new Map(); }
 addEventListener(type, fn) {
  if (!this.map.has(type)) this.map.set(type, []);
  this.map.get(type).push(fn);
 }
 removeEventListener(type, fn) {
  const arr = this.map.get(type) || [];
  const i = arr.indexOf(fn);
  if (i >= 0) arr.splice(i, 1);
 }
 dispatch(type) {
  const arr = (this.map.get(type) || []).slice();
  for (const fn of arr) {
   try { fn({ type }); } catch (e) { /* test hub swallows */ }
  }
 }
 count(type) { return (this.map.get(type) || []).length; }
}

const created = [];
function freshNetwork() {
 delete require.cache[NET_PATH];
 const P = require(NET_PATH);
 created.push(P);
 return P;
}

function baseConfig(world, extra) {
 return Object.assign({
  databaseURL: DB_URL,
  root: 'frontier_v6',
  protocolFor: (g) => g.mode === 'coop' ? 93 : 94,
  create: F.create,
  apply: F.apply,
  view: F.view,
  watch: F.watch,
  fetch: world ? world.fetch : undefined,
  pollIntervalMs: 25,
  pollErrorDelays: [30, 60],
  pollErrorMaxMs: 60,
  firstFrameTimeoutMs: 60,
  disconnectGraceMs: 60,
  retryWaitMs: 800,
  writeTimeoutMs: 800,
  pollTimeoutMs: 800,
  transactionTimeoutMs: 800,
  fflateTimeoutMs: 800
 }, extra || {});
}

function boot(world, extra) {
 const win = new Hub();
 const doc = new Hub();
 doc.hidden = false;
 globalThis.window = win;
 globalThis.document = doc;
 try { delete globalThis.firebase; } catch (e) {}
 Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
 const P = freshNetwork();
 P.configure(baseConfig(world, extra));
 return { P, win, doc };
}

function extraP(world, extra) {
 const P = freshNetwork();
 P.configure(baseConfig(world, extra));
 return P;
}

function cleanupEnv() {
 for (const P of created.splice(0)) { try { P.stop(); } catch (e) {} }
 try { delete globalThis.firebase; } catch (e) {}
 try { delete globalThis.window; } catch (e) {}
 try { delete globalThis.document; } catch (e) {}
}

async function waitFor(fn, timeout, label) {
 const t0 = Date.now();
 while (Date.now() - t0 < (timeout || 1500)) {
  if (fn()) return;
  await sleep(4);
 }
 throw new Error('waitFor 超时: ' + (label || fn.toString().slice(0, 60)));
}

function hex(n) { return n.toString(16).padStart(16, '0'); }

function seedChatMap(count) {
 const c = {};
 for (let i = 1; i <= count; i++) {
  const pushKey = '-PS' + String(i).padStart(10, '0');
  c[pushKey] = { key: hex(i), seat: 1 + (i % 2), name: i % 2 ? '甲' : '乙', body: encodeURIComponent('第' + i + '条'), ts: 1797600000000 + i };
 }
 return c;
}

const tests = [];
function test(name, fn) { tests.push([name, fn]); }

// ============================================================
// 1. codec
// ============================================================
test('codec: gzip 往返（中文 / 长 history / 四段版本 / transient 剥离）', async () => {
 const P = freshNetwork();
 const I = P._internals;
 assert.equal(P.version, '8.6.0');
 const g = F.create('free', '甲', TOKEN_A);
 F.apply(g, TOKEN_B, { type: 'join', name: '乙' });
 g.history = [];
 for (let i = 0; i < 500; i++) g.history.push({ r: i, units: [{ id: 1, pos: '0,0', hp: 8, note: '中文记录' + i }], changes: { '0,0': 'plain' } });
 g.appVersion = '8.6.0';
 g.中文 = '保留';
 g.chat = [{ seq: 99, body: 'transient' }];
 g.chatSeq = 99;
 const encoded = I.encodeState(g);
 assert.ok(encoded.startsWith('PSGZ1:'), 'write prefers gzip');
 assert.ok(encoded.length < 20000, 'long history compresses: ' + encoded.length);
 const back = I.decodeState(encoded);
 assert.equal(back.appVersion, '8.6.0');
 assert.equal(back.中文, '保留');
 assert.equal(back.history.length, 500);
 assert.equal(back.history[499].units[0].note, '中文记录499');
 assert.equal(back.units[1].name, '乙');
 assert.equal(back.chat, undefined, 'chat stripped from s');
 assert.equal(back.chatSeq, undefined, 'chatSeq stripped from s');
 const expected = JSON.parse(JSON.stringify(g));
 delete expected.chat; delete expected.chatSeq;
 assert.deepEqual(back, JSON.parse(JSON.stringify(expected)));
 // 明文兼容读取
 const raw = 'PSRAW1:' + JSON.stringify(expected);
 assert.deepEqual(I.decodeState(raw), back);
 // 旧版四段版本号 / 版本号字段照常保留
 assert.equal(I.expectedProtocol({ mode: 'free' }), 94);
 assert.equal(I.expectedProtocol({ mode: 'team' }), 94);
 assert.equal(I.expectedProtocol({ mode: 'coop' }), 93);
 assert.equal(I.checkProtocol({ mode: 'coop', protocol: 93 }), true);
 for(const mode of ['free','team'])assert.throws(()=>I.checkProtocol({mode,protocol:92}),/请用同一版本新建房间/);
 assert.throws(() => I.checkProtocol({ mode: 'coop', protocol: 89 }), /请用同一版本新建房间/);
});

test('codec: 坏数据 / 超长 / 不安全字符串 / 解压炸弹拒绝', async () => {
 const P = freshNetwork();
 const I = P._internals;
 const g = F.create('free', '甲', TOKEN_A);
 const enc = I.encodeState(g);
 const bad = [
  null, 123, '', 'PSRAW1:', 'PSRAW1:{', 'PSRAW1:[]', 'PSRAW1:"x"', 'PSRAW1:null',
  'PSGZ1:', 'PSGZ1:AAAA', 'PSGZ1:!!!!',
  'PSSOMETHING:' + enc.slice(7),
  'PSRAW1:' + JSON.stringify({ mode: 'free', state: 'lobby', units: [], version: 'x', protocol: 86 }),
  'PSRAW1:' + JSON.stringify({ mode: 'nope', state: 'lobby', units: [], version: 0, protocol: 86 }),
  'PSRAW1:' + JSON.stringify({ mode: 'free', state: 'lobby', units: 'x', version: 0, protocol: 86 })
 ];
 for (const b of bad) assert.throws(() => I.decodeState(b), /房间数据/, 'reject ' + String(b).slice(0, 24));
 // 不安全字符串值（旧 reviver 的防注入底线）
 const unsafe = 'PSRAW1:' + JSON.stringify({ mode: 'free', state: 'lobby', units: [{ id: 1, name: '<img>' }], version: 0, protocol: 86 });
 assert.throws(() => I.decodeState(unsafe), /房间数据异常/);
 // 未知数据违反结构（chat 不在 s 内）
 assert.throws(() => I.decodeState('PSRAW1:not-json'), /房间数据异常/);
 // 超长编码串（默认上限 3MB）
 assert.throws(() => I.decodeState('PSRAW1:' + 'a'.repeat(3 * 1024 * 1024 + 8)), /房间数据异常/);
 assert.throws(() => I.decodeState('PSGZ1:' + 'A'.repeat(3 * 1024 * 1024 + 8)), /房间数据异常/);
 // 解压后超过 maxJsonBytes：用 configure 收紧上限
 P.configure({ maxJsonBytes: 200, maxEncodedChars: 10000000 });
 const big = F.create('free', '甲', TOKEN_A);
 big.extra = 'x'.repeat(2000);
 const encBig = I.encodeState(big);
 assert.throws(() => I.decodeState(encBig), /房间数据过大/);
 // 写入超长上限
 P.configure({ maxJsonBytes: 8 * 1024 * 1024, maxEncodedChars: 50 });
 const small = F.create('free', '甲', TOKEN_A);
 assert.throws(() => I.encodeState(small), /房间数据过大/);
});

// ============================================================
// 2. VirtualChat seq / dedupe / trim
// ============================================================
test('chat: 最近 40 条、push key 时间序、seq 只增不减、key+seat 去重、坏条目跳过', async () => {
 const P = freshNetwork();
 const VC = P._internals.VirtualChat;
 const chat = new VC(40);
 const map = seedChatMap(45);
 map['-PS0000000099'] = { key: hex(7), seat: 2, name: '乙', body: 'dup', ts: 1 };
 map['-PS0000000098'] = { key: 'BADKEY', seat: 1, name: '坏', body: 'x', ts: 1 };
 map['-PS0000000097'] = { key: hex(8), seat: 9, name: '坏席', body: 'x', ts: 1 };
 map['-PS0000000096'] = { key: hex(9), seat: 1, name: '坏体', body: '%E0%A4%A', ts: 1 };
 let r = chat.update(map);
 assert.equal(r.items.length, 40, 'only latest 40 merged');
 assert.equal(r.items[0].pushKey, '-PS0000000006');
 assert.equal(r.items[39].pushKey, '-PS0000000045');
 assert.equal(r.items[0].seq, 1, 'fresh context assigns 1..40 over the kept window');
 assert.equal(r.items[39].seq, 40);
 assert.equal(r.seq, 40, 'chatSeq high water mark');
 assert.equal(r.changed, true);
 // 无变化重复读：changed=false，seq 不变
 r = chat.update(map);
 assert.equal(r.changed, false);
 assert.equal(r.seq, 40);
 // 新消息：seq 继续 +1；trim 掉最旧一条；旧条目的 seq 不倒流
 map['-PS0000000046'] = { key: hex(46), seat: 2, name: '乙', body: encodeURIComponent('新消息'), ts: 1797600001000 };
 r = chat.update(map);
 assert.equal(r.seq, 41);
 assert.equal(r.items.length, 40);
 assert.equal(r.items[39].seq, 41);
 assert.equal(r.items[0].pushKey, '-PS0000000007', 'oldest trimmed');
 assert.equal(r.items[0].seq, 2, 'kept entries keep their seq');
 assert.equal(r.changed, true);
 // 同 key+seat 的两个 push key 只保留最早一条
 const dedupe = new VC(40);
 const dmap = { '-P1': { key: hex(1), seat: 3, name: '甲', body: 'a', ts: 1 }, '-P2': { key: hex(1), seat: 3, name: '甲', body: 'a', ts: 2 } };
 const rd = dedupe.update(dmap);
 assert.equal(rd.items.length, 1);
 assert.equal(rd.items[0].pushKey, '-P1');
 // 刷新重建（新 VirtualChat）：按当前顺序 1..n 重建即可
 const fresh = new VC(40);
 const rf = fresh.update(seedChatMap(45));
 assert.equal(rf.items.length, 40);
 assert.equal(rf.items[0].seq, 1);
 assert.equal(rf.items[39].seq, 40);
 assert.equal(rf.seq, 40);
 // encodeChatBody 规则与 engine 一致
 assert.equal(P._internals.encodeChatBody("你好 <>&'\" 🎮"), encodeURIComponent("你好 <>&'\" 🎮").replace(/'/g, '%27'));
});

// ============================================================
// 3. lazy + REST create / protocol / stale overwrite / conflict
// ============================================================
test('lazy: configure / getDiagnostics 不加载 SDK、不发请求；未联机诊断完整', async () => {
 const world = tk.createWorld();
 let loads = 0;
 const { P } = boot(world, {
  disableRealtime: true,
  loadScript: async () => { loads++; throw new Error('should not load'); }
 });
 assert.equal(loads, 0, 'configure must not load scripts');
 assert.equal(world.server.requests.length, 0, 'configure must not request');
 const d = P.getDiagnostics();
 for (const k of ['transport', 'fallback', 'lastRequestMs', 'lastSyncAt', 'lastError', 'state', 'roomId', 'reconnectAttempts']) assert.ok(k in d, 'diag.' + k);
 assert.equal(d.transport, 'none');
 assert.equal(d.state, 'idle');
 assert.equal(d.watching, false);
 assert.equal(d.lastRequestMs, null);
 assert.equal(d.roomId, null);
 assert.equal(d.fallback, false);
 assert.equal(d.online, true);
 // onStatus：仅状态改变时回调，可取消（用一个必然失败的 watch 触发状态迁移）
 const seen = []; const off = P.onStatus((x) => seen.push(x.state));
 assert.equal(typeof off, 'function');
 await P.watch('NOPE99', TOKEN_A, { onView: () => {}, onError: () => {} });
 assert.ok(seen.includes('connecting'), 'state change delivered to listener');
 assert.ok(seen.includes('error'), 'terminal state delivered to listener');
 off();
 P.stop();
 const afterOff = seen.length;
 P.stop();
 assert.equal(seen.length, afterOff, 'unsubscribed listener gets no more status');
 assert.ok(afterOff >= 2);
});

test('REST create: frontier_v6 / PSGZ / bless / protocol 94/93 / 冲突 / 旧房清 c', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true });
 const v = await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '123456' });
 assert.equal(v.state, 'lobby');
 assert.equal(v.me, 1);
 assert.equal(v.chat.length, 0);
 assert.equal(v.chatSeq, 0);
 assert.equal(v.chatOnly, false);
 const s = world.server.getS(ROOM);
 assert.ok(s.startsWith('PSGZ1:'));
 const g = P._internals.decodeState(s);
 assert.equal(g.protocol, 94);
 assert.equal(g.bless, true);
 assert.ok(typeof g.active === 'number' && Math.abs(Date.now() - g.active) < 5000);
 assert.equal(g.units[0].uid, '123456');
 assert.ok(world.server.requests.every((r) => !r.url.includes('frontier_v5')), 'must not touch frontier_v5');
 assert.ok(world.server.requests.some((r) => r.url.includes('/frontier_v6/' + ROOM + '/s.json')));
 // 同 id 仍活跃：create 冲突，旧房不被覆盖
 const sBefore = world.server.getS(ROOM);
 await assert.rejects(P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '丙', uid: '' }), /房号冲突，请重试/);
 assert.equal(world.server.getS(ROOM), sBefore);
 // 旧房（>24h）可被覆盖；create 必须清空旧 c；旧协议不挡 create
 const OLD = 'OLD234';
 const oldG = Object.assign(P._internals.decodeState(sBefore), { active: Date.now() - 2 * 86400000, protocol: 86 });
 world.server.setS(OLD, P._internals.encodeState(oldG));
 world.server.ensure(OLD).c = seedChatMap(3);
 const vOld = await P.request(OLD, TOKEN_A, { type: 'create', mode: 'team', name: '新甲', uid: '' });
 assert.equal(vOld.mode, 'team');
 assert.equal(vOld.state, 'lobby');
 assert.equal(vOld.chat.length, 0);
 assert.equal(world.server.room(OLD).c, null, 'old c cleared on create');
 assert.equal(P._internals.decodeState(world.server.getS(OLD)).protocol, 94);
 assert.equal(P._internals.decodeState(world.server.getS(OLD)).bless, true);
 // coop → 89
 const COOP = 'COOP89';
 const vCoop = await P.request(COOP, TOKEN_A, { type: 'create', mode: 'coop', name: '讨伐', uid: '' });
 assert.equal(vCoop.mode, 'coop');
 assert.equal(P._internals.decodeState(world.server.getS(COOP)).protocol, 93);
 // spectate 只读读取
 const sv = await P.request(ROOM, '', { type: 'spectate' });
 assert.equal(typeof sv.state, 'string');
 assert.equal(sv.me, 0);
});

test('REST 读取: resume / poll 真实读取；协议不兼容抛错；leave/不存在', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 const r1 = await P.request(ROOM, TOKEN_B, { type: 'resume' });
 assert.equal(r1.me, 2);
 assert.equal(r1.units.length, 2);
 assert.equal(r1.chatOnly, false);
 // 改协议 → 读取 / 命令都拒绝
 const g = P._internals.decodeState(world.server.getS(ROOM));
 world.server.setS(ROOM, P._internals.encodeState(Object.assign({}, g, { protocol: 86 })), { silent: true });
 await assert.rejects(P.request(ROOM, TOKEN_A, { type: 'resume' }), /请用同一版本新建房间/);
 await assert.rejects(P.request(ROOM, TOKEN_A, { type: 'poll' }), /请用同一版本新建房间/);
 // 不存在
 await assert.rejects(P.request('ZZZ999', TOKEN_A, { type: 'resume' }), /房间不存在或已解散/);
 await assert.rejects(P.request('ZZZ999', TOKEN_A, { type: 'ready', value: true }), /房间不存在或已解散/);
 // 坏数据
 world.server.setS(ROOM, 'PSRAW1:{bad', { silent: true });
 await assert.rejects(P.request(ROOM, TOKEN_A, { type: 'resume' }), /房间数据异常/);
});

// ============================================================
// 4. REST CAS 412 / 冲突耗尽
// ============================================================
test('REST CAS: if-match 412 重试成功；耗尽报“房间变化频繁”；PUT 不丢并发', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true, restRetries: 5 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const putsBefore = world.server.requests.filter((r) => r.method === 'PUT' && r.url.includes('/' + ROOM + '/s.json')).length;
 world.server.forceConflict = 2;
 const v = await P.request(ROOM, TOKEN_A, { type: 'ready', value: true });
 assert.equal(v.version, 1);
 const puts = world.server.requests.filter((r) => r.method === 'PUT' && r.url.includes('/' + ROOM + '/s.json')).length - putsBefore;
 assert.equal(puts, 3, 'two 412 then success');
 assert.equal(world.server.forceConflict, 0);
 assert.equal(P.getDiagnostics().lastRequestMs >= 0, true);

 // 并发 CAS：两个客户端同时 ready，不能互相覆盖
 world.server.forceConflict = 0;
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 const P2 = extraP(world, { disableRealtime: true });
 await P.request(ROOM, TOKEN_A, { type: 'ready', value: false });
 await P.request(ROOM, TOKEN_B, { type: 'ready', value: false });
 world.server.delayMs = 8;
 const [ra, rb] = await Promise.all([
  P.request(ROOM, TOKEN_A, { type: 'ready', value: true }),
  P2.request(ROOM, TOKEN_B, { type: 'ready', value: true })
 ]);
 world.server.delayMs = 0;
 assert.ok(ra.version > 1 && rb.version > 1);
 const g = P._internals.decodeState(world.server.getS(ROOM));
 assert.equal(g.units.every((u) => u.ai || u.ready === true), true, 'both ready kept (no lost update)');
 assert.equal(g.version, Math.max(ra.version, rb.version));

 // 412 超过 restRetries：明确失败，不写坏数据
 const before = world.server.getS(ROOM);
 world.server.forceConflict = 99;
 await assert.rejects(P.request(ROOM, TOKEN_A, { type: 'ready', value: true }), /房间变化频繁，请重试/);
 world.server.forceConflict = 0;
 assert.equal(world.server.getS(ROOM), before);
});

// ============================================================
// 5. REST chat
// ============================================================
test('REST chat: 作者取自 state、push 小写、不写 s、key+seat 去重、输入校验', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 const sBefore = world.server.getS(ROOM);
 const reqBefore = world.server.requests.length;
 const text = "你好 <>&'\" 🎮";
 const key = '0123456789abcdef';
 const v = await P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '  ' + text + '  ', key: key, seat: 1, name: '房主', body: 'hack' });
 assert.equal(v.chatOnly, true, 'chat-only view marked');
 assert.equal(v.version, 1, 'chat does not bump version');
 assert.equal(v.chat.length, 1);
 assert.equal(v.chat[0].seat, 2, 'author seat comes from authenticated state, not caller');
 assert.equal(v.chat[0].name, '乙');
 assert.equal(v.chat[0].key, key);
 assert.equal(v.chat[0].seq, 1);
 assert.equal(decodeURIComponent(v.chat[0].body), text.trim());
 assert.equal(world.server.getS(ROOM), sBefore, 'chat never rewrites s');
 const chatReqs = world.server.requests.slice(reqBefore);
 assert.equal(chatReqs.some((r) => r.method === 'PUT' && r.url.includes('/s.json')), false);
 assert.equal(chatReqs.some((r) => r.method === 'POST' && r.url.includes('/' + ROOM + '/c.json')), true);
 const raw = Object.values(world.server.room(ROOM).c)[0];
 assert.deepEqual(Object.keys(raw).sort(), ['body', 'key', 'name', 'seat', 'ts'], 'push entry has only the 5 fields');
 assert.equal(typeof raw.ts, 'number', 'REST .sv timestamp resolved by server');
 assert.equal(raw.body, encodeURIComponent(text).replace(/'/g, '%27'));
 // 同 key+seat 去重：不新增 push、不新增 POST
 const reqBefore2 = world.server.requests.length;
 const v2 = await P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '另一个文本', key: key });
 assert.equal(v2.chat.length, 1);
 assert.equal(Object.keys(world.server.room(ROOM).c).length, 1);
 assert.equal(world.server.requests.slice(reqBefore2).filter((r) => r.method === 'POST').length, 0);
 // 同 key 不同 seat 是不同消息（seat 参与去重）
 const v3 = await P.request(ROOM, TOKEN_A, { type: 'roomChat', text: '房主也说', key: key });
 assert.equal(v3.chat.length, 2);
 assert.equal(v3.chat[1].seat, 1);
 // 输入校验：不合法不发请求
 const reqBefore3 = world.server.requests.length;
 await assert.rejects(P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '   ', key: '1111111111111111' }), /请输入 1–80 个字符/);
 await assert.rejects(P.request(ROOM, TOKEN_B, { type: 'roomChat', text: 'x'.repeat(81), key: '1111111111111111' }), /请输入 1–80 个字符/);
 await assert.rejects(P.request(ROOM, TOKEN_B, { type: 'roomChat', text: 'hi', key: 'XYZ' }), /消息编号无效/);
 await assert.rejects(P.request(ROOM, TOKEN_B, { type: 'roomChat', text: 'hi', key: 'zzzzzzzzzzzzzzzz' }), /消息编号无效/);
 assert.equal(world.server.requests.length, reqBefore3, 'invalid chat is rejected before any request');
 // 同 key 并发：chat 队列串行 + 去重 → 只 push 一条
 world.server.delayMs = 5;
 const reqBefore4 = world.server.requests.length;
 const [c1, c2] = await Promise.all([
  P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '并发', key: '2222222222222222' }),
  P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '并发', key: '2222222222222222' })
 ]);
 world.server.delayMs = 0;
 assert.equal(c1.chat.length, 3);
 assert.equal(c2.chat.length, 3);
 assert.equal(world.server.requests.slice(reqBefore4).filter((r) => r.method === 'POST').length, 1, 'same key concurrent -> one push');
});

// ============================================================
// 6. REST watch (polling) + onView chatOnly / dedupe / leave
// ============================================================
test('轮询 watch: 首帧 ready、外部状态推送、chatOnly、无变化不重复 onView、离开清理', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 const views = [];
 const errors = [];
 let readyArg = null;
 P.watch(ROOM, TOKEN_A, {
  onView: (v) => views.push({ version: v.version, chatOnly: v.chatOnly, chatSeq: v.chatSeq, chat: v.chat ? v.chat.length : -1, state: v.state, me: v.me }),
  onError: (e) => errors.push(e.message)
 }).then((ok) => { readyArg = ok; });
 await waitFor(() => views.length === 1, 1000, 'initial watch view');
 assert.equal(readyArg, true);
 const d = P.getDiagnostics();
 assert.equal(d.transport, 'polling');
 assert.equal(d.fallback, true);
 assert.equal(d.state, 'polling');
 assert.equal(d.watching, true);
 assert.equal(d.roomId, ROOM);
 assert.equal(d.fallbackReason, '已禁用实时监听');
 assert.equal(typeof d.lastSyncAt, 'number');
 assert.equal(typeof d.lastRequestMs, 'number');
 assert.equal(d.lastError, null);
 assert.equal(d.reconnectAttempts, 0);
 assert.equal(P.isWatching(ROOM, TOKEN_A, false), true, 'isWatching true for current token');
 assert.equal(P.isWatching(ROOM, TOKEN_B, false), false);
 assert.equal(P.isWatching(ROOM, TOKEN_A, true), false);
 assert.equal(views[0].version, 1);
 assert.equal(views[0].chatOnly, false, 'initial view is a full state view');

 // 另一个客户端（B）改变状态：B 用 REST 发 ready，轮询应推送完整新 view
 await P.request(ROOM, TOKEN_B, { type: 'ready', value: true });
 await waitFor(() => views.length === 2, 1000, 'state update via polling');
 assert.equal(views[1].version, 2);
 assert.equal(views[1].chatOnly, false);
 assert.equal(views[1].chat, 0);

 // B 发聊天：version 不变，仅聊天变化 → chatOnly true + 完整 chat/chatSeq
 await P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '收到', key: 'abcdefabcdefabcd' });
 await waitFor(() => views.length === 3, 1000, 'chat update via polling');
 assert.equal(views[2].version, 2, 'version unchanged for chat');
 assert.equal(views[2].chatOnly, true);
 assert.equal(views[2].chatSeq, 1);
 assert.equal(views[2].chat, 1);
 assert.equal(views[2].me, 1);

 // 连续多次轮询无变化：不能重复 onView
 await sleep(110);
 assert.equal(views.length, 3, 'unchanged polls must not re-emit');
 assert.equal(errors.length, 0);

 // 房主 leave：watch 静默停止、c 清空、onError 不触发
 const left = await P.request(ROOM, TOKEN_A, { type: 'leave' });
 assert.equal(left, null);
 assert.equal(world.server.room(ROOM).c, null, 'host leave clears chat');
 assert.equal(world.server.root(ROOM), null);
 assert.equal(P.isWatching(ROOM, TOKEN_A, false), false);
 assert.equal(P.getDiagnostics().state, 'idle');
 await sleep(70);
 assert.equal(views.length, 3, 'no more onView after leave');
 assert.equal(errors.length, 0, 'intentional leave must not call onError');
});

test('轮询 watch: 45 条聊天 → 最近 40 条 + seq 单调；新消息 chatOnly 且 seq 增', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 world.server.ensure(ROOM).c = seedChatMap(45);
 const views = [];
 P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: (e) => { throw e; } });
 await waitFor(() => views.length === 1, 1000, 'initial 45-chat view');
 assert.equal(views[0].chat.length, 40);
 assert.equal(views[0].chat[0].seq, 1, 'fresh watch context rebuilds 1..n');
 assert.equal(views[0].chat[39].seq, 40);
 assert.equal(views[0].chatSeq, 40);
 // 另一个人加入（状态变化）→ 先等状态视图；再追加一条 → chatOnly view，seq 41，窗口滚动
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 await waitFor(() => views.some((x) => x.version === 1 && x.chatOnly === false), 1000, 'state view after join');
 world.server.setChat(ROOM, '-PS0000000046', { key: hex(46), seat: 2, name: '乙', body: encodeURIComponent('第46条'), ts: 1797600001000 });
 await waitFor(() => views.some((x) => x.chatOnly === true && x.chatSeq === 41), 1000, 'chat-only view after new message');
 const v = views.find((x) => x.chatOnly === true && x.chatSeq === 41);
 assert.equal(v.chat.length, 40);
 assert.equal(v.chat[39].seq, 41);
 assert.equal(v.chat[0].seq, 2, 'oldest message trimmed, remaining seq kept');
 assert.equal(v.version, 1);
});

// ============================================================
// 7. polling: backoff / visibility / offline / stop
// ============================================================
test('轮询：网络错误退避（2 级）后恢复、成功重置；lastError/state 诊断', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true, pollIntervalMs: 20, pollErrorDelays: [30, 60], pollErrorMaxMs: 60 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const states = [];
 const offStatus = P.onStatus((d) => states.push(d.state + ':' + d.transport + ':' + d.fallback));
 const views = [];
 let errors = 0;
 P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: () => { errors++; } });
 await waitFor(() => views.length === 1, 1000, 'watch ready');
 assert.ok(states.includes('polling:polling:true'));
 world.server.failGets = 2;
 await waitFor(() => P.getDiagnostics().state === 'reconnecting', 1000, 'reconnecting after 503');
 assert.equal(P.getDiagnostics().transport, 'polling');
 assert.equal(P.getDiagnostics().fallback, true);
 assert.ok(P.getDiagnostics().lastError.includes('503') || P.getDiagnostics().lastError.includes('HTTP'), 'lastError exposes 503: ' + P.getDiagnostics().lastError);
 assert.ok(P.getDiagnostics().reconnectAttempts >= 1);
 await waitFor(() => P.getDiagnostics().state === 'polling' && P.getDiagnostics().reconnectAttempts === 0, 1500, 'recover after 2 failures');
 assert.equal(P.getDiagnostics().consecutiveFailures, 0);
 assert.equal(errors, 0, 'transient network failure must not call onError');
 assert.equal(P.isWatching(ROOM, TOKEN_A, false), true);
 offStatus();
 // 取消订阅后不再收到
 const before = states.length;
 world.server.failGets = 1;
 await waitFor(() => P.getDiagnostics().state === 'reconnecting', 1000, 'second failure');
 assert.ok(states.length === before, 'unsubscribed status listener stays quiet');
 world.server.failGets = 0;
 await waitFor(() => P.getDiagnostics().state === 'polling', 1500, 'recover again');
});

test('轮询：页面隐藏暂停、回前台立即同步；online/offline 立即同步', async () => {
 const world = tk.createWorld();
 const { P, win, doc } = boot(world, { disableRealtime: true, pollIntervalMs: 30 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const views = [];
 P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: () => { throw new Error('unexpected onError'); } });
 await waitFor(() => views.length === 1, 1000, 'watch ready');
 // 隐藏 → 不再轮询
 doc.hidden = true;
 doc.dispatch('visibilitychange');
 await sleep(10);
 const countAllHidden = world.server.requests.length;
 await sleep(110);
 assert.equal(world.server.requests.length, countAllHidden, 'polling paused while hidden');
 // 改状态后回前台：立即同步（不依赖 30ms 轮询）
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 const beforeVisible = world.server.requests.length;
 doc.hidden = false;
 doc.dispatch('visibilitychange');
 await waitFor(() => views.length === 2, 500, 'immediate sync after visible');
 assert.ok(world.server.requests.length > beforeVisible);
 assert.equal(views[1].units.length, 2);
 // offline → 状态 offline；online → 立即同步
 win.dispatch('offline');
 await waitFor(() => P.getDiagnostics().state === 'offline', 300, 'offline state');
 assert.equal(P.getDiagnostics().online, false);
 await sleep(60);
 const beforeOnline = world.server.requests.length;
 await P.request(ROOM, TOKEN_B, { type: 'ready', value: true });
 win.dispatch('online');
 await waitFor(() => views.length === 3, 500, 'immediate sync after online');
 assert.equal(P.getDiagnostics().online, true);
 assert.ok(world.server.requests.length >= beforeOnline + 1);
 assert.equal(views[2].version, 2, 'join 1 + ready 2');
});

test('stop：轮询首帧前停止 → ready=false、无 onView/onError、无残留计时器/监听；在途 request 被取消', async () => {
 const world = tk.createWorld();
 const { P, win, doc } = boot(world, { disableRealtime: true, pollIntervalMs: 30 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 world.server.delayMs = 45;
 let views = 0;
 let errors = 0;
 const ready = P.watch(ROOM, TOKEN_A, { onView: () => { views++; }, onError: () => { errors++; } });
 await sleep(8); // 首次轮询在途
 P.stop();
 assert.equal(await ready, false, 'ready promise resolves false when stopped before first frame');
 assert.equal(P.isWatching(ROOM, TOKEN_A, false), false);
 assert.equal(P.getDiagnostics().state, 'idle');
 assert.equal(P.getDiagnostics().watching, false);
 assert.equal(P.getDiagnostics().lastError, null);
 await sleep(130);
 assert.equal(views, 0, 'no onView after stop');
 assert.equal(errors, 0, 'no onError on intentional stop');
 assert.equal(win.count('online'), 0, 'window listeners removed');
 assert.equal(doc.count('visibilitychange'), 0, 'document listener removed');
 // 在途 request 被 stop 取消：明确释放，且不写入
 const putsBefore = world.server.requests.filter((r) => r.method === 'PUT').length;
 const p = P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 await sleep(8);
 P.stop();
 let cancelCode = null;
 try { await p; } catch (e) { cancelCode = e && e.code; }
 assert.equal(cancelCode, 'PS_CANCELLED');
 await sleep(100);
 assert.equal(world.server.requests.filter((r) => r.method === 'PUT').length, putsBefore, 'cancelled request must not PUT');
 assert.equal(P.getDiagnostics().state, 'idle');
 assert.equal(P.getDiagnostics().lastError, null);
});

test('轮询单飞：online / visibility / retry 并发触发时不叠加轮询；retry 等待下一次成功同步', async () => {
 const world = tk.createWorld();
 const { P, win, doc } = boot(world, { disableRealtime: true, pollIntervalMs: 20, pollErrorDelays: [25, 50], pollErrorMaxMs: 50 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const views = [];
 let errors = 0;
 P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: () => { errors++; } });
 await waitFor(() => views.length === 1, 1000, 'watch ready');
 await sleep(10);
 world.server.delayMs = 35;
 world.server.maxConcurrentGets = 0;
 const before = world.server.requests.filter((r) => /\/[A-Z0-9]{6}\.json(\?|$)/.test(r.url)).length;
 win.dispatch('online');
 doc.dispatch('visibilitychange');
 win.dispatch('online');
 const [ra, rb] = await Promise.all([P.retry(), P.retry()]);
 assert.equal(ra, true, 'retry resolves on next sync');
 assert.equal(rb, true, 'concurrent retry also resolves');
 await sleep(80);
 world.server.delayMs = 0;
 const after = world.server.requests.filter((r) => /\/[A-Z0-9]{6}\.json(\?|$)/.test(r.url)).length;
 assert.ok(after > before, 'immediate sync happened');
 assert.equal(world.server.maxConcurrentGets, 1, 'never more than one in-flight poll GET');
 assert.equal(errors, 0);
 assert.equal(P.getDiagnostics().reconnectAttempts, 0, 'successful sync resets reconnect counter');
 // retry 无活动 watch 时返回 false，不抛错
 P.stop();
 assert.equal(await P.retry(), false);
});

// ============================================================
// 8. Realtime watch / transactions / dedupe / cleanup
// ============================================================
test('实时：on(value) 首帧、SDK 事务写 s、无 PUT、旧快照丢弃、聊天 chatOnly、重复 watch 不累积监听', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { firebase: world.firebase, firstFrameTimeoutMs: 500 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const views = [];
 const errors = [];
 const ready = P.watch(ROOM, TOKEN_A, { onView: (v) => views.push({ version: v.version, chatOnly: v.chatOnly, chatSeq: v.chatSeq, chat: v.chat?.length }), onError: (e) => errors.push(e.message) });
 assert.equal(await ready, true);
 await sleep(5);
 assert.equal(views.length, 1);
 assert.equal(views[0].version, 0);
 assert.equal(views[0].chatOnly, false);
 let d = P.getDiagnostics();
 assert.equal(d.transport, 'realtime');
 assert.equal(d.fallback, false);
 assert.equal(d.state, 'connected');
 assert.equal(d.infoConnected, true);
 assert.equal(d.sdkLoaded, true);
 assert.equal(d.roomId, ROOM);
 assert.equal(d.reconnectAttempts, 0);
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 1);
 assert.equal(world.sdk.listenerCount('.info/connected'), 1);

 // SDK 事务：对 s 原子读改写；不应出现 REST PUT
 world.sdk.resetStats();
 const putBefore = world.server.requests.filter((r) => r.method === 'PUT').length;
 const v1 = await P.request(ROOM, TOKEN_A, { type: 'ready', value: true });
 assert.ok(world.sdk.stats.transactions >= 1, 'realtime writes use runTransaction');
 assert.equal(world.server.requests.filter((r) => r.method === 'PUT').length, putBefore, 'no REST PUT while realtime healthy');
 assert.equal(P._internals.decodeState(world.server.getS(ROOM)).version, 1);
 await sleep(12);
 assert.ok(views.some((x) => x.version === 1 && x.chatOnly === false), 'watch delivers committed state');
 const v1Again = P._internals.decodeState(world.server.getS(ROOM)).version;
 assert.equal(v1.version, 1);
 assert.equal(v1Again, 1);

 // 业务规则错误经事务返回，不污染诊断、不改状态
 const errBefore = P.getDiagnostics().lastError;
 await assert.rejects(P.request(ROOM, TOKEN_A, { type: 'bogus' }), /大厅已变更|指令无效/);
 assert.equal(P._internals.decodeState(world.server.getS(ROOM)).version, 1);
 assert.equal(P.getDiagnostics().lastError, errBefore, 'rule error does not pollute lastError');

 // 另一个人（REST）join + 聊天：经 root listener 推送
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 await waitFor(() => views.some((x) => x.version === 2), 500, 'realtime state update');
 await P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '收到', key: 'fedcba9876543210' });
 await waitFor(() => views.some((x) => x.version === 2 && x.chatOnly === true && x.chatSeq === 1), 500, 'realtime chat-only update');
 const chatView = views.find((x) => x.chatOnly === true);
 assert.equal(chatView.chat, 1);
 assert.equal(chatView.version, 2);

 // 旧快照（version 回退）：必须丢弃，不覆盖最新状态
 const curS = world.server.getS(ROOM);
 const cur = P._internals.decodeState(curS);
 const oldEnc = P._internals.encodeState(Object.assign({}, cur, { version: cur.version - 1 }));
 const viewsBeforeStale = views.length;
 world.server.setS(ROOM, oldEnc, { silent: true });
 world.sdk.notifyRoom(ROOM, 's');
 await sleep(25);
 assert.equal(views.length, viewsBeforeStale, 'older version snapshot must not be applied/emitted');
 world.server.setS(ROOM, curS, { silent: true });
 world.sdk.notifyRoom(ROOM, 's');
 await sleep(20);
 assert.equal(views.length, viewsBeforeStale, 're-delivering the already-known version is a no-op');

 // 重复 watch 同房间：只更新回调，不累积监听
 const views2 = [];
 const readyAgain = P.watch(ROOM, TOKEN_A, { onView: (v) => views2.push(v), onError: (e) => errors.push(e.message) });
 assert.equal(await readyAgain, true, 'already-ready watch resolves true');
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 1, 'no duplicate root listener');
 assert.equal(world.sdk.listenerCount('.info/connected'), 1, 'no duplicate info listener');
 const n1 = views.length;
 await P.request(ROOM, TOKEN_B, { type: 'roomChat', text: '第二次', key: 'abababababababab' });
 await waitFor(() => views2.length === 1, 500, 'new onView callback gets chat-only update');
 assert.equal(views2[0].chatOnly, true);
 assert.equal(views2[0].chatSeq, 2);
 assert.equal(views.length, n1, 'old callback replaced (not called)');

 // stop：off 监听、无后续回调
 P.stop();
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 0);
 assert.equal(world.sdk.listenerCount('.info/connected'), 0);
 const viewsAfterStop = views2.length;
 await P.request(ROOM, TOKEN_B, { type: 'ready', value: true });
 await sleep(30);
 assert.equal(views2.length, viewsAfterStop, 'no onView after stop');
 assert.equal(errors.length, 0);
 assert.equal(P.getDiagnostics().state, 'idle');
 assert.equal(P.isWatching(ROOM, TOKEN_A, false), false);
});

test('实时：事务并发不丢更新；重复锁定指令被 F.apply 挡住', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { firebase: world.firebase, firstFrameTimeoutMs: 500 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 // 关闭机缘选择（bless=false）以免开战首轮需要先 pick；configRev 随之为 1
 const blessView = await P.request(ROOM, TOKEN_A, { type: 'bless', value: false });
 assert.equal(blessView.configRev, 1);
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 const P2 = extraP(world, { firebase: world.firebase, firstFrameTimeoutMs: 500 });
 let viewsA = [];
 const readyA = P.watch(ROOM, TOKEN_A, { onView: (v) => viewsA.push(v), onError: () => {} });
 await readyA;
 await P2.watch(ROOM, TOKEN_B, { onView: () => {}, onError: () => {} });
 await sleep(8);
 assert.equal(P.getDiagnostics().state, 'connected');
 assert.equal(P2.getDiagnostics().state, 'connected');
 // 两边同时 ready（SDK 事务；fake tx 在提交前让出事件循环以制造并发）
 world.server.txDelayMs = 10;
 const [a, b] = await Promise.all([
  P.request(ROOM, TOKEN_A, { type: 'ready', value: true, configRev: 1 }),
  P2.request(ROOM, TOKEN_B, { type: 'ready', value: true, configRev: 1 })
 ]);
 world.server.txDelayMs = 0;
 const g = P._internals.decodeState(world.server.getS(ROOM));
 assert.equal(g.units.every((u) => u.ai || u.ready === true), true, 'both simultaneous ready kept');
 assert.equal(g.version, 4, 'create 0 + bless 1 + join 2 + two ready = 4');
 assert.ok(Math.max(a.version, b.version) >= 4);
 assert.ok(a.version !== b.version || a.version === 4, 'concurrent transactions serialized');
 // 开始战斗 → 事务写入；双方应各收到一次（或通过 next 同步）；start 也要带 configRev
 const started = await P.request(ROOM, TOKEN_A, { type: 'start', configRev: 1 });
 assert.equal(started.state, 'fight');
 assert.equal(started.version, 5);
 await waitFor(() => P2.getDiagnostics().state === 'connected', 500, 'P2 realtime');
 await sleep(30);
 const session = started.session;
 const round = started.round;
 const myPos = started.units.find((u) => u.id === 1).pos;
 const order = { type: 'order', session: session, round: round, configRev: 0, order: { a: 'guard', to: myPos } };
 const locked = await P.request(ROOM, TOKEN_A, order);
 assert.equal(locked.version, 6);
 const vBeforeRepeat = P._internals.decodeState(world.server.getS(ROOM)).version;
 await assert.rejects(P.request(ROOM, TOKEN_A, order), /已锁定|回合已更新|指令无效/);
 const vAfterRepeat = P._internals.decodeState(world.server.getS(ROOM)).version;
 assert.equal(vAfterRepeat, vBeforeRepeat, 'repeat is rejected inside transaction; no version bump');
});

test('stop：在途 SDK 事务被 PS_CANCELLED 释放，旧监听/回调不再触发', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { firebase: world.firebase, firstFrameTimeoutMs: 500 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const views = [];
 const errors = [];
 await P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: (e) => errors.push(e.message) });
 await sleep(8);
 const n0 = views.length;
 world.server.txDelayMs = 40;
 const pending = P.request(ROOM, TOKEN_A, { type: 'ready', value: true });
 await sleep(12); // 事务回调已执行，正在等 fake SDK 提交
 P.stop();
 let code = null;
 try { await pending; } catch (e) { code = e && e.code; }
 assert.equal(code, 'PS_CANCELLED', 'stop rejects in-flight request');
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 0, 'SDK listeners detached synchronously');
 await sleep(100);
 world.server.txDelayMs = 0;
 assert.equal(views.length, n0, 'late SDK commit must not call onView');
 assert.equal(errors.length, 0, 'stop must not call onError');
 assert.equal(P.getDiagnostics().state, 'idle');
 assert.equal(P.getDiagnostics().watching, false);
 assert.equal(P.getDiagnostics().lastError, null);
});

test('实时降级 1：首帧超时 → 轮询（不 onError）→ retry() 重新连回实时', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { firebase: world.firebase, firstFrameTimeoutMs: 55, pollIntervalMs: 25, pollErrorDelays: [30, 60], pollErrorMaxMs: 60 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 world.sdk.holdRoot = true;
 const views = [];
 const errors = [];
 let readyArg = null;
 P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: (e) => errors.push(e.message) }).then((ok) => { readyArg = ok; });
 // 首帧超时前还没有 view
 await sleep(15);
 assert.equal(views.length, 0);
 await waitFor(() => views.length === 1, 1500, 'fallback polling first view');
 assert.equal(readyArg, true, 'polling fallback still resolves ready');
 let d = P.getDiagnostics();
 assert.equal(d.state, 'polling');
 assert.equal(d.transport, 'polling');
 assert.equal(d.fallback, true);
 assert.equal(d.fallbackReason, '实时首帧超时');
 assert.ok(/超时/.test(d.lastError || ''), 'lastError notes first-frame timeout');
 assert.equal(d.reconnectAttempts, 0, 'reset after successful fallback sync');
 assert.equal(errors.length, 0, 'fallback must not call onError');
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 1, 'realtime listener kept for recovery');
 // retry：释放 holdRoot 后手动重连 → 重新 attach 并首帧成功
 world.sdk.holdRoot = false;
 const retryOk = await P.retry();
 assert.equal(retryOk, true, 'retry resolves after next sync');
 await sleep(25);
 d = P.getDiagnostics();
 assert.equal(d.transport, 'realtime');
 assert.equal(d.state, 'connected');
 assert.equal(d.fallback, false);
 assert.equal(d.fallbackReason, null);
 assert.equal(d.reconnectAttempts, 0);
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 1, 'still exactly one listener after recovery');
 assert.equal(errors.length, 0);
});

test('实时降级 2：监听 error → 轮询；info 断开宽限后 → 轮询；重连后恢复', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { firebase: world.firebase, firstFrameTimeoutMs: 500, disconnectGraceMs: 45, pollIntervalMs: 25 });
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const views = [];
 const errors = [];
 P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: (e) => errors.push(e.message) });
 await waitFor(() => views.length === 1, 500, 'initial realtime view');
 assert.equal(P.getDiagnostics().state, 'connected');
 // 监听 error → 立即切轮询，不调用 onError
 world.sdk.emitError('frontier_v6/' + ROOM, new Error('PERMISSION_DENIED'));
 await waitFor(() => P.getDiagnostics().transport === 'polling' && P.getDiagnostics().state === 'polling', 1000, 'fallback after listener error');
 assert.equal(P.getDiagnostics().fallback, true);
 assert.equal(P.getDiagnostics().fallbackReason, '实时监听异常');
 assert.ok(P.getDiagnostics().lastError.includes('PERMISSION_DENIED'));
 assert.equal(errors.length, 0);
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 0, 'errored listener detached');
 // 状态更新仍经轮询推送
 await P.request(ROOM, TOKEN_B, { type: 'join', name: '乙' });
 await waitFor(() => views.length === 2, 1000, 'polling updates after error fallback');
 assert.equal(views[1].version, 1);
 // retry 重新挂实时监听
 await P.retry();
 await waitFor(() => P.getDiagnostics().state === 'connected' && P.getDiagnostics().transport === 'realtime', 1000, 'realtime recovered');
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 1);
 assert.equal(errors.length, 0);
 // info 断开 → reconnecting；宽限后降级轮询
 world.sdk.setConnected(false);
 await waitFor(() => P.getDiagnostics().state === 'reconnecting', 500, 'reconnecting state');
 await waitFor(() => P.getDiagnostics().transport === 'polling', 1000, 'fallback after disconnect grace');
 assert.equal(P.getDiagnostics().fallbackReason, '实时连接中断');
 assert.equal(errors.length, 0);
 // 恢复连接 → refresh once 提升回实时
 world.sdk.setConnected(true);
 await waitFor(() => P.getDiagnostics().state === 'connected' && P.getDiagnostics().transport === 'realtime', 1000, 'realtime after reconnect');
 assert.equal(errors.length, 0);
});

test('SDK 加载失败自动降级轮询；retry() 重新加载 SDK 并恢复实时', async () => {
 const world = tk.createWorld();
 globalThis.window = new Hub();
 globalThis.document = new Hub();
 globalThis.document.hidden = false;
 try { delete globalThis.firebase; } catch (e) {}
 Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true, writable: true });
 const P = freshNetwork();
 let loads = 0;
 let allow = false;
 const loadScript = async (url) => {
  loads++;
  if (!allow) throw new Error('script blocked');
  globalThis.firebase = world.firebase;
 };
 P.configure(baseConfig(world, { loadScript, firstFrameTimeoutMs: 500 }));
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const views = [];
 const errors = [];
 P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: (e) => errors.push(e.message) });
 await waitFor(() => views.length === 1, 1500, 'polling fallback after SDK failure');
 let d = P.getDiagnostics();
 assert.equal(loads, 1, 'SDK load attempted once');
 assert.equal(d.transport, 'polling');
 assert.equal(d.fallback, true);
 assert.equal(d.fallbackReason, '实时模块加载失败');
 assert.ok(/实时模块加载失败/.test(d.lastError || ''));
 assert.equal(errors.length, 0);
 // retry：允许加载 → 重新尝试 → 恢复实时
 allow = true;
 await P.retry();
 await waitFor(() => P.getDiagnostics().state === 'connected' && P.getDiagnostics().transport === 'realtime', 1500, 'realtime after sdk retry');
 assert.equal(loads, 2, 'retry re-attempted script loading');
 assert.equal(errors.length, 0);
 assert.equal(world.sdk.listenerCount('frontier_v6/' + ROOM), 1);
});

// ============================================================
// 9. 致命错误：missing / protocol / invalid data recovery
// ============================================================
test('watch: 房间不存在 / 协议不兼容 → onError 后停止；坏数据不崩循环并可恢复', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true, pollIntervalMs: 20, pollErrorDelays: [25, 50], pollErrorMaxMs: 50 });
 // 不存在
 let errs = [];
 const readyMissing = await P.watch('ZZZ999', TOKEN_A, { onView: () => { throw new Error('unexpected view'); }, onError: (e) => errs.push(e.message) });
 assert.equal(readyMissing, false);
 assert.deepEqual(errs, ['房间不存在或已解散']);
 let d = P.getDiagnostics();
 assert.equal(d.state, 'error');
 assert.equal(d.watching, false);
 assert.equal(d.transport, 'none');
 assert.equal(d.roomId, 'ZZZ999');
 await sleep(70);
 assert.equal(world.server.requests.filter((r) => r.url.includes('ZZZ999')).length >= 1, true);

 // 协议不兼容
 await P.request(ROOM, TOKEN_A, { type: 'create', mode: 'free', name: '甲', uid: '' });
 const g = P._internals.decodeState(world.server.getS(ROOM));
 world.server.setS(ROOM, P._internals.encodeState(Object.assign({}, g, { protocol: 86 })), { silent: true });
 errs = [];
 const views = [];
 const readyProto = await P.watch(ROOM, TOKEN_A, { onView: (v) => views.push(v), onError: (e) => errs.push(e.message) });
 assert.equal(readyProto, false);
 assert.deepEqual(errs, ['请用同一版本新建房间']);
 assert.equal(views.length, 0);
 assert.equal(P.getDiagnostics().state, 'error');
 assert.equal(P.getDiagnostics().watching, false);
 assert.equal(P.isWatching(ROOM, TOKEN_A, false), false);

 // 坏数据：不调用 onError、不崩循环；修复后能恢复 → ready
 world.server.setS(ROOM, P._internals.encodeState(g));
 world.server.setS(ROOM, 'PSRAW1:{broken', { silent: true });
 let errs2 = [];
 const views2 = [];
 const readyBad = P.watch(ROOM, TOKEN_A, { onView: (v) => views2.push(v), onError: (e) => errs2.push(e.message) });
 await sleep(70);
 assert.equal(errs2.length, 0, 'bad payload is not terminal');
 assert.ok(['error', 'reconnecting', 'polling'].includes(P.getDiagnostics().state), 'reports error/retry state: ' + P.getDiagnostics().state);
 assert.equal(P.getDiagnostics().watching, true);
 assert.ok(P.getDiagnostics().lastError, 'lastError set for bad payload');
 world.server.setS(ROOM, P._internals.encodeState(g));
 await waitFor(() => views2.length >= 1, 1500, 'recover after bad data repaired');
 assert.equal(await readyBad, true);
 assert.equal(views2[views2.length - 1].version, g.version);
 assert.equal(errs2.length, 0);
});

test('watch: 非法参数走 onError/拒绝；request 校验 room/token；不泄露 token 到错误文本', async () => {
 const world = tk.createWorld();
 const { P } = boot(world, { disableRealtime: true });
 const errs = [];
 const r = await P.watch('bad-id', TOKEN_A, { onView: () => {}, onError: (e) => errs.push(e.message) });
 assert.equal(r, false);
 assert.equal(errs[0], '房号无效');
 assert.equal(P.getDiagnostics().state, 'idle');
 const errs2 = [];
 assert.equal(await P.watch(ROOM, 'not-a-token', { onView: () => {}, onError: (e) => errs2.push(e.message) }), false);
 assert.equal(errs2[0], '房间凭证无效');
 await assert.rejects(P.request('lower', TOKEN_A, { type: 'resume' }), /房号无效/);
 await assert.rejects(P.request(ROOM, 'secret-token-xyz', { type: 'resume' }), /房间凭证无效/);
 // token 不进入错误文本 / 诊断
 const secret = 'deadbeef'.repeat(4);
 await assert.rejects(P.request(ROOM, secret, { type: 'resume' }), (e) => !String(e.message).includes(secret));
 assert.equal(String(P.getDiagnostics().lastError || '').includes(secret), false);
});

// ============================================================
// runner
// ============================================================
(async () => {
 let pass = 0;
 let fail = 0;
 const only = process.env.ONLY || '';
 for (const [name, fn] of tests) {
  if (only && !name.includes(only)) continue;
  try {
   await fn();
   pass++;
   console.log('ok   ' + name);
  } catch (e) {
   fail++;
   console.error('FAIL ' + name);
   console.error(e && e.stack ? e.stack : e);
  } finally {
   cleanupEnv();
  }
 }
 console.log('\n' + pass + ' passed, ' + fail + ' failed, ' + tests.length + ' total');
 if (fail) process.exitCode = 1;
})();
