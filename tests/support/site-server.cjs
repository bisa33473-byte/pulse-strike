// Minimal static HTTP server for update / repair integration tests.
// It runs on localhost (secure context) so real Chromium Service Workers can be exercised.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.apk': 'application/vnd.android.package-archive', '.txt': 'text/plain; charset=utf-8'
};
async function createSiteServer(opts = {}) {
  let root = opts.root || path.resolve(__dirname, '../../');
  let handler = null;
  let fallbackStub = !!opts.fallbackStub;
  let noStore = opts.noStore !== false;
  let delayMs = opts.delayMs || 0;
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    requests.push({ method: req.method, url: req.url, time: Date.now() });
    if (handler) {
      try {
        let handled = handler(req, res, url);
        if (handled && typeof handled.then === 'function') handled = await handled;
        if (handled === true) return;
      } catch (e) { try { res.writeHead(500); res.end('hook error'); } catch {} return; }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    if (fallbackStub && /^\/(?:assets|vendor)\//.test(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': '0' });
      res.end(); return;
    }
    let rel;
    try { rel = decodeURIComponent(url.pathname).replace(/^\/+/, ''); } catch { res.writeHead(400); res.end(); return; }
    let file = path.resolve(root, rel);
    if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403); res.end(); return; }
    try {
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found: ' + rel); return; }
      const data = fs.readFileSync(file);
      const headers = { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': String(data.length) };
      if (noStore || /(?:^|\/)(?:sw\.js|version\.json|update-manifest\.json)$/.test(url.pathname)) headers['Cache-Control'] = 'no-store';
      res.writeHead(200, headers);
      if (req.method !== 'HEAD') res.end(data); else res.end();
    } catch (e) { res.writeHead(500); res.end(String(e && e.message)); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(opts.port || 0, '127.0.0.1', resolve); });
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}/`, port, requests,
    setRoot(next) { root = next; }, setHandler(fn) { handler = fn; }, setFallbackStub(v) { fallbackStub = !!v; },
    setDelay(ms) { delayMs = Math.max(0, Number(ms) || 0); },
    close: () => new Promise((resolve) => { server.closeAllConnections && server.closeAllConnections(); server.close(() => resolve()); })
  };
}
module.exports = { createSiteServer };
