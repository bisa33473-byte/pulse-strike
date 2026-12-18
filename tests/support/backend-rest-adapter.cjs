// Routes Firebase RTDB REST calls for frontier_v6 to the same in-memory fake backend the fake SDK uses.
// Generic social/profile paths are delegated to restMock. Used by realtime hybrid E2E tests.
function createBackendRestAdapter(backend, restMock) {
  let pushSeq = 0;
  const headers = {
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,PUT,PATCH,POST,DELETE,OPTIONS',
    'Access-Control-Expose-Headers': 'ETag', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'
  };
  const resolveSV = (v) => {
    if (Array.isArray(v)) return v.map(resolveSV);
    if (v && typeof v === 'object') {
      if (v['.sv'] === 'timestamp') return Date.now();
      const o = {};
      for (const k of Object.keys(v)) o[k] = resolveSV(v[k]);
      return o;
    }
    return v;
  };
  async function routeHandler(route) {
    const req = route.request();
    const u = new URL(req.url());
    if (!u.pathname.startsWith('/frontier_v6/')) return restMock.mock(route);
    let data = null;
    try { data = req.postData() ? JSON.parse(req.postData()) : null; } catch {}
    const reply = (body, status = 200, extra = {}) => route.fulfill({ status, headers: { ...headers, ...extra }, body: body === undefined ? '' : JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return reply(null);
    const rel = u.pathname.slice('/frontier_v6/'.length).replace(/\.json$/, '');
    const parts = rel.split('/').filter(Boolean);
    const id = parts[0];
    if (!id || !/^[A-Z0-9]{6}$/.test(id)) return reply({ error: 'bad room' }, 400);
    const base = 'frontier_v6/' + id;
    if (parts.length === 1) {
      const s = backend.get(base + '/s'), c = backend.get(base + '/c');
      return reply(s == null && c == null ? null : { s: s ?? null, c: c ?? null });
    }
    if (parts[1] === 's') {
      const etag = '"s-' + backend.revOf(base + '/s') + '"';
      if (req.method() === 'GET') return reply(backend.get(base + '/s') ?? null, 200, { ETag: etag });
      if (req.method() === 'PUT') {
        const want = req.headers()['if-match'];
        const currentRev = backend.revOf(base + '/s');
        if (want !== etag) {
          return reply(backend.get(base + '/s') ?? null, 412, { ETag: '"s-' + currentRev + '"' });
        }
        const value = data == null ? null : (typeof data === 'string' ? data : JSON.stringify(data));
        const out = backend.cas(base + '/s', currentRev, value);
        return reply(out.ok ? out.value : (backend.get(base + '/s') ?? null), out.ok ? 200 : 412, { ETag: '"s-' + backend.revOf(base + '/s') + '"' });
      }
      if (req.method() === 'DELETE') { backend.write(base + '/s', null); return reply(null); }
      return reply({ error: 'method' }, 405);
    }
    if (parts[1] === 'c') {
      if (req.method() === 'GET') return reply(backend.get(base + '/c') ?? null);
      if (req.method() === 'DELETE') { backend.write(base + '/c', null); return reply(null); }
      if (req.method() === 'POST') {
        const msg = { ...(data || {}) };
        msg.ts = resolveSV(msg.ts);
        if (msg.ts == null) msg.ts = Date.now();
        const key = '-N' + String(Date.now()).padStart(13, '0') + '-' + String(++pushSeq).padStart(4, '0') + Math.random().toString(36).slice(2, 6);
        backend.write(base + '/c/' + key, msg);
        return reply({ name: key });
      }
      return reply({ error: 'method' }, 405);
    }
    return reply({ error: 'not found' }, 404);
  }
  return { routeHandler };
}
module.exports = { createBackendRestAdapter };
