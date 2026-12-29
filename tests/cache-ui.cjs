// Run under Chromium against a real local service worker.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createSiteServer } = require('./support/site-server.cjs');
const { version } = require('../version.json');
const cacheName = 'pulse-strike-v' + version;
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH });
  const site = await createSiteServer();
  const fail = path => site.setHandler((req, res, url) => {
    if (url.pathname !== '/' + path) return false;
    res.writeHead(503); res.end(); return true;
  });
  try {
    const p = await browser.newPage({viewport:{width:390,height:844}});
    p.setDefaultTimeout(22000);
    fail('script.js');
    await p.goto(site.url);
    await p.waitForSelector('#ps-recover a');
    assert.match(await p.innerText('#ps-recover'), /script\.js/);
    await p.close();
    site.setHandler(null);
    const a = await browser.newPage();
    await a.goto(site.url);
    await a.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await a.reload();
    await a.waitForSelector('.fhome');
    const remove = file => a.evaluate(async ([name, file]) =>
      (await caches.open(name)).delete(new URL(file, location.href)), [cacheName, file]);
    const css = 'boundary-ui.css?v=' + version;
    assert(await remove(css));
    await a.reload();
    assert.equal(await a.evaluate(async url => (await fetch(url)).status, css), 200);
    assert(await remove(css), 'verified CSS should have been restored');
    fail('boundary-ui.css');
    await a.reload();
    await a.waitForSelector('#ps-recover a');
    assert.match(await a.innerText('#ps-recover'), /boundary-ui.css/);
    site.setHandler(null);
    await a.goto(site.url + 'repair.html');
    await a.click('#start');
    await a.waitForSelector('.fhome');
    assert.equal(await a.locator('#ps-recover').count(), 0);
    assert(await remove('index.html'));
    site.setHandler((req,res,url) => {
      if (url.pathname !== '/index.html' && url.pathname !== '/') return false;
      res.writeHead(200, {'Content-Type':'text/html'}); res.end('other build'); return true;
    });
    assert.equal((await a.goto(site.url)).status(), 503);
    assert(!(await remove('index.html')), 'wrong shell must never be cached');
    site.setHandler(null);
    await a.goto(site.url);
    await a.waitForSelector('.fhome');
    console.log('Missing JS, CSS refill, recovery and mixed release protections OK');
  } finally { await browser.close(); await site.close(); }
})().catch(e => {console.error(e);process.exitCode=1});
