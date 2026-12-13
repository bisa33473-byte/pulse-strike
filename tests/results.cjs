const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const F=require('../script.js');
const path=require('node:path');
const url=require('node:url').pathToFileURL(path.resolve(__dirname,'../index.html')).href;
function fixture(mode){
 const g=F.create(mode,'风铃','a');
 for(const type of [...Array(mode==='coop'?2:mode==='team'?5:3).fill('bot'),'start'])F.apply(g,'a',{type});
 assert(!F.view(g,'a').scoreboard);
 g.state='end';g.round=21;g.result=mode==='coop'?'讨伐成功':mode==='team'?'青队胜利':'风铃 获胜';
 g.units.forEach((p,i)=>{
  p.dealt=[16.5,13,8.5,5,3,2][i]||0;p.kills=i?0:2;p.steps=27-i;
  if(mode==='coop'){
   if(p.boss)p.hp=0;
   if(p.stats)Object.assign(p.stats,{boss:[13.5,10,6.5][i],taken:7+i,rescue:i===1?1:0,give:2,towers:i===2?0:1});
  }else if(mode==='team'?p.side===2:i>0)p.hp=0;
 });
 return g;
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 try{
  const p=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
  await p.route(/^https?:/,r=>r.abort());p.setDefaultTimeout(3500);
  const cdp=await p.context().newCDPSession(p);
  await p.goto(url);
  for(const mode of ['free','team','coop']){
   await p.evaluate(g=>localStorage.setItem('ps.front5.solo',JSON.stringify({g,token:'a'})),fixture(mode));
   await p.reload();await p.click('[data-f="continue"]');await p.waitForSelector('.meritHero');
   assert.equal(await p.locator('.meritSeal strong').textContent(),'S');
   assert.equal(await p.locator('.meritRows article').count(),mode==='team'?6:mode==='free'?4:3);
   for(const [width,height,top,bottom,side] of [[393,852,59,34,0],[320,568,20,0,0],[844,390,0,21,54],[1280,800,0,0,0]]){
    await p.setViewportSize({width,height});await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom,left:side,right:side}});
    await p.waitForTimeout(90);
    if(process.env.REPORT_DIR&&width===393)await p.screenshot({path:path.join(process.env.REPORT_DIR,mode+'.png')});
    const dialog=p.locator('#fpop');
    assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1),`${mode} overflow ${width}`);
    for(const selector of ['.meritActions button','#fpop .ftool']){
     const r=await p.locator(selector).first().boundingBox();
     assert(r.y>=top-1&&r.y+r.height<=height-bottom+1&&r.x>=side-1,`${mode} ${width} ${selector} ${JSON.stringify(r)}`);
    }
   }
   await p.click('#fpop .ftool');await p.click('[data-f="summary"]');await p.waitForSelector('.meritSheet');
  }
  const grades=await p.evaluate(()=>{
   const get=(hp1,hp2,d1,d2)=>{
    const el=document.createElement('div');
    el.innerHTML=classicReport({round:4,p1:{joined:true,hp:hp1},p2:{joined:true,hp:hp2},performance:{p1:{dealt:d1},p2:{dealt:d2}}},'p1');
    return Array.from(el.querySelectorAll('.meritName strong')).map(n=>n.textContent).join('');
   };
   return [get(1,0,3,3),get(0,0,3,4),get(1,0,0,0),get(0,1,4,2)];
  });
  assert.deepEqual(grades,['SB','BB','AC','BA']);
  const results=await p.evaluate(()=>{
   const data=getInitialState(2);data.status='playing';data.p1.joined=data.p2.joined=true;
   data.p2.hp=1;data.p1.ammo=3;data.p1.move='shoot';data.p1.val=3;data.p1.target='p2';data.p2.move='reload';
   myRole='p1';isPvE=true;gameState=data;processRound();
   const panel=document.querySelector('#classic-report');
   return [data.status,panel.querySelector('.meritSeal strong')?.textContent,data.performance.p1?.dealt,data.performance.p2?.taken];
  });
  assert.deepEqual(results,['finished','S',1,1]);assert.deepEqual(errors,[]);
  console.log('Free, team, raid, reopen, classic damage and four layouts OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.message.slice(0,550),e.stack.split('\n').filter(x=>x.includes('.cjs')));process.exitCode=1});
