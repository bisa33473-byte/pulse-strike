/* Pulse Strike (焦土战线) — Versioned Atomic Service Worker
 * - All URLs resolved relative to registration.scope (compatible with / and /pulse-strike/)
 * - Atomic precache: if any asset fails to fetch during install, install aborts and previous version stays active
 * - Non-blocking update: NEVER calls skipWaiting() automatically; waits for user-confirmed SKIP_WAITING outside battle
 * - Strict version isolation: fetches are served ONLY from this SW's own CACHE_NAME to prevent HTML/CSS/JS version mixing
 */

const APP_VERSION = '6.7.6.10';
const CACHE_PREFIX = 'pulse-strike-v';
const CACHE_NAME = CACHE_PREFIX + APP_VERSION;

// Keep ?v= query strings strictly in sync with index.html
const CORE_PATHS = [
  './',
  './index.html',
  './style.css?v=' + APP_VERSION,
  './account.js?v=' + APP_VERSION,
  './social.js?v=' + APP_VERSION,
  './script.js?v=' + APP_VERSION,
  './pwa.js?v=' + APP_VERSION,
  './devhub.html'
];

const STATIC_PATHS = [
  './manifest.webmanifest',
  './assets/world-bg.webp',
  './assets/icons/icon.svg',
  './assets/icons/favicon-32.png',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-192.png',
  './assets/icons/icon-maskable-512.png',
  './vendor/firebase/firebase-app-compat.js',
  './vendor/firebase/firebase-database-compat.js'
];

const PRECACHE_PATHS = CORE_PATHS.concat(STATIC_PATHS);

function resolveInScope(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

async function broadcastProgress(loaded, total, status) {
  try {
    const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
    for (const client of clients) {
      client.postMessage({
        type: 'PS_CACHE_PROGRESS',
        version: APP_VERSION,
        loaded,
        total,
        status
      });
    }
  } catch {
    // Ignore messaging errors during background install
  }
}

async function fetchWithRetry(url, retries = 3, timeoutMs = 12000) {
  let lastErr;
  for (let attempt = 0; attempt < retries; attempt++) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const req = new Request(url, { cache: 'reload', credentials: 'same-origin' });
      const res = await fetch(req, ctrl ? { signal: ctrl.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (res && res.ok && (res.type === 'basic' || res.type === 'default')) {
        return res;
      }
      lastErr = new Error('HTTP ' + (res ? res.status : 'network'));
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastErr = err;
    }
    if (attempt < retries - 1) {
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('Fetch failed');
}

async function findInExistingCaches(url, oldCaches) {
  for (const cache of oldCaches) {
    try {
      const hit = await cache.match(url);
      if (hit && hit.ok) return hit.clone();
    } catch {
      // Ignore individual cache read issues
    }
  }
  return null;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const total = PRECACHE_PATHS.length;
    let loaded = 0;
    const fetchedEntries = [];

    await broadcastProgress(0, total, 'downloading');

    try {
      // Reuse immutable static assets from previous versioned caches so mobile updates only download the 5 core files
      const existingKeys = (await caches.keys()).filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME);
      const oldCaches = await Promise.all(existingKeys.map((k) => caches.open(k)));

      const queue = CORE_PATHS.map((p) => ({ relPath: p, reuse: false }))
        .concat(STATIC_PATHS.map((p) => ({ relPath: p, reuse: true })));
      let cursor = 0;

      // Limit concurrency to 2 to avoid mobile TLS/packet drops on direct GitHub Pages connections
      async function worker() {
        while (cursor < queue.length) {
          const item = queue[cursor++];
          const url = resolveInScope(item.relPath);
          let res = item.reuse ? await findInExistingCaches(url, oldCaches) : null;
          if (!res) {
            res = await fetchWithRetry(url, 3, 12000);
          }
          fetchedEntries.push([url, res]);
          loaded += 1;
          await broadcastProgress(loaded, total, 'downloading');
        }
      }

      await Promise.all([worker(), worker()]);

      // Open isolated version cache and write all validated entries atomically
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(fetchedEntries.map(([url, res]) => cache.put(url, res)));
      await broadcastProgress(total, total, 'ready');
    } catch (err) {
      // Clean up partial new cache on failure so rollback to previous version is completely clean
      await caches.delete(CACHE_NAME).catch(() => {});
      await broadcastProgress(loaded, total, 'failed');
      throw err;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (msg.type === 'GET_SW_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: APP_VERSION, cacheName: CACHE_NAME });
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if(url.pathname.endsWith('/api/hub'))return;
  const scopeUrl = new URL(self.registration.scope);

  // Never intercept cross-origin requests (e.g., Firebase Realtime Database) or out-of-scope paths
  if (url.origin !== scopeUrl.origin) return;
  if (!url.pathname.startsWith(scopeUrl.pathname)) return;
  if (['devhub.html','devhub'].includes(url.pathname.slice(scopeUrl.pathname.length))) {
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      const hit=await cache.match(resolveInScope('./devhub.html'));
      if(!hit)return fetch(req);
      return hit.redirected?new Response(hit.body,{headers:hit.headers,status:hit.status}):hit;
    })());
    return;
  }

  // Always fetch version.json from network (never serve stale version metadata from cache)
  if (url.pathname.endsWith('/version.json') || url.pathname === scopeUrl.pathname + 'version.json') {
    event.respondWith(
      fetch(req, { cache: 'no-store' }).catch(() => new Response('{"offline":true}', {
        status: 503,
        headers: { 'Content-Type': 'application/json; charset=utf-8' }
      }))
    );
    return;
  }

  event.respondWith((async () => {
    // Strictly open ONLY this Service Worker's own versioned cache to prevent mixing versions
    const cache = await caches.open(CACHE_NAME);

    // 1. Navigation requests: serve version-matched cached index.html immediately (offline-first startup)
    if (req.mode === 'navigate') {
      const indexUrl = resolveInScope('./index.html');
      const cachedIndex = await cache.match(indexUrl);
      if (cachedIndex) return cachedIndex;

      try {
        const netRes = await fetch(req);
        if (netRes && netRes.ok) {
          cache.put(indexUrl, netRes.clone()).catch(() => {});
        }
        return netRes;
      } catch {
        return new Response('离线状态且本地缓存未就绪，请联网后刷新一次。', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    }

    // 2. Exact match inside this version's cache
    const cached = await cache.match(req);
    if (cached) return cached;

    // 3. Fallback to network for non-precached same-origin requests without polluting versioned core assets
    try {
      return await fetch(req);
    } catch {
      return new Response('', { status: 503, statusText: 'Offline' });
    }
  })());
});
