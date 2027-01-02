// Real two-turn free battle. No persistent profile or online services.
const assert=require('node:assert/strict');
const { chromium }=require('playwright');
const path=require('node:path');
const url=require('node:url').pathToFileURL(path.resolve(__dirname,'../index.html')).href;
const F=require('../script.js');
function battle(split=false){
 const g=F.create('free','星火','a');
 Object.assign(g.rules,{pace:'hunt',geo:'none',fog:false,woods:false,core:'off',precise:true,spread:split});
 F.apply(g,'b',{type:'join',name:'余晖'});
 F.apply(g,'b',{type:'ready',value:true});
 F.apply(g,'a',{type:'start'});
 for(const k in g.base)g.base[k]='plain';
 Object.assign(g,{seasons:[{name:'rain',r:1,len:3}],edges:{'0,0|0,1':{type:'wood'}},bridgeHp:{},works:{},readyAt:{}});
 g.units.forEach((p,i)=>Object.assign(p,{pos:i+',0',hp:i?(split?1:2):3,ammo:4,shield:1,ap:6,seen:[],knownMap:{},knownEdges:{}}));
 g.units[0].core=0;
 F.prepare(g);
 const send=(i,o)=>F.apply(g,i?'b':'a',{type:'order',round:g.round,session:g.session,order:{to:g.units[i].pos,...o}});
 g.units[0].signals=[{dir:0,type:'桥响'}];
 send(0,{a:'guard',cast:true});
 send(1,{a:'shoot',aim:'0,0',n:4});
 assert.equal(F.view(g,'a').history,undefined);
 assert.equal(F.view(g,'a').units[0].light,true);
 const far=structuredClone(g);
 far.units[0].pos='-4,0';far.units[1].pos='4,0';
 const hidden=F.view(far,'b').units[0];
 assert.equal(hidden.pos,undefined);
 assert.equal(hidden.light,undefined);
 send(0,split?{a:'shoot',aim:'-1,0',volley:['-1,0','1,-1'],n:2}:{a:'shoot',aim:'1,-1',n:2});
 send(1,{a:'reload',to:'1,-1'});
 assert.equal(g.state,'end');
 return g;
}
(async()=>{
 const split=F.view(battle(true),'a');
 assert.equal(split.units[0].impact,'1,-1');
 assert.equal(split.history[1].units[0].impact,'1,-1');
 const g=battle(),history=F.view(g,'a').history;
 assert.equal(history[0].units[0].light,5);
 assert.equal(history[0].units[1].grade,'');
 assert.match(history[0].units[1].readout,/圣光挡下/);
 assert.equal(history[1].units[0].grade,'中心命中');
 assert.deepEqual(history[1].units[1].route,['1,-1']);
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 try{
  const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route(/^https?:/,r=>r.abort());
  p.setDefaultTimeout(5000);
  const tap=id=>p.locator('[data-f="'+id+'"]:visible').last().tap();
  await p.goto(url);
  await tap('config');await tap('gallery');
  for(const id of ['light','center']){
   await tap('showfx:'+id);
   await p.locator('[data-sigil="'+id+'"]').waitFor({state:'attached'});
   await p.locator('[data-f="showfx:'+id+'"]').waitFor({state:'visible'});
  }
  async function openMatch(game){
   await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),game);
   await p.reload();await tap('continue');await p.waitForSelector('.meritHero');
  }
  await openMatch(g);
  const moments=p.locator('.momentList button'),replay=p.locator('.replay84');
  assert.equal(await moments.count(),2);
  assert.match(await moments.first().innerText(),/圣光挡下 5/);
  assert.match(await moments.last().innerText(),/中心命中/);
  await tap('moment:1');
  assert.equal(await p.locator('#replayRange').inputValue(),'1');
  assert.equal(await replay.locator('.replayEdge').count(),1);
  assert.equal(await replay.locator('.aimMark').count(),1);
  assert.equal(await replay.locator('polyline').count(),1);
  for(const [width,height] of [[320,568],[844,390],[393,852]]){
   await p.setViewportSize({width,height});
   assert(await p.locator('#fpop').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'overflow at '+width);
  }
  await p.selectOption('#replaySeat','1');
  assert.equal(await replay.locator('article').count(),1);
  assert.equal(await replay.locator('polyline').count(),0);
  assert.equal(await replay.locator('[data-f^="moment:"]').count(),0);
  await tap('phase:before');await tap('rewind');
  assert.match(await replay.innerText(),/桥响/);
  assert.doesNotMatch(await replay.innerText(),/圣光|中心命中|射击/);
  assert.equal(await replay.locator('.aimMark').count(),0);
  await tap('phase:after');
  assert.match(await replay.innerText(),/圣光挡下/);
  await p.selectOption('#replaySeat','0');await tap('moment:1');
  await tap('summary');await tap('replay');
  assert.equal(await p.locator('#replayRange').inputValue(),'0');
  assert.doesNotMatch(await replay.innerText(),/圣光挡下/);
  // Old saves lack a post-action sight record. Never reuse earlier sightings.
  for(const t of g.history)for(const u of t.units)
   for(const k of ['route','afterSee','light','heard','n','credit'])delete u[k];
  await openMatch(g);await tap('replay');await p.selectOption('#replaySeat','1');
  await tap('phase:after');
  assert.deepEqual(await replay.locator('svg text').allTextContents(),['1']);
  assert.deepEqual(errors,[]);
  console.log('Highlights OK: two real turns, hidden light, mobile, old history, both clips');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
