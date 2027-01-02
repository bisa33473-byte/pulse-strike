const assert=require('node:assert/strict'),{chromium}=require('playwright'),F=require('../script.js');
const url=require('node:url').pathToFileURL(require('path').resolve(process.env.PREVIEW_FILE||'index.html')).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
 try{
 const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:393,height:852},reducedMotion:'reduce'});
 const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.stack)});
 p.setDefaultTimeout(3800);await p.route(/^https?:/,r=>r.abort());await p.goto(url);
 const click=id=>p.locator('[data-f="'+id+'"]:visible').last().tap();
 const move=k=>p.locator('#fbig [data-cell="'+k+'"]').first().tap();
 await click('academy');await click('track:field');await click('workshop:forge');
 for(const [i,a,k] of [[1,'stone'],[2,'reload'],[3,'reload','1,0'],[4,'shoot'],[5,'guard','2,0']]){
  await p.locator('.fbrief b').filter({hasText:'第 '+i+' 回合'}).waitFor();
  await click('act:'+a);if(k)await move(k);
  if(i===4){await click('aimMode');await move('2,0');await p.selectOption('#fshots',{label:'2'})}
  await click('lock')
 }
 await p.locator('#fpop h2').filter({hasText:'训练完成'}).waitFor();
 const g=F.create('free','魄成','a');g.rules.pace='quick';g.bless=false;
 for(const type of ['bot','bot','start'])F.apply(g,'a',{type});
 g.round=16;F.prepare(g);g.round=17;g.units[0].pos=g.fall.cells[0];F.prepare(g);
 await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),g);
 await p.reload();await click('continue');await p.waitForSelector('#fbig');
 await p.waitForTimeout(3300);
 for(const [width,height] of [[393,852],[320,568],[844,390],[1280,800]]){
  await p.setViewportSize({width,height});await p.waitForTimeout(250);
  assert(await p.locator('.zChip').innerText().then(t=>t.includes('塌陷')));
  if(width===393&&process.env.SHOT)await p.screenshot({path:process.env.SHOT});
 }
 assert.deepEqual(errors,[]);console.log('Forge workshop + finale UI OK')
 }finally{await browser.close()}
})().catch(e=>{console.log(e);process.exitCode=1})
