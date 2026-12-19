/* Pulse Strike (焦土战线) — Unified automatic updater (v8.2.0)
 *
 * One state machine owns checking, background download, cache verification, safe activation and reload.
 * It deliberately does NOT own cache writes: sw.js writes/verifies file-by-file and publishes real progress
 * in Cache Storage (__ps_progress__). This page reads that journal and listens for PS_UPDATE messages, so
 * progress remains truthful after tab switching / page reload and never says "19/19" before files are written.
 */
(function (global) {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const APP_VERSION = window.__PS_APP_VERSION__ || '8.2.0';
  const IS_LAN = document.documentElement.dataset.frontLan === '1';
  const SW_URL = './sw.js';
  const VERSION_URL = './version.json';
  const CACHE_PREFIX = 'pulse-strike-v';
  const PROGRESS_KEY = '__ps_progress__';
  const META_KEY = '__ps_meta__';
  const CHECK_TIMEOUT = 9000;
  const SW_WAIT_TIMEOUT = 190000;
  const RETRY_COOLDOWN_MS = 12000;
  const RELOAD_GUARD_MS = 120000;
  const RELOAD_GUARD_KEY = 'ps.update.reloadGuard.v1';
  const STARTUP_DELAY_MS = 900;

  let phase = 'idle'; // idle | checking | downloading | writing | verifying | activating | completed | failed
  let target = null; // {version, build, notes}
  let error = null; // {code, message, file?, httpStatus?}
  let progress = emptyProgress();
  let waitingForSafe = false;
  let deferredWorker = null;
  let deferredActive = false;
  let activeTask = null;
  let manualQueued = false;
  let reg = null;
  let swListenersBound = false;
  let stateListeners = [];
  let safeTimer = null;
  let activationTimer = null;
  let lastCheckAt = 0;
  let lastCheckOk = null;
  let lastCheckMessage = '';
  let lastCheckStartedAt = 0;
  let lastSwMessage = null;
  let dismissedFailure = false;
  let failureBarDismissedAt = 0;
  let miniTimer = null;
  let notice = '';
  let managerHost = null;
  let reloading = false;
  let bootTime = Date.now();
  let lastCheckReason = '';
  let reloadBlocked = false;

  function emptyProgress() {
    return { verified: 0, total: 0, reused: 0, downloaded: 0, written: 0, file: '', phase: '', updatedAt: 0, build: '', notes: '' };
  }

  function makeError(code, message, extra) {
    const e = new Error(message || code);
    e.code = code || 'update_failed';
    if (extra) Object.assign(e, extra);
    return e;
  }

  // ---------- version helpers (support 1–4 numeric parts; reject garbage; never downgrade) ----------
  function parseVersion(raw) {
    if (typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!/^\d{1,6}(?:\.\d{1,6}){1,3}$/.test(s)) return null;
    return s.split('.').map((x) => Number(x));
  }
  function compareVersions(a, b) {
    const x = parseVersion(a), y = parseVersion(b);
    if (!x || !y) return null;
    const n = Math.max(x.length, y.length);
    for (let i = 0; i < n; i++) {
      const av = x[i] || 0, bv = y[i] || 0;
      if (av !== bv) return av > bv ? 1 : -1;
    }
    return 0;
  }
  function isNewerVersion(remote, local) {
    const c = compareVersions(remote, local);
    return c === 1;
  }

  // ---------- convenience ----------
  const isSecureSw = () =>
    'serviceWorker' in navigator && !!window.isSecureContext && !IS_LAN &&
    (location.protocol === 'https:' || location.protocol === 'http:');
  const isOnline = () => navigator.onLine !== false;
  function isInActiveBattle() {
    try {
      if (typeof window.__psGetFrontierState === 'function') {
        const st = window.__psGetFrontierState();
        if (st && (st.inBattle || st.training || st.playing || st.hasRoom)) return true;
        if (st && st.menu && st.menu !== 'home' && st.menu !== 'setup') return true;
      }
      const classicIds = ['game-container', 'briefing-overlay', 'prayer-overlay', 'talent-overlay'];
      for (const id of classicIds) {
        const el = document.getElementById(id);
        if (el && el.style.display && el.style.display !== 'none') return true;
      }
      if (typeof window.currentRoomId !== 'undefined' && window.currentRoomId) return true;
    } catch {
      return !document.querySelector('#front .fhome');
    }
    return false;
  }
  function cacheScope() {
    try { return reg && reg.scope ? reg.scope : new URL('./', location.href).href; } catch { return new URL('./', location.href).href; }
  }
  function cacheKey(name) { return new URL('./' + name, cacheScope()).href; }
  function cacheNameFor(version) { return CACHE_PREFIX + version; }
  function basename(url) {
    try { return new URL(url, location.href).pathname.split('/').pop() || url; } catch { return String(url || ''); }
  }
  const escapeHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function stateSnapshot() {
    return {
      currentVersion: APP_VERSION,
      latestVersion: target ? target.version : (lastCheckOk && lastCheckMessage ? APP_VERSION : ''),
      phase, target: target ? { ...target } : null, error: error ? { ...error } : null,
      progress: { ...progress }, waitingForSafe, activeTask: !!activeTask,
      lastCheckAt, lastCheckOk, lastCheckMessage, lastCheckReason, online: isOnline(),
      inBattle: isInActiveBattle(), reloadBlocked, notice,
      supported: isSecureSw(), lan: IS_LAN
    };
  }
  function emitState() {
    const snap = stateSnapshot();
    for (const fn of stateListeners.slice()) {
      try { fn(snap); } catch {}
    }
    render();
  }
  function onStateChange(fn) {
    if (typeof fn !== 'function') return () => {};
    stateListeners.push(fn);
    return () => { stateListeners = stateListeners.filter((x) => x !== fn); };
  }

  function setPhase(next) {
    if (phase === next) return;
    phase = next;
    emitState();
  }
  function setError(err, stage) {
    if (!err) { error = null; return; }
    error = {
      code: err.code || 'update_failed', message: err.message || String(err),
      file: err.file || '', httpStatus: err.httpStatus || 0, stage: stage || ''
    };
  }

  // ---------- safe reload guard ----------
  function readReloadGuard() {
    try {
      const raw = sessionStorage.getItem(RELOAD_GUARD_KEY);
      if (!raw) return null;
      const g = JSON.parse(raw);
      if (!g || typeof g.to !== 'string' || !Number.isFinite(g.at)) return null;
      if (Date.now() - g.at > RELOAD_GUARD_MS * 2) return null;
      return g;
    } catch { return null; }
  }
  function writeReloadGuard(to) {
    try { sessionStorage.setItem(RELOAD_GUARD_KEY, JSON.stringify({ from: APP_VERSION, to, at: Date.now() })); } catch {}
  }
  function clearReloadGuard() {
    try { sessionStorage.removeItem(RELOAD_GUARD_KEY); } catch {}
  }
  function handleReloadGuardOnBoot() {
    const guard = readReloadGuard();
    if (!guard) return;
    if (compareVersions(guard.to, APP_VERSION) <= 0) {
      clearReloadGuard();
      if (guard.to === APP_VERSION && APP_VERSION !== guard.from) {
        notice = '已更新到 v' + APP_VERSION;
        showMini(notice, 'ok', 4200);
      }
      return;
    }
    // The previous page asked to reload into guard.to, but this page is still old.
    if (Date.now() - guard.at < RELOAD_GUARD_MS) {
      reloadBlocked = true;
      setError(makeError('reload_loop', '新版已下载，但页面仍停留在旧版本。为避免循环刷新已暂停自动切换；请点“重试”，或打开更新救援页。'), 'activate');
      phase = 'failed';
    } else {
      clearReloadGuard();
    }
  }

  // ---------- service worker registration / messages ----------
  function askWorkerVersion(worker) {
    return new Promise((resolve) => {
      if (!worker || typeof worker.postMessage !== 'function') return resolve(null);
      let done = false;
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v || null); };
      const timer = setTimeout(() => finish(null), 1400);
      try {
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => finish(e.data && e.data.version);
        worker.postMessage({ type: 'GET_SW_VERSION' }, [ch.port2]);
      } catch { finish(null); }
    });
  }
  async function askWorkerMeta(worker) {
    return new Promise((resolve) => {
      if (!worker) return resolve(null);
      let done = false;
      const finish = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v || null); };
      const timer = setTimeout(() => finish(null), 1400);
      try {
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => finish(e.data && e.data.meta);
        worker.postMessage({ type: 'GET_CACHE_META' }, [ch.port2]);
      } catch { finish(null); }
    });
  }

  async function readCacheJson(cacheName, relKey) {
    if (!('caches' in window)) return null;
    try {
      if (!(await caches.has(cacheName))) return null;
      const cache = await caches.open(cacheName);
      const res = await cache.match(cacheKey(relKey));
      if (!res) return null;
      return await res.json();
    } catch { return null; }
  }
  async function readProgress(version) {
    const p = await readCacheJson(cacheNameFor(version), PROGRESS_KEY);
    return p && p.version === version ? p : null;
  }
  async function readMeta(version) {
    const m = await readCacheJson(cacheNameFor(version), META_KEY);
    return m && m.version === version && m.committed ? m : null;
  }
  async function cachedVersions() {
    if (!('caches' in window)) return [];
    try {
      return (await caches.keys()).filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => k.slice(CACHE_PREFIX.length));
    } catch { return []; }
  }

  function bindSwListeners() {
    if (swListenersBound || !('serviceWorker' in navigator)) return;
    swListenersBound = true;
    navigator.serviceWorker.addEventListener('message', (event) => {
      const d = event.data;
      if (!d || d.type !== 'PS_UPDATE' || typeof d.version !== 'string') return;
      lastSwMessage = d;
      if (!target || d.version !== target.version) return;
      applySwProgress(d);
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (phase === 'activating' && target) {
        if (!isInActiveBattle()) { reloading = true; finishActivation(); }
        else {
          waitingForSafe = true;
          startSafeWatcher();
          emitState();
        }
      }
    });
  }

  async function ensureRegistration(forceNewUrl) {
    if (!isSecureSw()) throw makeError('sw_unsupported', IS_LAN ? '局域网模式不检查在线更新。' : '当前浏览器或连接不支持离线更新（需 HTTPS）。');
    if (!navigator.serviceWorker) throw makeError('sw_unsupported', '当前浏览器不支持 Service Worker。');
    const url = forceNewUrl ? SW_URL + '?r=' + Date.now() : SW_URL;
    const r = await navigator.serviceWorker.register(url, { scope: './', updateViaCache: 'none' });
    if (!reg) reg = r;
    return reg;
  }

  // ---------- remote version ----------
  async function fetchRemoteMeta() {
    if (!isOnline()) throw makeError('offline', '当前离线，联网后会自动检查更新。');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CHECK_TIMEOUT);
    try {
      const res = await fetch(VERSION_URL + '?t=' + Date.now() + '-' + Math.random().toString(36).slice(2), {
        cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: ctrl.signal
      });
      if (!res.ok) throw makeError('version_http', '版本检查失败（HTTP ' + res.status + '），已保留当前版本。', { httpStatus: res.status });
      const text = await res.text();
      let meta;
      try { meta = JSON.parse(text); } catch { throw makeError('version_invalid', '远端版本文件格式异常，已忽略本次更新。'); }
      if (!meta || parseVersion(meta.version) === null) throw makeError('version_invalid', '远端版本号格式无效，已忽略本次更新。');
      return { version: String(meta.version).trim(), build: String(meta.build || ''), notes: String(meta.notes || '') };
    } catch (e) {
      if (e && e.name === 'AbortError') throw makeError('version_timeout', '检查版本超时，请稍后重试。');
      if (e && e.code) throw e;
      throw makeError('version_network', '无法连接更新服务器，已保留当前版本。');
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- progress adoption ----------
  function applySwProgress(d) {
    if (!d || !target || d.version !== target.version) return;
    if (d.phase) progress.phase = d.phase;
    if (Number.isFinite(d.verified)) progress.verified = d.verified;
    if (Number.isFinite(d.total)) progress.total = d.total;
    if (Number.isFinite(d.reused)) progress.reused = d.reused;
    if (Number.isFinite(d.downloaded)) progress.downloaded = d.downloaded;
    if (Number.isFinite(d.written)) progress.written = d.written;
    if (d.build) progress.build = d.build;
    if (d.notes) progress.notes = d.notes;
    if (d.file) progress.file = d.file;
    progress.updatedAt = d.updatedAt || Date.now();
    if (d.state === 'failed' || (d.error && d.state !== 'installed')) {
      const e = d.error || makeError('install_failed', '更新失败，请重试。');
      setError(e, 'install');
      phase = 'failed';
      waitingForSafe = false;
      emitState();
      return;
    }
    if (d.state === 'installed' || d.phase === 'completed') {
      if (phase !== 'activating') phase = 'activating';
      emitState();
      return;
    }
    if (phasesActive()) {
      const mapped = d.phase === 'writing' ? 'writing' : d.phase === 'verifying' ? 'verifying' : d.state === 'checking' ? 'checking' : 'downloading';
      if (phase !== mapped) phase = mapped;
    }
    emitState();
  }
  function phasesActive() {
    return phase === 'checking' || phase === 'downloading' || phase === 'writing' || phase === 'verifying' || phase === 'activating';
  }
  async function refreshFromJournal(version) {
    const p = await readProgress(version);
    if (p) applySwProgress(Object.assign({ version }, p));
    return p;
  }

  // ---------- task orchestration ----------
  function checkNow(opts) {
    opts = opts || {};
    const manual = !!opts.manual;
    const reason = opts.reason || (manual ? 'manual' : 'auto');
    if (IS_LAN || !isSecureSw()) {
      lastCheckMessage = IS_LAN ? '局域网模式无需在线检查更新。' : '当前连接不支持 Service Worker 更新（需 HTTPS）。';
      if (manual) miniMessage(lastCheckMessage, 'info', 3200);
      return Promise.resolve();
    }
    if (activeTask) {
      if (manual) manualQueued = true;
      return activeTask;
    }
    if (reloading) return Promise.resolve();
    if (phase === 'activating' && waitingForSafe) {
      if (manual) {
        miniMessage(isInActiveBattle() ? '新版已下载，本局结束后自动切换。' : '正在切换到新版本…', 'info');
      }
      resumeSafeActivation();
      if (phase === 'activating') return Promise.resolve();
    }
    if (phase === 'failed' && target && target.version && error && error.code === 'reload_loop') {
      // Do not loop; a manual retry may re-evaluate the guard once it has expired.
      if (!manual) return Promise.resolve();
    }
    const now = Date.now();
    if (!manual && now - lastCheckStartedAt < 1500 && !['failed', 'activating'].includes(phase)) return Promise.resolve();
    lastCheckStartedAt = now;
    activeTask = doCheck(manual, reason).catch((e) => {
      // Defensive last-resort: never leave the lock or phase hanging.
      if (phase !== 'activating') {
        setError(e, 'internal');
        phase = 'failed';
        emitState();
      }
    }).finally(() => {
      activeTask = null;
      if (manualQueued) {
        manualQueued = false;
        setTimeout(() => checkNow({ manual: true, reason: 'queued-manual' }), 80);
      }
    });
    return activeTask;
  }

  async function doCheck(manual, reason) {
    lastCheckReason = reason || '';
    dismissedFailure = false;
    notice = '';
    if (manual) miniMessage('正在检查更新…', 'info');
    if (!isOnline()) {
      lastCheckAt = Date.now(); lastCheckOk = false; lastCheckMessage = '当前离线，联网后会自动检查更新。';
      setPhase('idle');
      if (manual) miniMessage('当前离线，联网后会自动检查更新。', 'warn', 3600);
      return;
    }
    if (phase !== 'activating') {
      error = null;
      setPhase('checking');
    }
    let meta;
    try {
      meta = await fetchRemoteMeta();
    } catch (e) {
      lastCheckAt = Date.now(); lastCheckOk = false; lastCheckMessage = e.message || '版本检查失败';
      setError(e, 'check');
      if (e.code === 'offline') { setPhase('idle'); }
      else {
        setPhase('failed');
        if (manual) miniMessage(lastCheckMessage, 'err', 4200);
      }
      // A check failure must not erase a previously known newer target/progress.
      if (target && progress.total && phase === 'failed') { /* keep target for retry UI */ }
      return;
    }
    lastCheckAt = Date.now(); lastCheckOk = true; lastCheckMessage = '';
    if (!reg) {
      try { await ensureRegistration(false); } catch (e) {
        setError(e, 'register'); setPhase('failed');
        if (manual) miniMessage(e.message || '无法启用更新器', 'err', 4200);
        return;
      }
    }
    const cmp = compareVersions(meta.version, APP_VERSION);
    if (cmp === null) throw makeError('version_invalid', '版本号比较失败。');
    if (cmp <= 0) {
      target = null; error = null; progress = emptyProgress(); waitingForSafe = false;
      reloadBlocked = false;
      lastCheckMessage = '当前已是最新版本 v' + APP_VERSION;
      setPhase('idle');
      if (manual) miniMessage(lastCheckMessage, 'ok', 3000);
      return;
    }
    // Remote is newer.
    target = { version: meta.version, build: meta.build, notes: meta.notes };
    progress = Object.assign(emptyProgress(), { total: 0, phase: 'downloading' });
    dismissedFailure = false;
    try {
      await ensureRegistration(false);
    } catch (e) {
      setError(e, 'register'); setPhase('failed');
      return;
    }
    bindSwListeners();

    // If a waiting worker or already-active new worker exists (e.g. another tab downloaded it), use it.
    let waiting = reg.waiting;
    if (waiting) {
      const v = await askWorkerVersion(waiting);
      if (v && compareVersions(v, target.version) >= 0) {
        await handleInstalled(waiting);
        return;
      }
    }
    let activeV = await askWorkerVersion(reg.active);
    if (activeV && compareVersions(activeV, target.version) >= 0 && APP_VERSION !== target.version) {
      await handleInstalled(null);
      return;
    }

    // Prime the journal (useful after tab was reopened while SW was installing).
    let existing = await readProgress(target.version);
    if (existing) applySwProgress(Object.assign({ version: target.version }, existing));
    const cachedMeta = await readMeta(target.version);
    if (cachedMeta && cachedMeta.manifestDigest) {
      // A prior attempt may have committed; the SW will still verify on install.
    }
    if (phase !== 'failed') setPhase('downloading');
    try {
      await reg.update();
    } catch (e) {
      // update() rejects on fetch failure; SW may not even start. Report a real error after the wait loop.
    }
    await watchInstall(meta);
  }

  async function handleInstalled(waiting) {
    // Called when the new worker is installed/waiting, or already active (another tab/reload).
    deferredWorker = waiting || null;
    deferredActive = !waiting;
    waitingForSafe = isInActiveBattle();
    if (phase !== 'activating') setPhase('activating');
    emitState();
    if (waitingForSafe) {
      startSafeWatcher();
      return;
    }
    await activateReady();
  }

  function startSafeWatcher() {
    if (safeTimer) return;
    safeTimer = setInterval(() => {
      if (phase !== 'activating') { stopSafeWatcher(); return; }
      if (!isInActiveBattle()) {
        stopSafeWatcher();
        resumeSafeActivation();
      }
    }, 1000);
  }
  function stopSafeWatcher() {
    if (safeTimer) { clearInterval(safeTimer); safeTimer = null; }
  }
  function resumeSafeActivation() {
    if (phase !== 'activating') return;
    if (isInActiveBattle()) {
      waitingForSafe = true;
      emitState();
      startSafeWatcher();
      return;
    }
    activateReady();
  }
  async function activateReady() {
    if (reloading || phase !== 'activating' || !target) return;
    if (isInActiveBattle()) { waitingForSafe = true; startSafeWatcher(); emitState(); return; }
    // Guard against a reload loop when an old page is somehow served again after requesting reload.
    const guard = readReloadGuard();
    if (guard && guard.to === target.version && compareVersions(APP_VERSION, target.version) < 0 && Date.now() - guard.at < RELOAD_GUARD_MS) {
      reloadBlocked = true;
      setError(makeError('reload_loop', '新版已下载，但页面仍停留在旧版本。为避免循环刷新已暂停自动切换；请重试或打开更新救援页。'), 'activate');
      phase = 'failed';
      waitingForSafe = false;
      stopSafeWatcher();
      emitState();
      return;
    }
    waitingForSafe = false;
    reloading = true;
    emitState();
    const activeNow = await askWorkerVersion(reg && reg.active);
    if (activeNow && compareVersions(activeNow, target.version) >= 0) {
      finishActivation();
      return;
    }
    const worker = reg && reg.waiting;
    if (worker) {
      try { worker.postMessage({ type: 'SKIP_WAITING' }); } catch {}
    } else if (deferredActive) {
      finishActivation();
      return;
    }
    clearTimeout(activationTimer);
    activationTimer = setTimeout(async () => {
      if (reloading === false || phase !== 'activating') return;
      const v = await askWorkerVersion(reg && reg.active);
      if (v && compareVersions(v, target.version) >= 0) finishActivation();
      else {
        reloading = false;
        setError(makeError('activate_timeout', '切换到新版本超时，请重试或打开更新救援页。'), 'activate');
        phase = 'failed';
        emitState();
      }
    }, 9000);
  }
  function finishActivation() {
    if (!target || (phase !== 'activating' && phase !== 'completed')) return;
    if (phase === 'completed') return;
    reloading = true;
    clearTimeout(activationTimer);
    stopSafeWatcher();
    phase = 'completed';
    writeReloadGuard(target.version);
    emitState();
    try { window.location.reload(); } catch {}
  }

  async function watchInstall(meta) {
    const started = Date.now();
    let softRetried = false, forced = false;
    while (Date.now() - started < SW_WAIT_TIMEOUT) {
      const p = await refreshFromJournal(meta.version);
      const currentReg = reg;
      const waiting = currentReg && currentReg.waiting;
      const installing = currentReg && currentReg.installing;
      const active = currentReg && currentReg.active;
      if (waiting) {
        const v = await askWorkerVersion(waiting);
        if (v === meta.version || (!v && p && p.state === 'installed')) {
          await handleInstalled(waiting);
          return;
        }
      }
      if (active) {
        const v = await askWorkerVersion(active);
        if (v === meta.version) {
          await handleInstalled(null);
          return;
        }
      }
      if (p && p.state === 'failed' && !installing) {
        const e = p.error || { code: 'install_failed', message: '更新失败，请重试。', file: '' };
        setError(e, 'install');
        phase = 'failed';
        waitingForSafe = false;
        lastSwMessage = Object.assign({}, lastSwMessage || {}, { error: e });
        emitState();
        return;
      }
      if (!installing && !waiting) {
        const elapsed = Date.now() - started;
        if (elapsed > 1300 && !softRetried) {
          softRetried = true;
          try { await currentReg.update(); } catch {}
        } else if (elapsed > 3200 && !forced) {
          forced = true;
          try {
            const r = await navigator.serviceWorker.register(SW_URL + '?r=' + Date.now(), { scope: './', updateViaCache: 'none' });
            if (r) reg = r;
          } catch {}
        } else if (elapsed > 8000) {
          // If a failure journal exists use it; otherwise explain that the browser did not start the installer.
          if (p && p.error) {
            setError(p.error, 'install');
          } else if (lastSwMessage && lastSwMessage.state === 'failed' && lastSwMessage.error) {
            setError(lastSwMessage.error, 'install');
          } else {
            setError(makeError('sw_not_started', '浏览器没有启动新版安装，请重试；若反复失败，请打开更新救援页。'), 'install');
          }
          phase = 'failed';
          emitState();
          return;
        }
      }
      await sleep(260);
    }
    setError(makeError('update_timeout', '等待新版下载超时，请重试或打开更新救援页。'), 'install');
    phase = 'failed';
    emitState();
  }

  // Retry is deliberately serialized through the same state machine; no parallel "checking"/"cleaning" flags exist.
  function retryNow() {
    if (activeTask) return activeTask;
    dismissedFailure = false;
    failureBarDismissedAt = 0;
    if (phase === 'failed') {
      // Keep target/progress for display and resume; the SW re-verifies any already written files.
      error = null;
      phase = 'checking';
      emitState();
    }
    return checkNow({ manual: true, reason: 'retry' });
  }

  // ---------- UI ----------
  const UI_CSS = `
    #ps-update-bar{position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:min(94vw,560px);z-index:2147483000;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 14px;border-radius:12px;background:linear-gradient(135deg,#132a40f7,#071525f7);border:1px solid #c7a66e;box-shadow:0 18px 50px #000a;color:#eaf4fa;font:13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;backdrop-filter:blur(12px)}
    #ps-update-bar[hidden]{display:none!important}
    .ps-upd-copy{display:flex;flex-direction:column;gap:3px;min-width:0}
    .ps-upd-copy strong{color:#ffe4ac;font-size:14px;letter-spacing:.03em}
    .ps-upd-copy small{color:#b7cad7;font-size:12px;word-break:break-word}
    .ps-upd-actions{display:flex;gap:7px;flex-shrink:0;align-items:center;flex-wrap:wrap;justify-content:flex-end}
    .ps-upd-btn{border-radius:7px;padding:7px 11px;font:600 12.5px/1.2 inherit;cursor:pointer;border:1px solid transparent;min-height:36px}
    .ps-upd-btn.is-gold{color:#251908;background:linear-gradient(105deg,#e4ae61,#ffe7aa 52%,#f4bc6b);border-color:#ffedb5}
    .ps-upd-btn.is-sec{color:#e6f3fa;background:#142c40;border-color:#4b687e}
    .ps-upd-btn.is-ghost{color:#a9bece;background:transparent;border-color:#395266}
    .ps-upd-btn:disabled{opacity:.5;cursor:default}
    .ps-upd-link{color:#8df3e1;text-decoration:underline;text-underline-offset:3px;cursor:pointer;background:none;border:0;padding:0;font:inherit}
    .ps-upd-panel{display:flex;flex-direction:column;gap:9px;font:13px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;color:#dcebf3}
    .ps-upd-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
    .ps-upd-cell{background:#0a1a2acc;border:1px solid #30495d;border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:2px;min-width:0}
    .ps-upd-cell span{font-size:11px;color:#90a8ba}
    .ps-upd-cell b{font-size:13px;overflow-wrap:anywhere}
    .ps-upd-notes{background:#0a1a2acc;border:1px solid #2d4357;border-radius:8px;padding:8px 10px;color:#bcd1dd;font-size:12.5px;white-space:pre-wrap;overflow-wrap:anywhere}
    .ps-upd-stage{display:flex;flex-direction:column;gap:6px}
    .ps-upd-stage-row{display:flex;justify-content:space-between;gap:8px;align-items:baseline;flex-wrap:wrap}
    .ps-upd-stage-row strong{color:#ffe4ac;font-size:13px}
    .ps-upd-stage-row small{color:#a9bece;font-size:11.5px}
    .ps-upd-track{height:9px;border-radius:999px;background:#071522;border:1px solid #2f485c;overflow:hidden}
    .ps-upd-track i{display:block;height:100%;width:0;background:linear-gradient(90deg,#58e1ca,#ffe7aa);transition:width .22s ease}
    .ps-upd-error{border:1px solid #8e4d48;background:#2a1514;color:#ffc6b3;border-radius:8px;padding:8px 10px;font-size:12.5px;overflow-wrap:anywhere}
    .ps-upd-ok{border:1px solid #2f7d76;background:#082321;color:#a9f8e9;border-radius:8px;padding:8px 10px;font-size:12.5px}
    .ps-upd-row{display:flex;gap:7px;flex-wrap:wrap;align-items:center}
    .ps-upd-muted{color:#8fa9ba;font-size:11.5px}
    .ps-upd-mini{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));left:50%;transform:translateX(-50%);z-index:2147483000;padding:6px 13px;border-radius:999px;background:#091b2ee8;border:1px solid #897958b3;color:#eaf4fa;font:12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;box-shadow:0 10px 30px #0008;max-width:92vw;text-align:center;pointer-events:none}
    .ps-upd-mini[hidden]{display:none!important}
    .ps-upd-mini.is-err{border-color:#9b5a50;color:#ffc6b3}
    .ps-upd-mini.is-ok{border-color:#2f7d76;color:#a9f8e9}
    @media(max-width:430px){#ps-update-bar{flex-direction:column;align-items:stretch;bottom:calc(10px + env(safe-area-inset-bottom,0px))}.ps-upd-actions{justify-content:stretch}.ps-upd-actions .ps-upd-btn{flex:1}.ps-upd-grid{grid-template-columns:1fr 1fr}}
  `;
  function ensureStyle() {
    if (document.getElementById('ps-upd-style')) return;
    const s = document.createElement('style');
    s.id = 'ps-upd-style';
    s.textContent = UI_CSS;
    document.head.appendChild(s);
  }
  function ensureRoot() {
    let r = document.getElementById('ps-pwa-root');
    if (!r) { r = document.createElement('div'); r.id = 'ps-pwa-root'; document.body.appendChild(r); }
    return r;
  }
  function stageLabel(snap) {
    const p = snap.progress;
    if (snap.phase === 'checking') return '连接服务器检查版本';
    if (snap.phase === 'downloading') return p.total ? '下载新版本资源' : '准备下载新版本';
    if (snap.phase === 'writing') return '写入离线缓存';
    if (snap.phase === 'verifying') return '校验资源完整性';
    if (snap.phase === 'activating') return snap.waitingForSafe ? '已下载，等待本局结束后切换' : '正在切换到新版本';
    if (snap.phase === 'failed') return '更新未完成';
    if (snap.phase === 'completed') return '已更新';
    if (snap.lastCheckOk && snap.currentVersion) return '已是最新版本';
    return '待检查';
  }
  function progressText(snap) {
    const p = snap.progress;
    if (p.total > 0) {
      const pct = Math.min(100, Math.round(100 * p.verified / p.total));
      return { pct, text: p.verified + ' / ' + p.total + ' 个文件已写入并校验' + (p.reused ? '（复用 ' + p.reused + '）' : '') };
    }
    if (snap.phase === 'checking') return { pct: 0, text: '正在获取最新版本信息…' };
    if (snap.phase === 'failed' && snap.error) return { pct: 0, text: '未完成' };
    return { pct: 0, text: '暂无下载任务' };
  }
  function currentStageDetail(snap) {
    const p = snap.progress;
    if (snap.phase === 'downloading') return p.file ? '正在获取 ' + basename(p.file) : '等待资源清单…';
    if (snap.phase === 'writing') return p.file ? '正在写入 ' + basename(p.file) : '正在写入已下载资源…';
    if (snap.phase === 'verifying') return p.file ? '正在校验 ' + basename(p.file) : '正在校验缓存…';
    if (snap.phase === 'activating') return snap.waitingForSafe ? '当前对局结束后自动切换，不会中断战斗。' : '资源已完整写入，正在安全切换页面…';
    if (snap.phase === 'failed' && snap.error) return snap.error.message + (snap.error.file ? '（' + basename(snap.error.file) + '）' : '');
    if (snap.lastCheckMessage) return snap.lastCheckMessage;
    return '启动时会自动检查远端版本；重新回到前台也会检查。';
  }

  function miniMessage(text, kind, ms) {
    clearTimeout(miniTimer);
    let el = document.getElementById('ps-upd-mini');
    if (!el) { el = document.createElement('div'); el.id = 'ps-upd-mini'; el.className = 'ps-upd-mini'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.className = 'ps-upd-mini' + (kind === 'err' ? ' is-err' : kind === 'ok' ? ' is-ok' : '');
    el.textContent = text || '';
    el.hidden = !text;
    if (text && ms) miniTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
  function showMini(text, kind, ms) { miniMessage(text, kind, ms); }

  function failureVisible(snap) {
    if (snap.phase !== 'failed' || !snap.error) return false;
    if (snap.inBattle) return false;
    if (dismissedFailure) return false;
    return true;
  }
  function renderBanner(snap) {
    let bar = document.getElementById('ps-update-bar');
    if (!failureVisible(snap)) { if (bar) bar.hidden = true; return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ps-update-bar';
      bar.className = 'ps-update-bar';
      bar.setAttribute('role', 'alert');
      // Body-level (not #ps-pwa-root): the root is a z-index:950 stacking context, which would put this bar under home content.
      document.body.appendChild(bar);
    }
    const err = snap.error || {};
    const tgt = snap.target ? ' v' + escapeHtml(snap.target.version) : '';
    bar.innerHTML = '<div class="ps-upd-copy"><strong>更新未完成' + tgt + '</strong><small>' + escapeHtml(err.message || '请重试') + '</small></div>' +
      '<div class="ps-upd-actions"><button type="button" class="ps-upd-btn is-gold" data-upd="retry">重试</button><button type="button" class="ps-upd-btn is-ghost" data-upd="details">详情</button><button type="button" class="ps-upd-btn is-ghost" data-upd="dismiss">稍后</button></div>';
    bar.hidden = false;
  }
  function syncBadge(snap) {
    const has = ['checking', 'downloading', 'writing', 'verifying', 'activating', 'failed'].includes(snap.phase);
    document.querySelectorAll('[data-f="pwa"]').forEach((btn) => {
      btn.classList.toggle('ps-has-update', has);
      btn.title = has ? '新版本更新任务进行中 · 点击查看更新与离线管理' : '离线、安装与存档管理';
    });
  }

  function renderPanel() {
    if (!managerHost || !managerHost.isConnected) return;
    const snap = stateSnapshot();
    const p = snap.progress;
    const pct = progressText(snap);
    const isFailed = snap.phase === 'failed';
    const isBusy = ['checking', 'downloading', 'writing', 'verifying', 'activating'].includes(snap.phase);
    const latest = snap.target ? 'v' + escapeHtml(snap.target.version) : (snap.lastCheckOk ? 'v' + escapeHtml(snap.currentVersion) : (snap.lastCheckOk === false ? '未取得' : '尚未检查'));
    const notes = snap.target && snap.target.notes ? escapeHtml(snap.target.notes) : '';
    managerHost.innerHTML = '<div class="ps-upd-panel">' +
      '<div class="ps-upd-grid"><div class="ps-upd-cell"><span>当前版本</span><b>v' + escapeHtml(snap.currentVersion) + '</b></div><div class="ps-upd-cell"><span>最新版本</span><b>' + latest + '</b></div>' +
      '<div class="ps-upd-cell"><span>更新阶段</span><b>' + escapeHtml(stageLabel(snap)) + '</b></div><div class="ps-upd-cell"><span>网络状态</span><b>' + (snap.online ? '在线' : '离线') + '</b></div></div>' +
      (notes ? '<div class="ps-upd-notes">' + notes + '</div>' : '') +
      '<div class="ps-upd-stage"><div class="ps-upd-stage-row"><strong>' + escapeHtml(stageLabel(snap)) + '</strong><small>' + escapeHtml(pct.text) + '</small></div>' +
      '<div class="ps-upd-track" role="progressbar" aria-label="更新进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct.pct + '"><i style="width:' + pct.pct + '%"></i></div>' +
      '<div class="ps-upd-muted">' + escapeHtml(currentStageDetail(snap)) + '</div></div>' +
      (isFailed && snap.error ? '<div class="ps-upd-error"><b>失败原因：</b>' + escapeHtml(snap.error.message || '更新失败') + (snap.error.code ? ' <span class="ps-upd-muted">[' + escapeHtml(snap.error.code) + ']</span>' : '') + '</div>' : '') +
      (snap.phase === 'idle' && snap.lastCheckOk ? '<div class="ps-upd-ok">' + escapeHtml(snap.lastCheckMessage || ('当前已是最新版本 v' + snap.currentVersion)) + '</div>' : '') +
      (snap.waitingForSafe ? '<div class="ps-upd-ok">新版已完整下载并校验，本局结束后会自动切换；对局中不会刷新。</div>' : '') +
      '<div class="ps-upd-row">' +
      (isFailed || snap.phase === 'idle' ? '<button type="button" class="ps-upd-btn is-gold" data-upd="check" ' + (isBusy ? 'disabled' : '') + '>' + (isFailed ? '重试更新' : '检查更新') + '</button>' : '') +
      (isBusy ? '<span class="ps-upd-muted">任务进行中，请稍候…</span>' : '') +
      '<button type="button" class="ps-upd-link" data-upd="repair">更新救援页</button>' +
      '</div>' +
      '<div class="ps-upd-muted">更新只替换离线缓存，不会清除代号、存档、设置或账号。最近检查：' + (snap.lastCheckAt ? new Date(snap.lastCheckAt).toLocaleTimeString() : '尚未检查') + '。</div>' +
      '</div>';
  }

  function render() {
    const snap = stateSnapshot();
    try { renderBanner(snap); } catch {}
    try { syncBadge(snap); } catch {}
    try { renderPanel(); } catch {}
    if (snap.phase === 'idle' && snap.lastCheckOk && snap.online && !activeTask) { /* quiet */ }
  }

  function mountManager(host) {
    managerHost = host || null;
    ensureStyle();
    renderPanel();
  }

  function handleAction(act) {
    if (act === 'retry') { dismissedFailure = false; retryNow(); return; }
    if (act === 'check') { dismissedFailure = false; checkNow({ manual: true, reason: 'manual' }); return; }
    if (act === 'dismiss') { dismissedFailure = true; const bar = document.getElementById('ps-update-bar'); if (bar) bar.hidden = true; return; }
    if (act === 'details') {
      if (window.PulsePWA && typeof window.PulsePWA.openManager === 'function') window.PulsePWA.openManager('update');
      else { miniMessage(currentStageDetail(stateSnapshot()), 'info', 4000); }
      return;
    }
    if (act === 'repair') {
      try { window.open('./repair.html', '_blank', 'noopener'); } catch { location.href = './repair.html'; }
      return;
    }
  }

  // ---------- boot / events ----------
  function bindEvents() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-upd]');
      if (btn) { e.preventDefault(); handleAction(btn.getAttribute('data-upd')); }
    });
    window.addEventListener('online', () => {
      emitState();
      if (phase === 'activating') resumeSafeActivation();
      checkNow({ manual: false, reason: 'online' });
    });
    window.addEventListener('offline', () => {
      lastCheckMessage = '当前离线，联网后会自动检查更新。';
      emitState();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      emitState();
      if (phase === 'activating') resumeSafeActivation();
      checkNow({ manual: false, reason: 'visible' });
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) checkNow({ manual: false, reason: 'pageshow' });
    });
    window.addEventListener('ps:screen-change', () => {
      emitState();
      if (phase === 'activating') resumeSafeActivation();
      if (!isInActiveBattle()) checkNow({ manual: false, reason: 'screen' });
    });
  }

  async function init() {
    ensureStyle();
    ensureRoot();
    bindEvents();
    handleReloadGuardOnBoot();
    emitState();
    if (IS_LAN) { lastCheckMessage = '局域网模式无需在线检查更新。'; emitState(); return; }
    if (!isSecureSw()) {
      lastCheckMessage = '当前连接不支持 Service Worker 更新（需 HTTPS）。';
      return;
    }
    bindSwListeners();
    try {
      await ensureRegistration(false);
      emitState();
    } catch (e) {
      setError(e, 'register');
      phase = 'failed';
      lastCheckAt = Date.now(); lastCheckOk = false; lastCheckMessage = '无法注册更新器';
      emitState();
      return;
    }
    setTimeout(() => { if (!document.hidden) checkNow({ manual: false, reason: 'startup' }); }, STARTUP_DELAY_MS);
  }

  // Public API (also used by pwa.js and network diagnostics tests).
  global.PulseUpdater = {
    version: APP_VERSION,
    getSnapshot: stateSnapshot,
    onStateChange,
    checkNow: () => checkNow({ manual: true, reason: 'manual' }),
    retry: retryNow,
    mountManager,
    openDetails: () => handleAction('details'),
    dismissFailure: () => { dismissedFailure = true; render(); },
    _internals: { parseVersion, compareVersions, isNewerVersion, isInActiveBattle }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : this);
