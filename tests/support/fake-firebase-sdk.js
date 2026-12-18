/* Minimal Firebase compat SDK for PSSync browser tests (NOT production code).
 * Talks to the test server's /__fb endpoints: value snapshots over SSE, per-path CAS transactions.
 */
(function (global) {
  'use strict';
  if (global.firebase && global.firebase.__psFake) return;
  const ORIGIN = global.location.origin;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (p) => String(p == null ? '' : p).split('/').filter(Boolean).join('/');
  let pushSeq = 0;
  function resolveSV(v) {
    if (Array.isArray(v)) return v.map(resolveSV);
    if (v && typeof v === 'object') {
      if (v['.sv'] === 'timestamp') return Date.now();
      const out = {};
      for (const k of Object.keys(v)) out[k] = resolveSV(v[k]);
      return out;
    }
    return v;
  }
  function snap(value) {
    const exists = value !== undefined && value !== null;
    return { exists: () => exists, val: () => (exists ? JSON.parse(JSON.stringify(value)) : null) };
  }
  async function getAll(path) {
    const r = await fetch(ORIGIN + '/__fb/get?path=' + encodeURIComponent(path), { cache: 'no-store' });
    if (!r.ok) throw new Error('fake-fb get ' + r.status);
    return r.json();
  }
  async function post(path, body) {
    const r = await fetch(ORIGIN + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ...j };
  }
  const listeners = new Set();
  let es = null;
  let refreshing = false;
  let refreshAgain = false;
  function ensureStream() {
    if (es || typeof EventSource !== 'function') return;
    es = new EventSource(ORIGIN + '/__fb/stream');
    es.onmessage = () => scheduleRefresh();
    es.onopen = () => scheduleRefresh();
    es.onerror = () => {};
  }
  function closeStreamIfIdle() {
    if (listeners.size === 0 && es) { try { es.close(); } catch {} es = null; }
  }
  function scheduleRefresh() {
    refreshAgain = true;
    if (refreshing) return;
    setTimeout(runRefreshLoop, 0);
  }
  async function runRefreshLoop() {
    if (refreshing) return;
    refreshing = true;
    try {
      while (refreshAgain) {
        refreshAgain = false;
        for (const item of Array.from(listeners)) await refreshOne(item);
      }
    } finally {
      refreshing = false;
    }
  }
  async function refreshOne(item) {
    if (!listeners.has(item)) return;
    try {
      if (item.path === '.info/connected') {
        if (item.last !== 'true') { item.last = 'true'; item.cb(snap(true)); }
        return;
      }
      const j = await getAll(item.path);
      const sig = JSON.stringify(j.value);
      if (sig === item.last) return;
      item.last = sig;
      item.cb(snap(j.value));
    } catch {}
  }
  function Ref(path) {
    this.path = norm(path);
    this.key = this.path ? this.path.split('/').pop() : null;
  }
  Ref.prototype.child = function (p) { return new Ref(this.path ? this.path + '/' + p : p); };
  Ref.prototype.on = function (event, cb, errCb) {
    if (event !== 'value' || typeof cb !== 'function') return cb;
    if (this.path === '.info/connected') { cb(snap(true)); return cb; }
    const item = { path: this.path, cb, last: undefined };
    // last: undefined forces initial callback even for a null value
    item.last = '__unset__' + Math.random();
    listeners.add(item);
    ensureStream();
    refreshOne(item);
    return cb;
  };
  Ref.prototype.off = function (event, cb) {
    for (const item of Array.from(listeners)) {
      if (item.path === this.path && (!cb || item.cb === cb)) listeners.delete(item);
    }
    closeStreamIfIdle();
  };
  Ref.prototype.once = async function () {
    if (this.path === '.info/connected') return snap(true);
    const j = await getAll(this.path);
    return snap(j.exists ? j.value : null);
  };
  Ref.prototype.transaction = async function (fn) {
    for (let i = 0; i < 40; i++) {
      const j = await getAll(this.path);
      const cur = j.exists ? j.value : null;
      let next;
      try { next = fn(cur); } catch (e) { return { committed: false, snapshot: snap(cur) }; }
      if (next === undefined) return { committed: false, snapshot: snap(cur) };
      if (next === null) {
        // CAS with null = delete (only valid when current path rev matches)
      }
      const out = await post('/__fb/cas', { path: this.path, rev: j.rev, value: next === null ? null : resolveSV(next) });
      if (out.status === 200 && out.ok) return { committed: true, snapshot: snap(out.value) };
      await sleep(20 + Math.random() * 60);
    }
    throw new Error('fake transaction retry limit');
  };
  Ref.prototype.set = async function (value) {
    const out = await post('/__fb/set', { path: this.path, value: value == null ? null : resolveSV(value) });
    if (out.status !== 200) throw new Error('fake set failed');
    return out;
  };
  Ref.prototype.remove = async function () { return this.set(null); };
  Ref.prototype.push = function () {
    const key = '-N' + String(Date.now()).padStart(13, '0') + '-' + String(++pushSeq).padStart(4, '0') + Math.random().toString(36).slice(2, 6);
    return new Ref(this.path ? this.path + '/' + key : key);
  };
  function initializeApp(options, name) {
    name = name || '[DEFAULT]';
    if (apps[name]) return apps[name];
    const app = { name, options: options || {}, database() { return db; } };
    apps[name] = app;
    return app;
  }
  const apps = {};
  function app(name) { return apps[name || '[DEFAULT]'] || null; }
  const db = {
    ref(path) { return new Ref(path); },
    goOnline() {}, goOffline() {}
  };
  function database() { return db; }
  database.ServerValue = { TIMESTAMP: { '.sv': 'timestamp' } };
  const fb = { __psFake: true, apps, initializeApp, app, database };
  global.firebase = fb;
})(window);
