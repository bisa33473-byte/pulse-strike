// Run with Node + Playwright. Both the project and feedback service are simulated locally.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const {version} = require('../version.json');
const url = 'https://game.test/devhub.html';
const screens = [
  [393,852,59,34,0], [390,844,47,34,0], [320,568,20,0,0],
  [393,852,0,0,0], [852,393,0,21,59], [667,320,0,0,0],
  [375,360,44,20,0], [768,1024,24,20,0], [1280,800,0,0,0]
];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 try {
  const page=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true});
  const cdp=await page.context().newCDPSession(page);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4000);
  const sample={id:'PS-001',title:'测试反馈 · 手机界面',body:'检查顶部按钮、弹窗和底部操作栏。',who:'测试组',kind:'体验',priority:'高',stage:'待测试',version,updated:'2026-12-13'};
  let cloud=[{id:'PS',name:'焦土战线',version,issues:[sample],releases:[]}];
  await page.route('**/*',route=>{
   const req=route.request();
   if(req.url().startsWith(url))return route.fulfill({path:path.join(__dirname,'../devhub.html'),contentType:'text/html; charset=utf-8'});
   if(new URL(req.url()).pathname!=='/devhub_v1/projects.json')return route.abort();
   if(req.method()==='PUT')cloud=JSON.parse(req.postData());
   return route.fulfill({json:cloud,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'etag',etag:'"local"'}});
  });
  const close=page.locator('#dlg [data-a="close"]');
  const open=page.locator('#dlg[open]');
  await page.goto(url+'#cloud=1');
  await page.locator('#space').filter({hasText:'云端空间'}).waitFor();
  for(const [width,height,top,bottom,side] of screens){
   await page.setViewportSize({width,height});
   await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom,left:side,right:side}});
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.waitForTimeout(90);
   async function check(selector){
    const el=page.locator(selector).first();
    const r=await el.boundingBox();
    const label=`${width}×${height} ${selector} ${JSON.stringify(r)}`;
    if(selector==='#space'&&width===393)assert(r.y>=Math.max(top,44),label);
    assert(r&&r.x>=side-1&&r.x+r.width<=width-side+1&&r.y>=top&&r.y+r.height<=height-bottom+1,label);
    assert(await el.evaluate(n=>{const b=n.getBoundingClientRect();return n.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}),label);
   }
   for(const sel of ['header strong','#project','#space','#add'])await check(sel);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   if(width===393&&top===59&&process.env.HUB_PREVIEW)await page.screenshot({path:process.env.HUB_PREVIEW});
   for(const sel of ['#space','#add']){
    await page.locator(sel).tap();await open.waitFor();
    await check('#dlg [data-a="close"]');
    assert(await open.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await open.evaluate(n=>n.scrollTop=n.scrollHeight);
    await check('#dlg [data-a="close"]');
    if(sel==='#add')await check('#form>button.primary');
    await close.tap();await open.waitFor({state:'hidden'});
   }
   console.log('DevHub safe areas',width,height,top,'OK');
  }
  await page.setViewportSize({width:393,height:852});
  await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top:59,bottom:34,left:0,right:0}});
  cloud[0].version='6.7.0'; // The saved cloud project version can lag behind the running game.
  const report=encodeURIComponent(JSON.stringify({version,round:7}));
  await page.goto(url+'?fromGame#cloud=1&who=Tester&report='+report);
  await open.waitFor();
  assert.equal(await page.inputValue('[name="version"]'),version);
  await page.locator('[name="body"]').focus();
  await page.setViewportSize({width:393,height:386});
  await page.waitForFunction(()=>document.querySelector('#dlg').getBoundingClientRect().bottom<=352);
  await open.evaluate(n=>n.scrollTop=n.scrollHeight);
  assert((await close.boundingBox()).y>=59);
  await page.setViewportSize({width:393,height:852});
  await page.fill('[name="title"]','安全区回归');await page.fill('[name="body"]','测试内容');
  await page.tap('#form>button.primary');await open.waitFor({state:'hidden'});
  await page.locator('.titlebtn').filter({hasText:'安全区回归'}).tap();await close.tap();
  assert.equal(cloud[0].issues[0].version,version);
  await page.goto(url+'?local');await page.locator('#plus').waitFor();
  await page.locator('#out input[type=checkbox]').first().check();
  const foot=await page.locator('#batch').boundingBox();
  assert(foot.y+foot.height<=852-34);
  await page.tap('#add');await page.fill('[name="who"]','Tester');
  await page.fill('[name="title"]','本机保存');await page.fill('[name="body"]','离线测试');
  await page.tap('#form>button.primary');await open.waitFor({state:'hidden'});
  await page.reload();await page.locator('.titlebtn').filter({hasText:'本机保存'}).waitFor();
  assert.deepEqual(errors,[]);console.log('Mock cloud and local feedback OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

