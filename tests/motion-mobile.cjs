const assert=require('node:assert/strict'),{chromium}=require('playwright'),F=require('../script.js');
const url=require('node:url').pathToFileURL(require('path').resolve(process.env.PREVIEW_FILE||'index.html')).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
 try{
 const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:393,height:852},reducedMotion:'reduce'});
 const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.stack)});
 p.setDefaultTimeout(6500);await p.route(/^https?:/,r=>r.abort());await p.goto(url);
 const click=id=>p.locator('[data-f="'+id+'"]:visible').last().tap();
 const move=k=>p.locator('#fbig [data-cell="'+k+'"]').first().tap();
 await click('academy');await click('track:next');await click('workshop:motion');
 for(const [i,a,k] of [[1,'slide','1,0'],[2,'heal','0,0'],[3,'guard'],[4,'guard'],[5,'aid'],[6,'dash','2,0']]){
  await p.locator('.fbrief b').filter({hasText:'第 '+i+' 回合'}).waitFor();
  await click('act:'+a);if(i===6)await click('act:reload');
  if(k)await move(k);
  await click('lock');
 }
 await p.locator('#fpop h2').filter({hasText:'训练完成'}).waitFor();
 const g=F.create('free','魄成','a');g.rules.geo='none';F.apply(g,'b',{type:'join',name:'星尘'});F.apply(g,'b',{type:'ready',value:true});F.apply(g,'a',{type:'start'});
 Object.assign(g.units[0],{pos:'0,0',ap:6,hp:6,ammo:5,shield:3,knownMap:{},seen:[]});
 Object.assign(g.units[1],{pos:'1,0',knownMap:{},seen:[]});
 for(const k of ['0,0','1,0','2,0','2,-1','1,-1'])g.base[k]='plain';
 F.prepare(g);
 await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),g);
 await p.reload();await click('continue');
 const selected=()=>p.locator('.fcmds .sel').count();
 assert.equal(await p.locator('.fcmds button').count(),10);
 await click('act:dash');assert.equal(await selected(),1);
 await click('act:shoot');assert.equal(await selected(),2);
 await click('act:dash');assert.equal(await selected(),1);
 await click('act:dash');assert.equal(await selected(),2);
 assert.equal(await p.locator('#fshots option').count(),3);
 assert.equal(await p.locator('[data-f=aimMode]').count(),0);
 await move('2,-1');await p.selectOption('#fshots','3');
 assert.match(await p.locator('[data-f=lock]').innerText(),/5 AP/);
 const cdp=await p.context().newCDPSession(p);
 for(const [width,height,top,bottom,side] of [[393,852,0,0,0],[320,568,20,0,0],[667,320,0,0,0],[844,390,0,21,54],[1280,800,0,0,0]]){
  await p.setViewportSize({width,height});await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom,left:side,right:side}});
  await p.waitForTimeout(250);
  if(process.env.SCREEN_DIR)await p.screenshot({path:process.env.SCREEN_DIR+'/'+width+'.png'});
  const errors=await p.evaluate(({width,height,bottom,side})=>{
   const bad=[];
   for(const e of document.querySelectorAll('.fcmds button,.forder button,.forder select,#fbig')){
    const r=e.getBoundingClientRect();
    if(r.width<15||r.left<side-1||r.right>width-side+1||r.bottom>height-bottom+1)bad.push([e.dataset.f||e.id,r.x,r.y,r.width,r.height])
   }
   return bad
  },{width,height,bottom,side});
  console.log(width,errors);assert.deepEqual(errors,[]);
 }
 await click('lock');await click('undo');assert.equal(await selected(),2);
 await click('act:shoot');assert.equal(await selected(),1);assert.deepEqual(errors,[]);
 console.log('New tutorial, combo order, undo, AP, aim and responsive controls OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
