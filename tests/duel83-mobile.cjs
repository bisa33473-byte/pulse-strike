// Local file only. Isolated Chromium profile, no network and no saved-game writes.
'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
  const problems=[];
  page.on('pageerror',e=>problems.push(e.message));
  page.setDefaultTimeout(3800);
  await page.route(/^https?:/,r=>r.abort());
  await page.goto(pathToFileURL(path.resolve(__dirname,'../index.html')).href);
  const control=id=>page.locator('[data-f="'+id+'"]:visible').last();
  const tap=id=>control(id).tap();
  const move=k=>page.locator('#fbig [data-cell="'+k+'"]').first().tap();
  const next=()=>page.locator('.fInstruction strong').innerText();
  const result=()=>page.locator('dialog[open]').last().innerText();
  const shots=n=>page.selectOption('#fshots',{label:String(n)});
  const snapshot=async name=>{
   if(process.env.PS_PREVIEWS)await page.screenshot({path:path.join(process.env.PS_PREVIEWS,name+'.png')});
  };
  const saved=JSON.stringify({g:{mode:'free',round:21},token:'saved-before-lesson'});
  await page.evaluate(value=>localStorage.setItem('ps.front8.solo',value),saved);
  await tap('academy');await tap('lesson');
  for(const [width,height] of [[390,844],[320,568],[844,390],[667,320],[1280,800]]){
   await page.setViewportSize({width,height});
   await page.waitForTimeout(100);
   const info=await page.evaluate(()=>{
    const tip=document.querySelector('.ftip'),line=tip.querySelector('strong');
    const r=tip.getBoundingClientRect(),map=document.querySelector('.fviewport').getBoundingClientRect();
    return {top:r.top,bottom:r.bottom,width:r.width,map:map.height,overflow:tip.scrollWidth-tip.clientWidth,font:parseFloat(getComputedStyle(line).fontSize)};
   });
   assert(info.font>=16&&info.overflow<=1&&info.bottom<=height&&info.top>0&&info.width<=width&&info.map>75,JSON.stringify({width,height,info}));
   await snapshot('guide-'+width);
  }
  await page.setViewportSize({width:390,height:844});
  assert.match(await next(),/金圈/);
  await page.locator('.ftip').tap();assert.match(await result(),/这一步|教官/);await tap('close');
  await move('0,-2');assert.match(await next(),/锁定/);await tap('lock');
  assert.match(await next(),/射击/);await tap('act:shoot');assert.match(await next(),/锁定/);await tap('lock');
  assert.match(await next(),/防御/);await tap('act:guard');await tap('lock');
  assert.match(await next(),/石头/);await tap('act:stone');await tap('lock');
  assert.match(await result(),/训练完成/);await tap('advanced');
  assert.match(await next(),/地图/);
  await tap('academy');await tap('track:read');await tap('duel:0');
  assert.equal(await page.locator('.fcmds .fCue').count(),0);
  await tap('act:guard');await tap('lock');
  assert.match(await result(),/未达成/);await tap('duel:0');
  await tap('act:guard');await tap('cast');
  assert.match(await control('lock').innerText(),/圣光/);
  await move('0,1');assert.doesNotMatch(await control('lock').innerText(),/圣光/);
  await move('0,0');await tap('cast');
  assert.match(await control('cast').innerText(),/✓/);
  await snapshot('light');
  await tap('lock');assert.match(await result(),/生命 3 → 4/);
  await snapshot('light-result');
  await tap('duel:1');await tap('act:shoot');await shots(2);await tap('lock');
  assert.match(await result(),/达成目标/);
  await tap('duel:2');await tap('act:guard');await move('1,0');await tap('lock');
  assert.match(await result(),/建筑争夺/);assert.match(await result(),/达成目标/);
  await tap('duel:2');await tap('act:shoot');await tap('aimMode');await move('1,0');await shots(3);await tap('lock');
  assert.match(await result(),/中心命中/);assert.match(await result(),/达成目标/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('ps.front8.solo')),saved);
  assert.deepEqual(problems,[]);
  console.log('Guide layout, next action, 4 guided turns, 3 optional reads, retry and two well counters OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
