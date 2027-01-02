// Graded training, independent self-check and navigation in an isolated browser.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const path=require('node:path');
const url=require('node:url').pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const courses={
 basic:['lesson','duel:3','advanced','tideLesson'],
 next:['drill','hunter','workshop:aid','workshop:terrain','workshop:motion'],
 field:['workshop:river','workshop:earth','workshop:forge','workshop:finale','workshop:raid'],
 read:['duel:0','duel:1','duel:2','duel:4']
};
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  p.setDefaultTimeout(5000);
  const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  await p.route(/^https?:/,r=>r.abort());await p.goto(url);
  const button=id=>p.locator('[data-f="'+id+'"]:visible').last();
  const tap=id=>button(id).tap();
  const popup=()=>p.locator('#fpop[open]').innerText();
  const progress=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('ps.front2.trainingProgress')));
  const move=k=>p.locator('#fbig [data-cell="'+k+'"]').first().tap();
  const saved=JSON.stringify({g:{mode:'free',round:21},token:'previous-game'});
  await p.evaluate(value=>localStorage.setItem('ps.front8.solo',value),saved);
  await tap('academy');
  assert.match(await popup(),/开始第一课/);
  for(const [group,ids] of Object.entries(courses)){
   await tap('track:'+group);
   const list=await p.locator('.lessonHero button,.lessonRows button').evaluateAll(bs=>bs.map(b=>b.dataset.f));
   assert.deepEqual(list,ids);
   for(const [width,height] of [[320,568],[844,390],[393,852],[1280,800]]){
    await p.setViewportSize({width,height});
    const fits=await p.locator('#fpop').evaluate(el=>{
     const r=el.getBoundingClientRect();
     return r.top>=-1&&r.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1&&
      [...el.querySelectorAll('button')].every(b=>b.scrollWidth<=b.clientWidth+1)
    });
    assert(fits,group+' overflow '+width)
   }
  }
  await p.setViewportSize({width:390,height:844});
  await tap('guide');
  const chapters=p.locator('#learnBody details');
  assert.equal(await chapters.count(),51);
  const groupIds=[];
  for(let i=1;i<=5;i++){
   await p.locator('[data-topic="'+i+'"]').tap();
   groupIds.push(...await p.locator('#learnBody details:not([hidden]) summary').evaluateAll(nodes=>nodes.map(el=>parseInt(el.innerText))));
  }
  assert.deepEqual(groupIds.sort((a,b)=>a-b),Array.from({length:51},(_,i)=>i+1));
  await p.locator('#learnQuery').fill('桥响');
  assert.match(await p.locator('#learnHit').innerText(),/找到/);
  assert((await p.locator('#learnBody details[open]').count())>0);
  await tap('learnFold');assert.equal(await p.locator('#learnBody details[open]').count(),0);
  await p.locator('#learnQuery').fill('');assert.equal(await p.locator('#learnBody details:not([hidden])').count(),51);
  await tap('academy');await tap('advanced');
  assert.deepEqual((await progress()).done,[],'chapter 2 setup must not complete chapter 1');
  await tap('exit');assert.match(await popup(),/中途离开/);await tap('home');
  await p.reload();await tap('academy');
  assert.match(await p.locator('.lessonHero').innerText(),/上次练到这里/);
  await tap('lesson');await move('0,-2');await tap('lock');
  for(const action of ['shoot','guard','stone']){await tap('act:'+action);await tap('lock')}
  assert.match(await popup(),/训练完成/);assert.deepEqual((await progress()).done,['lesson']);
  await tap('academy');assert.doesNotMatch(await p.locator('.lessonHero').innerText(),/上次练到这里/);
  await tap('duel:3');assert.equal(await p.locator('.fcmds .fCue').count(),0);
  await tap('why');assert.match(await popup(),/防御/);await tap('close');
  await tap('act:stone');await tap('lock');
  assert.match(await popup(),/未达成/);
  assert.deepEqual((await progress()).done,['lesson']);
  for(const move of ['guard','duck']){
   await tap('duel:3');await tap('act:'+move);await tap('lock');
   assert.match(await popup(),/达成目标/);assert.match(await popup(),/生命 3 → 3/);
   assert.deepEqual((await progress()).done,['lesson','duel:3']);
  }
  await tap('practiceSolo');await tap('mode:free');await tap('create');
  assert.match(await popup(),/覆盖旧演练/);
  await p.reload();await tap('academy');
  assert.equal(await p.locator('.trackProgress progress').getAttribute('value'),'2');
  assert.match(await p.locator('.lessonHero').innerText(),/追踪消失的对手/);
  for(const [group,ids] of Object.entries(courses)){
   for(const id of ids){
    await tap('track:'+group);await tap(id);
    await p.locator('.ftip .fInstruction strong').waitFor();
    assert((await p.locator('.ftip .fInstruction strong').innerText()).length>0,id);
    await tap('academy');
   }
  }
  assert.equal(await p.evaluate(()=>localStorage.getItem('ps.front8.solo')),saved);
  assert.deepEqual(errors,[]);
  console.log('Academy OK: all 18 entries, 51 help sections, self-check failure and two wins, progress, old save and four layouts');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
