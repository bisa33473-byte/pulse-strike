/* 焦土战线 V8.7.0 · 网络诊断浮窗
 *
 * 独立浏览器脚本，加载后自动在屏幕左下角挂一个小型状态按钮（Shadow DOM 隔离样式）。
 * 只通过 window.PSSync 的公开 API 读取状态：getDiagnostics() / onStatus(fn) / retry()。
 * 不修改 style.css / index.html；所有样式在 Shadow DOM 内注入。
 *
 * 颜色：绿 = 实时连接正常；黄 = 轮询降级或应用层请求偏慢（≥600ms）；
 *       红 = 重连中 / 错误 / 应用层请求严重延迟（≥2000ms）；灰 = 离线 / 未联机 / 局域网（不走云端）。
 * “应用请求耗时”是真实测量得到的应用层往返/操作耗时（轮询 GET、SDK 事务、聊天 push），不是 Ping。
 */
(function () {
 'use strict';
 if (typeof window === 'undefined' || typeof document === 'undefined') return;
 if (window.__PSNetworkDiagnostics && window.__PSNetworkDiagnostics.mounted) {
  try { window.__PSNetworkDiagnostics.refresh(); } catch (e) {}
  return;
 }

 const VERSION = '8.7.0';
 const SLOW_MS = 600;      // 黄色阈值
 const SEVERE_MS = 2000;   // 红色阈值
 const CHECK_PSSYNC_MS = 300;
 const CHECK_PSSYNC_MAX = 80;
 const FEEDBACK_MS = 3200;

 let mounted = false;
 let host = null;
 let shadow = null;
 let ui = null;
 let open = false;
 let pssync = null;
 let unsubscribeStatus = null;
 let pssyncCheckTimer = null;
 let pssyncChecks = 0;
 let feedback = '';
 let feedbackTimer = null;
 let retrying = false;
 let placeTimer = null;
 let placeObserver = null;

 // ---------------------------------------------------------------- helpers
 function getPSSync() {
  try { return (window.PSSync && typeof window.PSSync === 'object') ? window.PSSync : null; } catch (e) { return null; }
 }

 function isLan() {
  try { return !!(document.documentElement && document.documentElement.dataset && document.documentElement.dataset.frontLan === '1'); } catch (e) { return false; }
 }

 function pad2(n) { return n < 10 ? '0' + n : '' + n; }

 function fmtTime(ts) {
  if (!ts || !Number.isFinite(Number(ts))) return '—';
  const d = new Date(Number(ts));
  if (!Number.isFinite(d.getTime())) return '—';
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  return (sameDay ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
 }

 function fmtMs(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  if (n <= 0) return '<1 ms';
  return Math.round(n) + ' ms';
 }

 function hostColorName(color) {
  if (color === 'green') return 'green';
  if (color === 'yellow') return 'yellow';
  if (color === 'red') return 'red';
  return 'grey';
 }

 // 颜色分级严格按需求：绿=实时正常；黄=轮询降级或请求偏慢；红=重连/严重延迟/错误；灰=离线或未联机。
 function classify(d, lan) {
  if (lan) {
   return { color: 'grey', short: '局域网', state: '局域网模式', detail: '本地房间 · 不经过云端', mode: '局域网' };
  }
  if (!d) {
   return { color: 'grey', short: '未联机', state: '当前未联机 / 本地模式', detail: 'PSSync 未加载或尚未联机', mode: '未联机 / 本地模式' };
  }
  const offline = d.online === false || d.state === 'offline';
  if (offline) {
   return { color: 'grey', short: '离线', state: '当前离线', detail: '网络恢复后会自动重连', mode: '离线' };
  }
  if (!d.watching) {
   if (d.state === 'error') {
    return { color: 'red', short: '异常', state: '连接异常', detail: d.lastError || '订阅已停止', mode: '云端联机（异常）' };
   }
   return { color: 'grey', short: '未联机', state: '当前未联机 / 本地模式', detail: '进入云端房间后显示实时网络状态', mode: '未联机 / 本地模式' };
  }
  const ms = typeof d.lastRequestMs === 'number' ? d.lastRequestMs : null;
  const slow = ms != null && ms >= SLOW_MS;
  const severe = ms != null && ms >= SEVERE_MS;
  if (d.state === 'error') {
   return { color: 'red', short: '异常', state: '连接异常', detail: d.lastError || '同步出现错误', mode: '云端联机' };
  }
  if (d.state === 'reconnecting') {
   return { color: 'red', short: '重连', state: '正在重连', detail: d.lastError || '网络中断，正在自动重试', mode: '云端联机' };
  }
  if (d.state === 'connecting') {
   return { color: 'yellow', short: '连接中', state: '正在连接', detail: '正在建立实时监听', mode: '云端联机' };
  }
  if (d.transport === 'realtime' && d.state === 'connected') {
   if (severe) return { color: 'red', short: '高延迟', state: '应用请求耗时偏高', detail: '实时连接正常，但最近一次应用请求很慢', mode: '云端联机' };
   if (slow) return { color: 'yellow', short: '偏慢', state: '应用请求偏慢', detail: '实时连接正常，最近应用请求 ≥ ' + SLOW_MS + 'ms', mode: '云端联机' };
   return { color: 'green', short: '实时', state: '实时连接正常', detail: 'Firebase 实时监听中', mode: '云端联机' };
  }
  if (d.transport === 'polling' || d.state === 'polling') {
   if (severe) return { color: 'red', short: '高延迟', state: '轮询降级 · 延迟严重', detail: '最近应用请求 ≥ ' + SEVERE_MS + 'ms', mode: '云端联机' };
   return { color: 'yellow', short: '轮询', state: '轮询降级中', detail: d.fallbackReason ? ('已自动切换：' + d.fallbackReason) : '实时监听不可用，已自动切换 REST 轮询', mode: '云端联机' };
  }
  return { color: 'yellow', short: '同步中', state: '同步中', detail: d.lastError || '', mode: '云端联机' };
 }

 function connectionText(d) {
  if (!d || !d.transport || d.transport === 'none') return '无';
  if (d.transport === 'realtime') return d.state === 'connecting' ? '实时监听（连接中）' : '实时监听';
  if (d.transport === 'polling') return '轮询降级';
  return String(d.transport);
 }

 function modeText(d, lan) {
  if (lan) return '局域网';
  if (!d) return '未联机 / 本地模式';
  if (d.online === false || d.state === 'offline') return '离线';
  if (d.state === 'error') return '云端联机（异常）';
  if (d.watching || (d.transport && d.transport !== 'none')) return '云端联机';
  return '未联机 / 本地模式';
 }

 // ---------------------------------------------------------------- DOM
 function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
 }

 function css() {
  return [
   ':host{all:initial;position:fixed;left:8px;bottom:8px;left:max(8px,env(safe-area-inset-left,0px));bottom:max(8px,env(safe-area-inset-bottom,0px));z-index:2147483150;pointer-events:none;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:#eaf4fa;line-height:1.45}',
   // 位置策略：默认左下角；若与主要按钮重叠（例如大厅的“开始战斗”），自动挪到其他角落（由 placeWidget 设置 data-pos）。
   ':host([data-pos="bl"]){left:max(8px,env(safe-area-inset-left,0px));right:auto;bottom:max(8px,env(safe-area-inset-bottom,0px));top:auto;transform:none}',
   ':host([data-pos="br"]){right:max(8px,env(safe-area-inset-right,0px));left:auto;bottom:max(8px,env(safe-area-inset-bottom,0px));top:auto;transform:none}',
   ':host([data-pos="tr"]){right:max(8px,env(safe-area-inset-right,0px));left:auto;top:max(8px,env(safe-area-inset-top,0px));bottom:auto;transform:none}',
   ':host([data-pos="tl"]){left:max(8px,env(safe-area-inset-left,0px));right:auto;top:max(8px,env(safe-area-inset-top,0px));bottom:auto;transform:none}',
   ':host *{box-sizing:border-box}',
   '.psnet-wrap{position:relative;display:flex;flex-direction:column;align-items:flex-start;pointer-events:none;max-width:100%}',
   '.psnet-btn{pointer-events:auto;display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px 0 8px;margin:0;border:1px solid #3d5b6d;border-radius:999px;background:rgba(7,18,30,.82);color:#dcebf2;font:600 11px/1 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;letter-spacing:.04em;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.05);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);-webkit-tap-highlight-color:transparent;touch-action:manipulation;user-select:none}',
   '.psnet-btn:hover{border-color:#6ea0a8;background:rgba(14,34,50,.92)}',
   '.psnet-btn:focus-visible{outline:2px solid #ffda90;outline-offset:2px}',
   '.psnet-dot{width:8px;height:8px;border-radius:50%;flex:none;background:#7f96a5;box-shadow:0 0 0 1px rgba(255,255,255,.08)}',
   '.psnet-btn[data-color="green"] .psnet-dot,.psnet-dot[data-color="green"]{background:#69ead1;box-shadow:0 0 8px rgba(105,234,209,.85)}',
   '.psnet-btn[data-color="yellow"] .psnet-dot,.psnet-dot[data-color="yellow"]{background:#ffda90;box-shadow:0 0 8px rgba(255,218,144,.7)}',
   '.psnet-btn[data-color="red"] .psnet-dot,.psnet-dot[data-color="red"]{background:#ff8c7a;box-shadow:0 0 8px rgba(255,140,122,.85)}',
   '.psnet-btn[data-color="grey"] .psnet-dot,.psnet-dot[data-color="grey"]{background:#7f96a5}',
   '.psnet-label{white-space:nowrap;line-height:1}',
   '.psnet-panel{pointer-events:auto;position:absolute;left:0;bottom:calc(100% + 8px);width:min(304px,calc(100vw - 24px));max-height:calc(100vh - 64px);max-height:calc(100dvh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px) - 64px);overflow-y:auto;overscroll-behavior:contain;padding:12px 12px 10px;border:1px solid #466376;border-radius:12px;background:linear-gradient(165deg,#0c1e2f 0%,#07131f 72%);color:#eaf4fa;box-shadow:0 14px 40px rgba(0,0,0,.62),inset 0 1px 0 rgba(255,218,144,.16);font:400 12px/1.45 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;text-align:left}',
   '.psnet-panel[hidden]{display:none!important}',
   ':host([data-pos="tr"]) .psnet-panel,:host([data-pos="br"]) .psnet-panel{left:auto;right:0}',
   ':host([data-pos="tr"]) .psnet-panel,:host([data-pos="tl"]) .psnet-panel{top:calc(100% + 8px);bottom:auto;max-height:calc(100vh - 60px);max-height:calc(100dvh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px) - 60px)}',
   '.psnet-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:9px}',
   '.psnet-kicker{display:block;color:#c7a66e;font-size:9px;letter-spacing:.16em;line-height:1.4;font-weight:700}',
   '.psnet-title{display:block;color:#f4f1e5;font-size:15px;font-weight:700;letter-spacing:.06em;line-height:1.3}',
   '.psnet-x{appearance:none;border:1px solid #3d5b6d;background:#0a1825;color:#b9ced8;width:26px;height:26px;min-width:26px;border-radius:8px;font:400 16px/1 system-ui,sans-serif;cursor:pointer;padding:0;flex:none}',
   '.psnet-x:hover{background:#163247;color:#fff}',
   '.psnet-now{display:flex;align-items:flex-start;gap:8px;padding:8px 9px;margin-bottom:9px;border:1px solid #2b4759;border-radius:9px;background:rgba(5,14,24,.55)}',
   '.psnet-now .psnet-dot{margin-top:5px}',
   '.psnet-now b{display:block;font-size:12.5px;font-weight:650;color:#eef8fb;line-height:1.35}',
   '.psnet-now small{display:block;margin-top:2px;color:#9fb7c4;font-size:10.5px;line-height:1.4;overflow-wrap:anywhere}',
   '.psnet-banner{display:block;margin:0 0 9px;padding:6px 8px;border-radius:8px;border:1px dashed #496577;color:#b9ced8;font-size:11px;line-height:1.4}',
   '.psnet-banner[hidden]{display:none!important}',
   '.psnet-grid{display:grid;grid-template-columns:82px minmax(0,1fr);gap:5px 9px;margin:0;padding:0;border:0}',
   '.psnet-grid dt{color:#93abb9;font-size:10.5px;line-height:1.45;margin:0;padding:0;white-space:nowrap}',
   '.psnet-grid dd{color:#e4f0f5;font-size:11.5px;line-height:1.45;margin:0;padding:0;min-width:0;overflow-wrap:anywhere}',
   '.psnet-grid dd.psnet-err{color:#ffb3a5}',
   '.psnet-grid dd.psnet-warn{color:#ffda90}',
   '.psnet-grid dd.psnet-dim{color:#8fa6b4}',
   '.psnet-note{display:block;color:#8197a5;font-size:9.5px;line-height:1.4;margin-top:1px}',
   '.psnet-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:10px;padding-top:9px;border-top:1px solid #243e50}',
   '.psnet-retry{appearance:none;min-height:32px;padding:0 12px;border:1px solid #c7a66e;border-radius:8px;background:linear-gradient(180deg,#1c3a44,#122b37);color:#ffdfa8;font:600 12px/1 system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;letter-spacing:.03em;cursor:pointer;flex:none}',
   '.psnet-retry:hover{background:linear-gradient(180deg,#27505a,#183845);color:#fff}',
   '.psnet-retry:disabled{opacity:.55;cursor:default}',
   '.psnet-retry:focus-visible,.psnet-x:focus-visible{outline:2px solid #ffda90;outline-offset:2px}',
   '.psnet-feedback{flex:1;min-width:0;color:#9fb7c4;font-size:10px;line-height:1.35;text-align:right;overflow-wrap:anywhere}',
   '@media(max-width:340px){.psnet-panel{width:calc(100vw - 24px);padding:10px}.psnet-grid{grid-template-columns:76px minmax(0,1fr);gap:4px 7px}}',
   '@media(max-height:430px){.psnet-panel{padding:9px 10px 8px;max-height:calc(100dvh - env(safe-area-inset-top,0px) - env(safe-area-inset-bottom,0px) - 50px)}.psnet-head{margin-bottom:6px}.psnet-now{padding:5px 7px;margin-bottom:6px}.psnet-grid{gap:2px 8px}.psnet-foot{margin-top:6px;padding-top:6px}.psnet-btn{height:28px}}'
  ].join('\n');
 }

 function build() {
  host = document.createElement('div');
  host.id = 'ps-net-diag';
  host.setAttribute('data-ps-net-diag', '');
  host.setAttribute('data-color', 'grey');
  host.setAttribute('data-pos', 'bl');
  shadow = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
  const style = document.createElement('style');
  style.textContent = css();
  shadow.appendChild(style);

  const wrap = el('div', 'psnet-wrap');
  const btn = el('button', 'psnet-btn');
  btn.type = 'button';
  btn.setAttribute('data-psnet-toggle', '');
  btn.setAttribute('aria-haspopup', 'dialog');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-label', '网络诊断');
  btn.title = '网络诊断';
  btn.appendChild(el('span', 'psnet-dot'));
  const label = el('span', 'psnet-label', '未联机');
  btn.appendChild(label);

  const panel = el('div', 'psnet-panel');
  panel.setAttribute('data-psnet-panel', '');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-label', '网络诊断');
  panel.hidden = true;

  const head = el('div', 'psnet-head');
  const headText = el('div');
  const kicker = el('span', 'psnet-kicker', 'PSSYNC · v' + VERSION);
  const title = el('strong', 'psnet-title', '网络诊断');
  headText.append(kicker, title);
  const closeBtn = el('button', 'psnet-x', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('data-psnet-close', '');
  closeBtn.setAttribute('aria-label', '关闭网络诊断');
  head.append(headText, closeBtn);

  const now = el('div', 'psnet-now');
  const nowDot = el('span', 'psnet-dot');
  const nowText = el('div');
  const nowState = el('b', '', '当前未联机');
  const nowDetail = el('small', '', '');
  nowText.append(nowState, nowDetail);
  now.append(nowDot, nowText);

  const banner = el('span', 'psnet-banner', '当前未联机 / 本地模式');
  banner.setAttribute('data-psnet-banner', '');
  banner.hidden = true;

  const grid = el('dl', 'psnet-grid');
  const fields = {};
  const rows = [
   ['mode', '联网模式'],
   ['conn', '连接方式'],
   ['rtt', '最近请求耗时'],
   ['sync', '最近同步时间'],
   ['error', '最近错误'],
   ['retry', '重连次数'],
   ['fallback', '轮询降级'],
   ['room', '房间']
  ];
  for (const [key, text] of rows) {
   const dt = el('dt', '', text);
   const dd = el('dd', '');
   dd.setAttribute('data-row', key);
   grid.append(dt, dd);
   fields[key] = dd;
  }
  const rttNote = el('span', 'psnet-note', '应用请求耗时，非 Ping');
  fields.rtt.appendChild(rttNote);

  const foot = el('div', 'psnet-foot');
  const retryBtn = el('button', 'psnet-retry', '重新连接');
  retryBtn.type = 'button';
  retryBtn.setAttribute('data-psnet-retry', '');
  const feedbackEl = el('span', 'psnet-feedback', '');
  feedbackEl.setAttribute('role', 'status');
  feedbackEl.setAttribute('data-psnet-feedback', '');
  foot.append(retryBtn, feedbackEl);

  panel.append(head, now, banner, grid, foot);
  wrap.append(btn, panel);
  shadow.appendChild(wrap);
  document.body.appendChild(host);

  ui = { wrap, btn, label, panel, nowDot, nowState, nowDetail, banner, fields, retryBtn, feedbackEl, closeBtn, rttNote };
  btn.addEventListener('click', function () { if (open) closePanel(); else openPanel(); });
  closeBtn.addEventListener('click', closePanel);
  retryBtn.addEventListener('click', onRetry);
  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('pointerdown', onPointerDown, true);
 }

 function setFeedback(text) {
  feedback = text || '';
  if (feedbackTimer) { clearTimeout(feedbackTimer); feedbackTimer = null; }
  if (feedback) {
   feedbackTimer = setTimeout(function () {
    feedback = '';
    feedbackTimer = null;
    paint();
   }, FEEDBACK_MS);
  }
  paint();
 }

 function onRetry() {
  const p = pssync || getPSSync();
  if (!p || typeof p.retry !== 'function') {
   setFeedback('同步模块未加载');
   return;
  }
  let d = null;
  try { d = p.getDiagnostics ? p.getDiagnostics() : null; } catch (e) {}
  const had = !!(d && (d.watching || d.state === 'error'));
  retrying = true;
  ui && (ui.retryBtn.disabled = true);
  setFeedback(had ? '正在重新连接…' : '当前未联机，已请求重连');
  let result;
  try { result = p.retry(); }
  catch (e) { retrying = false; if (ui) ui.retryBtn.disabled = false; setFeedback('重新连接失败，请稍后再试'); return; }
  const done = function (ok) {
   retrying = false;
   if (ui) ui.retryBtn.disabled = false;
   if (ok) setFeedback('已重新连接');
   else setFeedback(had ? '暂未恢复，稍后会继续自动重试' : '当前没有可重连的联机会话');
  };
  if (result && typeof result.then === 'function') {
   result.then(done, function () { done(false); });
  } else {
   setTimeout(function () { done(false); }, 800);
  }
 }

 function onKeydown(e) {
  if (!open) return;
  if (e.key === 'Escape' || e.key === 'Esc') {
   try { e.preventDefault(); } catch (x) {}
   closePanel();
  }
 }

 function onPointerDown(e) {
  if (!open) return;
  try {
   const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
   if (path && path.indexOf(host) >= 0) return;
  } catch (x) {}
  closePanel();
 }

 function openPanel() {
  if (!ui || open) return;
  open = true;
  ui.panel.hidden = false;
  ui.btn.setAttribute('aria-expanded', 'true');
  paint();
  setTimeout(function () { try { ui.closeBtn.focus({ preventScroll: true }); } catch (e) {} }, 0);
 }

 function closePanel() {
  if (!ui || !open) return;
  open = false;
  ui.panel.hidden = true;
  ui.btn.setAttribute('aria-expanded', 'false');
  try { ui.btn.focus({ preventScroll: true }); } catch (e) {}
 }

 // ---------------------------------------------------------------- paint
 function paint() {
  if (!ui) return;
  const P = pssync || getPSSync();
  let d = null;
  try { d = P && typeof P.getDiagnostics === 'function' ? P.getDiagnostics() : null; } catch (e) { d = null; }
  const lan = isLan();
  const cls = classify(d, lan);
  const color = hostColorName(cls.color);
  host.dataset.color = color;
  host.dataset.state = d && d.state ? String(d.state) : 'unavailable';
  host.dataset.transport = d && d.transport ? String(d.transport) : 'none';
  host.dataset.watching = d && d.watching ? '1' : '0';
  host.dataset.lan = lan ? '1' : '0';
  ui.btn.dataset.color = color;
  ui.btn.setAttribute('aria-label', '网络诊断：' + cls.state);
  ui.btn.title = '网络诊断 · ' + cls.state;
  ui.label.textContent = cls.short;
  ui.nowDot.dataset.color = color;
  ui.nowState.textContent = cls.state;
  let detail = cls.detail || '';
  if (d && d.roomId) detail = (detail ? detail + ' · ' : '') + '房间 ' + d.roomId;
  ui.nowDetail.textContent = detail || '\u00a0';
  // 未联机/本地模式（或局域网）时显示说明；终态错误与正常联机时不显示这条“未联机”横幅。
  ui.banner.hidden = !(lan || !d || (!d.watching && d.state !== 'error'));
  if (!ui.banner.hidden) {
   ui.banner.textContent = lan ? '局域网模式 · 本地房间，不经过云端 PSSync' : '当前未联机 / 本地模式';
  }

  const watching = !!(d && d.watching);
  const hasData = !!(d && (watching || d.state === 'error'));

  // 联网模式
  ui.fields.mode.textContent = modeText(d, lan);
  ui.fields.mode.className = d ? '' : 'psnet-dim';

  // 连接方式
  ui.fields.conn.textContent = connectionText(d);
  ui.fields.conn.className = (d && d.transport && d.transport !== 'none') ? '' : 'psnet-dim';

  // 最近请求耗时：真实应用层测量值，不是 ping
  ui.fields.rtt.textContent = d && d.lastRequestMs != null ? fmtMs(d.lastRequestMs) : '—';
  if (d && d.lastRequestMs != null) {
   let rttCls = '';
   if (d.lastRequestMs >= SEVERE_MS) rttCls = 'psnet-err';
   else if (d.lastRequestMs >= SLOW_MS) rttCls = 'psnet-warn';
   ui.fields.rtt.className = rttCls;
  } else ui.fields.rtt.className = 'psnet-dim';
  // textContent 会清掉旧子节点：每次重绘都要把「应用请求耗时，非 Ping」注记挂回去。
  if (ui.rttNote) ui.fields.rtt.appendChild(ui.rttNote);

  // 最近同步时间
  ui.fields.sync.textContent = d && d.lastSyncAt ? fmtTime(d.lastSyncAt) : '—';
  ui.fields.sync.className = d && d.lastSyncAt ? '' : 'psnet-dim';

  // 最近错误
  if (d && d.lastError) {
   ui.fields.error.textContent = d.lastError + (d.lastErrorAt ? '（' + fmtTime(d.lastErrorAt) + '）' : '');
   ui.fields.error.className = 'psnet-err';
   ui.fields.error.title = d.lastError;
  } else {
   ui.fields.error.textContent = hasData ? '无' : '—';
   ui.fields.error.className = hasData ? 'psnet-dim' : 'psnet-dim';
   ui.fields.error.removeAttribute('title');
  }

  // 重连次数
  ui.fields.retry.textContent = hasData ? String(d.reconnectAttempts || 0) : '—';
  ui.fields.retry.className = hasData ? '' : 'psnet-dim';

  // 是否轮询降级
  if (watching) {
   ui.fields.fallback.textContent = d.fallback ? ('是' + (d.fallbackReason ? ' · ' + d.fallbackReason : '')) : '否';
   ui.fields.fallback.className = d.fallback ? 'psnet-warn' : '';
  } else {
   ui.fields.fallback.textContent = '—';
   ui.fields.fallback.className = 'psnet-dim';
  }

  // 房间
  const room = (d && (d.roomId || d.requestRoomId)) || '';
  ui.fields.room.textContent = room || '—';
  ui.fields.room.className = room ? '' : 'psnet-dim';

  ui.feedbackEl.textContent = feedback || '';
  if (!retrying && ui.retryBtn.disabled) ui.retryBtn.disabled = false;
  schedulePlace();
 }

 // ---------------------------------------------------------------- 防遮挡定位
 // 默认左下角；若检测到与可见的主要按钮重叠（例如大厅底部的“开始战斗”），
 // 就依次尝试其他角落，选第一个不遮挡的位置。轮询/状态更新与界面重绘都会触发。
 function collectControls() {
  const out = [];
  let nodes;
  try { nodes = document.querySelectorAll('#front button, #front a[href], #front input, #front select, #front textarea, #front [role="button"]'); } catch (e) { return out; }
  for (let i = 0; i < nodes.length; i++) {
   const n = nodes[i];
   try {
    if (n.closest && n.closest('dialog[open], #ps-net-diag')) continue;
    const r = n.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
    const cs = getComputedStyle(n);
    if (cs.visibility === 'hidden' || cs.display === 'none' || cs.pointerEvents === 'none') continue;
    out.push(r);
   } catch (e) {}
  }
  return out;
 }

 function rectHit(a, b) {
  const pad = 1;
  return a.left < b.right - pad && a.right > b.left + pad && a.top < b.bottom - pad && a.bottom > b.top + pad;
 }

 function placeWidget() {
  if (!ui || !host || !host.isConnected || document.hidden) return;
  // 竖屏对战给在线状态留了独立位置，避免悬浮按钮遮住当前指令。
  const slot = document.querySelector('.duel86 .netSpace')?.getBoundingClientRect();
  if (slot && slot.width >= ui.btn.offsetWidth && slot.height && host.dataset.watching === '1') {
   host.dataset.pos = 'tl';
   // 系统安全区可能在布局后变化而不触发 resize，让浏览器自行跟随。
   const inset = parseFloat(getComputedStyle(document.querySelector('.duel86')).paddingTop) || 0;
   host.style.top = 'calc(env(safe-area-inset-top, 0px) + ' + (slot.top - inset) + 'px)';
   host.style.left = slot.left + 'px';
   return;
  }
  host.style.removeProperty('top');
  host.style.removeProperty('left');
  const targets = collectControls();
  if (!targets.length) return; // 模态框/加载中：保持当前位置
  const order = ['bl', 'tr', 'tl', 'br'];
  let chosen = null;
  let fallback = 'bl';
  let fallbackCount = Infinity;
  for (let i = 0; i < order.length; i++) {
   host.dataset.pos = order[i];
   const r = ui.btn.getBoundingClientRect();
   if (!r.width) continue;
   let count = 0;
   for (let j = 0; j < targets.length; j++) if (rectHit(r, targets[j])) count++;
   if (count === 0) { chosen = order[i]; break; }
   if (count < fallbackCount) { fallbackCount = count; fallback = order[i]; }
  }
  host.dataset.pos = chosen || fallback;
 }

 function schedulePlace() {
  if (placeTimer) return;
  placeTimer = setTimeout(function () {
   placeTimer = null;
   try { placeWidget(); } catch (e) {}
  }, 50);
 }

 // ---------------------------------------------------------------- PSSync hookup
 function schedulePSSyncCheck() {
  if (pssyncCheckTimer || pssync) return;
  if (pssyncChecks++ >= CHECK_PSSYNC_MAX) return;
  pssyncCheckTimer = setTimeout(function () {
   pssyncCheckTimer = null;
   attachPSSync();
  }, CHECK_PSSYNC_MS);
 }

 function attachPSSync() {
  const p = getPSSync();
  if (!p) { schedulePSSyncCheck(); paint(); return; }
  if (pssync !== p) {
   if (unsubscribeStatus) { try { unsubscribeStatus(); } catch (e) {} unsubscribeStatus = null; }
   pssync = p;
  }
  if (!unsubscribeStatus && typeof p.onStatus === 'function') {
   try {
    unsubscribeStatus = p.onStatus(function () { paint(); });
    if (typeof unsubscribeStatus !== 'function') unsubscribeStatus = null;
   } catch (e) { unsubscribeStatus = null; }
  }
  paint();
 }

 function start() {
  if (mounted) return;
  if (!document.body) {
   // 极端情况下 body 尚未就绪：等 DOMContentLoaded 再挂。
   if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', start, { once: true }); return; }
   try { document.documentElement.appendChild(document.createElement('div')); } catch (e) {}
  }
  mounted = true;
  build();
  paint();
  attachPSSync();
  schedulePlace();
  try {
   window.addEventListener('online', function () { setTimeout(function () { attachPSSync(); paint(); }, 60); });
   window.addEventListener('offline', function () { paint(); });
   window.addEventListener('resize', schedulePlace);
   window.addEventListener('orientationchange', schedulePlace);
   window.addEventListener('ps:screen-change', schedulePlace);
   document.addEventListener('visibilitychange', function () { if (!document.hidden) schedulePlace(); });
   const front = document.getElementById('front') || document.body;
   if (typeof MutationObserver !== 'undefined' && front) {
    placeObserver = new MutationObserver(function () { schedulePlace(); });
    placeObserver.observe(front, { childList: true, subtree: true });
   }
  } catch (e) {}
 }

 if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
 else start();

 window.__PSNetworkDiagnostics = {
  mounted: true,
  version: VERSION,
  refresh: function () { attachPSSync(); paint(); },
  open: openPanel,
  close: closePanel,
  isOpen: function () { return open; },
  place: function () { try { placeWidget(); } catch (e) {} }
 };
})();
