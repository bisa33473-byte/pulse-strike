/* Pulse Strike (焦土战线) — PWA Lifecycle, Offline UX, Non-Blocking Updates & Safe Save Migration
 * Pure static vanilla JS, zero external dependencies, compatible with root and subpath deployments.
 */
(function (rootScope) {
  'use strict';

  const APP_VERSION = (typeof window !== 'undefined' && window.__PS_APP_VERSION__) || '6.7.6.10';
  const SAVE_SCHEMA = 1;
  const MAX_IMPORT_BYTES = 512 * 1024;
  const CHECK_INTERVAL_MS = 5 * 60 * 1000;

  // Strictly whitelisted localStorage keys belonging to Pulse Strike
  const SAVE_KEYS = [
    'ps.front2.name',
    'ps.front2.pref',
    'ps.front2.sound',
    'ps.front2.speed',
    'ps.front5.solo',
    'ps.front5.resume',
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
      if (Object.prototype.hasOwnProperty.call(obj, k)) {
        sorted[k] = obj[k];
      }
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
      } catch {
        // Ignore storage read errors
      }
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
    try {
      parsed = JSON.parse(rawText);
    } catch {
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

    // Filter strictly through SAVE_KEYS whitelist (prevents __proto__ / unknown key injection)
    const cleanData = {};
    const summary = [];
    for (const key of SAVE_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(parsed.data, key)) continue;
      const val = parsed.data[key];
      if (typeof val !== 'string') {
        return { ok: false, error: '字段 ' + key + ' 数据类型异常，已拒绝导入。' };
      }
      // Validate JSON-encoded keys parse cleanly
      if (key !== 'pulse_uid') {
        try {
          JSON.parse(val);
        } catch {
          return { ok: false, error: '字段 ' + key + ' 内容损坏，无法解析。' };
        }
      }
      cleanData[key] = val;
    }

    const expectedChecksum = computeChecksum(canonicalStringify(cleanData));
    if (typeof parsed.checksum !== 'string' || parsed.checksum !== expectedChecksum) {
      return { ok: false, error: '校验和不匹配：备份数据可能被截断或修改，已中止导入。' };
    }

    // Build human-readable summary
    if (cleanData['ps.front2.name']) {
      try {
        summary.push('代号：' + String(JSON.parse(cleanData['ps.front2.name'])).slice(0, 12));
      } catch {}
    }
    if (cleanData['ps.front5.solo']) {
      try {
        const s = JSON.parse(cleanData['ps.front5.solo']);
        if (s && s.g) summary.push('单机演练进度（第 ' + (s.g.round || 0) + ' 回合）');
      } catch {}
    }
    if (cleanData['ps.front5.resume']) {
      try {
        const r = JSON.parse(cleanData['ps.front5.resume']);
        if (r && r.id) summary.push('房间重连记录（' + r.id + '）');
      } catch {}
    }
    if (cleanData['ps.front2.pref']) summary.push('命运祈祷偏好');
    if (cleanData['ps.front2.sound'] !== undefined || cleanData['ps.front2.speed'] !== undefined) {
      summary.push('音效与动画设置');
    }
    if (cleanData['pulse_uid']) summary.push('经典模式账号标识');

    if (Object.keys(cleanData).length === 0) {
      return { ok: false, error: '该备份中没有可恢复的焦土战线数据。' };
    }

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
      if (Object.prototype.hasOwnProperty.call(cleanData, key)) {
        storage.setItem(key, cleanData[key]);
      }
    }
  }

  // Export core pure functions for Node.js unit testing
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      APP_VERSION,
      SAVE_KEYS,
      computeChecksum,
      buildSaveBundle,
      validateSaveBundle,
      applySaveData
    };
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // ==================== Runtime State ====================
  let swReg = null;
  let waitingWorker = null;
  let pendingUpdateInfo = null;
  let remoteNewVersion = null;
  let updateDismissed = false;
  let reloadingForUpdate = false;
  let deferredInstallPrompt = null;
  let lastUpdateCheck = 0;
  let cacheReady = false;
  let offlineBannerWasShown = false;
  let pendingImportResult = null;
  let updateStatusText = '';
  let updateStatusKind = '';
  let isCheckingUpdate = false;
  let isForceUpdating = false;

  const isLanMode = document.documentElement.dataset.frontLan === '1';
  const isStandalone = () =>
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;

  const isIOS = () => /iPhone|iPad|iPod/i.test(navigator.userAgent || '');

  // Strict match-protection guard: returns true if player is in Frontier battle/lobby/training OR Classic match
  function isInActiveBattle() {
    try {
      if (typeof window.__psGetFrontierState === 'function') {
        const st = window.__psGetFrontierState();
        if (st && (st.inBattle || st.training || st.playing || st.hasRoom)) return true;
        if (st && st.menu && st.menu !== 'home' && st.menu !== 'setup') return true;
      }
      // Classic mode checks
      const classicIds = ['game-container', 'briefing-overlay', 'prayer-overlay', 'talent-overlay'];
      for (const id of classicIds) {
        const el = document.getElementById(id);
        if (el && el.style.display && el.style.display !== 'none') return true;
      }
      if (typeof window.currentRoomId !== 'undefined' && window.currentRoomId) return true;
    } catch {
      // Conservative fallback: if we can't verify, assume safe only when .fhome is visible
      return !document.querySelector('#front .fhome');
    }
    return false;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[c]);
  }

  // ==================== First-Load Boot Loader ====================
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
    setTimeout(() => {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 320);
  }

  // Dismiss boot loader as soon as #field has rendered content (or fallback after 1.5s)
  function watchBootComplete() {
    setBootProgress(78, '正在展开战线界面…');
    const field = document.getElementById('field');
    if (field && field.children.length > 0) {
      requestAnimationFrame(hideBootLoader);
      return;
    }
    let tries = 0;
    const iv = setInterval(() => {
      tries++;
      if ((field && field.children.length > 0) || tries > 25) {
        clearInterval(iv);
        hideBootLoader();
      }
    }, 60);
  }

  // ==================== Floating UI Elements ====================
  function ensureRoot() {
    let container = document.getElementById('ps-pwa-root');
    if (!container) {
      container = document.createElement('div');
      container.id = 'ps-pwa-root';
      document.body.appendChild(container);
    }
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
    pill.innerHTML =
      '<span class="ps-pill-dot"></span>' +
      '<span class="ps-pill-msg">' + escapeHtml(text) + '</span>' +
      (typeof pct === 'number' && !done && !failed
        ? '<span class="ps-pill-pct">' + Math.round(pct) + '%</span>'
        : '');
    pill.hidden = false;
    clearTimeout(pill._t);
    if (done || failed) {
      pill._t = setTimeout(() => {
        pill.hidden = true;
      }, done ? 3200 : 5000);
    }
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
      pill.classList.add('is-offline');
      pill.classList.remove('is-online');
      pill.innerHTML = '<span class="ps-pill-dot"></span><span>离线模式 · 单机与训练可用</span>';
      pill.hidden = false;
    } else if (justChanged && offlineBannerWasShown) {
      offlineBannerWasShown = false;
      pill.classList.remove('is-offline');
      pill.classList.add('is-online');
      pill.innerHTML = '<span class="ps-pill-dot"></span><span>网络已恢复</span>';
      pill.hidden = false;
      pill._t = setTimeout(() => {
        pill.hidden = true;
      }, 2800);
      // Quietly check for updates when connectivity returns
      checkForUpdates(false);
    } else {
      pill.hidden = true;
    }
  }

  function isNewerVersion(remoteVer, localVer) {
    if (!remoteVer || typeof remoteVer !== 'string') return false;
    if (remoteVer === localVer) return false;
    const a = remoteVer.split('.').map((n) => parseInt(n, 10));
    const b = String(localVer || '').split('.').map((n) => parseInt(n, 10));
    if (a.some(Number.isNaN) || b.some(Number.isNaN)) return remoteVer !== localVer;
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      const av = a[i] || 0;
      const bv = b[i] || 0;
      if (av !== bv) return av > bv;
    }
    return false;
  }

  function isManagerOpen() {
    const dlg = document.getElementById('ps-pwa-modal');
    return !!(dlg && dlg.open);
  }

  function refreshManagerIfOpen() {
    if (!isManagerOpen()) return;
    const prevTa = document.getElementById('ps-import-text');
    const draftText = prevTa ? prevTa.value : '';
    renderManagerModal();
    if (draftText) {
      const nextTa = document.getElementById('ps-import-text');
      if (nextTa) nextTa.value = draftText;
    }
  }

  function setUpdateStatus(text, kind) {
    updateStatusText = text || '';
    updateStatusKind = kind || '';
    const el = document.getElementById('ps-update-status');
    if (el) {
      el.textContent = updateStatusText;
      el.className = 'ps-update-status' + (updateStatusKind ? ' is-' + updateStatusKind : '');
      el.hidden = !updateStatusText;
    }
  }

  function syncToolbarBadge() {
    const hasNotice = !!(waitingWorker || remoteNewVersion);
    const btns = document.querySelectorAll('[data-f="pwa"]');
    btns.forEach((btn) => {
      btn.classList.toggle('ps-has-update', hasNotice);
      btn.title = hasNotice ? '发现新版本 · 点击查看更新与离线管理' : '离线、安装与存档管理';
    });
  }

  function renderUpdateBanner() {
    syncToolbarBadge();
    const root = ensureRoot();
    let bar = document.getElementById('ps-update-bar');

    // Never display intrusive update banner during active battle/lobby/training or if dismissed
    if (!waitingWorker || updateDismissed || isInActiveBattle()) {
      if (bar) bar.hidden = true;
      return;
    }

    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ps-update-bar';
      bar.className = 'ps-update-bar';
      bar.setAttribute('role', 'region');
      bar.setAttribute('aria-label', '版本更新提示');
      root.appendChild(bar);
    }

    const verLabel = pendingUpdateInfo && pendingUpdateInfo.version
      ? ' v' + escapeHtml(pendingUpdateInfo.version)
      : '';
    const notes = pendingUpdateInfo && pendingUpdateInfo.notes
      ? '<small>' + escapeHtml(pendingUpdateInfo.notes) + '</small>'
      : '<small>新版资源已在后台下载完成，切换即生效。</small>';

    bar.innerHTML =
      '<div class="ps-update-copy">' +
      '<strong>发现新版本' + verLabel + ' · 已就绪</strong>' +
      notes +
      '</div>' +
      '<div class="ps-update-actions">' +
      '<button type="button" class="ps-btn-gold" data-pwa="apply-update">立即更新</button>' +
      '<button type="button" class="ps-btn-ghost" data-pwa="dismiss-update">稍后</button>' +
      '</div>';
    bar.hidden = false;
  }

  function applyPendingUpdate() {
    if (!waitingWorker) return;
    if (isInActiveBattle()) {
      showCachePill('当前正在对局中，已为你保留更新，返回标题页即可切换', null, false, true);
      return;
    }
    const bar = document.getElementById('ps-update-bar');
    if (bar) {
      const btn = bar.querySelector('[data-pwa="apply-update"]');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '切换中…';
      }
    }
    waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  }

  // ==================== Service Worker Lifecycle ====================
  async function fetchRemoteVersionMeta(timeoutMs = 9000) {
    if (!navigator.onLine) return { meta: null, error: 'offline' };
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch('./version.json?t=' + Date.now(), {
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      });
      if (timer) clearTimeout(timer);
      if (!res.ok) return { meta: null, error: 'http_' + res.status };
      const meta = await res.json();
      if (meta && typeof meta.version === 'string') {
        pendingUpdateInfo = meta;
        if (isNewerVersion(meta.version, APP_VERSION)) {
          remoteNewVersion = meta;
        } else {
          remoteNewVersion = null;
        }
        syncToolbarBadge();
        return { meta, error: null };
      }
      return { meta: null, error: 'invalid_json' };
    } catch (err) {
      if (timer) clearTimeout(timer);
      return { meta: null, error: err && err.name === 'AbortError' ? 'timeout' : 'network' };
    }
  }

  function trackInstallingWorker(worker) {
    if (!worker || worker._psTracked) return;
    worker._psTracked = true;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') {
        if (navigator.serviceWorker.controller) {
          // Existing controller means this is a background update — new cache is 100% downloaded & ready
          waitingWorker = worker;
          updateDismissed = false;
          setUpdateStatus('新版本已下载完成，点击下方按钮即可立即切换。', 'ok');
          fetchRemoteVersionMeta().finally(() => {
            renderUpdateBanner();
            refreshManagerIfOpen();
            if (isInActiveBattle()) {
              showCachePill('新版本已下载完成，本局结束后可更新', null, true, false);
            }
          });
        } else {
          // First-time install completed
          cacheReady = true;
          showCachePill('离线资源已就绪，断网也可游玩', 100, true, false);
          refreshManagerIfOpen();
        }
      } else if (worker.state === 'redundant' && navigator.serviceWorker.controller && !waitingWorker) {
        setUpdateStatus('新版本下载中断（直连超时或丢包），已安全保留旧版，可重试或使用强制更新。', 'err');
        refreshManagerIfOpen();
      }
    });
  }

  async function forceClearAndReload() {
    if (isForceUpdating) return;
    if (isInActiveBattle()) {
      setUpdateStatus('当前处于对局中，为避免进度丢失已锁定刷新。请返回标题页后再试。', 'warn');
      showCachePill('当前正在对局中，请返回标题页后再更新', null, false, true);
      return;
    }
    if (!navigator.onLine) {
      setUpdateStatus('当前处于离线状态，无法拉取新版本，已保留现有离线缓存。', 'err');
      return;
    }

    isForceUpdating = true;
    setUpdateStatus('正在检测网络连通性（不会清除本地存档）…', 'info');
    refreshManagerIfOpen();

    // Verify server reachability BEFORE wiping caches so offline/blocked users never lose their working local cache
    const probe = await fetchRemoteVersionMeta(10000);
    if (!probe.meta) {
      isForceUpdating = false;
      setUpdateStatus('无法连接到服务器（手机无加速器直连 GitHub 可能超时），已安全保留现有离线缓存。', 'err');
      refreshManagerIfOpen();
      return;
    }

    try {
      setUpdateStatus('已连上服务器（v' + probe.meta.version + '），正在清理旧缓存并重载…', 'ok');
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((k) => k.startsWith('pulse-strike-v'))
            .map((k) => caches.delete(k).catch(() => {}))
        );
      }
      // Prime fresh index.html into HTTP cache before reloading so browser doesn't serve stale HTML
      await fetch('./index.html', { cache: 'reload', credentials: 'same-origin' }).catch(() => {});
      reloadingForUpdate = true;
      window.location.reload();
    } catch {
      isForceUpdating = false;
      setUpdateStatus('清理旧缓存失败，请稍后重试。', 'err');
      refreshManagerIfOpen();
    }
  }

  async function checkForUpdates(manual) {
    if (!swReg) {
      const msg = isLanMode ? '局域网 HTTP 模式下无需检查在线更新' : '当前环境不支持后台离线更新';
      if (manual) {
        setUpdateStatus(msg, 'warn');
        if (!isManagerOpen()) showCachePill(msg, null, false, true);
      }
      return;
    }
    if (!navigator.onLine) {
      const msg = '当前处于离线状态，联网后可检查更新';
      if (manual) {
        setUpdateStatus(msg, 'warn');
        if (!isManagerOpen()) showCachePill(msg, null, false, true);
      }
      return;
    }
    const now = Date.now();
    if (!manual && now - lastUpdateCheck < CHECK_INTERVAL_MS) return;
    if (isCheckingUpdate) return;
    lastUpdateCheck = now;
    isCheckingUpdate = true;

    try {
      if (manual) {
        setUpdateStatus('正在连接服务器检查新版本…', 'info');
        if (!isManagerOpen()) showCachePill('正在后台检查新版本…', null, false, false);
        refreshManagerIfOpen();
      }

      const [metaRes, swUpdateRes] = await Promise.all([
        fetchRemoteVersionMeta(9000),
        swReg.update().then(() => ({ ok: true })).catch((err) => ({ ok: false, err }))
      ]);

      if (swReg.waiting) {
        waitingWorker = swReg.waiting;
        updateDismissed = false;
        renderUpdateBanner();
        const verTag = (metaRes.meta && metaRes.meta.version) ? ' v' + metaRes.meta.version : '';
        setUpdateStatus('新版本' + verTag + ' 已下载就绪，点击下方按钮立即切换。', 'ok');
        if (manual && !isManagerOpen()) showCachePill('新版本已下载就绪，可点击立即更新', null, true, false);
      } else if (swReg.installing) {
        trackInstallingWorker(swReg.installing);
        setUpdateStatus('检测到新版本，正在后台下载核心文件…', 'info');
        if (manual && !isManagerOpen()) showCachePill('检测到新版本，正在后台静默下载…', null, false, false);
      } else if (metaRes.meta && isNewerVersion(metaRes.meta.version, APP_VERSION)) {
        remoteNewVersion = metaRes.meta;
        syncToolbarBadge();
        const msg = '发现远端新版本 v' + metaRes.meta.version + '，但浏览器缓存尚未同步，可点击下方「强制清理旧缓存并更新」（不丢存档）。';
        setUpdateStatus(msg, 'warn');
        if (manual && !isManagerOpen()) showCachePill('发现远端新版本 v' + metaRes.meta.version + '，请打开管理面板更新', null, false, true);
      } else if (metaRes.error || !swUpdateRes.ok) {
        const msg = '连接更新服务器超时或失败（手机无加速器直连 GitHub 可能受限），已保留当前版本。';
        if (manual) {
          setUpdateStatus(msg, 'err');
          if (!isManagerOpen()) showCachePill('连接更新服务器超时，已继续使用当前版本', null, false, true);
        }
      } else if (manual) {
        remoteNewVersion = null;
        syncToolbarBadge();
        setUpdateStatus('当前已是最新版本 v' + APP_VERSION, 'ok');
        if (!isManagerOpen()) showCachePill('当前已是最新版本 v' + APP_VERSION, null, true, false);
      }
    } finally {
      isCheckingUpdate = false;
      refreshManagerIfOpen();
    }
  }

  async function initServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    // Skip SW registration on insecure LAN HTTP (browsers block SW outside HTTPS/localhost)
    if (!window.isSecureContext) return;

    navigator.serviceWorker.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || msg.type !== 'PS_CACHE_PROGRESS') return;
      const pct = msg.total > 0 ? (msg.loaded / msg.total) * 100 : 0;
      const isUpdate = !!navigator.serviceWorker.controller;
      if (msg.status === 'downloading') {
        if (!isUpdate) {
          showCachePill('正在缓存离线资源', pct, false, false);
        } else {
          setUpdateStatus('正在后台下载新版本资源（' + msg.loaded + '/' + msg.total + '）…', 'info');
        }
      } else if (msg.status === 'ready') {
        cacheReady = true;
        if (!isUpdate) {
          showCachePill('已支持完全离线运行', 100, true, false);
        } else {
          setUpdateStatus('新版本资源已下载完成，准备切换…', 'ok');
        }
      } else if (msg.status === 'failed') {
        if (isUpdate) {
          setUpdateStatus('新版本下载中断（直连超时），已安全保留旧版，可重试或使用强制更新。', 'err');
        }
        if (!isManagerOpen()) {
          showCachePill(isUpdate ? '新版本下载中断，已安全保留旧版' : '离线缓存未完成，联网刷新将自动重试', null, false, true);
        }
      }
    });

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadingForUpdate) return;
      // Double-guard: only reload when user explicitly initiated update outside battle
      if (isInActiveBattle()) return;
      reloadingForUpdate = true;
      window.location.reload();
    });

    try {
      swReg = await navigator.serviceWorker.register('./sw.js', {
        scope: './',
        updateViaCache: 'none'
      });

      if (swReg.active && navigator.serviceWorker.controller) {
        cacheReady = true;
      }

      if (swReg.waiting) {
        waitingWorker = swReg.waiting;
        fetchRemoteVersionMeta().finally(renderUpdateBanner);
      }

      if (swReg.installing) {
        trackInstallingWorker(swReg.installing);
      }

      swReg.addEventListener('updatefound', () => {
        trackInstallingWorker(swReg.installing);
      });

      // Delayed background check so first paint & game init are never delayed
      setTimeout(() => checkForUpdates(false), 4500);
    } catch {
      // Fail gracefully without affecting gameplay
    }
  }

  // ==================== Install Prompt ====================
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    syncToolbarBadge();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    showCachePill('已成功安装到桌面，可独立窗口启动', null, true, false);
    const dlg = document.getElementById('ps-pwa-modal');
    if (dlg && dlg.open) renderManagerModal();
  });

  async function triggerInstall() {
    if (isStandalone()) {
      showCachePill('当前已处于桌面独立应用模式', null, true, false);
      return;
    }
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          deferredInstallPrompt = null;
        }
      } catch {}
      return;
    }
    // Show inline install instructions inside the modal
    openManager('install');
  }

  // ==================== PWA & Save Migration Modal ====================
  function ensureModal() {
    let dlg = document.getElementById('ps-pwa-modal');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'ps-pwa-modal';
      dlg.className = 'ps-pwa-modal';
      document.body.appendChild(dlg);
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg) dlg.close();
      });
    }
    return dlg;
  }

  function renderManagerModal(focusSection) {
    const dlg = ensureModal();
    const online = navigator.onLine;
    const standalone = isStandalone();
    const inBattle = isInActiveBattle();
    const bundle = buildSaveBundle(window.localStorage);

    const cacheStatusText = !('serviceWorker' in navigator) || !window.isSecureContext
      ? (isLanMode ? '局域网直连（未启用 SW）' : '浏览器不支持离线缓存')
      : cacheReady || (swReg && swReg.active)
        ? '已就绪 · 断网可运行'
        : '首次缓存准备中';

    const installHint = standalone
      ? '<p class="ps-muted">你已通过独立应用窗口运行焦土战线。</p>'
      : deferredInstallPrompt
        ? '<p class="ps-muted">可将焦土战线安装到手机主屏幕或电脑桌面，获得全屏独立窗口与更快启动体验。</p>' +
          '<button type="button" class="ps-btn-gold ps-full" data-pwa="install-now">安装到桌面 / 主屏幕</button>'
        : isIOS()
          ? '<div class="ps-guide-box"><strong>iPhone / iPad 安装步骤（Safari）</strong><ol><li>点击浏览器底部的「分享」按钮（方框带向上箭头）</li><li>向下滑动并点击「添加到主屏幕」</li><li>点击右上角「添加」，即可从桌面独立窗口启动</li></ol></div>'
          : '<div class="ps-guide-box"><strong>桌面 / 手机安装指引</strong><p>点击浏览器地址栏右侧的安装图标，或在浏览器右上角菜单中选择「安装焦土战线 / 添加到主屏幕」即可独立窗口运行。</p></div>';

    const statusLine = '<div id="ps-update-status" class="ps-update-status' +
      (updateStatusKind ? ' is-' + updateStatusKind : '') + '"' +
      (updateStatusText ? '' : ' hidden') + '>' +
      escapeHtml(updateStatusText) +
      '</div>';

    const updateBlock = waitingWorker
      ? '<div class="ps-update-box"><strong>发现新版本' +
        (pendingUpdateInfo?.version ? ' v' + escapeHtml(pendingUpdateInfo.version) : '') +
        '（已下载完成）</strong>' +
        (pendingUpdateInfo?.notes ? '<p>' + escapeHtml(pendingUpdateInfo.notes) + '</p>' : '') +
        (inBattle
          ? '<p class="ps-warn-text">当前处于对局中，为避免进度丢失已锁定刷新。请返回标题页后再点击更新。</p>'
          : '<button type="button" class="ps-btn-gold ps-full" data-pwa="apply-update">立即切换到新版本</button>') +
        '</div>' + statusLine
      : remoteNewVersion
        ? '<div class="ps-update-box"><strong>检测到远端新版本 v' +
          escapeHtml(remoteNewVersion.version) +
          '</strong>' +
          (remoteNewVersion.notes ? '<p>' + escapeHtml(remoteNewVersion.notes) + '</p>' : '') +
          (inBattle
            ? '<p class="ps-warn-text">当前处于对局中，请返回标题页后再执行更新。</p>'
            : '<div class="ps-row">' +
              '<button type="button" class="ps-btn-sec" data-pwa="check-update"' + (isCheckingUpdate ? ' disabled' : '') + '>' + (isCheckingUpdate ? '检查中…' : '重试后台下载') + '</button>' +
              '<button type="button" class="ps-btn-gold" data-pwa="force-update"' + (isForceUpdating ? ' disabled' : '') + '>' + (isForceUpdating ? '清理中…' : '强制清理旧缓存并更新') + '</button>' +
              '</div>') +
          '</div>' + statusLine
        : '<div class="ps-row">' +
          '<button type="button" class="ps-btn-sec" data-pwa="check-update"' + (isCheckingUpdate ? ' disabled' : '') + '>' + (isCheckingUpdate ? '检查中…' : '后台检查新版本') + '</button>' +
          '<button type="button" class="ps-btn-ghost" data-pwa="force-update"' + (isForceUpdating || inBattle ? ' disabled' : '') + '>清理缓存强刷（保留存档）</button>' +
          '</div>' + statusLine;

    const importPreviewHtml = pendingImportResult
      ? '<div class="ps-import-preview">' +
        '<strong>已通过安全校验 · 待恢复内容：</strong>' +
        '<ul>' + pendingImportResult.summary.map((s) => '<li>' + escapeHtml(s) + '</li>').join('') + '</ul>' +
        (inBattle
          ? '<p class="ps-warn-text">当前正在对局中，请先返回标题页再确认写入存档。</p>'
          : '<div class="ps-row"><button type="button" class="ps-btn-gold" data-pwa="confirm-import">确认覆盖并恢复</button><button type="button" class="ps-btn-ghost" data-pwa="cancel-import">取消</button></div>') +
        '</div>'
      : '';

    dlg.innerHTML =
      '<div class="ps-modal-head">' +
      '<h2>离线部署与数据管理</h2>' +
      '<button type="button" class="ps-close-btn" data-pwa="close-modal" aria-label="关闭">✕</button>' +
      '</div>' +
      '<div class="ps-status-grid">' +
      '<div><span>当前版本</span><b>v' + escapeHtml(APP_VERSION) + '</b></div>' +
      '<div><span>网络状态</span><b class="' + (online ? 'is-mint' : 'is-coral') + '">' + (online ? '在线' : '离线') + '</b></div>' +
      '<div><span>离线缓存</span><b class="is-mint">' + escapeHtml(cacheStatusText) + '</b></div>' +
      '<div><span>运行模式</span><b>' + (standalone ? '独立应用' : '浏览器') + '</b></div>' +
      '</div>' +
      '<section class="ps-section">' +
      '<h3>版本更新</h3>' +
      updateBlock +
      '</section>' +
      '<section class="ps-section' + (focusSection === 'install' ? ' is-focus' : '') + '">' +
      '<h3>安装到桌面</h3>' +
      installHint +
      '</section>' +
      '<section class="ps-section">' +
      '<h3>跨域名存档迁移（本地备份）</h3>' +
      '<p class="ps-muted">在 GitHub Pages、Cloudflare Pages、EdgeOne 等不同网址间切换时，可导出并恢复代号、单机进度、祈祷偏好与设置（当前已保存 ' + bundle.count + ' 项）。</p>' +
      '<div class="ps-row">' +
      '<button type="button" class="ps-btn-sec" data-pwa="export-file">导出备份文件 (.json)</button>' +
      '<button type="button" class="ps-btn-sec" data-pwa="copy-backup">复制迁移文本</button>' +
      '</div>' +
      '<div class="ps-import-area">' +
      '<label class="ps-file-btn">选择备份文件导入<input type="file" id="ps-import-file" accept=".json,application/json" hidden /></label>' +
      '<textarea id="ps-import-text" rows="3" placeholder="或者在此粘贴迁移文本，点击下方校验…"></textarea>' +
      '<button type="button" class="ps-btn-sec ps-full" data-pwa="validate-text">校验粘贴的迁移数据</button>' +
      '<div id="ps-import-msg" class="ps-import-msg"></div>' +
      importPreviewHtml +
      '</div>' +
      '</section>';

    const fileInput = dlg.querySelector('#ps-import-file');
    if (fileInput) {
      fileInput.addEventListener('change', (ev) => {
        const f = ev.target.files && ev.target.files[0];
        if (!f) return;
        if (f.size > MAX_IMPORT_BYTES) {
          setImportMsg('文件超过 512 KB 安全上限，已拒绝读取。', true);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => handleImportValidation(String(reader.result || ''));
        reader.onerror = () => setImportMsg('文件读取失败，请重试。', true);
        reader.readAsText(f, 'utf-8');
      });
    }
  }

  function setImportMsg(text, isError) {
    const el = document.getElementById('ps-import-msg');
    if (!el) return;
    el.textContent = text;
    el.className = 'ps-import-msg ' + (isError ? 'is-err' : 'is-ok');
  }

  function handleImportValidation(rawText) {
    const res = validateSaveBundle(rawText);
    if (!res.ok) {
      pendingImportResult = null;
      renderManagerModal();
      setImportMsg(res.error, true);
      return;
    }
    pendingImportResult = res;
    renderManagerModal();
    setImportMsg('校验通过！请确认下方内容后点击恢复。', false);
  }

  function exportBackupFile() {
    const bundle = buildSaveBundle(window.localStorage);
    if (bundle.count === 0) {
      setImportMsg('当前还没有可导出的本地存档或设置。', true);
      return;
    }
    const json = JSON.stringify(bundle, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    a.href = url;
    a.download = 'pulse-strike-save-' + stamp + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setImportMsg('已导出备份文件（含 ' + bundle.count + ' 项数据与完整性校验码）。', false);
  }

  async function copyBackupText() {
    const bundle = buildSaveBundle(window.localStorage);
    if (bundle.count === 0) {
      setImportMsg('当前还没有可复制的本地存档或设置。', true);
      return;
    }
    const json = JSON.stringify(bundle);
    try {
      await navigator.clipboard.writeText(json);
      setImportMsg('已复制迁移文本到剪贴板，可在新域名中粘贴导入。', false);
    } catch {
      const ta = document.getElementById('ps-import-text');
      if (ta) {
        ta.value = json;
        ta.select();
        setImportMsg('浏览器未开放自动剪贴板，已将迁移文本填入下方框中，请手动全选复制。', false);
      }
    }
  }

  function openManager(focusSection) {
    pendingImportResult = null;
    const dlg = ensureModal();
    renderManagerModal(focusSection);
    if (!dlg.open) dlg.showModal();
  }

  // ==================== Global Event Delegation ====================
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pwa]');
    if (!btn) return;
    const act = btn.dataset.pwa;

    if (act === 'close-modal') {
      const dlg = document.getElementById('ps-pwa-modal');
      if (dlg) dlg.close();
    } else if (act === 'apply-update') {
      applyPendingUpdate();
    } else if (act === 'dismiss-update') {
      updateDismissed = true;
      renderUpdateBanner();
    } else if (act === 'check-update') {
      checkForUpdates(true);
    } else if (act === 'force-update') {
      forceClearAndReload();
    } else if (act === 'install-now') {
      triggerInstall();
    } else if (act === 'export-file') {
      exportBackupFile();
    } else if (act === 'copy-backup') {
      copyBackupText();
    } else if (act === 'validate-text') {
      const ta = document.getElementById('ps-import-text');
      handleImportValidation(ta ? ta.value : '');
    } else if (act === 'cancel-import') {
      pendingImportResult = null;
      renderManagerModal();
    } else if (act === 'confirm-import') {
      if (!pendingImportResult || !pendingImportResult.ok) return;
      if (isInActiveBattle()) {
        setImportMsg('当前正在对局中，请返回标题页后再导入。', true);
        return;
      }
      applySaveData(window.localStorage, pendingImportResult.data);
      pendingImportResult = null;
      const dlg = document.getElementById('ps-pwa-modal');
      if (dlg) dlg.close();
      showCachePill('存档导入成功，正在刷新界面…', null, true, false);
      setTimeout(() => window.location.reload(), 650);
    }
  });

  window.addEventListener('online', () => updateNetworkPill(true));
  window.addEventListener('offline', () => updateNetworkPill(true));
  window.addEventListener('ps:screen-change', () => {
    renderUpdateBanner();
    syncToolbarBadge();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkForUpdates(false);
    }
  });

  // Expose public API for script.js UI buttons
  window.PulsePWA = {
    version: APP_VERSION,
    openManager,
    triggerInstall,
    checkForUpdates: () => checkForUpdates(true),
    isInActiveBattle,
    isStandalone
  };

  // Boot sequence
  watchBootComplete();
  updateNetworkPill(false);
  initServiceWorker();
})(typeof globalThis !== 'undefined' ? globalThis : this);
