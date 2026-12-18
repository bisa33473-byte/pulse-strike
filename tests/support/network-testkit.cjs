// Offline test doubles for tests/network-unit.cjs:
//   - FakeServer: an in-memory frontier_v6 room store with ETag-aware REST endpoints
//   - makeFakeSdk: a minimal firebase compat (v9.1 shape) database used for realtime/transaction branches
//   - makeFetch: fetch() implementation wiring the REST endpoints to FakeServer
// No external dependencies and no real network access.

'use strict';

function clone(v) {
 if (v == null) return v;
 return JSON.parse(JSON.stringify(v));
}

function headerGet(headers, name) {
 const lower = String(name).toLowerCase();
 if (!headers) return undefined;
 if (typeof headers.get === 'function') {
  try {
   const v = headers.get(name);
   if (v != null) return v;
   return headers.get(lower);
  } catch (e) { return undefined; }
 }
 const keys = Object.keys(headers);
 for (let i = 0; i < keys.length; i++) {
  if (keys[i].toLowerCase() === lower) return headers[keys[i]];
 }
 return undefined;
}

function makeResponse(status, body, extraHeaders) {
 const h = Object.assign({}, extraHeaders || {});
 return {
  ok: status >= 200 && status < 300,
  status: status,
  headers: {
   get: function (name) {
    const k = String(name).toLowerCase();
    const keys = Object.keys(h);
    for (let i = 0; i < keys.length; i++) if (keys[i].toLowerCase() === k) return String(h[keys[i]]);
    return null;
   }
  },
  async json() { return body === undefined ? null : clone(body); },
  async text() { return body === undefined ? '' : (typeof body === 'string' ? body : JSON.stringify(body)); }
 };
}

function resolveServerValues(value) {
 if (value && typeof value === 'object') {
  if (value['.sv'] === 'timestamp') return Date.now();
  if (Array.isArray(value)) return value.map(resolveServerValues);
  const out = {};
  Object.keys(value).forEach(function (k) { out[k] = resolveServerValues(value[k]); });
  return out;
 }
 return value;
}

class FakeServer {
 constructor() {
  this.rooms = new Map(); // id -> { s: string|null, c: object|null }
  this.etags = new Map(); // id -> number
  this.pushSeq = 0;
  this.requests = [];
  this.onChange = null;
  this.forceConflict = 0;
  this.failGets = 0; // next N GETs -> 503
  this.failChat = 0; // next N chat POSTs -> 503
  this.offline = false;
  this.delayMs = 0;
  this.txDelayMs = 0;
  this.maxConcurrentGets = 0;
  this._concurrentGets = 0;
 }

 room(id) { return this.rooms.get(id) || null; }
 ensure(id) {
  if (!this.rooms.has(id)) this.rooms.set(id, { s: null, c: null });
  return this.rooms.get(id);
 }
 bump(id) { this.etags.set(id, (this.etags.get(id) || 0) + 1); }
 etag(id) { return '"' + id + '-' + (this.etags.get(id) || 0) + '"'; }
 getS(id) { const r = this.rooms.get(id); return r ? r.s : null; }
 setS(id, raw, opts) {
  const r = this.ensure(id);
  r.s = raw == null ? null : raw;
  this.bump(id);
  if (!opts || !opts.silent) this.changed(id, 's');
 }
 setChat(id, pushKey, entry) {
  const r = this.ensure(id);
  if (!r.c) r.c = {};
  r.c[pushKey] = entry;
  this.changed(id, 'c');
 }
 clearChat(id, opts) {
  const r = this.ensure(id);
  const had = !!r.c;
  r.c = null;
  if (had && (!opts || !opts.silent)) this.changed(id, 'c');
 }
 root(id) {
  const r = this.rooms.get(id);
  if (!r || (r.s == null && r.c == null)) return null;
  const out = {};
  if (r.s != null) out.s = r.s;
  if (r.c != null) out.c = clone(r.c);
  return out;
 }
 changed(id, kind) { if (typeof this.onChange === 'function') this.onChange(id, kind); }
 nextPushKey() { this.pushSeq++; return '-PS' + String(this.pushSeq).padStart(10, '0'); }
}

function makeFetch(server) {
 return async function fakeFetch(url, init) {
  init = init || {};
  const method = String(init.method || 'GET').toUpperCase();
  const u = new URL(url);
  server.requests.push({ method: method, url: url, headers: init.headers || {}, body: init.body });
  if (server.offline) throw new TypeError('fetch failed');
  if (server.delayMs) await new Promise(function (r) { setTimeout(r, server.delayMs); });
  let m = /^\/frontier_v6\/([A-Z0-9]{6})(?:\/(s|c))?\.json$/.exec(u.pathname);
  if (!m) {
   // allow numeric/invalid ids to hit a 404
   return makeResponse(404, null);
  }
  const id = m[1];
  const part = m[2] || '';
  if (method === 'OPTIONS') return makeResponse(204, null);

  if (method === 'GET' && !part) {
   server._concurrentGets++;
   server.maxConcurrentGets = Math.max(server.maxConcurrentGets, server._concurrentGets);
   try {
    if (server.failGets > 0) { server.failGets--; return makeResponse(503, null); }
    return makeResponse(200, server.root(id));
   } finally { server._concurrentGets--; }
  }
  if (method === 'GET' && part === 's') {
   if (server.failGets > 0) { server.failGets--; return makeResponse(503, null); }
   const headers = {};
   if (String(headerGet(init.headers, 'x-firebase-etag')).toLowerCase() === 'true') headers.etag = server.etag(id);
   return makeResponse(200, server.getS(id), headers);
  }
  if (method === 'PUT' && part === 's') {
   let payload = null;
   try { payload = JSON.parse(init.body); } catch (e) { payload = null; }
   const currentEtag = server.etag(id);
   const ifMatch = headerGet(init.headers, 'if-match');
   if (server.forceConflict > 0 || !ifMatch || ifMatch !== currentEtag) {
    if (server.forceConflict > 0) server.forceConflict--;
    return makeResponse(412, server.getS(id), { etag: currentEtag });
   }
   const str = payload == null ? null : payload;
   if (str !== null && typeof str !== 'string') return makeResponse(400, null);
   server.setS(id, str);
   return makeResponse(200, str, { etag: server.etag(id) });
  }
  if (part === 'c') {
   if (method === 'GET') {
    const r = server.room(id);
    return makeResponse(200, r && r.c != null ? clone(r.c) : null);
   }
   if (method === 'POST') {
    if (server.failChat > 0) { server.failChat--; return makeResponse(503, null); }
    let payload;
    try { payload = JSON.parse(init.body); } catch (e) { return makeResponse(400, null); }
    payload = resolveServerValues(payload);
    const key = server.nextPushKey();
    server.setChat(id, key, payload);
    return makeResponse(200, { name: key });
   }
   if (method === 'DELETE') {
    server.clearChat(id, { silent: server.suppressChatClearNotify === true });
    return makeResponse(200, null);
   }
  }
  return makeResponse(405, null);
 };
}

// Minimal firebase compat v9.1-like surface used by PSSync:
// firebase.apps / initializeApp(opts) / app() / database(); database().ref(path);
// ref.on('value', cb, errCb) / off / once / transaction(fn) / push() / set / remove.
// database().ServerValue.TIMESTAMP.
function makeFakeSdk(server) {
 const rootListeners = new Map(); // path -> Set<{cb, errCb}>
 const infoListeners = new Set();
 const refs = []; // every ref created (for diagnostics)
 // holdRoot=true makes the fake database join the room but never deliver value events
 // (used to exercise the 6s first-frame timeout -> polling fallback).
 const sdk = { server: server, connected: true, holdRoot: false, stats: { pushCalls: 0, transactions: 0, sets: 0 } };

 function snapshot(value) {
  const v = value === undefined ? null : value;
  return {
   key: null,
   val: function () { return v == null ? null : clone(v); },
   exists: function () { return v != null; }
  };
 }
 function currentValue(path) {
  if (path === '.info/connected') return sdk.connected;
  const m = /^frontier_v6\/([A-Z0-9]{6})(?:\/(s|c)(?:\/([^/]+))?)?$/.exec(path);
  if (!m) return null;
  const room = server.rooms.get(m[1]);
  if (!room) return null;
  if (!m[2]) return (room.s != null || room.c != null) ? { s: room.s, c: clone(room.c) } : null;
  if (m[2] === 's') return room.s;
  if (m[3]) return room.c ? (room.c[m[3]] === undefined ? null : clone(room.c[m[3]])) : null;
  return clone(room.c);
 }
 function related(listenerPath, changedPath) {
  return listenerPath === changedPath || changedPath.indexOf(listenerPath + '/') === 0 || listenerPath.indexOf(changedPath + '/') === 0;
 }
 function emit(path) {
  const set = rootListeners.get(path);
  if (!set) return;
  Array.from(set).forEach(function (entry) {
   if (!entry.active) return;
   try { entry.cb(snapshot(currentValue(path))); } catch (e) { /* simulate async SDK error */ setTimeout(function () { throw e; }, 0); }
  });
 }
 function notifyPath(changedPath) {
  if (changedPath === '.info/connected') {
   Array.from(infoListeners).forEach(function (entry) { if (entry.active) entry.cb(snapshot(sdk.connected)); });
   return;
  }
  if (sdk.holdRoot) return;
  Array.from(rootListeners.keys()).forEach(function (p) {
   if (related(p, changedPath)) emit(p);
  });
 }
 server.onChange = function (id, kind) { notifyPath('frontier_v6/' + id + '/' + kind); };

 class FakeRef {
  constructor(path) {
   this.path = path;
   this.key = path.split('/').pop();
   refs.push(this);
  }
  child(p) { return new FakeRef(this.path + '/' + String(p).replace(/^\/+/, '')); }
  on(event, cb, errCb) {
   if (event !== 'value') throw new Error('fake sdk only supports value');
   const entry = { cb: cb, errCb: errCb || null, active: true };
   if (this.path === '.info/connected') {
    infoListeners.add(entry);
    queueMicrotask(function () { if (entry.active) cb(snapshot(sdk.connected)); });
    return cb;
   }
   let set = rootListeners.get(this.path);
   if (!set) { set = new Set(); rootListeners.set(this.path, set); }
   set.add(entry);
   if (!sdk.holdRoot) queueMicrotask(function () { if (entry.active && !sdk.holdRoot) entry.cb(snapshot(currentValue(this.path))); }.bind(this));
   return cb;
  }
  off(event, cb) {
   if (this.path === '.info/connected') {
    Array.from(infoListeners).forEach(function (entry) { if (cb === undefined || entry.cb === cb) { entry.active = false; infoListeners.delete(entry); } });
    return;
   }
   const set = rootListeners.get(this.path);
   if (!set) return;
   Array.from(set).forEach(function (entry) {
    if (cb === undefined || entry.cb === cb) { entry.active = false; set.delete(entry); }
   });
   if (!set.size) rootListeners.delete(this.path);
  }
  once(event) {
   return Promise.resolve(snapshot(currentValue(this.path)));
  }
  async transaction(fn) {
   sdk.stats.transactions++;
   const m = /^frontier_v6\/([A-Z0-9]{6})\/s$/.exec(this.path);
   if (!m) throw new Error('transaction only on s in fake');
   const id = m[1];
   for (let attempt = 0; attempt < 25; attempt++) {
    const cur = server.getS(id);
    const out = fn(cur);
    if (out === undefined) return { committed: false, snapshot: snapshot(cur) };
    if (server.txDelayMs) await new Promise(function (r) { setTimeout(r, server.txDelayMs); });
    else await Promise.resolve();
    if (server.getS(id) !== cur) continue; // datastale -> re-run with fresh state
    server.setS(id, out == null ? null : out);
    return { committed: true, snapshot: snapshot(out) };
   }
   return { committed: false, snapshot: snapshot(server.getS(id)) };
  }
  push(value) {
   sdk.stats.pushCalls++;
   const key = server.nextPushKey();
   const ref = new FakeRef(this.path + '/' + key);
   if (value !== undefined) ref.set(value);
   return ref;
  }
  set(value) {
   sdk.stats.sets++;
   const m = /^frontier_v6\/([A-Z0-9]{6})\/c\/([^/]+)$/.exec(this.path);
   if (m) {
    server.setChat(m[1], m[2], resolveServerValues(value));
    return Promise.resolve();
   }
   const s = /^frontier_v6\/([A-Z0-9]{6})\/c$/.exec(this.path);
   if (s) {
    server.ensure(s[1]).c = resolveServerValues(value);
    server.changed(s[1], 'c');
    return Promise.resolve();
   }
   const sPath = /^frontier_v6\/([A-Z0-9]{6})\/s$/.exec(this.path);
   if (sPath) { server.setS(sPath[1], value); return Promise.resolve(); }
   return Promise.resolve();
  }
  remove() {
   const m = /^frontier_v6\/([A-Z0-9]{6})\/c$/.exec(this.path);
   if (m) { server.clearChat(m[1]); return Promise.resolve(); }
   const s = /^frontier_v6\/([A-Z0-9]{6})\/s$/.exec(this.path);
   if (s) { server.setS(s[1], null); return Promise.resolve(); }
   return Promise.resolve();
  }
 }

 const db = {
  ref: function (path) { return new FakeRef(String(path).replace(/^\/+/, '')); },
  goOnline: function () { sdk.connected = true; notifyPath('.info/connected'); },
  goOffline: function () { sdk.connected = false; notifyPath('.info/connected'); }
 };
 const app = { options: null, database: function () { return db; } };
 const firebase = {
  apps: [],
  initializeApp: function (options, name) {
   const a = { options: options || {}, database: function () { return db; } };
   if (name) { this._named = this._named || {}; this._named[name] = a; return a; }
   this.apps.push(a);
   this._app = a;
   return a;
  },
  app: function (name) {
   if (name) { if (this._named && this._named[name]) return this._named[name]; throw new Error('no app ' + name); }
   if (!this._app) throw new Error('no default app');
   return this._app;
  },
  database: function () { return db; }
 };
 firebase.database.ServerValue = { TIMESTAMP: { '.sv': 'timestamp' } };

 sdk.firebase = firebase;
 sdk.db = db;
 sdk.notifyRoom = function (id, kind) { notifyPath('frontier_v6/' + id + '/' + (kind || 's')); };
 sdk.setConnected = function (v) { sdk.connected = !!v; notifyPath('.info/connected'); };
 sdk.emitError = function (path, err) {
  const set = rootListeners.get(path);
  if (!set) return;
  Array.from(set).forEach(function (entry) { if (entry.active && entry.errCb) entry.errCb(err); });
 };
 sdk.listenerCount = function (path) {
  if (path === '.info/connected') return infoListeners.size;
  const set = rootListeners.get(path);
  return set ? set.size : 0;
 };
 sdk.resetStats = function () { sdk.stats.pushCalls = 0; sdk.stats.sets = 0; sdk.stats.transactions = 0; };
 sdk.refs = refs;
 return sdk;
}

function createWorld() {
 const server = new FakeServer();
 const sdk = makeFakeSdk(server);
 return { server: server, sdk: sdk, firebase: sdk.firebase, fetch: makeFetch(server) };
}

module.exports = { FakeServer, makeFetch, makeFakeSdk, createWorld, headerGet, makeResponse };
