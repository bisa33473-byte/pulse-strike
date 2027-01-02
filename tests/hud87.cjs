// node tests/hud87.cjs · 使用隔离的浏览器和真实离线对局，阻断外部请求。
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const F=require('../script.js');
const setup=require('./bridge86.cjs');
const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../index.html')).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
 try{
  const p=await browser.newPage({isMobile:true,hasTouch:true,reducedMotion:'reduce',viewport:{width:390,height:844}});
  const errors=[];p.on('pageerror',e=>errors.push(e.message));
  p.setDefaultTimeout(6000);
  await p.route(/^https?:/,r=>r.abort());await p.goto(url);
  const button=id=>p.locator('[data-f="'+id+'"]:visible').last();
  const tap=id=>button(id).tap(),move=k=>p.locator('#fbig [data-cell="'+k+'"]').first().tap();
  const {g}=setup({weather:''});g.round=5;
  Object.assign(g.units[0],{core:0,ammo:4,shield:2});
  Object.assign(g.units[1],{pos:'2,0',ammo:3});
  Object.assign(g.base,{'0,1':'echo','1,0':'mirror'});
  F.prepare(g);
  await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),g);
  await p.reload();await tap('continue');await p.locator('.duel86 .fdock').waitFor();
  assert.equal(await p.locator('.fcmds [data-f^="act:"]').count(),10);
  await move('2,0');
  assert.doesNotMatch(await p.locator('body').innerText(),/Infinity|当前指令无法抵达/);
  await tap('fieldAim:2');
  assert.equal(await p.locator('#fbig .aimReticle').count(),1);
  assert.match(await button('lock').innerText(),/射击/);
  assert.match(await p.locator('.vMeter.ammo').textContent(),/4→3/);
  for(const [width,height] of [[320,568],[390,844],[667,320],[844,390],[980,720],[1280,810],[1536,864]]){
   await p.setViewportSize({width,height});
   await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const boxes=await p.locator('.fcmds button,.fdock [data-f="lock"],.fdock .vMeter,#fshots').evaluateAll(elements=>
    elements.map(e=>{const {x,y,right,bottom,width,height}=e.getBoundingClientRect();return {x,y,right,bottom,width,height,label:e.textContent}}));
   assert.equal(boxes.length,16);
   for(const b of boxes)assert(b.width>0&&b.height>0&&b.x>=-1&&b.y>=0&&b.right<=width+1&&b.bottom<=height+1,JSON.stringify({width,height,b}));
   const map=await p.locator('.fviewport').boundingBox(),deck=await p.locator('.fdock').boundingBox();
   assert(map.height>110&&map.y+map.height<=deck.y+1,JSON.stringify({width,height,map,deck}))
  }
  await p.setViewportSize({width:390,height:844});
  await tap('act:reload');await move('0,1');await tap('fieldGuard');
  assert.match(await button('lock').innerText(),/防御/);
  assert.match(await p.locator('.fintel').textContent(),/真假桥响/);
  assert.equal(await p.locator('#fbig .shieldPlan').count(),1);
  await move('0,0');await tap('cast');
  assert.match(await p.locator('.vMeter.armor').textContent(),/2→1/);
  assert.match(await button('lock').innerText(),/圣光/);
  await tap('act:reload');await move('1,0');
  assert.match(await p.locator('.fieldInfo').textContent(),/本轮弹盾互换/);
  assert.match(await p.locator('.vMeter.ammo').textContent(),/4→2/);
  assert.match(await p.locator('.vMeter.armor').textContent(),/2→5/);
  const saved=await p.evaluate(()=>localStorage.getItem('ps.front8.solo'));
  assert.equal(JSON.parse(saved).g.round,5);
  assert(!JSON.parse(saved).g.units[0].order);
  await p.reload();await tap('config');await tap('gallery');
  for(const [id,expected] of Object.entries({light:/圣光挡下\s+\+1/,guard:/破盾/,center:/中心命中.*−4/,evade:/闪避/})){
   await tap('showfx:'+id);
   await p.waitForFunction(()=>[...document.querySelectorAll('.impactTag')].some(el=>Number(el.style.opacity)>.5));
   assert.equal(await p.locator('.fcmds .sel').getAttribute('data-f'),id==='light'?'act:guard':'act:shoot');
   const labels=await p.locator('.impactTag').allTextContents();
   assert.match(labels.join(' '),expected);
   if(id==='guard')assert(!labels.join('').includes('−'));
   await button('showfx:'+id).waitFor();
   assert.equal(await p.locator('.impactTag,.impactEdge,.pxCanvas').count(),0)
  }
  assert.equal(await p.evaluate(()=>localStorage.getItem('ps.front8.solo')),saved);
  // 关闭演出后，实际结算仍应留下可回看的结果，且无需改变动画偏好。
  g.round=1;F.prepare(g);
  F.apply(g,'b',{type:'order',session:g.session,round:g.round,order:{a:'shoot',to:'2,0',n:3,id:1}});
  await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),g);
  await p.reload();await tap('continue');await tap('act:guard');await tap('cast');await tap('lock');
  assert.equal(await p.locator('.pxCanvas').count(),0);
  assert.match(await p.locator('.fintel').innerText(),/上轮 · 圣光挡下 · 生命 \+1/);
  await tap('log');
  assert.match(await p.locator('#fpop[open]').innerText(),/圣光挡下 3 点火力/);
  assert.deepEqual(errors,[]);
  console.log('HUD OK · 7 viewports, map shortcuts, mirror, holy light, combat feedback and save isolation')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
