/* 焦土战线 V8.2.0 · 网络传输模块 PSSync
 *
 * 独立浏览器全局模块（普通 <script>，非 ESM），同时支持 Node require 做单元测试：
 *   window.PSSync = { configure, request, watch, stop, retry, getDiagnostics, onStatus, isWatching }
 *
 * 存储（新根 frontier_v6/<id>，与 frontier_v5 完全隔离）：
 *   s: "PSGZ1:" + base64(gzip(JSON(g 去掉 chat/chatSeq)))       （无 fflate 时写 "PSRAW1:" + JSON）
 *   c: Firebase push key 的 map，每条 { key, seat, name, body, ts }
 *
 * 传输：实时优先（Firebase compat SDK，root.on('value') + 对 s 的 runTransaction），
 *       失败自动降级 REST（根读取轮询 + s.json ETag/if-match CAS + c.json POST）。
 * 本模块只负责传输；玩法结算、视野脱敏一律调用 configure 传入的 F.apply / F.view / F.watch。
 */
(function (global) {
 'use strict';

 const APP_VERSION = '8.2.0';
 const ROOM_RE = /^[A-Z0-9]{6}$/;
 const TOKEN_RE = /^[a-f0-9]{16,64}$/;
 const CHAT_KEY_RE = /^[a-f0-9]{16}$/;
 const PREFIX_GZ = 'PSGZ1:';
 const PREFIX_RAW = 'PSRAW1:';
 const MODES = ['free', 'team', 'coop'];
 const UNSAFE_STRING_RE = /[<>&"'`]/;

 const DEFAULTS = {
  databaseURL: '',
  sdkBase: './vendor/firebase/',
  fflateURL: './vendor/fflate.min.js',
  root: 'frontier_v6',
  protocolFor: null,
  create: null,
  apply: null,
  view: null,
  watch: null,

  // 可调参数（测试可覆盖；生产用默认）
  sdkTimeoutMs: 5000,
  firstFrameTimeoutMs: 6000,
  disconnectGraceMs: 6000,
  pollIntervalMs: 1350,
  pollErrorDelays: [2700, 5400],
  pollErrorMaxMs: 5400,
  pollTimeoutMs: 8000,
  writeTimeoutMs: 8000,
  transactionTimeoutMs: 12000,
  restRetries: 5,
  fflateTimeoutMs: 3500,
  retryWaitMs: 10000,
  maxEncodedChars: 3 * 1024 * 1024,
  maxJsonBytes: 8 * 1024 * 1024,
  chatMax: 40,
  maxChatBody: 2048,
  disableRealtime: false,

  // 注入钩子（生产不传）
  firebase: undefined,
  fflate: undefined,
  fetch: undefined,
  loadScript: undefined
 };

 let cfg = Object.assign({}, DEFAULTS);
 let sdk = null;
 let sdkState = 'idle'; // idle | loading | ready | failed
 let sdkPromise = null;
 let sdkError = null;
 let dbCache = { fb: null, url: '', db: null };
 let fflateState = 'idle';
 let fflateObj = null;
 let fflatePromise = null;
 let fflateError = null;
 const loadedScripts = new Map();

 // ============================ 诊断状态 ============================
 const D = {
  transport: 'none',
  fallback: false,
  fallbackReason: null,
  state: 'idle',
  online: true,
  roomId: null,
  requestRoomId: null,
  watching: false,
  spectate: false,
  lastRequestMs: null,
  lastSyncAt: null,
  lastViewAt: null,
  lastError: null,
  lastErrorAt: null,
  reconnectAttempts: 0,
  consecutiveFailures: 0,
  infoConnected: null
 };

 const statusListeners = [];
 let lastStatusSig = '';

 function nowMs() { return Date.now(); }
 function perfNow() {
  try { if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now(); } catch (e) {}
  return Date.now();
 }
 function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
 function isOnlineEnv() {
  try { return typeof navigator === 'undefined' || navigator.onLine !== false; } catch (e) { return true; }
 }
 function isDocHidden() {
  try { return typeof document !== 'undefined' && !!document.hidden; } catch (e) { return false; }
 }
 function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, Math.max(0, ms | 0)); });
 }
 function errMessage(e, fallback) {
  try {
   if (e && typeof e === 'object' && e.message) return String(e.message).slice(0, 300);
   if (typeof e === 'string' && e) return e.slice(0, 300);
  } catch (x) {}
  return fallback || '未知错误';
 }
 function mkErr(message, code) {
  const e = new Error(message);
  if (code) e.code = code;
  return e;
 }
 function cancelErr() {
  const e = mkErr('已取消', 'PS_CANCELLED');
  e.cancelled = true;
  return e;
 }
 function missingErr() { return mkErr('房间不存在或已解散', 'PS_MISSING'); }
 function protocolErr() { return mkErr('请用同一版本新建房间', 'PS_PROTOCOL'); }
 function dataErr(message) { return mkErr(message || '房间数据异常', 'PS_DATA'); }
 function isCancelledErr(e) { return !!(e && (e.code === 'PS_CANCELLED' || e.code === 'PS_ABORTED' || e.cancelled)); }

 function noteError(e) {
  D.lastError = errMessage(e, '未知错误');
  D.lastErrorAt = nowMs();
  D.updatedAt = nowMs();
 }
 function noteMessage(msg) {
  D.lastError = String(msg || '未知错误').slice(0, 300);
  D.lastErrorAt = nowMs();
  D.updatedAt = nowMs();
 }
 // 只有传输/同步类错误才写入“最近错误”；F.apply 的规则提示不污染诊断。
 function isDiagError(e) {
  if (!e || !e.code) return false;
  return e.code.indexOf('PS_') === 0 && e.code !== 'PS_CANCELLED' && e.code !== 'PS_ABORTED';
 }

 // 模块运行代：stop() 自增；所有异步续体都要对比它。
 let moduleEpoch = 0;
 const pendingOps = new Set();
 let recentCtx = null;
 let activeSession = null;
 let sessionSeq = 0;

 // ============================ 状态回调 ============================
 function isSdkLoaded() {
  if (sdkState === 'ready') return true;
  if (cfg.firebase && typeof cfg.firebase === 'object') return true;
  const fb = getGlobalFirebase();
  return !!(fb && typeof fb.database === 'function');
 }

 function getDiagnostics() {
  const sdkLoaded = isSdkLoaded();
  return {
   version: APP_VERSION,
   configured: !!(cfg.databaseURL && typeof cfg.apply === 'function' && typeof cfg.view === 'function'),
   transport: D.transport,
   fallback: !!D.fallback,
   fallbackReason: D.fallbackReason || null,
   state: D.state,
   online: D.online !== false,
   watching: !!D.watching,
   spectate: !!D.spectate,
   roomId: D.roomId || null,
   requestRoomId: D.requestRoomId || null,
   lastRequestMs: D.lastRequestMs,
   lastSyncAt: D.lastSyncAt,
   lastViewAt: D.lastViewAt,
   lastError: D.lastError,
   lastErrorAt: D.lastErrorAt,
   reconnectAttempts: D.reconnectAttempts || 0,
   consecutiveFailures: D.consecutiveFailures || 0,
   infoConnected: D.infoConnected === null ? null : !!D.infoConnected,
   sdkLoaded: sdkLoaded,
   pollIntervalMs: cfg.pollIntervalMs,
   updatedAt: Date.now()
  };
 }

 function emitStatus() {
  const d = getDiagnostics();
  const sig = JSON.stringify([
   d.configured, d.transport, d.fallback, d.fallbackReason, d.state, d.online, d.watching, d.spectate,
   d.roomId, d.requestRoomId, d.lastRequestMs, d.lastSyncAt, d.lastViewAt, d.lastError, d.lastErrorAt,
   d.reconnectAttempts, d.consecutiveFailures, d.infoConnected, d.sdkLoaded
  ]);
  if (sig === lastStatusSig) return;
  lastStatusSig = sig;
  const list = statusListeners.slice();
  for (let i = 0; i < list.length; i++) {
   try { list[i](getDiagnostics()); } catch (e) { /* 诊断 UI 回调异常不能影响同步循环 */ }
  }
 }

 function onStatus(fn) {
  if (typeof fn !== 'function') throw new TypeError('PSSync.onStatus 需要函数');
  statusListeners.push(fn);
  let removed = false;
  return function offStatus() {
   if (removed) return;
   removed = true;
   const i = statusListeners.indexOf(fn);
   if (i >= 0) statusListeners.splice(i, 1);
  };
 }

 function resetDiagIdle() {
  D.transport = 'none';
  D.fallback = false;
  D.fallbackReason = null;
  D.state = 'idle';
  D.roomId = null;
  D.requestRoomId = null;
  D.watching = false;
  D.spectate = false;
  D.lastRequestMs = null;
  D.lastSyncAt = null;
  D.lastViewAt = null;
  D.lastError = null;
  D.lastErrorAt = null;
  D.reconnectAttempts = 0;
  D.consecutiveFailures = 0;
  D.infoConnected = null;
 }

 // ============================ 编码 / 解码 ============================
 function validFflate(f) {
  return !!f && typeof f.gzipSync === 'function' && typeof f.gunzipSync === 'function' &&
   typeof f.strToU8 === 'function' && typeof f.strFromU8 === 'function';
 }

 function getFflateSync() {
  if (fflateObj) return fflateObj;
  if (cfg.fflate === false) return null;
  if (cfg.fflate && validFflate(cfg.fflate)) { fflateObj = cfg.fflate; return fflateObj; }
  try { if (global.fflate && validFflate(global.fflate)) { fflateObj = global.fflate; return fflateObj; } } catch (e) {}
  // Node：直接 require 仓库里的 vendor fflate（浏览器没有 require，不会走到这里）
  if (typeof require === 'function' && typeof module !== 'undefined' && module.exports) {
   try {
    const f = require('./vendor/fflate.min.js');
    if (validFflate(f)) { fflateObj = f; return fflateObj; }
   } catch (e) {}
  }
  return null;
 }

 function resetFflateState() {
  fflateState = 'idle';
  fflateObj = null;
  fflatePromise = null;
  fflateError = null;
 }

 function ensureFflate() {
  try { if (getFflateSync()) return Promise.resolve(fflateObj); } catch (e) {}
  if (cfg.fflate === false) return Promise.resolve(null);
  if (fflatePromise) return fflatePromise;
  if (fflateState === 'loading') return Promise.resolve(null);
  fflateState = 'loading';
  const p = (async function () {
   try {
    if (typeof cfg.loadScript === 'function') {
     await withTimeout(Promise.resolve().then(function () { return cfg.loadScript(cfg.fflateURL, cfg.fflateTimeoutMs); }), cfg.fflateTimeoutMs, 'fflate 加载超时（timeout）');
    } else if (typeof document !== 'undefined' && document.createElement) {
     await loadScriptTag(cfg.fflateURL, cfg.fflateTimeoutMs);
    } else {
     throw mkErr('没有可用的脚本加载环境');
    }
    const f = getFflateSync();
    if (!f) throw mkErr('fflate 加载失败');
    fflateObj = f;
    fflateState = 'ready';
    return f;
   } catch (e) {
    fflateState = 'failed';
    fflateError = e;
    return null;
   }
  })();
  fflatePromise = p.then(function (v) { fflatePromise = null; return v; }, function () { fflatePromise = null; return null; });
  return fflatePromise;
 }

 function utf8ByteLength(str) {
  try { if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str).length; } catch (e) {}
  try { if (typeof Buffer !== 'undefined' && Buffer.byteLength) return Buffer.byteLength(str, 'utf8'); } catch (e) {}
  return str.length * 3;
 }

 function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
   try { return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64'); } catch (e) {}
  }
  if (typeof btoa === 'function') {
   let s = '';
   const chunk = 0x8000;
   for (let i = 0; i < u8.length; i += chunk) {
    s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + chunk, u8.length)));
   }
   return btoa(s);
  }
  throw mkErr('当前环境不支持 Base64', 'PS_CODEC');
 }

 function base64ToBytes(str) {
  if (typeof str !== 'string' || !str || str.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(str)) throw dataErr();
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
   const buf = Buffer.from(str, 'base64');
   return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob === 'function') {
   let bin;
   try { bin = atob(str); } catch (e) { throw dataErr(); }
   const out = new Uint8Array(bin.length);
   for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
   return out;
  }
  throw dataErr();
 }

 function validateStateShape(g) {
  if (!isObj(g)) throw dataErr();
  if (MODES.indexOf(g.mode) < 0) throw dataErr();
  if (typeof g.state !== 'string' || !g.state) throw dataErr();
  if (!Array.isArray(g.units) || g.units.length > 32 || !g.units.every(function (u) { return isObj(u) && Number.isFinite(u.id); })) throw dataErr();
  if (!Number.isFinite(g.version) || g.version < 0 || Math.floor(g.version) !== g.version) throw dataErr();
  if (!Number.isFinite(g.protocol)) throw dataErr();
 }

 function stripTransient(g) {
  const out = {};
  const keys = Object.keys(g);
  for (let i = 0; i < keys.length; i++) {
   const k = keys[i];
   if (k === 'chat' || k === 'chatSeq') continue;
   out[k] = g[k];
  }
  return out;
 }

 // 同步编码：优先 gzip；fflate 不可用/压缩失败时才写 PSRAW1。超限一律拒绝。
 function encodeState(g) {
  if (!isObj(g)) throw dataErr();
  let json;
  try { json = JSON.stringify(stripTransient(g)); } catch (e) { throw dataErr('房间数据无法编码'); }
  if (typeof json !== 'string') throw dataErr();
  let encoded = null;
  const ff = getFflateSync();
  if (ff) {
   try {
    const z = ff.gzipSync(ff.strToU8(json));
    if (z && z.length) encoded = PREFIX_GZ + bytesToBase64(z);
   } catch (e) { encoded = null; }
  }
  if (!encoded) {
   if (utf8ByteLength(json) + PREFIX_RAW.length > cfg.maxEncodedChars) throw mkErr('房间数据过大，无法同步', 'PS_TOO_LARGE');
   encoded = PREFIX_RAW + json;
  }
  if (encoded.length > cfg.maxEncodedChars) throw mkErr('房间数据过大，无法同步', 'PS_TOO_LARGE');
  return encoded;
 }

 function decodeState(encoded) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > cfg.maxEncodedChars) throw dataErr('房间数据异常或过大');
  let json = null;
  if (encoded.indexOf(PREFIX_GZ) === 0) {
   const bytes = base64ToBytes(encoded.slice(PREFIX_GZ.length));
   if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw dataErr();
   // gzip 最后 4 字节是原始大小（ISIZE）；先检查防止解压炸弹
   const isize = (bytes[bytes.length - 4] | (bytes[bytes.length - 3] << 8) | (bytes[bytes.length - 2] << 16) | (bytes[bytes.length - 1] << 24)) >>> 0;
   if (isize > cfg.maxJsonBytes) throw dataErr('房间数据过大');
   const ff = getFflateSync();
   if (!ff) throw dataErr('房间数据需要解压组件');
   let out;
   try { out = ff.gunzipSync(bytes); } catch (e) { throw dataErr(); }
   if (!out || out.length > cfg.maxJsonBytes) throw dataErr('房间数据过大');
   try { json = ff.strFromU8(out); } catch (e) { throw dataErr(); }
  } else if (encoded.indexOf(PREFIX_RAW) === 0) {
   json = encoded.slice(PREFIX_RAW.length);
   if (utf8ByteLength(json) > cfg.maxJsonBytes) throw dataErr('房间数据过大');
  } else {
   throw dataErr();
  }
  if (typeof json !== 'string' || !json.length || json.length > cfg.maxJsonBytes) throw dataErr();
  let g;
  try {
   g = JSON.parse(json, function (k, v) {
    // 与旧云端交换一致的防注入底线：状态里的字符串不得带 HTML 敏感字符（聊天在 c 中单独编码）。
    if (typeof v === 'string' && UNSAFE_STRING_RE.test(v)) throw dataErr();
    return v;
   });
  } catch (e) { throw dataErr(); }
  if (!isObj(g)) throw dataErr();
  delete g.chat;
  delete g.chatSeq;
  validateStateShape(g);
  return g;
 }

 function expectedProtocol(g) {
  let p;
  if (typeof cfg.protocolFor === 'function') {
   try { p = cfg.protocolFor(g); } catch (e) { throw dataErr(); }
  } else {
    p = g.mode === 'coop' ? 91 : 90;
  }
  p = Number(p);
  if (!Number.isFinite(p)) throw dataErr();
  return p;
 }

 function checkProtocol(g) {
  if (g.protocol !== expectedProtocol(g)) throw protocolErr();
  return true;
 }

 // ============================ 聊天 ============================
 function sanitizeName(name) {
  let s = typeof name === 'string' ? name : '';
  s = s.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 32);
  return s || '旅者';
 }

 function encodeChatBody(text) {
  return encodeURIComponent(text).replace(/'/g, '%27');
 }

 function sanitizeChatEntries(chatMap) {
  const out = [];
  if (!chatMap || typeof chatMap !== 'object' || Array.isArray(chatMap)) return out;
  const seen = Object.create(null);
  const keys = Object.keys(chatMap).sort();
  for (let i = 0; i < keys.length; i++) {
   const pushKey = keys[i];
   if (!pushKey || pushKey.length > 200 || /[.#$\[\]\/]/.test(pushKey)) continue;
   const raw = chatMap[pushKey];
   if (!isObj(raw)) continue;
   if (typeof raw.key !== 'string' || !CHAT_KEY_RE.test(raw.key)) continue;
   if (!Number.isInteger(raw.seat) || raw.seat < 1 || raw.seat > 6) continue;
   if (typeof raw.body !== 'string' || !raw.body || raw.body.length > cfg.maxChatBody) continue;
   let decoded;
   try { decoded = decodeURIComponent(raw.body); } catch (e) { continue; }
   if (!decoded || decoded.length > 80) continue;
   if (typeof raw.name !== 'string') continue;
   const sig = raw.key + '|' + raw.seat;
   if (seen[sig]) continue; // 同一 key+seat 只保留最早 push key 的一条
   seen[sig] = 1;
   let ts = Number(raw.ts);
   if (!Number.isFinite(ts)) ts = 0;
   out.push({ pushKey: pushKey, key: raw.key, seat: raw.seat, name: sanitizeName(raw.name), body: raw.body, ts: ts });
  }
  return out;
 }

 // 虚拟聊天序号：只增不减。message.seq 从 1 起；trim 时保留 high。
 function VirtualChat(max) {
  this.max = max || 40;
  this.seqByKey = new Map();
  this.high = 0;
  this.items = [];
  this.chatMap = Object.create(null);
  this.signature = '';
 }

 VirtualChat.prototype.update = function (chatMap) {
  const entries = sanitizeChatEntries(chatMap);
  const trimmed = entries.slice(-this.max);
  for (let i = 0; i < trimmed.length; i++) {
   const e = trimmed[i];
   let seq = this.seqByKey.get(e.pushKey);
   if (seq == null) {
    seq = ++this.high;
    this.seqByKey.set(e.pushKey, seq);
   }
   e.seq = seq;
  }
  if (this.seqByKey.size > this.max * 8) {
   const keep = new Set();
   for (let i = 0; i < trimmed.length; i++) keep.add(trimmed[i].pushKey);
   const self = this;
   Array.from(this.seqByKey.keys()).forEach(function (k) { if (!keep.has(k)) self.seqByKey.delete(k); });
  }
  const sig = trimmed.map(function (e) { return [e.pushKey, e.seq, e.key, e.seat, e.name, e.body].join('|'); }).join('\n');
  const changed = sig !== this.signature;
  this.signature = sig;
  this.items = trimmed;
  const map = Object.create(null);
  for (let i = 0; i < trimmed.length; i++) {
   const e = trimmed[i];
   map[e.pushKey] = { key: e.key, seat: e.seat, name: e.name, body: e.body, ts: e.ts };
  }
  this.chatMap = map;
  return { items: trimmed, seq: this.high, changed: changed, map: map };
 };

 function makeContext(id, token, spectate) {
  return {
   id: id,
   token: token || '',
   spectate: !!spectate,
   chat: new VirtualChat(cfg.chatMax),
   lastVersion: null,
   lastActive: 0,
   lastG: null,
   lastView: null,
   chatMap: null,
   chatLock: Promise.resolve(),
   session: null
  };
 }

 function contextMatches(ctx, id, token, spectate) {
  if (!ctx) return false;
  if (ctx.id !== id) return false;
  if (!!ctx.spectate !== !!spectate) return false;
  if (ctx.spectate) return true;
  return ctx.token === token;
 }

 function chatDedupeHas(chatMap, key, seat) {
  if (!chatMap || typeof chatMap !== 'object' || Array.isArray(chatMap)) return false;
  const keys = Object.keys(chatMap);
  for (let i = 0; i < keys.length; i++) {
   const v = chatMap[keys[i]];
   if (isObj(v) && v.key === key && v.seat === seat) return true;
  }
  return false;
 }

 // ============================ 视图合成 / 单调防护 ============================
 function composeFromRoot(ctx, rootVal, token, spectate) {
  if (rootVal == null) return { kind: 'missing' };
  if (!isObj(rootVal)) return { kind: 'data', message: '房间数据异常' };
  if (rootVal.s == null) return { kind: 'missing' };
  if (typeof rootVal.s !== 'string') return { kind: 'data', message: '房间数据异常' };
  let g;
  try { g = decodeState(rootVal.s); } catch (e) { return { kind: 'data', message: errMessage(e, '房间数据异常') }; }
  return composeDecoded(ctx, g, rootVal.c, token, spectate);
 }

 function composeDecoded(ctx, g, chatMap, token, spectate) {
  let exp;
  try { exp = expectedProtocol(g); } catch (e) { return { kind: 'data', message: '房间数据异常' }; }
  if (g.protocol !== exp) return { kind: 'protocol', message: '请用同一版本新建房间' };

  const prevLast = ctx.lastVersion;
  if (prevLast != null && g.version < prevLast) return { kind: 'stale', version: g.version };
  const stateChanged = prevLast == null || g.version > prevLast;
  const chatRes = ctx.chat.update(chatMap);

  if (!stateChanged && !chatRes.changed) {
   ctx.chatMap = chatRes.map;
   return { kind: 'unchanged', stateChanged: false, chatChanged: false, version: g.version };
  }

  // 按既有约定把聊天合入 g.chat / g.chatSeq 再走 F.view / F.watch（脱敏完全由引擎负责）。
  g.chat = chatRes.items;
  g.chatSeq = chatRes.seq;
  let view;
  try {
   view = spectate ? cfg.watch(g) : cfg.view(g, token);
  } catch (e) {
   const msg = errMessage(e, '视图生成失败');
   if (/不存在|已离开|离开房间|不在本房间/.test(msg)) return { kind: 'player', message: msg };
   return { kind: 'view', message: msg };
  }
  if (!isObj(view)) return { kind: 'view', message: '房间数据异常' };
  const chatOnly = prevLast != null && g.version === prevLast;
  view.chat = chatRes.items;
  view.chatSeq = chatRes.seq;
  view.chatOnly = chatOnly;

  ctx.lastVersion = g.version;
  if (Number.isFinite(g.active)) ctx.lastActive = g.active;
  ctx.lastG = g;
  ctx.lastView = view;
  ctx.chatMap = chatRes.map;
  return {
   kind: 'ok',
   view: view,
   chatOnly: chatOnly,
   stateChanged: stateChanged,
   chatChanged: chatRes.changed,
   version: g.version
  };
 }

 function cloneView(view, chatOnly) {
  const out = Object.assign({}, view || {});
  if (chatOnly !== undefined) out.chatOnly = !!chatOnly;
  return out;
 }

 // ============================ 动态脚本 / SDK ============================
 function withTimeout(promise, ms, message) {
  return new Promise(function (resolve, reject) {
   let done = false;
   const timer = setTimeout(function () {
    if (done) return;
    done = true;
    reject(mkErr(message || '操作超时（timeout），请重试', 'PS_TIMEOUT'));
   }, Math.max(1, ms | 0));
   Promise.resolve(promise).then(function (v) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    resolve(v);
   }, function (e) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    reject(e);
   });
  });
 }

 function loadScriptTag(url, ms) {
  return new Promise(function (resolve, reject) {
   if (typeof document === 'undefined' || !document.createElement) { reject(mkErr('无法加载脚本：document 不可用', 'PS_SCRIPT')); return; }
   let done = false;
   const tag = document.createElement('script');
   tag.async = true;
   tag.src = url;
   const timer = setTimeout(function () {
    if (done) return;
    done = true;
    try { tag.remove(); } catch (e) {}
    reject(mkErr('脚本加载超时（timeout）', 'PS_SCRIPT_TIMEOUT'));
   }, Math.max(1, ms | 0));
   tag.onload = function () {
    if (done) return;
    done = true;
    clearTimeout(timer);
    resolve();
   };
   tag.onerror = function () {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try { tag.remove(); } catch (e) {}
    reject(mkErr('脚本加载失败', 'PS_SCRIPT_ERROR'));
   };
   try { (document.head || document.documentElement).appendChild(tag); }
   catch (e) { done = true; clearTimeout(timer); reject(e); }
  });
 }

 function loadExternalScript(url, ms) {
  if (typeof cfg.loadScript === 'function') {
   return withTimeout(Promise.resolve().then(function () { return cfg.loadScript(url, ms); }), ms, '脚本加载超时（timeout）');
  }
  if (loadedScripts.has(url)) return loadedScripts.get(url);
  const p = loadScriptTag(url, ms).catch(function (e) { loadedScripts.delete(url); throw e; });
  loadedScripts.set(url, p);
  return p;
 }

 function joinUrl(base, file) {
  if (!base) base = './';
  return base.charAt(base.length - 1) === '/' ? base + file : base + '/' + file;
 }

 function getGlobalFirebase() {
  try { if (global.firebase && typeof global.firebase === 'object') return global.firebase; } catch (e) {}
  return null;
 }

 function validSdk(fb) {
  return !!fb && typeof fb === 'object' && (typeof fb.initializeApp === 'function' || typeof fb.database === 'function');
 }

 function resetSdkState() {
  sdk = null;
  sdkState = 'idle';
  sdkPromise = null;
  sdkError = null;
  dbCache = { fb: null, url: '', db: null };
 }

 function ensureSdk(allowRetry) {
  if (cfg.firebase === false) return Promise.reject(mkErr('已禁用实时同步', 'PS_SDK_DISABLED'));
  if (cfg.firebase && validSdk(cfg.firebase)) {
   sdk = cfg.firebase;
   sdkState = 'ready';
   return Promise.resolve(sdk);
  }
  if (sdkState === 'ready' && sdk) return Promise.resolve(sdk);
  if (sdkState === 'loading' && sdkPromise) return sdkPromise;
  if (sdkState === 'failed' && !allowRetry && sdkError) return Promise.reject(sdkError);
  sdkState = 'loading';
  sdkError = null;
  const p = (async function () {
   let fb = getGlobalFirebase();
   if (!fb || typeof fb.initializeApp !== 'function') {
    await loadExternalScript(joinUrl(cfg.sdkBase, 'firebase-app-compat.js'), cfg.sdkTimeoutMs);
    fb = getGlobalFirebase();
   }
   if (!fb || typeof fb.initializeApp !== 'function') throw mkErr('Firebase SDK 加载失败', 'PS_SDK_LOAD');
   if (typeof fb.database !== 'function') {
    await loadExternalScript(joinUrl(cfg.sdkBase, 'firebase-database-compat.js'), cfg.sdkTimeoutMs);
    fb = getGlobalFirebase();
   }
   if (!fb || typeof fb.database !== 'function') throw mkErr('Firebase SDK 加载失败', 'PS_SDK_LOAD');
   sdk = fb;
   sdkState = 'ready';
   return fb;
  })().catch(function (e) {
   sdkState = 'failed';
   sdkError = e;
   sdkPromise = null;
   throw e;
  });
  sdkPromise = p.then(function (v) { sdkPromise = null; return v; }, function (e) { sdkPromise = null; throw e; });
  return sdkPromise;
 }

 function trimSlash(s) { return String(s || '').replace(/\/+$/, ''); }

 // 兼容经典模式：若默认 app 不存在，用仅含 databaseURL 的配置初始化默认 app，
 // 这样 script.js 的 bootOriginal（apps.length===0 才 initializeApp）仍能 firebase.database() 工作。
 function getDbFor(fb) {
  const url = trimSlash(cfg.databaseURL);
  if (dbCache.fb === fb && dbCache.url === url && dbCache.db) return dbCache.db;
  let app = null;
  try { if (typeof fb.app === 'function') app = fb.app(); } catch (e) { app = null; }
  if (!app && typeof fb.initializeApp === 'function') {
   try { app = fb.initializeApp({ databaseURL: url }); } catch (e) {
    try { app = fb.app(); } catch (e2) { app = null; }
   }
  }
  if (app) {
   let appUrl = '';
   try { appUrl = trimSlash(app.options && app.options.databaseURL); } catch (e) {}
   if (appUrl && appUrl !== url && typeof fb.app === 'function') {
    let named = null;
    try { named = fb.app('ps-sync'); } catch (e) {}
    if (!named && typeof fb.initializeApp === 'function') {
     try { named = fb.initializeApp({ databaseURL: url }, 'ps-sync'); } catch (e) {}
    }
    if (named) app = named;
   }
  }
  let db = null;
  try { db = app && typeof app.database === 'function' ? app.database() : (typeof fb.database === 'function' ? fb.database(app || undefined) : null); } catch (e) { db = null; }
  if (!db && typeof fb.database === 'function') { try { db = fb.database(); } catch (e) {} }
  if (!db) throw mkErr('Firebase 数据库初始化失败', 'PS_SDK_INIT');
  dbCache = { fb: fb, url: url, db: db };
  return db;
 }

 // ============================ fetch / REST ============================
 function makeAbortController() {
  if (typeof AbortController !== 'undefined') {
   try { return new AbortController(); } catch (e) {}
  }
  const listeners = [];
  const signal = {
   aborted: false,
   addEventListener: function (type, fn) { if (type === 'abort') listeners.push(fn); },
   removeEventListener: function (type, fn) { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }
  };
  return {
   signal: signal,
   abort: function () {
    if (signal.aborted) return;
    signal.aborted = true;
    const ls = listeners.splice(0);
    for (let i = 0; i < ls.length; i++) { try { ls[i](); } catch (e) {} }
   }
  };
 }

 function getFetchFn() {
  if (typeof cfg.fetch === 'function') return cfg.fetch;
  if (typeof cfg.fetchImpl === 'function') return cfg.fetchImpl;
  if (typeof fetch === 'function') return fetch.bind(global);
  return null;
 }

 // 超时 + 可被外部 AbortController 取消；即使注入的 fetch 忽略 signal 也能及时释放等待方。
 function fetchWithTimeout(url, init, ms, controller) {
  const f = getFetchFn();
  if (!f) return Promise.reject(mkErr('当前环境不支持网络请求（fetch 不可用）', 'PS_NO_FETCH'));
  const ctrl = controller || makeAbortController();
  return new Promise(function (resolve, reject) {
   let done = false;
   let timer = null;
   const finish = function (ok, val) {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    try { ctrl.signal.removeEventListener('abort', onAbort); } catch (e) {}
    if (ok) resolve(val); else reject(val);
   };
   const onAbort = function () { finish(false, mkErr('请求已取消（aborted）', 'PS_ABORTED')); };
   try { ctrl.signal.addEventListener('abort', onAbort, { once: true }); } catch (e) {}
   timer = setTimeout(function () {
    if (done) return;
    finish(false, mkErr('请求超时（timeout），请重试', 'PS_TIMEOUT'));
    try { ctrl.abort(); } catch (e) {}
   }, Math.max(1, ms | 0));
   Promise.resolve().then(function () {
    return f(url, Object.assign({}, init || {}, { signal: ctrl.signal }));
   }).then(function (res) {
    finish(true, res);
   }, function (err) {
    if (done) return;
    if (ctrl.signal && ctrl.signal.aborted) { finish(false, mkErr('请求已取消（aborted）', 'PS_ABORTED')); return; }
    finish(false, mkErr(errMessage(err, 'fetch failed'), 'PS_NETWORK'));
   });
  });
 }

 function registerCtrl(op) {
  const ctrl = makeAbortController();
  if (op && Array.isArray(op.controllers)) op.controllers.push(ctrl);
  return ctrl;
 }

 function baseUrl(id) {
  return trimSlash(cfg.databaseURL) + '/' + cfg.root + '/' + id;
 }

 function resOk(res) {
  if (!res) return false;
  if (typeof res.ok === 'boolean') return res.ok;
  const st = Number(res.status || 0);
  return st >= 200 && st < 300;
 }
 function resStatus(res) { return res ? Number(res.status || 0) : 0; }

 async function readJson(res) {
  return await res.json();
 }

 function headerETag(res) {
  try {
   if (!res || !res.headers) return null;
   const h = res.headers;
   if (typeof h.get === 'function') return h.get('etag') || h.get('ETag') || null;
   return h.etag || h.ETag || null;
  } catch (e) { return null; }
 }

 function fatalHttp(status) {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
 }

 // ============================ 写入（SDK 事务 / REST CAS） ============================
 function resolveCreateFn() {
  if (typeof cfg.create === 'function') return cfg.create;
  // 只在调用时解析（不可以在脚本加载阶段访问全局 Frontier：network.js 可能先于 script.js 加载）
  try {
   if (typeof Frontier !== 'undefined' && Frontier && typeof Frontier.create === 'function') return Frontier.create.bind(Frontier);
  } catch (e) {}
  try {
   if (global.Frontier && typeof global.Frontier.create === 'function') return global.Frontier.create.bind(global.Frontier);
  } catch (e) {}
  if (typeof require === 'function' && typeof module !== 'undefined' && module.exports) {
   try {
    const F = require('./script.js');
    if (F && typeof F.create === 'function') return F.create.bind(F);
   } catch (e) {}
  }
  return null;
 }

 function buildNewRoom(c, token) {
  const createFn = resolveCreateFn();
  if (!createFn) throw mkErr('PSSync 尚未配置 create 回调，无法创建房间', 'PS_CONFIG');
  let g;
  try { g = createFn(c.mode, c.name, token, c.uid); }
  catch (e) { throw mkErr(errMessage(e, '创建房间失败'), 'PS_CREATE'); }
  if (!isObj(g)) throw dataErr('创建房间失败');
  g.bless = true;
  g.protocol = expectedProtocol(g);
  g.active = Date.now();
  delete g.chat;
  delete g.chatSeq;
  return g;
 }

 function ensureBaseConfig(needApply) {
  if (!cfg.databaseURL) throw mkErr('PSSync 尚未配置（缺少 databaseURL）', 'PS_CONFIG');
  if (typeof cfg.view !== 'function' || typeof cfg.watch !== 'function') throw mkErr('PSSync 尚未配置 view/watch 回调', 'PS_CONFIG');
  if (needApply && typeof cfg.apply !== 'function') throw mkErr('PSSync 尚未配置 apply 回调', 'PS_CONFIG');
 }

 // 合并 configure（可多次调用）。只有影响核心参数/传输配置时才重置会话或 SDK 状态。
 function configure(options) {
  if (!options || typeof options !== 'object') return api;
  const next = Object.assign({}, cfg);
  let coreChanged = false;
  const coreKeys = ['databaseURL', 'root', 'protocolFor', 'apply', 'view', 'watch', 'create'];
  for (let i = 0; i < coreKeys.length; i++) {
   const k = coreKeys[i];
   if (Object.prototype.hasOwnProperty.call(options, k) && options[k] !== undefined && options[k] !== cfg[k]) coreChanged = true;
  }
  const sdkChanged = (Object.prototype.hasOwnProperty.call(options, 'databaseURL') && options.databaseURL !== undefined && trimSlash(options.databaseURL) !== trimSlash(cfg.databaseURL)) ||
   (Object.prototype.hasOwnProperty.call(options, 'firebase') && options.firebase !== cfg.firebase) ||
   (Object.prototype.hasOwnProperty.call(options, 'sdkBase') && options.sdkBase !== cfg.sdkBase);
  const ffChanged = (Object.prototype.hasOwnProperty.call(options, 'fflate') && options.fflate !== cfg.fflate) ||
   (Object.prototype.hasOwnProperty.call(options, 'fflateURL') && options.fflateURL !== cfg.fflateURL);
  const keys = Object.keys(options);
  for (let i = 0; i < keys.length; i++) {
   if (options[keys[i]] !== undefined) next[keys[i]] = options[keys[i]];
  }
  next.databaseURL = trimSlash(next.databaseURL);
  next.sdkBase = typeof next.sdkBase === 'string' && next.sdkBase ? next.sdkBase.trim() : './vendor/firebase/';
  if (next.sdkBase.charAt(next.sdkBase.length - 1) !== '/') next.sdkBase += '/';
  next.fflateURL = typeof next.fflateURL === 'string' && next.fflateURL ? next.fflateURL.trim() : './vendor/fflate.min.js';
  next.root = String(next.root || 'frontier_v6').trim().replace(/^\/+|\/+$/g, '') || 'frontier_v6';
  if (!Array.isArray(next.pollErrorDelays) || !next.pollErrorDelays.length) next.pollErrorDelays = [2700, 5400];
  if (coreChanged && (activeSession || pendingOps.size)) {
   stopInternal();
  }
  if (sdkChanged) resetSdkState();
  if (ffChanged) resetFflateState();
  cfg = next;
  emitStatus();
  return api;
 }

 // ============================ 运行时工具 ============================
 function isCurrent(session) {
  return !!session && session.active === true && activeSession === session;
 }

 function notifyView(session, view) {
  if (!isCurrent(session)) return;
  try { session.onView(view); } catch (e) { /* 界面回调异常不破坏同步循环 */ }
 }

 function resolveReady(session, ok) {
  if (!session || session.readyResolved) return;
  session.readyResolved = true;
  try { session.resolveReady(!!ok); } catch (e) {}
 }

 function waitForSync(session, timeoutMs) {
  return new Promise(function (resolve) {
   if (!isCurrent(session)) { resolve(false); return; }
   const waiter = { resolve: resolve, done: false, timer: null };
   waiter.timer = setTimeout(function () {
    if (waiter.done) return;
    waiter.done = true;
    const i = session.syncWaiters.indexOf(waiter);
    if (i >= 0) session.syncWaiters.splice(i, 1);
    resolve(false);
   }, Math.max(1, timeoutMs | 0));
   session.syncWaiters.push(waiter);
  });
 }

 function resolveSyncWaiters(session, ok) {
  if (!session || !session.syncWaiters || !session.syncWaiters.length) return;
  const list = session.syncWaiters.splice(0);
  for (let i = 0; i < list.length; i++) {
   const w = list[i];
   if (w.done) continue;
   w.done = true;
   clearTimeout(w.timer);
   try { w.resolve(!!ok); } catch (e) {}
  }
 }

 // ============================ 请求（单次读写） ============================
 function isAlive(epoch, op) {
  return epoch === moduleEpoch && !!op && !op.cancelled;
 }

 function failReq(err) {
  const e = err instanceof Error ? err : mkErr(String(err), 'PS_ERROR');
  if (isDiagError(e)) noteError(e);
  emitStatus();
  return e;
 }

 function getRequestContext(id, token, spectate, fresh) {
  const s = activeSession;
  if (s && s.active && contextMatches(s.ctx, id, token, spectate)) return { ctx: s.ctx, session: s };
  if (!fresh && recentCtx && contextMatches(recentCtx, id, token, spectate)) return { ctx: recentCtx, session: null };
  const ctx = makeContext(id, token, spectate);
  // 正在 watch 别的 token 时，不要让一次性请求抢走 recentCtx（回调用它做视图续接）。
  if (!activeSession) recentCtx = ctx;
  return { ctx: ctx, session: null };
 }

 function request(id, token, c) {
  const epoch = moduleEpoch;
  const op = { epoch: epoch, done: false, cancelled: false, controllers: [], cancel: null };
  pendingOps.add(op);
  let settled = false;
  let resolveOuter = null;
  let rejectOuter = null;
  const out = new Promise(function (resolve, reject) { resolveOuter = resolve; rejectOuter = reject; });
  op.cancel = function (err) {
   if (settled) return;
   settled = true;
   op.cancelled = true;
   try { for (let i = 0; i < op.controllers.length; i++) { try { op.controllers[i].abort(); } catch (e) {} } } catch (e) {}
   try { rejectOuter(err || cancelErr()); } catch (e) {}
  };
  Promise.resolve().then(function () {
   return runRequest(id, token, c, epoch, op);
  }).then(function (v) {
   if (settled) return;
   settled = true;
   try { resolveOuter(v); } catch (e) {}
  }, function (e) {
   if (settled) return;
   settled = true;
   try { rejectOuter(e); } catch (x) {}
  });
  return out.finally(function () {
   op.done = true;
   pendingOps.delete(op);
  });
 }

 async function runRequest(id, token, c, epoch, op) {
  if (typeof id !== 'string' || !ROOM_RE.test(id)) throw mkErr('房号无效', 'PS_ROOM');
  if (!c || typeof c !== 'object' || typeof c.type !== 'string' || !c.type) throw mkErr('指令无效', 'PS_COMMAND');
  const spectate = c.type === 'spectate';
  if (!spectate) {
   if (!isValidToken(token)) throw mkErr('房间凭证无效', 'PS_TOKEN');
  } else if (typeof token !== 'string') {
   token = '';
  }
  ensureBaseConfig(true);
  // Read/resume/poll also decode PSGZ1 states and may be the first network call after a page load.
  try { await ensureFflate(); } catch (e) {}
  if (!isAlive(epoch, op)) throw cancelErr();
  if (c.type === 'roomChat') return runChatRequest(id, token, c, epoch, op);
  if (c.type === 'create') return runCreateRequest(id, token, c, epoch, op);
  if (c.type === 'poll' || c.type === 'resume' || c.type === 'spectate') return runReadRequest(id, token, c, epoch, op);
  return runCommandRequest(id, token, c, epoch, op);
 }

 function isValidToken(token) {
  return typeof token === 'string' && TOKEN_RE.test(token);
 }

 async function restReadRootForRequest(id, token, epoch, op) {
  const ctrl = registerCtrl(op);
  const t0 = perfNow();
  let res;
  try {
   res = await fetchWithTimeout(baseUrl(id) + '.json?_=' + Date.now(), { method: 'GET', cache: 'no-store' }, cfg.pollTimeoutMs, ctrl);
  } catch (e) { throw failReq(e); }
  if (!isAlive(epoch, op)) throw cancelErr();
  D.lastRequestMs = Math.round(perfNow() - t0);
  D.requestRoomId = id;
  return res;
 }

 async function runReadRequest(id, token, c, epoch, op) {
  const spectate = c.type === 'spectate';
  const fresh = c.type === 'resume' || spectate;
  const info = getRequestContext(id, token, spectate, fresh);
  const ctx = info.ctx;
  const session = info.session;
  const res = await restReadRootForRequest(id, token, epoch, op);
  if (!resOk(res)) throw failReq(mkErr('云端房间读取失败，请使用局域网模式', 'PS_HTTP'));
  let val;
  try { val = await readJson(res); } catch (e) { throw failReq(dataErr()); }
  if (!isAlive(epoch, op)) throw cancelErr();
  const result = composeFromRoot(ctx, val, token, spectate);
  switch (result.kind) {
   case 'ok': {
    D.lastSyncAt = Date.now();
    D.lastViewAt = Date.now();
    if (session && session.active) resolveSyncWaiters(session, true);
    emitStatus();
    return result.view;
   }
   case 'unchanged': {
    D.lastSyncAt = Date.now();
    if (session && session.active) resolveSyncWaiters(session, true);
    emitStatus();
    if (ctx.lastView) return cloneView(ctx.lastView, true);
    throw failReq(dataErr('房间状态未就绪，请重试'));
   }
   case 'stale': {
    if (ctx.lastView) return cloneView(ctx.lastView, true);
    throw failReq(mkErr('房间状态已过期，请重试', 'PS_STALE'));
   }
   case 'missing': throw failReq(missingErr());
   case 'protocol': throw failReq(protocolErr());
   case 'player': throw failReq(mkErr(result.message || '你已离开房间', 'PS_PLAYER'));
   default: throw failReq(dataErr(result.message || '房间数据异常'));
  }
 }

 async function restSWithEtag(id, op) {
  const ctrl = registerCtrl(op);
  return fetchWithTimeout(baseUrl(id) + '/s.json?_=' + Date.now(), { method: 'GET', headers: { 'X-Firebase-ETag': 'true' }, cache: 'no-store' }, cfg.writeTimeoutMs, ctrl);
 }

 async function restDeleteChat(id, op) {
  const ctrl = registerCtrl(op);
  return fetchWithTimeout(baseUrl(id) + '/c.json', { method: 'DELETE', cache: 'no-store' }, cfg.writeTimeoutMs, ctrl);
 }

 async function runCreateRequest(id, token, c, epoch, op) {
  const gNew = buildNewRoom(c, token);
  await ensureFflate();
  if (!isAlive(epoch, op)) throw cancelErr();
  const retries = Math.max(1, cfg.restRetries | 0);
  for (let i = 0; i < retries; i++) {
   if (!isAlive(epoch, op)) throw cancelErr();
   const t0 = perfNow();
   let res;
   try { res = await restSWithEtag(id, op); } catch (e) { throw failReq(e); }
   if (!isAlive(epoch, op)) throw cancelErr();
   D.lastRequestMs = Math.round(perfNow() - t0);
   D.requestRoomId = id;
   if (!resOk(res)) throw failReq(mkErr('云端房间读取失败，请使用局域网模式', 'PS_HTTP'));
   let raw;
   try { raw = await readJson(res); } catch (e) { throw failReq(dataErr()); }
   if (!isAlive(epoch, op)) throw cancelErr();
   if (raw != null) {
    let old = null;
    try { old = typeof raw === 'string' ? decodeState(raw) : null; } catch (e) { old = null; }
    if (old && Number.isFinite(old.active) && Date.now() - old.active < 86400000) throw failReq(mkErr('房号冲突，请重试', 'PS_CONFLICT'));
   }
   // 写入前清空旧房聊天，避免复用旧房号时把旧聊天带给新房间
   try {
    const del = await restDeleteChat(id, op);
    if (!resOk(del) && resStatus(del) !== 404) throw mkErr('无法清空旧聊天，请重试', 'PS_CHAT_CLEAR');
   } catch (e) { throw failReq(e); }
   if (!isAlive(epoch, op)) throw cancelErr();
   const etag = headerETag(res);
   if (!etag) throw failReq(mkErr('无法保护同步，请使用局域网模式', 'PS_ETAG'));
   let body;
   try { body = encodeState(gNew); } catch (e) { throw failReq(e); }
   const t1 = perfNow();
   let put;
   try {
    put = await fetchWithTimeout(baseUrl(id) + '/s.json', {
     method: 'PUT',
     headers: { 'if-match': etag, 'Content-Type': 'application/json' },
     body: JSON.stringify(body),
     cache: 'no-store'
    }, cfg.writeTimeoutMs, registerCtrl(op));
   } catch (e) { throw failReq(e); }
   if (!isAlive(epoch, op)) throw cancelErr();
   D.lastRequestMs = Math.round(perfNow() - t1);
   if (resStatus(put) === 412) {
    await sleep(30 + Math.random() * 100 * (i + 1));
    continue;
   }
   if (!resOk(put)) throw failReq(mkErr('云端拒绝写入，请使用局域网模式', 'PS_HTTP'));
   // 写入成功后再清一次，堵住清空到提交之间的窗口
   try { await restDeleteChat(id, op); } catch (e) {}
   if (!isAlive(epoch, op)) throw cancelErr();
   const ctx = makeContext(id, token, false);
   recentCtx = ctx;
   ctx.chat.update(null);
   const result = composeDecoded(ctx, gNew, null, token, false);
   D.lastSyncAt = Date.now();
   D.lastRequestMs = Math.round(perfNow() - t0);
   D.requestRoomId = id;
   if (result.kind === 'ok') {
    D.lastViewAt = Date.now();
    emitStatus();
    return result.view;
   }
   throw failReq(mkErr(result.message || '创建房间失败', 'PS_CREATE'));
  }
  throw failReq(mkErr('房号冲突，请重试', 'PS_CONFLICT'));
 }

 function diagCodeForMessage(msg) {
  if (msg === '请用同一版本新建房间') return 'PS_PROTOCOL';
  if (msg === '房间不存在或已解散') return 'PS_MISSING';
  if (msg === '房间数据异常') return 'PS_DATA';
  if (msg === '你已离开房间') return 'PS_PLAYER';
  return '';
 }

 async function runCommandRequest(id, token, c, epoch, op) {
  await ensureFflate();
  if (!isAlive(epoch, op)) throw cancelErr();
  const session = (activeSession && activeSession.active && activeSession.id === id && !activeSession.spectate && activeSession.token === token) ? activeSession : null;
  const info = getRequestContext(id, token, false, false);
  const ctx = info.ctx;
  const useSdk = !!(session && session.realtimeHealthy && D.transport === 'realtime' && !session.polling && sdkState === 'ready' && session.infoConnected !== false);
  if (useSdk) return runSdkCommand(id, token, c, epoch, op, ctx, session);
  return runRestCommand(id, token, c, epoch, op, ctx, session);
 }

 async function runRestCommand(id, token, c, epoch, op, ctx, session) {
  const retries = Math.max(1, cfg.restRetries | 0);
  for (let i = 0; i < retries; i++) {
   if (!isAlive(epoch, op)) throw cancelErr();
   const t0 = perfNow();
   let res;
   try { res = await restSWithEtag(id, op); } catch (e) { throw failReq(e); }
   if (!isAlive(epoch, op)) throw cancelErr();
   D.lastRequestMs = Math.round(perfNow() - t0);
   D.requestRoomId = id;
   if (!resOk(res)) throw failReq(mkErr('云端房间读取失败，请使用局域网模式', 'PS_HTTP'));
   let raw;
   try { raw = await readJson(res); } catch (e) { throw failReq(dataErr()); }
   if (raw == null) throw failReq(missingErr());
   if (typeof raw !== 'string') throw failReq(dataErr());
   let g;
   try { g = decodeState(raw); } catch (e) { throw failReq(dataErr()); }
   try { checkProtocol(g); } catch (e) { throw failReq(e); }
   if (c.type !== 'join' && !g.units.some(function (u) { return u.token === token && !u.ai; })) {
    throw failReq(mkErr('不在本房间', 'PS_PLAYER'));
   }
   let next;
   try { next = cfg.apply(g, token, Object.assign({}, c)); }
   catch (e) { throw mkErr(errMessage(e, '指令失败')); } // 规则类错误：原样给出，不污染诊断
   if (next != null) {
    if (!isObj(next)) throw failReq(dataErr());
    next.active = Date.now();
   } else if (c.type !== 'leave') {
    throw failReq(dataErr('指令结果异常'));
   }
   const etag = headerETag(res);
   if (!etag) throw failReq(mkErr('无法保护同步，请使用局域网模式', 'PS_ETAG'));
   let body = null;
   try { body = next ? encodeState(next) : null; } catch (e) { throw failReq(e); }
   const t1 = perfNow();
   let put;
   try {
    put = await fetchWithTimeout(baseUrl(id) + '/s.json', {
     method: 'PUT',
     headers: { 'if-match': etag, 'Content-Type': 'application/json' },
     body: JSON.stringify(body),
     cache: 'no-store'
    }, cfg.writeTimeoutMs, registerCtrl(op));
   } catch (e) { throw failReq(e); }
   if (!isAlive(epoch, op)) throw cancelErr();
   D.lastRequestMs = Math.round(perfNow() - t1);
   if (resStatus(put) === 412) {
    await sleep(30 + Math.random() * 100 * (i + 1));
    continue;
   }
   if (!resOk(put)) throw failReq(mkErr('云端拒绝写入，请使用局域网模式', 'PS_HTTP'));

   D.lastRequestMs = Math.round(perfNow() - t0);
   D.lastSyncAt = Date.now();
   D.requestRoomId = id;
   if (c.type === 'leave') {
    if (next == null) {
     try { await restDeleteChat(id, op); } catch (e) { noteError(e); }
    }
    endWatchForLeave(session, ctx);
    emitStatus();
    return null;
   }
   return await deliverCommandView(id, token, next, ctx, session, epoch, op);
  }
  throw failReq(mkErr('房间变化频繁，请重试', 'PS_CONFLICT'));
 }

 async function readChatMapBestEffort(id, epoch, op) {
  try {
   const ctrl = registerCtrl(op);
   const res = await fetchWithTimeout(baseUrl(id) + '/c.json?_=' + Date.now(), { method: 'GET', cache: 'no-store' }, cfg.writeTimeoutMs, ctrl);
   if (!resOk(res)) return {};
   const val = await readJson(res);
   return isObj(val) ? val : {};
  } catch (e) { return {}; }
 }

 async function deliverCommandView(id, token, gOut, ctx, session, epoch, op) {
  let chatMap = ctx.chatMap;
  if (!chatMap) {
   chatMap = await readChatMapBestEffort(id, epoch, op);
   if (!isAlive(epoch, op)) throw cancelErr();
  }
  const result = composeDecoded(ctx, gOut, chatMap, token, false);
  const now = Date.now();
  if (result.kind === 'ok') {
   D.lastSyncAt = now;
   D.lastViewAt = now;
   D.requestRoomId = id;
   if (session && session.active) resolveSyncWaiters(session, true);
   emitStatus();
   return result.view;
  }
  if (result.kind === 'unchanged' || result.kind === 'stale') {
   if (ctx.lastView) {
    D.lastSyncAt = now;
    if (session && session.active) resolveSyncWaiters(session, true);
    emitStatus();
    return cloneView(ctx.lastView, true);
   }
   throw failReq(mkErr('房间状态已过期，请重试', 'PS_STALE'));
  }
  if (result.kind === 'protocol') throw failReq(protocolErr());
  if (result.kind === 'missing') throw failReq(missingErr());
  if (result.kind === 'player') throw failReq(mkErr(result.message || '你已离开房间', 'PS_PLAYER'));
  throw failReq(dataErr(result.message || '房间数据异常'));
 }

 async function runSdkCommand(id, token, c, epoch, op, ctx, session) {
  let fb;
  try { fb = await ensureSdk(true); }
  catch (e) { throw failReq(mkErr('实时同步不可用，请重试', 'PS_SDK')); }
  if (!isAlive(epoch, op)) throw cancelErr();
  let db;
  try { db = getDbFor(fb); } catch (e) { throw failReq(mkErr('Firebase 数据库初始化失败', 'PS_SDK_INIT')); }
  let sRef;
  try { sRef = db.ref(cfg.root + '/' + id + '/s'); } catch (e) { throw failReq(e); }
  let cbError = null;
  const t0 = perfNow();
  let result;
  try {
   result = await withTimeout(sRef.transaction(function (cur) {
    cbError = null;
    try {
     if (!isAlive(epoch, op)) { cbError = '已取消'; return undefined; }
     if (cur == null) { cbError = '房间不存在或已解散'; return undefined; }
     if (typeof cur !== 'string') { cbError = '房间数据异常'; return undefined; }
     let g;
     try { g = decodeState(cur); } catch (e) { cbError = errMessage(e, '房间数据异常'); return undefined; }
     try { checkProtocol(g); } catch (e) { cbError = errMessage(e, '请用同一版本新建房间'); return undefined; }
     let next;
     try { next = cfg.apply(g, token, Object.assign({}, c)); }
     catch (e) { cbError = errMessage(e, '指令失败'); return undefined; }
     if (next == null) {
      if (c.type !== 'leave') { cbError = '指令结果异常'; return undefined; }
      return null;
     }
     if (!isObj(next)) { cbError = '房间数据异常'; return undefined; }
     next.active = Date.now();
     try { return encodeState(next); } catch (e) { cbError = errMessage(e, '房间数据异常'); return undefined; }
    } catch (e) {
     cbError = errMessage(e, '指令失败');
     return undefined;
    }
   }, undefined, false), cfg.transactionTimeoutMs, '同步超时（timeout），请重试');
  } catch (e) {
   if (!isAlive(epoch, op)) throw cancelErr();
   noteError(e);
   if (session && session.active && (e.code === 'PS_TIMEOUT' || session.infoConnected === false) && !session.polling) fallbackToPolling(session, '实时写入异常');
   emitStatus();
   throw mkErr(errMessage(e, '云端同步失败'), e.code || 'PS_SYNC');
  }
  if (!isAlive(epoch, op)) throw cancelErr();
  D.lastRequestMs = Math.round(perfNow() - t0);
  D.requestRoomId = id;

  if (!result || !result.committed) {
   if (cbError) {
    const code = diagCodeForMessage(cbError);
    throw failReq(code ? mkErr(cbError, code) : mkErr(cbError));
   }
   if (session && session.active && session.infoConnected === false && !session.polling) fallbackToPolling(session, '实时写入失败');
   throw failReq(mkErr('房间变化频繁，请重试', 'PS_CONFLICT'));
  }
  let rawOut = null;
  try { rawOut = result.snapshot && typeof result.snapshot.val === 'function' ? result.snapshot.val() : null; } catch (e) { rawOut = null; }

  if (c.type === 'leave') {
   if (rawOut == null) {
    // 房主离开：s 已删除，清理 c（尽力而为，不把成功离开变成失败）
    try {
     const cRef = db.ref(cfg.root + '/' + id + '/c');
     await withTimeout(cRef.remove(), cfg.writeTimeoutMs, 'timeout');
    } catch (e) { noteError(e); }
   }
   D.lastSyncAt = Date.now();
   endWatchForLeave(session, ctx);
   emitStatus();
   return null;
  }
  if (rawOut == null) throw failReq(missingErr());
  if (typeof rawOut !== 'string') throw failReq(dataErr());
  let gOut;
  try { gOut = decodeState(rawOut); } catch (e) { throw failReq(dataErr()); }
  try { checkProtocol(gOut); } catch (e) { throw failReq(e); }
  D.lastSyncAt = Date.now();
  return await deliverCommandView(id, token, gOut, ctx, session, epoch, op);
 }

 // ---------- 聊天写入 ----------
 function withChatLock(ctx, fn) {
  const prev = ctx.chatLock || Promise.resolve();
  const run = prev.catch(function () {}).then(fn);
  ctx.chatLock = run.catch(function () {});
  return run;
 }

 async function runChatRequest(id, token, c, epoch, op) {
  const text = typeof c.text === 'string' ? c.text.trim() : '';
  if (!text || text.length > 80) throw mkErr('请输入 1–80 个字符', 'PS_CHAT_INPUT');
  if (typeof c.key !== 'string' || !CHAT_KEY_RE.test(c.key)) throw mkErr('消息编号无效', 'PS_CHAT_KEY');
  const info = getRequestContext(id, token, false, false);
  const ctx = info.ctx;
  const textCopy = text;
  const key = c.key;
  return withChatLock(ctx, function () {
   return doChatRequest(id, token, textCopy, key, epoch, op, ctx);
  });
 }

 async function sdkReadRootForChat(id) {
  const fb = sdk || getGlobalFirebase();
  if (!fb) throw mkErr('实时模块不可用', 'PS_SDK');
  const db = getDbFor(fb);
  const t0 = perfNow();
  const snap = await withTimeout(db.ref(cfg.root + '/' + id).once('value'), cfg.writeTimeoutMs, '读取超时（timeout），请重试');
  D.lastRequestMs = Math.round(perfNow() - t0);
  return snap && typeof snap.val === 'function' ? snap.val() : null;
 }

 async function restReadRootForChat(id, epoch, op) {
  const ctrl = registerCtrl(op);
  const t0 = perfNow();
  let res;
  try {
   res = await fetchWithTimeout(baseUrl(id) + '.json?_=' + Date.now(), { method: 'GET', cache: 'no-store' }, cfg.writeTimeoutMs, ctrl);
  } catch (e) { throw failReq(e); }
  if (!isAlive(epoch, op)) throw cancelErr();
  D.lastRequestMs = Math.round(perfNow() - t0);
  D.requestRoomId = id;
  if (!resOk(res)) throw failReq(mkErr('云端房间读取失败，请使用局域网模式', 'PS_HTTP'));
  try { return await readJson(res); } catch (e) { throw failReq(dataErr()); }
 }

 async function sdkPushChat(id, entry, op) {
  const fb = sdk || getGlobalFirebase();
  if (!fb) throw mkErr('实时模块不可用', 'PS_SDK');
  const db = getDbFor(fb);
  const cRef = db.ref(cfg.root + '/' + id + '/c');
  let newRef;
  try { newRef = cRef.push(); } catch (e) { throw mkErr('消息发送失败，请重试', 'PS_CHAT'); }
  const pushKey = newRef && newRef.key;
  if (!pushKey) throw mkErr('消息发送失败，请重试', 'PS_CHAT');
  let sv = { '.sv': 'timestamp' };
  try {
   if (fb.database && fb.database.ServerValue && fb.database.ServerValue.TIMESTAMP) sv = fb.database.ServerValue.TIMESTAMP;
  } catch (e) {}
  const payload = { key: entry.key, seat: entry.seat, name: entry.name, body: entry.body, ts: sv };
  const t0 = perfNow();
  try {
   await withTimeout(newRef.set(payload), cfg.writeTimeoutMs, '消息发送超时（timeout），请重试');
  } catch (e) {
   throw e && e.code ? e : mkErr('消息发送失败，请重试', 'PS_CHAT');
  }
  if (!isAlive(op && op.epoch !== undefined ? op.epoch : moduleEpoch, op)) throw cancelErr();
  D.lastRequestMs = Math.round(perfNow() - t0);
  D.requestRoomId = id;
  return pushKey;
 }

 async function restPushChat(id, entry, op) {
  const ctrl = registerCtrl(op);
  const t0 = perfNow();
  const payload = JSON.stringify({ key: entry.key, seat: entry.seat, name: entry.name, body: entry.body, ts: { '.sv': 'timestamp' } });
  let res;
  try {
   res = await fetchWithTimeout(baseUrl(id) + '/c.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: payload,
    cache: 'no-store'
   }, cfg.writeTimeoutMs, ctrl);
  } catch (e) { throw e; }
  try { D.lastRequestMs = Math.round(perfNow() - t0); } catch (e) {}
  if (!resOk(res)) throw mkErr('消息发送失败，请稍后重试', 'PS_HTTP');
  let out = null;
  try { out = await readJson(res); } catch (e) { out = null; }
  if (out && typeof out.name === 'string' && out.name) return out.name;
  throw mkErr('消息发送失败，请重试', 'PS_CHAT');
 }

 async function findChatAfterFailure(id, key, seat, epoch, op) {
  if (!isAlive(epoch, op)) return null;
  try {
   const ctrl = registerCtrl(op);
   const res = await fetchWithTimeout(baseUrl(id) + '/c.json?_=' + Date.now(), { method: 'GET', cache: 'no-store' }, Math.min(cfg.writeTimeoutMs, 4000), ctrl);
   if (!resOk(res)) return null;
   const map = await readJson(res);
   if (!isObj(map)) return null;
   const keys = Object.keys(map);
   for (let i = 0; i < keys.length; i++) {
    const v = map[keys[i]];
    if (isObj(v) && v.key === key && v.seat === seat) return keys[i];
   }
  } catch (e) {}
  return null;
 }

 function finishChatResult(result, ctx, session, epoch, op) {
  if (result.kind === 'ok') {
   D.lastSyncAt = Date.now();
   D.lastViewAt = Date.now();
   D.requestRoomId = ctx.id;
   if (session && session.active) {
    resolveReady(session, true);
    resolveSyncWaiters(session, true);
    emitStatus();
    notifyView(session, result.view);
   } else {
    emitStatus();
   }
   return result.view;
  }
  if (result.kind === 'unchanged' || result.kind === 'stale') {
   if (ctx.lastView) {
    D.lastSyncAt = Date.now();
    emitStatus();
    return cloneView(ctx.lastView, true);
   }
   throw failReq(dataErr('房间状态未就绪，请重试'));
  }
  if (result.kind === 'protocol') throw failReq(protocolErr());
  if (result.kind === 'missing') throw failReq(missingErr());
  if (result.kind === 'player') throw failReq(mkErr(result.message || '你已离开房间', 'PS_PLAYER'));
  throw failReq(dataErr(result.message || '房间数据异常'));
 }

 async function doChatRequest(id, token, text, key, epoch, op, ctx) {
  if (!isAlive(epoch, op)) throw cancelErr();
  const session = (activeSession && activeSession.active && activeSession.ctx === ctx) ? activeSession : null;

  // 1) 读取最新 state + chat（用于确定作者 seat/name、去重以及返回完整 view）
  let rootVal;
  let readViaSdk = false;
  if (session && session.realtimeHealthy && sdkState === 'ready' && !session.polling) {
   try {
    rootVal = await sdkReadRootForChat(id);
    readViaSdk = true;
   } catch (e) {
    if (!isAlive(epoch, op)) throw cancelErr();
    rootVal = undefined;
   }
  }
  if (rootVal === undefined) {
   rootVal = await restReadRootForChat(id, epoch, op);
   readViaSdk = false;
  }
  if (!isAlive(epoch, op)) throw cancelErr();
  if (rootVal == null || !isObj(rootVal) || rootVal.s == null) throw failReq(missingErr());
  if (typeof rootVal.s !== 'string') throw failReq(dataErr());
  let g;
  try { g = decodeState(rootVal.s); } catch (e) { throw failReq(dataErr()); }
  try { checkProtocol(g); } catch (e) { throw failReq(e); }
  const me = g.units.find(function (u) { return u.token === token && !u.ai; });
  if (!me) throw failReq(mkErr('不在本房间', 'PS_PLAYER'));
  const seat = me.id;
  const name = sanitizeName(me.name);

  const lastV = ctx.lastVersion;
  const staleRead = lastV != null && g.version < lastV;
  let stateG = staleRead && ctx.lastG ? ctx.lastG : g;
  let baseMap;
  if (staleRead) baseMap = ctx.chatMap || rootVal.c;
  else baseMap = rootVal.c;

  // 2) 同 key+seat 去重（server map 或本地已知）
  if (chatDedupeHas(rootVal.c, key, seat) || chatDedupeHas(ctx.chatMap, key, seat)) {
   const merged0 = Object.assign(Object.create(null), ctx.chatMap || {}, baseMap || {});
   const r0 = composeDecoded(ctx, stateG, merged0, token, false);
   return finishChatResult(r0, ctx, session, epoch, op);
  }

  // 3) push 小消息（绝不写整份 s）
  const body = encodeChatBody(text);
  const entry = { key: key, seat: seat, name: name, body: body, ts: Date.now() };
  let pushKey = null;
  const useSdkPush = !!(session && session.realtimeHealthy && sdkState === 'ready' && !session.polling && readViaSdk);
  if (useSdkPush) {
   try { pushKey = await sdkPushChat(id, entry, op); }
   catch (e) {
    if (!isAlive(epoch, op)) throw cancelErr();
    const found = await findChatAfterFailure(id, key, seat, epoch, op);
    if (found) pushKey = found; else throw failReq(e);
   }
  } else {
   try { pushKey = await restPushChat(id, entry, op); }
   catch (e) {
    if (!isAlive(epoch, op)) throw cancelErr();
    const found = await findChatAfterFailure(id, key, seat, epoch, op);
    if (found) pushKey = found; else throw failReq(e);
   }
  }
  if (!isAlive(epoch, op)) throw cancelErr();

  // 4) 本地乐观合并并合成 view（version 不变 → chatOnly）
  const merged = Object.create(null);
  const known = ctx.chatMap || {};
  Object.keys(known).forEach(function (k) { merged[k] = known[k]; });
  if (baseMap && typeof baseMap === 'object' && !Array.isArray(baseMap)) {
   Object.keys(baseMap).forEach(function (k) { merged[k] = baseMap[k]; });
  }
  merged[pushKey] = { key: entry.key, seat: entry.seat, name: entry.name, body: entry.body, ts: entry.ts };
  const result = composeDecoded(ctx, stateG, merged, token, false);
  return finishChatResult(result, ctx, session, epoch, op);
 }

 // ============================ 监听（realtime + 轮询降级） ============================
 function makeSession(id, token, spectate, onView, onError) {
  let resolveReady = null;
  const readyPromise = new Promise(function (resolve) { resolveReady = resolve; });
  return {
   gen: ++sessionSeq,
   id: id,
   token: token,
   spectate: spectate,
   onView: onView,
   onError: onError,
   active: true,
   readyResolved: false,
   readyPromise: readyPromise,
   resolveReady: resolveReady,
   ctx: null,
   realtimeAttached: false,
   realtimeHealthy: false,
   sdkBroken: false,
   realtimeAttempting: null,
   polling: false,
   fallbackReason: null,
   pollFailures: 0,
   pollTimer: null,
   pollRunning: false,
   pollGen: 0,
   pollId: 0,
   pollCtrl: null,
   firstFrameTimer: null,
   reconnectGraceTimer: null,
   rootRef: null,
   rootCb: null,
   rootErrCb: null,
   infoRef: null,
   infoCb: null,
   infoConnected: null,
   globalListeners: null,
   syncWaiters: [],
   refreshing: false,
   stateSource: null,
   lastRealtimeAt: 0
  };
 }

 function detachGlobalListeners(session) {
  const g = session.globalListeners;
  if (!g) return;
  try { if (g.win && typeof g.win.removeEventListener === 'function') { g.win.removeEventListener('online', g.onOnline); g.win.removeEventListener('offline', g.onOffline); } } catch (e) {}
  try { if (g.doc && typeof g.doc.removeEventListener === 'function') g.doc.removeEventListener('visibilitychange', g.onVis); } catch (e) {}
  session.globalListeners = null;
 }

 function attachGlobalListeners(session) {
  const g = session.globalListeners || (session.globalListeners = {});
  try {
   if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    g.win = window;
    g.onOnline = function () { handleOnline(session); };
    g.onOffline = function () { handleOffline(session); };
    window.addEventListener('online', g.onOnline);
    window.addEventListener('offline', g.onOffline);
   }
  } catch (e) {}
  try {
   if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    g.doc = document;
    g.onVis = function () { handleVisibility(session); };
    document.addEventListener('visibilitychange', g.onVis);
   }
  } catch (e) {}
 }

 function detachRealtime(session) {
  try { if (session.rootRef && session.rootCb && typeof session.rootRef.off === 'function') session.rootRef.off('value', session.rootCb); } catch (e) {}
  try { if (session.infoRef && session.infoCb && typeof session.infoRef.off === 'function') session.infoRef.off('value', session.infoCb); } catch (e) {}
  session.rootRef = null;
  session.rootCb = null;
  session.rootErrCb = null;
  session.infoRef = null;
  session.infoCb = null;
  session.realtimeAttached = false;
  session.realtimeHealthy = false;
  try { clearTimeout(session.firstFrameTimer); } catch (e) {}
  session.firstFrameTimer = null;
  try { clearTimeout(session.reconnectGraceTimer); } catch (e) {}
  session.reconnectGraceTimer = null;
 }

 function stopPolling(session) {
  session.polling = false;
  try { clearTimeout(session.pollTimer); } catch (e) {}
  session.pollTimer = null;
  session.pollGen = (session.pollGen || 0) + 1;
  session.pollId = 0;
  session.pollRunning = false;
  try { if (session.pollCtrl) session.pollCtrl.abort(); } catch (e) {}
  session.pollCtrl = null;
 }

 function clearSessionResources(session) {
  try { clearTimeout(session.firstFrameTimer); } catch (e) {}
  session.firstFrameTimer = null;
  try { clearTimeout(session.reconnectGraceTimer); } catch (e) {}
  session.reconnectGraceTimer = null;
  try { clearTimeout(session.pollTimer); } catch (e) {}
  session.pollTimer = null;
  session.pollGen = (session.pollGen || 0) + 1;
  session.pollId = 0;
  session.pollRunning = false;
  try { if (session.pollCtrl) session.pollCtrl.abort(); } catch (e) {}
  session.pollCtrl = null;
  detachRealtime(session);
  detachGlobalListeners(session);
 }

 function finishSession(session, opts) {
  opts = opts || {};
  if (!session || !session.active) return;
  session.active = false;
  clearSessionResources(session);
  if (activeSession === session) activeSession = null;
  if (session.ctx && session.ctx.session === session) session.ctx.session = null;
  resolveReady(session, false);
  resolveSyncWaiters(session, false);
  D.watching = false;
  D.spectate = false;
  D.infoConnected = null;
  D.reconnectAttempts = 0;
  D.consecutiveFailures = 0;
  if (opts.error) {
   D.state = 'error';
   D.roomId = session.id;
   D.transport = 'none';
   D.fallback = false;
   D.fallbackReason = null;
   noteError(opts.error);
  } else {
   D.transport = 'none';
   D.fallback = false;
   D.fallbackReason = null;
   D.state = 'idle';
   D.roomId = null;
   D.requestRoomId = null;
   D.lastRequestMs = null;
   D.lastSyncAt = null;
   D.lastViewAt = null;
   D.lastError = null;
   D.lastErrorAt = null;
  }
  emitStatus();
 }

 function failWatch(session, err) {
  if (!isCurrent(session)) return;
  const cb = session.onError;
  const error = err instanceof Error ? err : mkErr(String(err), 'PS_ERROR');
  finishSession(session, { error: error });
  try { cb(error); } catch (e) {}
 }

 // 离开成功后：若当前 watch 就是这间房，静默停止（不再触发 onView/onError）；否则只清理请求上下文。
 function endWatchForLeave(session, ctx) {
  if (activeSession && activeSession.ctx === ctx) {
   finishSession(activeSession, { silent: true });
   recentCtx = null;
   return;
  }
  if (session && session.active) {
   finishSession(session, { silent: true });
   if (recentCtx === ctx) recentCtx = null;
   return;
  }
  if (!activeSession) {
   if (recentCtx === ctx) recentCtx = null;
   resetDiagIdle();
   emitStatus();
  }
 }

 function stopInternal() {
  moduleEpoch++;
  const err = cancelErr();
  const ops = Array.from(pendingOps);
  pendingOps.clear();
  for (let i = 0; i < ops.length; i++) {
   try { if (ops[i] && typeof ops[i].cancel === 'function') ops[i].cancel(err); } catch (e) {}
  }
  if (activeSession) {
   finishSession(activeSession, { silent: true });
  } else {
   resetDiagIdle();
  }
  recentCtx = null;
  emitStatus();
 }

 function fallbackToPolling(session, reason) {
  if (!isCurrent(session)) return;
  if (session.polling) return;
  session.polling = true;
  session.pollFailures = 0;
  session.realtimeHealthy = false; // 实时通道不再被视为健康；后续可靠 value/once 再重新提升
  session.fallbackReason = reason || '轮询降级';
  D.fallback = true;
  D.fallbackReason = session.fallbackReason;
  D.transport = 'polling';
  if (D.state !== 'offline' && D.state !== 'error') D.state = 'polling';
  D.reconnectAttempts = Math.max(1, (D.reconnectAttempts || 0) + 1);
  if (reason && reason !== '已禁用实时监听' && !D.lastError) noteMessage(reason);
  emitStatus();
  schedulePoll(session, 0);
 }

 function promoteRealtime(session) {
  try { clearTimeout(session.firstFrameTimer); } catch (e) {}
  session.firstFrameTimer = null;
  try { clearTimeout(session.reconnectGraceTimer); } catch (e) {}
  session.reconnectGraceTimer = null;
  session.realtimeHealthy = true;
  session.sdkBroken = false;
  session.stateSource = 'realtime';
  if (session.polling) stopPolling(session);
  D.transport = 'realtime';
  D.fallback = false;
  D.fallbackReason = null;
  D.state = 'connected';
  D.infoConnected = session.infoConnected === null ? D.infoConnected : session.infoConnected;
 }

 function armFirstFrameTimer(session) {
  try { clearTimeout(session.firstFrameTimer); } catch (e) {}
  session.firstFrameTimer = setTimeout(function () {
   session.firstFrameTimer = null;
   if (!isCurrent(session) || session.realtimeHealthy || session.polling) return;
   fallbackToPolling(session, '实时首帧超时');
  }, Math.max(30, cfg.firstFrameTimeoutMs | 0));
 }

 function schedulePoll(session, delay, opts) {
  opts = opts || {};
  if (!isCurrent(session) || !session.polling) return;
  try { clearTimeout(session.pollTimer); } catch (e) {}
  session.pollTimer = null;
  if (isDocHidden()) return;
  if (D.online === false && !opts.force) return;
  session.pollTimer = setTimeout(function () {
   session.pollTimer = null;
   if (!isCurrent(session) || !session.polling) return;
   runPoll(session, opts);
  }, Math.max(0, delay | 0));
 }

 function pollFailure(session, err, opts) {
  opts = opts || {};
  session.pollFailures = (session.pollFailures || 0) + 1;
  D.consecutiveFailures = session.pollFailures;
  D.reconnectAttempts = (D.reconnectAttempts || 0) + 1;
  noteError(err);
  if (D.online === false) {
   D.state = 'offline';
   emitStatus();
   return;
  }
  D.state = opts.state || 'reconnecting';
  emitStatus();
  const delays = cfg.pollErrorDelays && cfg.pollErrorDelays.length ? cfg.pollErrorDelays : [2700, 5400];
  let d;
  if (session.pollFailures <= 1) d = delays[0];
  else d = delays[Math.min(session.pollFailures - 1, delays.length - 1)];
  d = Math.min(Number(d) || 2700, cfg.pollErrorMaxMs || 5400);
  schedulePoll(session, d);
 }

 function onPollRoot(session, rootVal) {
  if (!isCurrent(session) || !session.polling) return;
  const res = composeFromRoot(session.ctx, rootVal, session.token, session.spectate);
  const now = Date.now();
  switch (res.kind) {
   case 'ok': {
    session.pollFailures = 0;
    session.stateSource = 'polling';
    D.online = true;
    D.transport = 'polling';
    D.fallback = true;
    D.fallbackReason = session.fallbackReason || D.fallbackReason || '轮询降级';
    D.state = 'polling';
    D.reconnectAttempts = 0;
    D.consecutiveFailures = 0;
    D.lastSyncAt = now;
    D.lastViewAt = now;
    resolveReady(session, true);
    resolveSyncWaiters(session, true);
    emitStatus();
    notifyView(session, res.view);
    if (isCurrent(session) && session.polling) schedulePoll(session, cfg.pollIntervalMs);
    break;
   }
   case 'unchanged':
   case 'stale': {
    session.pollFailures = 0;
    session.stateSource = 'polling';
    D.online = true;
    D.transport = 'polling';
    D.fallback = true;
    D.fallbackReason = session.fallbackReason || D.fallbackReason || '轮询降级';
    D.state = 'polling';
    D.reconnectAttempts = 0;
    D.consecutiveFailures = 0;
    D.lastSyncAt = now;
    resolveReady(session, true);
    resolveSyncWaiters(session, true);
    emitStatus();
    if (isCurrent(session) && session.polling) schedulePoll(session, cfg.pollIntervalMs);
    break;
   }
   case 'missing': failWatch(session, missingErr()); break;
   case 'protocol': failWatch(session, protocolErr()); break;
   case 'player': failWatch(session, mkErr(res.message || '你已离开房间', 'PS_PLAYER')); break;
   default:
    pollFailure(session, dataErr(res.message || '房间数据异常'), { state: 'error' });
    break;
  }
 }

 async function runPoll(session, opts) {
  opts = opts || {};
  if (!isCurrent(session) || !session.polling || session.pollRunning) return;
  if (isDocHidden()) return;
  if (D.online === false && !opts.force) return;
  const gen = ++session.pollGen;
  session.pollId = gen;
  session.pollRunning = true;
  const ctrl = makeAbortController();
  session.pollCtrl = ctrl;
  const t0 = perfNow();
  try {
   let res;
   try {
    res = await fetchWithTimeout(baseUrl(session.id) + '.json?_=' + Date.now(), { method: 'GET', cache: 'no-store' }, cfg.pollTimeoutMs, ctrl);
   } catch (e) {
    if (!isCurrent(session) || session.pollId !== gen || !session.polling) return;
    if (e && e.code === 'PS_ABORTED') return;
    throw e;
   }
   if (!isCurrent(session) || session.pollId !== gen || !session.polling) return;
   D.lastRequestMs = Math.round(perfNow() - t0);
   if (!resOk(res)) {
    const st = resStatus(res);
    if (fatalHttp(st)) {
     failWatch(session, mkErr(st === 404 ? '房间不存在或已解散' : '云端房间读取失败，请使用局域网模式', st === 404 ? 'PS_MISSING' : 'PS_HTTP'));
     return;
    }
    throw mkErr('HTTP ' + st + '：云端同步失败', 'PS_HTTP');
   }
   let val;
   try { val = await readJson(res); } catch (e) { throw dataErr('云端返回异常数据'); }
   if (!isCurrent(session) || session.pollId !== gen || !session.polling) return;
   onPollRoot(session, val);
  } catch (e) {
   if (!isCurrent(session) || session.pollId !== gen || !session.polling) return;
   if (e && (e.code === 'PS_ABORTED' || e.code === 'PS_CANCELLED')) return;
   pollFailure(session, e, { state: e && e.code === 'PS_DATA' ? 'error' : 'reconnecting' });
  } finally {
   if (session.pollId === gen) {
    session.pollRunning = false;
    if (session.pollCtrl === ctrl) session.pollCtrl = null;
   }
  }
 }

 function onRealtimeValue(session, rootVal) {
  if (!isCurrent(session)) return;
  session.lastRealtimeAt = Date.now();
  const res = composeFromRoot(session.ctx, rootVal, session.token, session.spectate);
  const now = Date.now();
  switch (res.kind) {
   case 'ok': {
    promoteRealtime(session);
    D.online = true;
    D.reconnectAttempts = 0;
    D.consecutiveFailures = 0;
    D.lastSyncAt = now;
    D.lastViewAt = now;
    resolveReady(session, true);
    resolveSyncWaiters(session, true);
    emitStatus();
    notifyView(session, res.view);
    break;
   }
   case 'unchanged': {
    promoteRealtime(session);
    D.online = true;
    D.reconnectAttempts = 0;
    D.consecutiveFailures = 0;
    D.lastSyncAt = now;
    resolveReady(session, true);
    resolveSyncWaiters(session, true);
    emitStatus();
    break;
   }
   case 'stale':
    // 旧快照：不覆盖，不当作新状态推送。
    break;
   case 'missing': {
    if (session.polling && session.ctx.lastVersion != null) {
     // 实时与轮询数据源不一致（如模拟后端/网络分裂）：以已有数据的轮询为准，不能让实时 null 杀掉会话。
     return;
    }
    if (session.realtimeHealthy || (session.ctx.lastVersion != null && session.stateSource === 'realtime')) {
     failWatch(session, missingErr());
     return;
    }
    // 首帧为空：不直接判房不存在，立即转轮询由 REST 裁决（REST 为空才 onError）。
    fallbackToPolling(session, '实时监听未返回房间数据');
    break;
   }
   case 'protocol': {
    if (session.polling && session.ctx.lastVersion != null) return;
    failWatch(session, protocolErr());
    break;
   }
   case 'player': failWatch(session, mkErr(res.message || '你已离开房间', 'PS_PLAYER')); break;
   default: {
    noteError(dataErr(res.message || '房间数据异常'));
    // 健康实时连接收到坏数据：保留监听、标红诊断，等下一帧好数据恢复；未健康则立即降级轮询。
    if (session.realtimeHealthy && !session.polling) D.state = 'error';
    emitStatus();
    if (!session.realtimeHealthy) fallbackToPolling(session, '实时数据异常');
    break;
   }
  }
 }

 function onRealtimeError(session, err) {
  if (!isCurrent(session)) return;
  const msg = errMessage(err, '实时监听异常');
  detachRealtime(session);
  session.sdkBroken = true;
  noteError(mkErr('实时监听中断：' + msg, 'PS_REALTIME'));
  emitStatus();
  if (!session.polling) fallbackToPolling(session, '实时监听异常');
 }

 function kickRealtimeRecovery(session, opts) {
  opts = opts || {};
  if (!isCurrent(session) || cfg.disableRealtime) return;
  if (session.realtimeAttempting) return;
  if (session.realtimeHealthy && !opts.force) return;
  if (session.realtimeAttached) detachRealtime(session);
  session.sdkBroken = false;
  attemptRealtime(session, { allowRetry: true, recovery: true });
 }

 function refreshRealtimeOnce(session) {
  if (!isCurrent(session) || !session.realtimeAttached || !session.rootRef || session.refreshing) return;
  session.refreshing = true;
  const t0 = perfNow();
  Promise.resolve().then(function () {
   return withTimeout(session.rootRef.once('value'), cfg.writeTimeoutMs, '读取超时（timeout），请重试');
  }).then(function (snap) {
   if (!isCurrent(session)) return;
   D.lastRequestMs = Math.round(perfNow() - t0);
   let val;
   try { val = snap && typeof snap.val === 'function' ? snap.val() : snap; } catch (e) { return; }
   onRealtimeValue(session, val);
  }, function (e) {
   if (!isCurrent(session)) return;
   noteError(mkErr('实时刷新失败：' + errMessage(e, '未知错误'), 'PS_REALTIME'));
   emitStatus();
  }).finally(function () { session.refreshing = false; });
 }

 function onInfoConnected(session, v) {
  if (!isCurrent(session)) return;
  session.infoConnected = v;
  D.infoConnected = v;
  if (v) {
   try { clearTimeout(session.reconnectGraceTimer); } catch (e) {}
   session.reconnectGraceTimer = null;
   if (!session.polling && session.realtimeHealthy && D.state !== 'connected') {
    D.state = 'connected';
    D.reconnectAttempts = 0;
   }
   emitStatus();
   if (session.polling && !cfg.disableRealtime) {
    // SDK 报告重新连上：轮询期间尝试把实时通道接回来（已挂着监听就主动 once 校准一次）。
    if (!session.realtimeAttached) {
     if (!session.sdkBroken && sdkState === 'ready') kickRealtimeRecovery(session);
    } else {
     refreshRealtimeOnce(session);
    }
   }
  } else {
   if (D.state === 'connected' || D.state === 'connecting') D.state = D.online ? 'reconnecting' : 'offline';
   emitStatus();
   if ((session.realtimeHealthy || session.realtimeAttached) && !session.polling && !session.reconnectGraceTimer) {
    session.reconnectGraceTimer = setTimeout(function () {
     session.reconnectGraceTimer = null;
     if (!isCurrent(session) || session.infoConnected !== false || session.polling) return;
     fallbackToPolling(session, '实时连接中断');
    }, Math.max(30, cfg.disconnectGraceMs | 0));
   }
  }
 }

 function attemptRealtime(session, opts) {
  opts = opts || {};
  if (!isCurrent(session) || cfg.disableRealtime) return Promise.resolve();
  if (session.realtimeAttempting) return session.realtimeAttempting;
  if (session.realtimeAttached) return Promise.resolve();
  const allowRetry = opts.allowRetry !== false;
  let p;
  p = (async function () {
   let fb;
   try { fb = await ensureSdk(allowRetry); }
   catch (e) {
    if (isCurrent(session)) {
     noteError(mkErr('实时模块加载失败：' + errMessage(e, '加载失败'), 'PS_SDK'));
     fallbackToPolling(session, '实时模块加载失败');
    }
    return;
   }
   if (!isCurrent(session)) return;
   let db;
   try { db = getDbFor(fb); } catch (e) {
    if (isCurrent(session)) { noteError(e); fallbackToPolling(session, '实时模块初始化失败'); }
    return;
   }
   let rootRef;
   try { rootRef = db.ref(cfg.root + '/' + session.id); } catch (e) {
    if (isCurrent(session)) { noteError(e); fallbackToPolling(session, '实时模块初始化失败'); }
    return;
   }
   let infoRef = null;
   try { if (typeof db.ref === 'function') infoRef = db.ref('.info/connected'); } catch (e) { infoRef = null; }
   const rootCb = function (snap) {
    if (!isCurrent(session)) return;
    let val;
    try {
     val = snap && typeof snap.val === 'function' ? snap.val() : snap;
     onRealtimeValue(session, val);
    } catch (e) {
     noteError(mkErr('实时数据处理异常：' + errMessage(e, '未知错误'), 'PS_REALTIME'));
     emitStatus();
     if (isCurrent(session) && !session.polling && !session.realtimeHealthy) fallbackToPolling(session, '实时数据异常');
    }
   };
   const rootErrCb = function (err) { if (isCurrent(session)) onRealtimeError(session, err); };
   const infoCb = function (snap) {
    if (!isCurrent(session)) return;
    let v = false;
    try { v = !!(snap && typeof snap.val === 'function' ? snap.val() : snap); } catch (e) {}
    onInfoConnected(session, v);
   };
   if (infoRef && typeof infoRef.on === 'function') {
    try { infoRef.on('value', infoCb, function () {}); session.infoRef = infoRef; session.infoCb = infoCb; } catch (e) { session.infoRef = null; session.infoCb = null; }
   }
   try {
    await Promise.resolve(rootRef.on('value', rootCb, rootErrCb));
   } catch (e) {
    try { if (infoRef && session.infoCb && typeof infoRef.off === 'function') infoRef.off('value', infoCb); } catch (x) {}
    session.infoRef = null;
    session.infoCb = null;
    if (isCurrent(session)) { noteError(errMessage(e, '实时监听失败')); fallbackToPolling(session, '实时监听失败'); }
    return;
   }
   if (!isCurrent(session)) {
    try { if (typeof rootRef.off === 'function') rootRef.off('value', rootCb); } catch (e) {}
    try { if (session.infoRef && session.infoCb && typeof session.infoRef.off === 'function') session.infoRef.off('value', session.infoCb); } catch (e) {}
    return;
   }
   session.rootRef = rootRef;
   session.rootCb = rootCb;
   session.rootErrCb = rootErrCb;
   session.realtimeAttached = true;
   session.sdkBroken = false;
   if (!session.polling && !session.realtimeHealthy) armFirstFrameTimer(session);
  })();
  const tracked = p.catch(function (e) {
   if (isCurrent(session)) {
    noteError(mkErr('实时监听失败：' + errMessage(e, '未知错误'), 'PS_REALTIME'));
    fallbackToPolling(session, '实时监听失败');
   }
  }).finally(function () { if (session.realtimeAttempting === tracked) session.realtimeAttempting = null; });
  session.realtimeAttempting = tracked;
  return tracked;
 }

 function handleOnline(session) {
  if (activeSession !== session || !session.active) return;
  D.online = true;
  if (session.polling) {
   session.pollFailures = 0;
   if (D.state !== 'polling') D.state = 'polling';
   D.fallback = true;
   emitStatus();
   schedulePoll(session, 0, { force: true });
   if (!session.realtimeHealthy && !cfg.disableRealtime) kickRealtimeRecovery(session);
   return;
  }
  if (session.realtimeHealthy) {
   D.state = 'connected';
   emitStatus();
   refreshRealtimeOnce(session);
   return;
  }
  D.state = 'reconnecting';
  emitStatus();
  if (cfg.disableRealtime) { fallbackToPolling(session, '已禁用实时监听'); return; }
  if (session.realtimeAttached) {
   refreshRealtimeOnce(session);
   if (!session.firstFrameTimer && !session.polling) armFirstFrameTimer(session);
  } else {
   kickRealtimeRecovery(session);
   if (!session.polling && !session.firstFrameTimer) armFirstFrameTimer(session);
  }
 }

 function handleOffline(session) {
  if (activeSession !== session) return;
  D.online = false;
  if (!session.active) return;
  try { clearTimeout(session.pollTimer); } catch (e) {}
  session.pollTimer = null;
  session.pollGen = (session.pollGen || 0) + 1;
  session.pollId = 0;
  try { if (session.pollCtrl) session.pollCtrl.abort(); } catch (e) {}
  session.pollCtrl = null;
  session.pollRunning = false;
  D.state = 'offline';
  emitStatus();
 }

 function handleVisibility(session) {
  if (activeSession !== session || !session.active) return;
  if (isDocHidden()) {
   try { clearTimeout(session.pollTimer); } catch (e) {}
   session.pollTimer = null;
   return;
  }
  if (session.polling) {
   session.pollFailures = 0;
   if (D.state !== 'offline') D.state = 'polling';
   emitStatus();
   schedulePoll(session, 0, { force: true });
   if (!session.realtimeHealthy && !cfg.disableRealtime) kickRealtimeRecovery(session);
   return;
  }
  if (session.realtimeHealthy) { refreshRealtimeOnce(session); return; }
  if (cfg.disableRealtime) { fallbackToPolling(session, '已禁用实时监听'); return; }
  if (session.realtimeAttached) {
   refreshRealtimeOnce(session);
   if (!session.firstFrameTimer && !session.polling) armFirstFrameTimer(session);
  } else {
   kickRealtimeRecovery(session);
   if (!session.polling && !session.firstFrameTimer) armFirstFrameTimer(session);
  }
 }

 function startWatch(id, token, spectate, onView, onError) {
  const session = makeSession(id, token, spectate, onView, onError);
  let ctx;
  if (recentCtx && contextMatches(recentCtx, id, token, spectate)) ctx = recentCtx;
  else ctx = makeContext(id, token, spectate);
  ctx.session = session;
  ctx.lastVersion = null;
  ctx.lastView = null;
  ctx.lastG = null;
  ctx.lastActive = 0;
  ctx.chatLock = Promise.resolve();
  recentCtx = ctx;
  session.ctx = ctx;
  activeSession = session;

  D.watching = true;
  D.spectate = !!spectate;
  D.roomId = id;
  D.requestRoomId = null;
  D.transport = 'realtime';
  D.fallback = false;
  D.fallbackReason = null;
  D.state = 'connecting';
  D.online = isOnlineEnv();
  D.lastRequestMs = null;
  D.lastSyncAt = null;
  D.lastViewAt = null;
  D.lastError = null;
  D.lastErrorAt = null;
  D.reconnectAttempts = 0;
  D.consecutiveFailures = 0;
  D.infoConnected = null;
  emitStatus();
  attachGlobalListeners(session);
  if (cfg.disableRealtime) fallbackToPolling(session, '已禁用实时监听');
  else attemptRealtime(session);
  return session.readyPromise;
 }

 function watch(id, token, opts) {
  opts = opts || {};
  const spectate = !!opts.spectate;
  const onView = typeof opts.onView === 'function' ? opts.onView : function () {};
  const onError = typeof opts.onError === 'function' ? opts.onError : function () {};
  const rejectWatch = function (err) {
   const e = err instanceof Error ? err : mkErr(String(err));
   D.lastError = e.message;
   D.lastErrorAt = Date.now();
   emitStatus();
   try { onError(e); } catch (x) {}
   return Promise.resolve(false);
  };
  if (typeof id !== 'string' || !ROOM_RE.test(id)) return rejectWatch(mkErr('房号无效', 'PS_ROOM'));
  if (!spectate && !isValidToken(token)) return rejectWatch(mkErr('房间凭证无效', 'PS_TOKEN'));
  if (spectate && typeof token !== 'string') token = '';
  try { ensureBaseConfig(false); } catch (e) { return rejectWatch(e); }

  const existing = activeSession;
  if (existing && existing.active && existing.id === id && existing.spectate === spectate && (spectate || existing.token === token)) {
   // 同一房间重复 watch：只更新回调，不累积监听
   existing.onView = onView;
   existing.onError = onError;
   return existing.readyPromise;
  }
  if (existing && existing.active) finishSession(existing, { silent: true });
  // A spectator/resume can start watching without any prior request; make sure gzip is ready before the first decode.
  return ensureFflate().catch(function () {}).then(function () {
   return startWatch(id, token, spectate, onView, onError);
  });
 }

 function isWatching(id, token, spectate) {
  const s = activeSession;
  if (!s || !s.active) return false;
  if (s.id !== id) return false;
  const wantSpec = !!spectate;
  if (s.spectate !== wantSpec) return false;
  if (wantSpec) return true;
  return !token || s.token === token;
 }

 function retry() {
  const s = activeSession;
  if (!s || !s.active) return Promise.resolve(false);
  D.online = isOnlineEnv();
  D.reconnectAttempts = (D.reconnectAttempts || 0) + 1;
  const wait = waitForSync(s, Math.max(4000, cfg.retryWaitMs | 0));
  emitStatus();
  if (cfg.disableRealtime) {
   if (s.polling) { s.pollFailures = 0; schedulePoll(s, 0, { force: true }); }
   else if (s.realtimeHealthy) refreshRealtimeOnce(s);
   else fallbackToPolling(s, '已禁用实时监听');
   return wait;
  }
  if (s.polling) {
   s.pollFailures = 0;
   if (D.state !== 'offline') D.state = 'polling';
   emitStatus();
   schedulePoll(s, 0, { force: true });
   if (!s.realtimeHealthy) kickRealtimeRecovery(s);
   return wait;
  }
  if (s.realtimeHealthy) {
   emitStatus();
   refreshRealtimeOnce(s);
   return wait;
  }
  if (s.realtimeAttached) {
   refreshRealtimeOnce(s);
   if (!s.firstFrameTimer && !s.polling) armFirstFrameTimer(s);
  } else {
   kickRealtimeRecovery(s);
   if (!s.polling && !s.firstFrameTimer) armFirstFrameTimer(s);
  }
  emitStatus();
  return wait;
 }

 function stop() {
  stopInternal();
 }

 // ============================ 公共 API ============================
 const api = {
  version: APP_VERSION,
  VERSION: APP_VERSION,
  configure: configure,
  request: request,
  watch: watch,
  stop: stop,
  retry: retry,
  getDiagnostics: getDiagnostics,
  onStatus: onStatus,
  isWatching: isWatching
 };

 // 测试/诊断辅助（不属于 script.js 接线契约；浏览器里也可只读查看）
 api._internals = {
  encodeState: encodeState,
  decodeState: decodeState,
  validateStateShape: validateStateShape,
  checkProtocol: checkProtocol,
  expectedProtocol: expectedProtocol,
  VirtualChat: VirtualChat,
  sanitizeChatEntries: sanitizeChatEntries,
  encodeChatBody: encodeChatBody,
  chatDedupeHas: chatDedupeHas,
  isValidToken: isValidToken,
  ROOM_RE: ROOM_RE,
  TOKEN_RE: TOKEN_RE,
  CHAT_KEY_RE: CHAT_KEY_RE,
  PREFIX_GZ: PREFIX_GZ,
  PREFIX_RAW: PREFIX_RAW,
  APP_VERSION: APP_VERSION,
  MAX_ENCODED_CHARS: DEFAULTS.maxEncodedChars,
  MAX_JSON_BYTES: DEFAULTS.maxJsonBytes
 };

 if (typeof window !== 'undefined') window.PSSync = api;
 try { global.PSSync = api; } catch (e) {}
 if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this);
