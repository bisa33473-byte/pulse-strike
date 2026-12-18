// Tiny in-process fake Firebase RTDB backend used ONLY by network E2E tests.
// Supports value snapshots over SSE, per-path CAS (Firebase transaction semantics), set and push via fake SDK.
function createFakeFirebaseBackend(opts = {}) {
  const tree = {};
  const revs = new Map();
  let rev = 0;
  let latencyMs = opts.latencyMs || 0;
  const clients = new Set();
  let writes = 0, transactions = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const parts = (p) => String(p || '').split('/').filter(Boolean);
  function getPath(p) {
    let cur = tree;
    for (const seg of parts(p)) {
      if (cur == null || typeof cur !== 'object' || !(seg in cur)) return undefined;
      cur = cur[seg];
    }
    return cur;
  }
  function setPath(p, value) {
    const seg = parts(p);
    if (!seg.length) return;
    let cur = tree;
    for (let i = 0; i < seg.length - 1; i++) {
      if (cur[seg[i]] == null || typeof cur[seg[i]] !== 'object') cur[seg[i]] = {};
      cur = cur[seg[i]];
    }
    if (value == null) delete cur[seg[seg.length - 1]];
    else cur[seg[seg.length - 1]] = value;
  }
  function notify() {
    const payload = 'data: ' + JSON.stringify({ rev }) + '\n\n';
    for (const res of clients) { try { res.write(payload); } catch {} }
  }
  function write(p, value) { setPath(p, value); rev++; revs.set(p, rev); writes++; notify(); }
  function readBody(req) {
    return new Promise((resolve) => {
      let s = '';
      req.on('data', (c) => { s += c; });
      req.on('end', () => { try { resolve(s ? JSON.parse(s) : null); } catch { resolve(null); } });
      req.on('error', () => resolve(null));
    });
  }
  function json(res, status, obj) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/__fb/')) return false;
    if (url.pathname === '/__fb/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-store', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 12000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return true;
    }
    if (latencyMs) await sleep(latencyMs);
    if (req.method === 'GET' && url.pathname === '/__fb/get') {
      const p = url.searchParams.get('path') || '';
      if (p === '.info/connected') return json(res, 200, { exists: true, value: true, rev: 0 }), true;
      const value = getPath(p);
      const exists = value !== undefined && value !== null;
      return json(res, 200, { exists, value: exists ? value : null, rev: revs.get(p) || 0 }), true;
    }
    if (req.method === 'POST' && url.pathname === '/__fb/set') {
      const body = await readBody(req);
      write(String(body.path || ''), body.value === undefined ? null : body.value);
      return json(res, 200, { ok: true, rev: revs.get(String(body.path || '')) || rev, value: getPath(String(body.path || '')) }), true;
    }
    if (req.method === 'POST' && url.pathname === '/__fb/cas') {
      const body = await readBody(req);
      const p = String(body.path || '');
      const current = revs.get(p) || 0;
      if (body.rev !== current) {
        return json(res, 409, { ok: false, rev: current, value: getPath(p) ?? null }), true;
      }
      transactions++;
      write(p, body.value === undefined ? null : body.value);
      return json(res, 200, { ok: true, rev: revs.get(p) || rev, value: getPath(p) ?? null }), true;
    }
    json(res, 404, { error: 'not found' });
    return true;
  }
  return {
    handle, get: getPath, write,
    revOf(p) { return revs.get(String(p || '')) || 0; },
    cas(p, expectedRev, value) {
      p = String(p || '');
      if ((revs.get(p) || 0) !== expectedRev) return { ok: false, rev: revs.get(p) || 0, value: getPath(p) ?? null };
      transactions++;
      write(p, value === undefined ? null : value);
      return { ok: true, rev: revs.get(p) || rev, value: getPath(p) ?? null };
    },
    setLatency(ms) { latencyMs = Math.max(0, Number(ms) || 0); },
    get writes() { return writes; }, get transactions() { return transactions; }, get clientCount() { return clients.size; },
    snapshotTree() { return JSON.parse(JSON.stringify(tree)); },
    close() { for (const res of clients) { try { res.end(); } catch {} } clients.clear(); }
  };
}
module.exports = { createFakeFirebaseBackend };
