const assert=require('node:assert/strict'),{chromium}=require('playwright'),F=require('../script.js');
const url=require('node:url').pathToFileURL(require('path').resolve(process.env.PREVIEW_FILE||'index.html')).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
 try{
  const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:393,height:852},reducedMotion:'reduce'});
  const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.stack)});
  p.setDefaultTimeout(4800);await p.route(/^https?:/,r=>r.abort());await p.goto(url);
  const click=id=>p.locator('[data-f="'+id+'"]:visible').last().tap();
  const move=k=>p.locator('#fbig [data-cell="'+k+'"]').first().tap();
  const round=n=>p.locator('.fbrief b').filter({hasText:'第 '+n+' 回合'}).waitFor();

  // 实操 12：红 1 撤离 → 震裂开路 → 木桥浅河疾行 → 有效进攻抵消衰竭。
  await click('academy');await click('track:field');await click('workshop:finale');await round(16);
  await click('act:guard');await move('1,0');await click('lock');await round(17);
  await click('act:stone');await click('stoneOp:crack');await move('1,0');
  assert((await p.locator('[data-f="lock"]:visible').innerText()).includes('/1 AP'));
  await click('lock');await round(18);
  await click('act:dash');await move('4,0');await click('lock');await round(30);
  await click('act:shoot');
  assert.equal(await p.locator('#ftarget').inputValue(),'2');
  assert(await p.locator('[data-f="lock"]:visible').isEnabled());
  await click('lock');
  await p.locator('#fpop h2').filter({hasText:'训练完成'}).waitFor();
  assert.deepEqual(errors,[]);

  // 刷新后验证文字教程、图鉴和终局提示。
  await p.reload();await click('academy');await click('guide');
  const book=await p.locator('#learnBody').innerText();
  assert(book.includes('全域衰竭与「进攻抵消」'),'new rules chapter');
  assert(book.includes('实操 12　绝境争锋：塌陷、木桥与进攻抵消'),'new finale workshop chapter');
  await p.locator('#learnQuery').fill('进攻抵消');await p.waitForTimeout(120);
  assert(await p.locator('#learnHit').innerText().then(t=>t.includes('找到')));
  await p.locator('[data-f="close"]:visible').last().tap();
  await click('guide');await click('library63');
  await p.locator('#find63').fill('全域衰竭');await p.waitForTimeout(120);
  const list=await p.locator('#list63').innerText();
  assert(list.includes('全域衰竭')&&list.includes('进攻抵消'),'archive search');
  await p.locator('[data-f="close"]:visible').last().tap();

  // 真实快速第 30 轮状态：阶段标签、战术提示与四种视口。
  const g=F.create('free','终局测试','a');
  Object.assign(g.rules,{pace:'quick',bless:false,fog:false,sky:false,woods:false,scan:false,core:'off',tracks:false});
  F.apply(g,'a',{type:'bot'});F.apply(g,'a',{type:'start'});
  g.round=16;F.prepare(g);g.round=30;F.prepare(g);
  await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),g);
  await p.reload();await click('continue');await p.waitForSelector('#fbig');await p.waitForTimeout(1200);
  assert.equal((await p.locator('.fPhaseTag:visible').innerText()).trim(),'全域衰竭');
  const warn=(await p.locator('.fExhaustWarn').innerText());
  assert(warn.includes('本回合全员损失1点生命')&&warn.includes('主动进攻可抵消'),warn);
  assert((await p.locator('.tBrief').innerText()).includes('可通行'));
  for(const [width,height] of [[393,852],[320,568],[844,390],[1280,800]]){
   await p.setViewportSize({width,height});await p.waitForTimeout(260);
   assert.equal(await p.locator('.fPhaseTag:visible').count(),1,'phase tag visible '+width);
   assert.equal(await p.locator('.fExhaustWarn:visible').count(),1,'exhaust hint visible '+width);
   assert(await p.locator('.tBrief').innerText().then(t=>t.includes('可通行')),'passable help '+width);
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow '+width);
   if(width===320&&process.env.SHOT3)await p.screenshot({path:process.env.SHOT3});
  }
  assert.deepEqual(errors,[]);
  console.log('Finale workshop, rule UI, archive and four viewports OK');
 }finally{await browser.close()}
})().catch(e=>{console.log(e);process.exitCode=1})
