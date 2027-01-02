// node tests/field86.cjs · 无外网、独立临时浏览器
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
  p.setDefaultTimeout(4500);
  const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  await p.route(/^https?:/,route=>route.abort());await p.goto(url);
  const button=id=>p.locator('[data-f="'+id+'"]:visible').last(),tap=id=>button(id).tap();
  const preview=p.locator('#fpop[open] #effectPreview'),dialog=p.locator('#fpop[open]');
  async function start(g){
   await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),g);
   await p.reload();await tap('continue');await p.locator('.duel86').waitFor()
  }
  await tap('academy');await tap('track:read');await tap('duel:4');
  await tap('lock');assert.match(await dialog.innerText(),/未达成.*雾桥辨响/s);
  assert.match(await dialog.innerText(),/近 · 桥响/);
  await tap('duel:4');await tap('act:guard');await tap('lock');
  assert.match(await dialog.innerText(),/^达成目标.*近 · 投石假响/s);
  const {g}=setup({weather:''});
  g.round=5;g.seasons=[{name:'storm',r:6,len:3}];
  g.units[0].signals=[{dir:0,type:'近 · 真实桥响'},{dir:1,type:'近 · 桥响'}];
  F.prepare(g);await start(g);
  assert.match(await preview.innerText(),/下轮 · 灵能风暴.*4 AP/s);
  assert.equal(await preview.locator('circle').count(),1);
  assert.equal(await preview.locator('polygon[fill="#f9ad63"]').count(),2);
  assert.equal(await preview.locator('[data-cell],.hGhost,.piece').count(),0);
  await tap('skipEffect');assert.equal(await preview.count(),0);
  assert.match(await p.locator('.fbrief').innerText(),/第 5 回合/);
  await tap('tides');await tap('reviewEffect');assert.match(await preview.innerText(),/灵能风暴/);
  assert(!await preview.locator('.effectClock').count());
  await tap('skipEffect');await start(g);await tap('muteEffects');
  assert.equal(await p.evaluate(()=>localStorage.getItem('ps.front2.skipEffects')),'true');
  await start(g);assert(!await preview.count());
  for(const [width,height] of [[320,568],[390,844],[844,390],[1280,810]]){
   await p.setViewportSize({width,height});await p.waitForTimeout(210);
   const fits=await p.evaluate(()=>{
    const rect=sel=>document.querySelector(sel).getBoundingClientRect();
    const lock=rect('[data-f=lock]'),hud=rect('.battleBar'),map=rect('#fbig'),sound=rect('.soundHint'),zoom=rect('.fzoom');
    return lock.bottom<=innerHeight+1&&lock.right<=innerWidth+1&&hud.width<=innerWidth&&map.height>160&&
     (sound.right<=zoom.left||sound.bottom<=zoom.top||sound.top>=zoom.bottom)&&
     !document.querySelector('#ps-net-diag')?.offsetWidth&&!document.querySelector('.duel86 .fcrew')
   });
   assert(fits,'layout '+width)
  }
  await tap('config');await tap('toggleEffects');await tap('close');
  assert.equal(await p.evaluate(()=>localStorage.getItem('ps.front2.skipEffects')),'false');
  await p.setViewportSize({width:390,height:844});
  g.seasons[0].name='mist';F.prepare(g);await start(g);
  assert.match(await preview.innerText(),/下轮 · 雾潮/);
  await preview.waitFor({state:'hidden',timeout:7200});
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('ps.front8.solo')).g.round),5);
  assert(await button('lock').isEnabled());
  g.round=6;F.prepare(g);await start(g);assert(!await preview.count());
  await tap('intel');await tap('art:toss');await tap('atlas');
  const cell=p.locator('#fAtlasFull [data-cell="3,0"]');
  assert(await p.locator('#fAtlasFull .echoTarget').count()>0);
  await cell.tap();assert.match(await button('log').innerText(),/记忆桥头/);
  assert(await button('lock').isEnabled());
  g.seasons[0].name='rain';F.prepare(g);await start(g);
  await tap('intel');await tap('art:toss');
  await p.locator('#fbig [data-cell="2,0"]').first().tap();
  assert.match(await button('log').innerText(),/伪造桥响/);
  assert.deepEqual(errors,[]);
  console.log('Field OK · challenge, skip, replay, preference, countdown, 4 layouts, visible and remembered targets')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
