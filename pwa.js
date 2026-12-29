/* Pulse Strike (焦土战线) — PWA shell: boot, offline hint, install prompt, save migration.
 * Update checking/downloading/activation now belongs to updater.js and Service Worker sw.js.
 * This file deliberately owns no update flags, timers or buttons, so "检查中" and "清理中" can never race.
 */
(function (rootScope) {
  'use strict';

  const APP_VERSION = (typeof window !== 'undefined' && window.__PS_APP_VERSION__) || '8.2.1';
  const SAVE_SCHEMA = 1;
  const MAX_IMPORT_BYTES = 512 * 1024;

  // Strictly whitelisted localStorage keys belonging to Pulse Strike
  const SAVE_KEYS = [
    'ps.front2.name',
    'ps.front2.pref',
    'ps.front2.sound',
    'ps.front2.speed',
    'ps.front8.solo',
    'ps.front8.resume',
    'ps.front2.account',
    'pulse_uid'
  ];

  // Deterministic dual-32-bit FNV-1a checksum (works on HTTP LAN & offline without crypto.subtle)
  function computeChecksum(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= (c + i) & 0xffff;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'));
  }

  function canonicalStringify(obj) {
    const sorted = {};
    for (const k of SAVE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(obj, k)) sorted[k] = obj[k];
    }
    return JSON.stringify(sorted);
  }

  function buildSaveBundle(storage) {
    const data = {};
    let count = 0;
    for (const key of SAVE_KEYS) {
      try {
        const val = storage.getItem(key);
        if (val !== null && val !== undefined) {
          data[key] = String(val);
          count++;
        }
      } catch {}
    }
    const canonical = canonicalStringify(data);
    return {
      app: 'pulse-strike',
      schema: SAVE_SCHEMA,
      appVersion: APP_VERSION,
      exportedAt: new Date().toISOString(),
      checksum: computeChecksum(canonical),
      count,
      data
    };
  }

  function validateSaveBundle(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return { ok: false, error: '导入内容为空，请选择备份文件或粘贴迁移数据。' };
    }
    if (rawText.length > MAX_IMPORT_BYTES) {
      return { ok: false, error: '文件体积超出安全上限（512 KB），已拒绝导入。' };
    }
    let parsed;
    try { parsed = JSON.parse(rawText); } catch {
      return { ok: false, error: 'JSON 格式损坏，请确认粘贴了完整的备份内容。' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: '无效的存档结构。' };
    }
    if (parsed.app !== 'pulse-strike' || parsed.schema !== SAVE_SCHEMA) {
      return { ok: false, error: '这不是焦土战线的有效存档备份文件（应用标识或格式版本不匹配）。' };
    }
    if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
      return { ok: false, error: '存档缺少数据字段。' };
    }
    const cleanData = {};
    const summary = [];
    for (const key of SAVE_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(parsed.data, key)) continue;
      const val = parsed.data[key];
      if (typeof val !== 'string') return { ok: false, error: '字段 ' + key + ' 数据类型异常，已拒绝导入。' };
      if (key !== 'pulse_uid') {
        try { JSON.parse(val); } catch {
          return { ok: false, error: '字段 ' + key + ' 内容损坏，无法解析。' };
        }
      }
      cleanData[key] = val;
    }
    const expectedChecksum = computeChecksum(canonicalStringify(cleanData));
    if (typeof parsed.checksum !== 'string' || parsed.checksum !== expectedChecksum) {
      return { ok: false, error: '校验和不匹配：备份数据可能被截断或修改，已中止导入。' };
    }
    if (cleanData['ps.front2.name']) {
      try { summary.push('代号：' + String(JSON.parse(cleanData['ps.front2.name'])).slice(0, 12)); } catch {}
    }
    if (cleanData['ps.front8.solo']) {
      try {
        const s = JSON.parse(cleanData['ps.front8.solo']);
        if (s && s.g) summary.push('单机演练进度（第 ' + (s.g.round || 0) + ' 回合）');
      } catch {}
    }
    if (cleanData['ps.front8.resume']) {
      try {
        const r = JSON.parse(cleanData['ps.front8.resume']);
        if (r && r.id) summary.push('房间重连记录（' + r.id + '）');
      } catch {}
    }
    if (cleanData['ps.front2.pref']) summary.push('命运祈祷偏好');
    if (cleanData['ps.front2.sound'] !== undefined || cleanData['ps.front2.speed'] !== undefined) summary.push('音效与动画设置');
    if (cleanData['pulse_uid']) summary.push('经典模式账号标识');
    if (Object.keys(cleanData).length === 0) return { ok: false, error: '该备份中没有可恢复的焦土战线数据。' };
    return {
      ok: true,
      data: cleanData,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : '',
      appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : '',
      summary
    };
  }

  function applySaveData(storage, cleanData) {
    for (const key of SAVE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(cleanData, key)) storage.setItem(key, cleanData[key]);
    }
  }

  // Export pure helpers for Node.js tests
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { APP_VERSION, SAVE_KEYS, computeChecksum, buildSaveBundle, validateSaveBundle, applySaveData };
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const isLanMode = document.documentElement.dataset.frontLan === '1';
  const isStandalone = () =>
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;
  const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function isInActiveBattle() {
    const u = window.PulseUpdater;
    if (u && u._internals && typeof u._internals.isInActiveBattle === 'function') {
      try { return u._internals.isInActiveBattle(); } catch {}
    }
    try {
      if (typeof window.__psGetFrontierState === 'function') {
        const st = window.__psGetFrontierState();
        if (st && (st.inBattle || st.training || st.playing || st.hasRoom)) return true;
        if (st && st.menu && st.menu !== 'home' && st.menu !== 'setup') return true;
      }
      if (typeof window.currentRoomId !== 'undefined' && window.currentRoomId) return true;
    } catch {}
    return false;
  }

  let deferredInstallPrompt = null;
  let pendingImportResult = null;
  let offlineBannerWasShown = false;

  // ==================== Boot loader ====================
  function setBootProgress(pct, text) {
    const bar = document.getElementById('ps-boot-bar');
    const lbl = document.getElementById('ps-boot-text');
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (lbl && text) lbl.textContent = text;
  }
  function hideBootLoader() {
    const el = document.getElementById('ps-boot-loader');
    if (!el || el.dataset.done === '1') return;
    el.dataset.done = '1';
    setBootProgress(100, '战线就绪');
    el.classList.add('ps-boot-hide');
    setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 320);
  }
  function watchBootComplete() {
    setBootProgress(78, '正在展开战线界面…');
    const field = document.getElementById('field');
    if (field && field.children.length > 0) { requestAnimationFrame(hideBootLoader); return; }
    let tries = 0;
    const iv = setInterval(() => {
      tries++;
      if (field && field.children.length > 0) { clearInterval(iv); hideBootLoader(); }
      else if (tries > 25) { clearInterval(iv); window.psBootFailure?.('游戏界面未能启动'); }
    }, 60);
  }

  // ==================== Floating offline hint ====================
  function ensureRoot() {
    let container = document.getElementById('ps-pwa-root');
    if (!container) { container = document.createElement('div'); container.id = 'ps-pwa-root'; document.body.appendChild(container); }
    return container;
  }
  function showCachePill(text, pct, done, failed) {
    const root = ensureRoot();
    let pill = document.getElementById('ps-cache-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'ps-cache-pill';
      pill.className = 'ps-pwa-pill';
      pill.setAttribute('role', 'status');
      root.appendChild(pill);
    }
    pill.classList.toggle('is-done', !!done);
    pill.classList.toggle('is-warn', !!failed);
    pill.innerHTML = '<span class="ps-pill-dot"></span><span class="ps-pill-msg">' + escapeHtml(text) + '</span>' +
      (typeof pct === 'number' && !done && !failed ? '<span class="ps-pill-pct">' + Math.round(pct) + '%</span>' : '');
    pill.hidden = false;
    clearTimeout(pill._t);
    if (done || failed) pill._t = setTimeout(() => { pill.hidden = true; }, done ? 3200 : 5000);
  }
  function updateNetworkPill(justChanged) {
    const root = ensureRoot();
    let pill = document.getElementById('ps-net-pill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'ps-net-pill';
      pill.className = 'ps-pwa-pill ps-net-pill';
      pill.setAttribute('role', 'status');
      root.appendChild(pill);
    }
    clearTimeout(pill._t);
    if (!navigator.onLine) {
      offlineBannerWasShown = true;
      pill.classList.add('is-offline'); pill.classList.remove('is-online');
      pill.innerHTML = '<span class="ps-pill-dot"></span><span>离线模式 · 单机与训练可用</span>';
      pill.hidden = false;
    } else if (justChanged && offlineBannerWasShown) {
      offlineBannerWasShown = false;
      pill.classList.remove('is-offline'); pill.classList.add('is-online');
      pill.innerHTML = '<span class="ps-pill-dot"></span><span>网络已恢复</span>';
      pill.hidden = false;
      pill._t = setTimeout(() => { pill.hidden = true; }, 2800);
    } else pill.hidden = true;
  }

  // ==================== Install prompt ====================
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const dlg = document.getElementById('ps-pwa-modal');
    if (dlg && dlg.open) renderManagerModal();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    showCachePill('已成功安装到桌面，可独立窗口启动', null, true, false);
    const dlg = document.getElementById('ps-pwa-modal');
    if (dlg && dlg.open) renderManagerModal();
  });
  async function triggerInstall() {
    if (isStandalone()) { showCachePill('当前已处于桌面独立应用模式', null, true, false); return; }
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') deferredInstallPrompt = null;
      } catch {}
      return;
    }
    openManager('install');
  }

  // ==================== Offline & save manager modal ====================
  function ensureModal() {
    let dlg = document.getElementById('ps-pwa-modal');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'ps-pwa-modal';
      dlg.className = 'ps-pwa-modal';
      document.body.appendChild(dlg);
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    }
    return dlg;
  }
  function cacheStatusText() {
    const snap = window.PulseUpdater && window.PulseUpdater.getSnapshot ? window.PulseUpdater.getSnapshot() : null;
    if (!('serviceWorker' in navigator) || !window.isSecureContext) {
      return isLanMode ? '局域网直连（未启用 SW）' : '浏览器不支持离线缓存';
    }
    if (snap) {
      if (['checking', 'downloading', 'writing', 'verifying'].includes(snap.phase)) return '自动更新中 · 见下方';
      if (snap.phase === 'activating') return '新版本已就绪';
      if (snap.phase === 'failed') return '当前离线缓存仍可使用';
    }
    return navigator.serviceWorker.controller ? '已就绪 · 断网可运行' : '首次缓存准备中';
  }
  function syncPwaStatus() {
    const snap = window.PulseUpdater && window.PulseUpdater.getSnapshot ? window.PulseUpdater.getSnapshot() : null;
    const cacheEl = document.getElementById('ps-pwa-cache-val');
    if (cacheEl) cacheEl.textContent = cacheStatusText();
    const netEl = document.getElementById('ps-pwa-net-val');
    if (netEl) {
      const online = snap ? snap.online : navigator.onLine;
      netEl.textContent = online ? '在线' : '离线';
      netEl.className = online ? 'is-mint' : 'is-coral';
    }
  }
  function renderManagerModal(focusSection) {
    const dlg = ensureModal();
    const online = navigator.onLine;
    const standalone = isStandalone();
    const inBattle = isInActiveBattle();
    const bundle = buildSaveBundle(window.localStorage);
    const installHint = standalone
      ? '<p class="ps-muted">你已通过独立应用窗口运行焦土战线。</p>'
      : deferredInstallPrompt
        ? '<p class="ps-muted">可将焦土战线安装到手机主屏幕或电脑桌面，获得全屏独立窗口与更快启动体验。</p><button type="button" class="ps-btn-gold ps-full" data-pwa="install-now">安装到桌面 / 主屏幕</button>'
        : isIOS()
          ? '<div class="ps-guide-box"><strong>iPhone / iPad 安装步骤（Safari）</strong><ol><li>点击浏览器底部的「分享」按钮（方框带向上箭头）</li><li>向下滑动并点击「添加到主屏幕」</li><li>点击右上角「添加」，即可从桌面独立窗口启动</li></ol></div>'
          : '<div class="ps-guide-box"><strong>桌面 / 手机安装指引</strong><p>点击浏览器地址栏右侧的安装图标，或在浏览器右上角菜单中选择「安装焦土战线 / 添加到主屏幕」即可独立窗口运行。</p></div>';
    const importPreviewHtml = pendingImportResult
      ? '<div class="ps-import-preview"><strong>已通过安全校验 · 待恢复内容：</strong><ul>' + pendingImportResult.summary.map((s) => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul>' +
        (inBattle ? '<p class="ps-warn-text">当前正在对局中，请先返回标题页再确认写入存档。</p>' :
          '<div class="ps-row"><button type="button" class="ps-btn-gold" data-pwa="confirm-import">确认覆盖并恢复</button><button type="button" class="ps-btn-ghost" data-pwa="cancel-import">取消</button></div>') + '</div>'
      : '';
    dlg.innerHTML =
      '<div class="ps-modal-head"><h2>离线部署与数据管理</h2><button type="button" class="ps-close-btn" data-pwa="close-modal" aria-label="关闭">✕</button></div>' +
      '<div class="ps-status-grid">' +
      '<div><span>当前版本</span><b>v' + escapeHtml(APP_VERSION) + '</b></div>' +
      '<div><span>网络状态</span><b id="ps-pwa-net-val" class="' + (online ? 'is-mint' : 'is-coral') + '">' + (online ? '在线' : '离线') + '</b></div>' +
      '<div><span>离线缓存</span><b id="ps-pwa-cache-val" class="is-mint">' + escapeHtml(cacheStatusText()) + '</b></div>' +
      '<div><span>运行模式</span><b>' + (standalone ? '独立应用' : '浏览器') + '</b></div></div>' +
      '<section class="ps-section' + (focusSection === 'update' ? ' is-focus' : '') + '" id="ps-update-section"><h3>版本更新</h3><div id="ps-update-panel"></div></section>' +
      '<section class="ps-section' + (focusSection === 'install' ? ' is-focus' : '') + '"><h3>安装到桌面</h3>' + installHint + '</section>' +
      '<section class="ps-section"><h3>跨域名存档迁移（本地备份）</h3>' +
      '<p class="ps-muted">在 GitHub Pages、Cloudflare Pages、EdgeOne 等不同网址间切换时，可导出并恢复代号、单机进度、祈祷偏好与设置（当前已保存 ' + bundle.count + ' 项）。</p>' +
      '<div class="ps-row"><button type="button" class="ps-btn-sec" data-pwa="export-file">导出备份文件 (.json)</button><button type="button" class="ps-btn-sec" data-pwa="copy-backup">复制迁移文本</button></div>' +
      '<div class="ps-import-area"><label class="ps-file-btn">选择备份文件导入<input type="file" id="ps-import-file" accept=".json,application/json" hidden /></label>' +
      '<textarea id="ps-import-text" rows="3" placeholder="或者在此粘贴迁移文本，点击下方校验…"></textarea>' +
      '<button type="button" class="ps-btn-sec ps-full" data-pwa="validate-text">校验粘贴的迁移数据</button><div id="ps-import-msg" class="ps-import-msg"></div>' + importPreviewHtml + '</div></section>';
    const fileInput = dlg.querySelector('#ps-import-file');
    if (fileInput) {
      fileInput.addEventListener('change', (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (!f) return;
        if (f.size > MAX_IMPORT_BYTES) { setImportMsg('文件超过 512 KB 安全上限，已拒绝读取。', true); return; }
        const reader = new FileReader();
        reader.onload = () => handleImportValidation(String(reader.result || ''));
        reader.onerror = () => setImportMsg('文件读取失败，请重试。', true);
        reader.readAsText(f, 'utf-8');
      });
    }
    if (window.PulseUpdater && window.PulseUpdater.mountManager) {
      window.PulseUpdater.mountManager(dlg.querySelector('#ps-update-panel'));
    } else {
      const host = dlg.querySelector('#ps-update-panel');
      if (host) host.innerHTML = '<p class="ps-muted">更新器脚本尚未加载；当前版本 v' + escapeHtml(APP_VERSION) + '。可打开 <a href="./repair.html">更新救援页</a>。</p>';
    }
    syncPwaStatus();
  }
  function setImportMsg(text, isError) {
    const el = document.getElementById('ps-import-msg');
    if (!el) return;
    el.textContent = text;
    el.className = 'ps-import-msg ' + (isError ? 'is-err' : 'is-ok');
  }
  function handleImportValidation(rawText) {
    const res = validateSaveBundle(rawText);
    if (!res.ok) { pendingImportResult = null; renderManagerModal(); setImportMsg(res.error, true); return; }
    pendingImportResult = res;
    renderManagerModal();
    setImportMsg('校验通过！请确认下方内容后点击恢复。', false);
  }
  function exportBackupFile() {
    const bundle = buildSaveBundle(window.localStorage);
    if (bundle.count === 0) { setImportMsg('当前还没有可导出的本地存档或设置。', true); return; }
    const json = JSON.stringify(bundle, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    a.href = url; a.download = 'pulse-strike-save-' + stamp + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setImportMsg('已导出备份文件（含 ' + bundle.count + ' 项数据与完整性校验码）。', false);
  }
  async function copyBackupText() {
    const bundle = buildSaveBundle(window.localStorage);
    if (bundle.count === 0) { setImportMsg('当前还没有可复制的本地存档或设置。', true); return; }
    const json = JSON.stringify(bundle);
    try { await navigator.clipboard.writeText(json); setImportMsg('已复制迁移文本到剪贴板，可在新域名中粘贴导入。', false); }
    catch {
      const ta = document.getElementById('ps-import-text');
      if (ta) { ta.value = json; ta.select(); setImportMsg('浏览器未开放自动剪贴板，已将迁移文本填入下方框中，请手动全选复制。', false); }
    }
  }
  function openManager(focusSection) {
    pendingImportResult = null;
    const dlg = ensureModal();
    renderManagerModal(focusSection);
    if (!dlg.open) dlg.showModal();
    if (focusSection === 'update') setTimeout(() => { const s = document.getElementById('ps-update-section'); if (s) s.scrollIntoView({ block: 'start' }); }, 30);
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pwa]');
    if (!btn) return;
    const act = btn.dataset.pwa;
    if (act === 'close-modal') { const dlg = document.getElementById('ps-pwa-modal'); if (dlg) dlg.close(); }
    else if (act === 'install-now') triggerInstall();
    else if (act === 'export-file') exportBackupFile();
    else if (act === 'copy-backup') copyBackupText();
    else if (act === 'validate-text') { const ta = document.getElementById('ps-import-text'); handleImportValidation(ta ? ta.value : ''); }
    else if (act === 'cancel-import') { pendingImportResult = null; renderManagerModal(); }
    else if (act === 'confirm-import') {
      if (!pendingImportResult || !pendingImportResult.ok) return;
      if (isInActiveBattle()) { setImportMsg('当前正在对局中，请返回标题页后再导入。', true); return; }
      applySaveData(window.localStorage, pendingImportResult.data);
      pendingImportResult = null;
      const dlg = document.getElementById('ps-pwa-modal'); if (dlg) dlg.close();
      showCachePill('存档导入成功，正在刷新界面…', null, true, false);
      setTimeout(() => window.location.reload(), 650);
    }
  });

  window.addEventListener('online', () => { updateNetworkPill(true); syncPwaStatus(); });
  window.addEventListener('offline', () => { updateNetworkPill(true); syncPwaStatus(); });
  window.addEventListener('ps:screen-change', () => { syncPwaStatus(); });
  if (window.PulseUpdater && window.PulseUpdater.onStateChange) window.PulseUpdater.onStateChange(() => { syncPwaStatus(); });

  window.PulsePWA = {
    version: APP_VERSION,
    openManager,
    triggerInstall,
    checkForUpdates: () => (window.PulseUpdater ? window.PulseUpdater.checkNow() : Promise.resolve()),
    retryUpdate: () => (window.PulseUpdater ? window.PulseUpdater.retry() : Promise.resolve()),
    isInActiveBattle,
    isStandalone,
    cacheStatusText
  };

  watchBootComplete();
  updateNetworkPill(false);
})(typeof globalThis !== 'undefined' ? globalThis : this);
