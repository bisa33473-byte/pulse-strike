/* Pulse Strike (焦土战线) — Resumable, Verified, Version-Isolated Service Worker
 *
 * v8.5.0 第一次交手:
 * - Reads update-manifest.json supplied with this release; only files listed there enter this version's cache.
 * - A file counts as downloaded only after fetch + body read + size/SHA-256 check.
 * - A file counts as written only after cache.put succeeds within a timeout.
 * - A file counts as verified only after it is read back from Cache Storage and its hash matches again.
 * - Successful files stay in this version's cache after a failure. The next install attempt verifies and reuses them.
 * - The cache is committed with an internal __ps_meta__ marker only when every file has been verified.
 * - Activation removes older pulse-strike caches. New clients wait for the page updater to activate at a safe time.
 * - Legacy clients (old caches without updater.js) trigger auto skipWaiting so an old broken updater migrates when safe.
 */

const APP_VERSION = '8.5.0';
const CACHE_PREFIX = 'pulse-strike-v';
const CACHE_NAME = CACHE_PREFIX + APP_VERSION;
const MANIFEST_REL = 'update-manifest.json';
const PROGRESS_KEY = '__ps_progress__';
const META_KEY = '__ps_meta__';
const SW_PARAMS = new URL(self.location.href).searchParams;
const FILE_TIMEOUT_MS = Math.min(60000, Math.max(500, Number(SW_PARAMS.get('file_timeout')) || 18000));
const CACHE_WRITE_TIMEOUT_MS = Math.min(30000, Math.max(500, Number(SW_PARAMS.get('write_timeout')) || 9000));
const CACHE_VERIFY_TIMEOUT_MS = Math.min(30000, Math.max(500, Number(SW_PARAMS.get('verify_timeout')) || 9000));
const MANIFEST_TIMEOUT_MS = Math.min(30000, Math.max(500, Number(SW_PARAMS.get('manifest_timeout')) || 9000));
const OVERALL_TIMEOUT_MS = Math.min(600000, Math.max(2000, Number(SW_PARAMS.get('overall_timeout')) || 180000));
const FILE_RETRIES = Math.max(0, Math.min(3, Number(SW_PARAMS.get('file_retries')) || 2));
const FILE_CONCURRENCY = Math.max(1, Math.min(3, Number(SW_PARAMS.get('concurrency')) || 2));
const MAX_FILE_BYTES = 8 * 1024 * 1024;

const resolveInScope = (rel) => new URL(rel, self.registration.scope).href;
const makeError = (code, message, extra) => {
  const err = new Error(message || code);
  err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function friendlyError(error, file) {
  const code = error && error.code || 'install_failed';
  const messages = {
    offline: '当前离线，无法下载新版本。恢复网络后会自动重试。',
    network: '连接更新服务器失败，请检查网络后重试。',
    timeout: '下载超时，请检查网络后重试。',
    body_timeout: '读取资源正文超时，请重试。',
    http_404: '远端资源缺失（HTTP 404），可能是部署不完整。',
    http_403: '远端拒绝访问资源（HTTP 403）。',
    http_500: '远端服务器暂时异常（HTTP 5xx）。',
    hash_mismatch: '资源校验失败，已拒绝写入缓存。',
    size_mismatch: '资源大小与清单不符，已拒绝写入缓存。',
    cache_write_timeout: '缓存写入超时，旧版本仍可使用。',
    cache_verify_timeout: '缓存写入后校验超时，旧版本仍可使用。',
    cache_read_timeout: '读取缓存超时，请重试。',
    manifest_timeout: '读取更新清单超时。',
    manifest_http: '更新清单获取失败，可能是发布尚未完成。',
    manifest_invalid: '更新清单格式无效，已停止安装。',
    manifest_version: '远端清单与本版更新器不一致，已停止安装。',
    manifest_empty: '更新清单为空，已停止安装。',
    overall_timeout: '整体更新超时，已安全保留旧版本，可稍后重试。',
    crypto_unavailable: '浏览器不支持资源完整性校验，已安全停止更新。'
  };
  return {
    code,
    message: messages[code] || (error && error.message) || '更新失败，请重试。',
    httpStatus: error && error.httpStatus || 0,
    file: file || (error && error.file) || ''
  };
}

async function readMeta(cache) {
  try {
    const res = await withTimeout(cache.match(resolveInScope(META_KEY)), CACHE_VERIFY_TIMEOUT_MS, 'cache_read_timeout');
    if (!res) return null;
    const raw = await withTimeout(res.text(), CACHE_VERIFY_TIMEOUT_MS, 'cache_read_timeout');
    const meta = JSON.parse(raw);
    if (!meta || meta.version !== APP_VERSION || !meta.committed) return null;
    return meta;
  } catch {
    return null;
  }
}

function withTimeout(promise, ms, code) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(makeError(code, code)), ms);
    })
  ]);
}

async function sha256Hex(bytes) {
  if (!self.crypto || !self.crypto.subtle) throw makeError('crypto_unavailable', 'crypto.subtle unavailable');
  const digest = await self.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function fetchBuffer(url, timeoutMs, timeoutCode) {
  const ctrl = new AbortController();
  let timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' }), { signal: ctrl.signal });
    if (!response || !response.ok) {
      const err = makeError('http_' + (response ? response.status : 'network'), 'HTTP ' + (response ? response.status : 'network'));
      err.httpStatus = response ? response.status : 0;
      throw err;
    }
    // Keep the same abort timer through response body consumption. A headers-only timeout is not enough.
    const buf = await response.arrayBuffer();
    return { buffer: buf, contentType: response.headers.get('content-type') || 'application/octet-stream' };
  } catch (err) {
    if (err && err.name === 'AbortError') throw makeError(timeoutCode || 'timeout', 'aborted');
    if (err && err.code) throw err;
    throw makeError('network', err && err.message || 'network error');
  } finally {
    clearTimeout(timer);
  }
}

async function loadManifest() {
  let res;
  try {
    res = await fetchBuffer(resolveInScope(MANIFEST_REL + '?t=' + Date.now()), MANIFEST_TIMEOUT_MS, 'manifest_timeout');
  } catch (err) {
    if (err && err.code && err.code.startsWith('http_')) {
      throw makeError('manifest_http', err.message, { httpStatus: err.httpStatus });
    }
    throw err;
  }
  let text;
  try {
    text = new TextDecoder().decode(res.buffer);
  } catch {
    throw makeError('manifest_invalid', 'manifest decode failed');
  }
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch {
    throw makeError('manifest_invalid', 'manifest JSON malformed');
  }
  if (!manifest || manifest.schema !== 1 || !Array.isArray(manifest.files) || !manifest.files.length) {
    throw makeError('manifest_invalid', 'manifest schema or file list invalid');
  }
  if (manifest.version !== APP_VERSION) {
    throw makeError('manifest_version', 'manifest version mismatch');
  }
  if (manifest.files.length > 128) throw makeError('manifest_invalid', 'manifest has too many files');
  const scope = new URL(self.registration.scope);
  const seen = new Set();
  for (const item of manifest.files) {
    if (!item || typeof item.url !== 'string' || !/^[a-f0-9]{64}$/i.test(String(item.sha256 || '')) ||
        !Number.isInteger(item.size) || item.size < 0 || item.size > MAX_FILE_BYTES) {
      throw makeError('manifest_invalid', 'manifest file entry invalid');
    }
    let resolved;
    try {
      resolved = new URL(item.url, scope);
    } catch {
      throw makeError('manifest_invalid', 'manifest URL invalid');
    }
    if (resolved.origin !== self.location.origin || !resolved.pathname.startsWith(scope.pathname)) {
      throw makeError('manifest_invalid', 'manifest URL out of scope');
    }
    if (seen.has(resolved.href)) throw makeError('manifest_invalid', 'duplicate manifest URL');
    seen.add(resolved.href);
  }
  if (!seen.has(resolveInScope('./index.html'))) throw makeError('manifest_empty', 'index.html missing from manifest');
  manifest._digest = await sha256Hex(new TextEncoder().encode(text));
  return manifest;
}

async function broadcast(payload) {
  // Send structured progress to the new updater and legacy progress to older pwa.js clients.
  try {
    const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
    for (const client of clients) {
      try {
        client.postMessage(Object.assign({ type: 'PS_UPDATE', version: APP_VERSION, updatedAt: Date.now() }, payload));
      } catch {}
      if (payload.legacy) {
        try {
          client.postMessage({
            type: 'PS_CACHE_PROGRESS',
            version: APP_VERSION,
            loaded: payload.legacy.loaded,
            total: payload.legacy.total,
            status: payload.legacy.status
          });
        } catch {}
      }
    }
  } catch {}
}

async function verifyCacheEntry(cache, file) {
  const key = resolveInScope(file.url);
  try {
    const hit = await withTimeout(cache.match(key), CACHE_VERIFY_TIMEOUT_MS, 'cache_read_timeout');
    if (!hit) return false;
    const buf = await withTimeout(hit.arrayBuffer(), CACHE_VERIFY_TIMEOUT_MS, 'cache_verify_timeout');
    if (buf.byteLength !== file.size) return false;
    const digest = await sha256Hex(buf);
    return digest.toLowerCase() === file.sha256.toLowerCase();
  } catch (err) {
    if (err && err.code === 'cache_read_timeout') return false;
    return false;
  }
}

// Only repair transport/checkout changes when the result is byte-for-byte
// the release file. Never substitute an alternate digest or normalize the cache.
async function verifiedDownload(file, buffer) {
  if (buffer.byteLength !== file.size && /\.css(?:\?|$)/i.test(file.url)) {
    const css = new TextDecoder('utf-8', { ignoreBOM: true }).decode(buffer);
    const eol = buffer.byteLength > file.size ? '\n' : '\r\n';
    buffer = new TextEncoder().encode(css.replace(/\r?\n/g, eol)).buffer;
  }
  if (buffer.byteLength !== file.size) throw makeError('size_mismatch', 'size ' + buffer.byteLength + ' != ' + file.size);
  const digest = await sha256Hex(buffer);
  if (digest.toLowerCase() !== file.sha256.toLowerCase()) throw makeError('hash_mismatch', 'hash mismatch');
  return buffer;
}

// A missing entry must not import a newer shell or module into a running release.
async function refill(cache, file) {
  try {
    const fetched = await fetchBuffer(resolveInScope(file.url), FILE_TIMEOUT_MS, 'timeout');
    const bytes = await verifiedDownload(file, fetched.buffer);
    await writeCacheEntry(cache, file, bytes, fetched.contentType).catch(() => {});
    return new Response(bytes, { headers: { 'Content-Type': fetched.contentType } });
  } catch {}
  return new Response('<meta charset="utf-8"><p>当前版本资源不完整，请联网后重试。</p><a href="./repair.html">打开更新救援页</a>', {
    status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

async function writeCacheEntry(cache, file, buffer, contentType) {
  const key = resolveInScope(file.url);
  const headers = new Headers();
  headers.set('Content-Type', contentType || 'application/octet-stream');
  headers.set('Content-Length', String(buffer.byteLength));
  headers.set('X-PS-SHA256', file.sha256.toLowerCase());
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  const response = new Response(buffer, { status: 200, statusText: 'OK', headers });
  await withTimeout(cache.put(key, response), CACHE_WRITE_TIMEOUT_MS, 'cache_write_timeout');
}

async function putInternal(cache, rel, text) {
  const key = resolveInScope(rel);
  await withTimeout(cache.put(key, new Response(text, {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  })), CACHE_WRITE_TIMEOUT_MS, 'cache_write_timeout');
}

async function detectLegacyMigration() {
  try {
    const keys = await caches.keys();
    const old = keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME);
    if (!old.length) return false;
    for (const name of old) {
      try {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        // Releases from 8.0.0.4 onward contain updater.js. Older releases do not.
        if (!requests.some((req) => /\/updater\.js(?:$|\?)/.test(new URL(req.url).pathname + new URL(req.url).search))) {
          return true;
        }
      } catch {
        return true;
      }
    }
  } catch {}
  return false;
}

async function runInstall(event) {
  const startedAt = Date.now();
  let cache = null;
  let progress = {
    version: APP_VERSION,
    state: 'downloading',
    phase: 'downloading',
    total: 0,
    verified: 0,
    downloaded: 0,
    written: 0,
    reused: 0,
    file: '',
    startedAt,
    updatedAt: startedAt,
    error: null,
    attempt: 1
  };
  let errorObj = null;
  try {
    if (!self.crypto || !self.crypto.subtle) throw makeError('crypto_unavailable', 'crypto.subtle unavailable');
    const legacyMigration = await detectLegacyMigration();
    cache = await caches.open(CACHE_NAME);
    await broadcast({ state: 'checking', phase: 'checking', legacy: { loaded: 0, total: 0, status: 'downloading' } });
    const manifest = await loadManifest();
    progress.total = manifest.files.length;
    progress.build = manifest.build || '';
    progress.notes = manifest.notes || '';
    await putInternal(cache, PROGRESS_KEY, JSON.stringify(progress));
    await broadcast(progress);

    // A previously committed cache for this exact manifest can complete immediately after a quick check.
    const prevMeta = await readMeta(cache);
    if (prevMeta && prevMeta.manifestDigest === manifest._digest) {
      let allOk = true;
      for (const file of manifest.files) {
        if (!(await verifyCacheEntry(cache, file))) { allOk = false; break; }
      }
      if (allOk) {
        progress.verified = manifest.files.length;
        progress.reused = manifest.files.length;
        progress.phase = 'completed';
        progress.state = 'installed';
        progress.updatedAt = Date.now();
        await putInternal(cache, PROGRESS_KEY, JSON.stringify(progress));
        await broadcast(Object.assign({}, progress, { legacy: { loaded: progress.total, total: progress.total, status: 'ready' } }));
        // Do not await skipWaiting() inside waitUntil: it resolves after activation, which waits for install to finish.
        if (legacyMigration) autoPromoteLegacy();
        return;
      }
    }

    let cursor = 0;
    let firstError = null;
    const inFlight = new Set();

    const update = async () => {
      progress.updatedAt = Date.now();
      try { await putInternal(cache, PROGRESS_KEY, JSON.stringify(progress)); } catch {}
    };
    const emit = async () => {
      progress.updatedAt = Date.now();
      await broadcast(Object.assign({}, progress, { legacy: { loaded: progress.verified, total: progress.total, status: 'downloading' } }));
    };

    async function processFile(file) {
      if (Date.now() - startedAt > OVERALL_TIMEOUT_MS) throw makeError('overall_timeout', 'overall timeout');
      // Reuse a verified earlier file from this same version cache (resume after tab/SW interruption).
      progress.file = file.url;
      progress.phase = 'verifying';
      await emit();
      if (await verifyCacheEntry(cache, file)) {
        progress.reused++;
        progress.verified++;
        progress.state = progress.verified >= progress.total ? 'writing' : 'downloading';
        await update();
        await emit();
        return;
      }
      let lastErr = null;
      for (let attempt = 0; attempt <= FILE_RETRIES; attempt++) {
        if (Date.now() - startedAt > OVERALL_TIMEOUT_MS) throw makeError('overall_timeout', 'overall timeout');
        try {
          progress.phase = 'downloading';
          await emit();
          const fetched = await fetchBuffer(resolveInScope(file.url), FILE_TIMEOUT_MS, 'timeout');
          const bytes = await verifiedDownload(file, fetched.buffer);
          progress.downloaded++;
          progress.phase = 'writing';
          await emit();
          await writeCacheEntry(cache, file, bytes, fetched.contentType);
          progress.written++;
          progress.phase = 'verifying';
          await emit();
          if (!(await verifyCacheEntry(cache, file))) throw makeError('hash_mismatch', 'cache verify mismatch');
          progress.verified++;
          progress.state = progress.verified >= progress.total ? 'writing' : 'downloading';
          await update();
          await emit();
          return;
        } catch (err) {
          lastErr = err;
          const status = err && err.httpStatus;
          const retryable = !(status >= 400 && status < 500 && status !== 408 && status !== 429);
          if (!retryable || attempt >= FILE_RETRIES) throw err;
          await sleep(350 * (attempt + 1));
        }
      }
      throw lastErr || makeError('install_failed', 'file failed');
    }

    async function worker() {
      while (!firstError) {
        const idx = cursor++;
        if (idx >= manifest.files.length) return;
        if (Date.now() - startedAt > OVERALL_TIMEOUT_MS) throw makeError('overall_timeout', 'overall timeout');
        const file = manifest.files[idx];
        try {
          await processFile(file);
        } catch (err) {
          err.file = err.file || file.url;
          firstError = firstError || err;
          return;
        }
      }
    }

    const workers = Array.from({ length: Math.min(FILE_CONCURRENCY, manifest.files.length) }, () => worker());
    await Promise.all(workers);
    if (firstError) throw firstError;
    if (Date.now() - startedAt > OVERALL_TIMEOUT_MS) throw makeError('overall_timeout', 'overall timeout');
    if (progress.verified !== manifest.files.length) throw makeError('install_failed', 'verified count mismatch');

    // Final commit marker: only present when every file was written and re-read with a matching hash.
    progress.phase = 'writing';
    progress.state = 'writing';
    await emit();
    // Remove entries that are not in this release, leaving current progress/meta untouched.
    try {
      const allowed = new Set(manifest.files.map((f) => resolveInScope(f.url)));
      allowed.add(resolveInScope(PROGRESS_KEY));
      allowed.add(resolveInScope(META_KEY));
      const keys = await cache.keys();
      await Promise.all(keys.filter((r) => !allowed.has(r.url)).map((r) => cache.delete(r).catch(() => {})));
    } catch {}
    const meta = {
      schema: 1, version: APP_VERSION, build: manifest.build || '', notes: manifest.notes || '',
      manifestDigest: manifest._digest, total: manifest.files.length, verified: manifest.files.length,
      files: manifest.files, committed: true, installedAt: Date.now(), legacyMigration
    };
    await putInternal(cache, META_KEY, JSON.stringify(meta));
    const metaRead = await readMeta(cache);
    if (!metaRead || metaRead.manifestDigest !== manifest._digest) throw makeError('cache_write_timeout', 'meta commit verify failed');
    progress.phase = 'completed';
    progress.state = 'installed';
    progress.error = null;
    await putInternal(cache, PROGRESS_KEY, JSON.stringify(progress));
    await broadcast(Object.assign({}, progress, { legacy: { loaded: progress.total, total: progress.total, status: 'ready' }, meta }));
    // Only legacy migrations auto-activate. New updater clients explicitly call SKIP_WAITING after returning to a safe screen.
    if (legacyMigration) autoPromoteLegacy();
  } catch (err) {
    errorObj = friendlyError(err, err && err.file);
    progress.state = 'failed';
    progress.phase = 'failed';
    progress.error = errorObj;
    progress.finishedAt = Date.now();
    if (cache) {
      try { await putInternal(cache, PROGRESS_KEY, JSON.stringify(progress)); } catch {}
    }
    await broadcast(Object.assign({}, progress, { legacy: { loaded: progress.verified || 0, total: progress.total || 0, status: 'failed' }, error: errorObj }));
    throw err;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(runInstall(event));
});

// Old 7.x/8.0.0.x updaters never send SKIP_WAITING by themselves. Promote only this legacy migration,
// fire-and-forget during install plus a short post-install retry; awaiting skipWaiting() inside waitUntil deadlocks.
function autoPromoteLegacy() {
  const promote = () => { try { self.skipWaiting().catch(() => {}); } catch {} };
  promote();
  setTimeout(promote, 250);
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      const obsolete = keys.filter((k) => k !== CACHE_NAME && (k.startsWith(CACHE_PREFIX) || k.startsWith('pulse-strike-stage-')));
      await Promise.all(obsolete.map((k) => caches.delete(k).catch(() => {})));
    } catch {}
    try { await self.clients.claim(); } catch {}
  })());
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.ports && event.ports[0]) {
    if (msg.type === 'GET_SW_VERSION') {
      event.ports[0].postMessage({ version: APP_VERSION, cacheName: CACHE_NAME });
    } else if (msg.type === 'GET_CACHE_META') {
      caches.open(CACHE_NAME).then((cache) => readMeta(cache)).then((meta) => {
        event.ports[0].postMessage({ version: APP_VERSION, meta });
      }).catch(() => event.ports[0].postMessage({ version: APP_VERSION, meta: null }));
    }
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  let scope;
  try { scope = new URL(self.registration.scope); } catch { return; }
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  const rel = url.pathname.slice(scope.pathname.length);

  // APIs and update metadata must reach the network directly.
  if (url.pathname.endsWith('/api/hub')) return;
  if (rel === 'version.json' || rel === 'update-manifest.json') {
    event.respondWith((async () => {
      try {
        return await fetch(new Request(req.url, { cache: 'no-store', credentials: 'same-origin' }));
      } catch {
        return new Response(rel === 'version.json' ? '{"offline":true}' : '{}', {
          status: 503,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        });
      }
    })());
    return;
  }
  // Rescue page and its tiny public API must never be replaced by an old cached shell.
  if (rel === 'repair.html' || rel === 'repair' || rel === 'sw.js') return;

  event.respondWith((async () => {
    let cache;
    try { cache = await caches.open(CACHE_NAME); } catch { return fetch(req).catch(() => new Response('', { status: 503 })); }
    const meta = await readMeta(cache);

    if (req.mode === 'navigate') {
      if (rel === '' || rel === 'index.html') {
        if (meta) {
          const indexUrl = resolveInScope('./index.html');
          const hit = await cache.match(indexUrl);
          if (hit) return hit;
          return refill(cache, meta.files?.find(f => resolveInScope(f.url) === indexUrl));
        }
        try {
          return await fetch(req);
        } catch {
          if (!meta) {
            const fallback = await cache.match(resolveInScope('./index.html')).catch(() => null);
            if (fallback) return fallback;
          }
          return new Response('<!doctype html><meta charset="utf-8"><title>焦土战线 · 离线</title><body style="background:#071321;color:#eaf4fa;font:16px system-ui;padding:32px">离线状态且本版离线缓存尚未完成。请恢复网络后刷新；若反复出现，打开 <a style="color:#ffda91" href="./repair.html">更新救援页</a>。</body>', {
            status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
          });
        }
      }
      // Unknown navigations are never replaced with index.html; let the static host answer (404 etc).
      try { return await fetch(req); } catch { return new Response('离线', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); }
    }

    if (!meta) {
      // Never serve partial/uncommitted cache entries.
      try { return await fetch(req); } catch { return new Response('', { status: 503, statusText: 'Offline' }); }
    }

    const cached = await cache.match(req);
    if (cached) return cached;

    const file = meta.files?.find(f => resolveInScope(f.url) === req.url);
    if (file) return refill(cache, file);
    const buildVersion = url.searchParams.get('v');
    if (buildVersion && buildVersion !== APP_VERSION) {
      // Never mix this release's assets with a different ?v= module.
      return new Response('版本缓存不匹配，请刷新页面或打开更新救援页。', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    }
    try {
      return await fetch(req);
    } catch {
      return new Response('', { status: 503, statusText: 'Offline' });
    }
  })());
});
