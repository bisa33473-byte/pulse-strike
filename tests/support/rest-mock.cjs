// Firebase REST + social mock shared by the browser E2E tests.
// Implements frontier_v6: root {s,c}, s.json ETag compare-and-swap, c.json push map, plus generic social paths.
function createRestMock(opts = {}) {
  const store = {};
  const rooms = new Map(); // id -> {s:string|null, c:object|null}
  let revision = 0;
  let pushSeq = 0;
  let conflicts = 0;
  let forceConflict = false;
  let chatPosts = 0;
  let statePuts = 0;
  let delayMs = opts.delayMs || 0;
  const room = (id) => {
    if (!rooms.has(id)) rooms.set(id, { s: null, c: null });
    return rooms.get(id);
  };
  const headers = () => ({
    'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,PUT,PATCH,POST,DELETE,OPTIONS',
    'Access-Control-Expose-Headers': 'ETag', 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'
  });
  async function mock(route) {
    const req = route.request();
    const u = new URL(req.url());
    let data = null;
    try { data = req.postData() ? JSON.parse(req.postData()) : null; } catch { data = null; }
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    const reply = (body, status = 200, extra = {}) => route.fulfill({ status, headers: { ...headers(), ...extra }, body: body === undefined ? '' : JSON.stringify(body) });
    const method = req.method();
    if (method === 'OPTIONS') return reply(null);
    let p = u.pathname;
    if (p.startsWith('/frontier_v6/')) {
      const rest = p.slice('/frontier_v6/'.length).replace(/\.json$/, '');
      const parts = rest.split('/').filter(Boolean);
      const id = parts[0];
      if (!id || !/^[A-Z0-9]{6}$/.test(id)) return reply({ error: 'bad room' }, 400);
      const r = room(id);
      const etag = '"s-' + revision + '"';
      if (parts.length === 1) {
        return reply(r.s == null && r.c == null ? null : { s: r.s ?? null, c: r.c ?? null });
      }
      if (parts[1] === 's') {
        if (method === 'GET') return reply(r.s == null ? null : r.s, 200, { ETag: etag });
        if (method === 'PUT') {
          if (forceConflict || req.headers()['if-match'] !== etag) { forceConflict = false; conflicts++; return reply(r.s == null ? null : r.s, 412, { ETag: etag }); }
          r.s = data == null ? null : (typeof data === 'string' ? data : JSON.stringify(data));
          revision++; statePuts++;
          return reply(r.s == null ? null : r.s, 200, { ETag: '"s-' + revision + '"' });
        }
        if (method === 'DELETE') {
          if (req.headers()['if-match'] && req.headers()['if-match'] !== etag) { conflicts++; return reply(r.s, 412, { ETag: etag }); }
          r.s = null; revision++;
          return reply(null);
        }
        return reply({ error: 'method' }, 405);
      }
      if (parts[1] === 'c') {
        if (method === 'GET') return reply(r.c == null ? null : r.c);
        if (method === 'DELETE') { r.c = null; return reply(null); }
        if (method === 'POST') {
          if (!data || typeof data !== 'object') return reply({ error: 'bad chat' }, 400);
          const msg = { ...data };
          if (msg.ts && typeof msg.ts === 'object' && msg.ts['.sv'] === 'timestamp') msg.ts = Date.now();
          const key = '-N' + String(++pushSeq).padStart(6, '0') + '-' + Math.random().toString(36).slice(2, 8);
          r.c = r.c || { ...(r.c || {}) };
          r.c[key] = msg; chatPosts++;
          return reply({ name: key }, 200);
        }
        return reply({ error: 'method' }, 405);
      }
    }
    // Generic social/profile/invite storage, same "last two path segments" convention as the legacy mock.
    const raw = p.replace(/\.json$/, '');
    const seg = raw.split('/').filter(Boolean);
    const key = '/' + seg.slice(-2).join('/');
    if (method === 'PUT') store[key] = data;
    else if (method === 'PATCH') store[key] = { ...(store[key] || {}), ...(data || {}) };
    else if (method === 'DELETE') delete store[key];
    return reply(store[key] === undefined ? null : store[key]);
  }
  return {
    mock, store, rooms,
    get conflicts() { return conflicts; },
    get chatPosts() { return chatPosts; },
    get statePuts() { return statePuts; },
    setDelay(ms) { delayMs = Math.max(0, Number(ms) || 0); },
    setForceConflict(v) { forceConflict = !!v; },
    roomSnapshot(id) { const r = room(id); return { s: r.s, c: r.c }; }
  };
}
module.exports = { createRestMock };
