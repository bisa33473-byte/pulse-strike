const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const url=require('node:url').pathToFileURL(require('path').resolve(__dirname,'../index.html')).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 try{
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:393,height:852},reducedMotion:'reduce'});
  const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.stack)});
  p.setDefaultTimeout(4000);await p.route(/^https?:/,route=>route.abort());await p.goto(url);
  const click=id=>p.locator(`[data-f="${id}"]:visible`).last().tap();
  const cdp=await p.context().newCDPSession(p);
  await click('devlog');
  const newest=p.locator('.fdevlogEntry').first();
  assert.match(await newest.textContent(),new RegExp(require('../version.json').version.replaceAll('.', '[.]')));
  assert.match(await newest.locator('time').textContent(),/[0-9]+:[0-9]+:[0-9]+/);
  await click('close');
  await click('academy');await click('track:field');await click('workshop:raid');
  async function layout(){
   for(const [width,height,top,bottom,side] of [[320,568,20,0,0],[667,320,0,0,0],[844,390,0,21,54],[393,852,59,34,0]]){
    await p.setViewportSize({width,height});await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom,left:side,right:side}});
    await p.waitForTimeout(70);
    const sizes=await p.evaluate(()=>Array.from(document.querySelectorAll('.raidHUD button,#fbig,[data-f=lock]')).map(n=>[n.id||n.dataset.f,n.getBoundingClientRect().toJSON()]));
    assert.equal(sizes.length,5);
    for(const [name,r] of sizes)assert(r.width>0&&r.height>20&&r.left>=side-1&&r.right<=width-side+1&&r.top>=top-1&&r.bottom<=height-bottom+1,`${width} ${name} ${JSON.stringify(r)}`);
   }
  }
  await layout();await click('why');await click('close');
  const move=k=>p.locator(`#fbig [data-cell="${k}"]`).first().tap();
  await move('-3,0');await click('lock');await click('act:guard');await click('lock');
  await click('raidAid');await click('assist:rescue-2');
  if(process.env.RAID_PREVIEW)await p.screenshot({path:process.env.RAID_PREVIEW});
  await move('-4,0');await click('lock');await click('raidAid');await click('assist:ammo-2');
  await p.locator('#fpop h2').filter({hasText:'训练完成'}).waitFor();
  assert.equal(await p.evaluate(()=>localStorage.getItem('ps.front8.solo')),null);
  await click('academy');await click('close');await click('home');
  await click('solo');await click('mode:coop');await click('create');await click('rules');
  await p.selectOption('#rule-difficulty','hard');await click('applyRules');await click('bless');await click('start');
  await layout();assert.match(await p.locator('.raidHUD').textContent(),/40\/40/);
  await click('raidMark');await p.locator('[data-f^="ping:0:"]').tap();await click('raidInfo');
  assert.match(await p.locator('#fpop').textContent(),/集合/);await click('close');
  await click('lock');await p.locator('.fbrief b').filter({hasText:'第 2 回合'}).waitFor();
  await click('exit');await click('home');await click('continue');await p.locator('.raidHUD').waitFor();
  for(let i=0;i<71;i++){
   if(await p.locator('.raidReport').count())break;
   if(await p.locator('#fpop[open] #effectPreview').count()){
    assert.match(await p.locator('#effectPreview').innerText(),/下轮/);await click('skipEffect')
   }
   await click('lock');
  }
  await p.locator('.raidReport').waitFor();
  assert.equal(await p.locator('.raidReport article').count(),3);
  await click('replay');await p.locator('#replayRange').waitFor();
  assert.deepEqual(errors,[]);console.log('Raid tutorial, phone layouts, difficulty, ping and resume OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,850),e.stack.split('\n').filter(x=>x.includes('.cjs')));process.exitCode=1});
