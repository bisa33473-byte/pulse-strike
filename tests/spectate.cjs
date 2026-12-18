// Offline end-to-end checks with separate browser contexts and a shared, ETag-aware room store.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../index.html')).href;
const store={};
const errors=[];
let interrupt=false;
let revision=0, conflicts=0, forceConflict=false;
async function mock(route){
 const req=route.request(), path=new URL(req.url()).pathname.replace(/\.json$/,'');
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*','Access-Control-Expose-Headers':'ETag'};
 const reply=(data,status=200)=>route.fulfill({headers,json:data??null,status});
 if(req.method()==='OPTIONS')return reply(null);
 const key='/'+path.split('/').slice(-2).join('/');
 if(key.startsWith('/frontier_v5/')){
  if(interrupt)return reply(null,503);
  headers.etag='"'+revision+'"';
  if(req.method()==='PUT'){
   if(forceConflict||req.headers()['if-match']!==headers.etag){forceConflict=false;conflicts++;return reply(store[key],412)}
   revision++;
  }
 }
 if(req.method()==='PUT')store[key]=JSON.parse(req.postData());
 if(req.method()==='PATCH')store[key]={...store[key],...JSON.parse(req.postData())};
 if(req.method()==='DELETE')delete store[key];
 return reply(store[key]);
}
const click=(page,cmd)=>page.locator(`[data-f="${cmd}"]:visible`).first().click();
const wait=async(page,selector)=>page.locator(selector).first().waitFor();
async function client(browser,uid,friend){
 const p=await browser.newPage({viewport:{width:393,height:852},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
 p.setDefaultTimeout(7000);
 p.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
 await p.route(/^https?:/,mock);
 const me={uid,nickname:uid==='100001'?'这是很长的房主名字':'测试玩家乙',friends:{[friend]:'好友'}};
 store['/users/'+uid]=me;
 await p.goto(url);
 await p.evaluate(me=>{
  window.PSAccount={...PSAccount,isLoggedIn:()=>true,profile:()=>me,uid:()=>me.uid,nickname:()=>me.nickname,
   avatar:()=>PSAccount.DEFAULT_AVATAR,avatarFor:()=>PSAccount.DEFAULT_AVATAR,avatarCached:()=>true};
  PSSocial.start();
 },me);
 return p;
}
const F=require('../script.js');
const g=F.create('free','房主','a'.repeat(32),'100001');
g.bless=false;
const act=(token,type,opts)=>F.apply(g,token,{type,session:g.session,round:g.round,...opts});
for(let i=2;i<=3;i++){
 act(''+i,'join',{name:'好友'+i,uid:'10000'+i});act(''+i,'ready',{value:true});
}
const path='/frontier_v5/ABC123',save=()=>store[path]=JSON.stringify(g);
save();
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 try{
 for(const mode of ['free','team','coop']){
  const game=F.create(mode,'演练','a');game.bless=false;
  for(let j=0;j<(mode==='team'?5:2);j++)F.apply(game,'a',{type:'bot'});
  F.apply(game,'a',{type:'start'});const self=game.units[0];self.hp=0;
  if(mode==='coop'){self.down=2;assert(!F.view(game,'a').watch);self.down=0}
  const model=F.view(game,'a').watch;
  if(mode!=='free'){assert(model.restricted);assert(model.units.every(u=>u.side===self.side||u.hp==null));assert(model.vis.length<Object.keys(game.map).length)}
  else{
   game.watchBots=true;
   const p=await browser.newPage();await p.route(/^https?:/,mock);await p.goto(url);
   await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),game);
   await p.reload();await click(p,'continue');await click(p,'watchStep');await wait(p,'.castMap b:has-text("第 2 回合")');await p.close()
  }
 }
 const a=await client(browser,'100001','100002'),o=await client(browser,'100008','100002');
 await click(o,'online');await o.fill('#fcode','abc123');await click(o,'specCode');await wait(o,'.castEmpty');
 act(g.units[0].token,'start');save();
 await click(o,'specRefresh');await wait(o,'.castSvg');await click(o,'watchSeat:2');await wait(o,'.castPick');
 assert.equal(await o.locator('[data-cell]').count(),0);
 interrupt=true;await click(o,'specRefresh');await wait(o,'.castLink:has-text("重试")');
 interrupt=false;await click(o,'specRefresh');await wait(o,'.castLink:has-text("已连接")');
 for(const [width,height] of [[320,568],[667,320],[1280,800]]){
  await o.setViewportSize({width,height});
  const bounds=await o.locator('.castSvg').boundingBox();
  assert(bounds.width>100&&bounds.height>100);
  assert(await o.locator('.cast68').evaluate(el=>el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1))
 }
 await o.setViewportSize({width:393,height:852});
 await a.evaluate(()=>localStorage.setItem('ps.front8.resume',JSON.stringify({id:'ABC123',token:'a'.repeat(32)})));
 await a.reload();await click(a,'resume');await wait(a,'#fbig');
 g.units[0].hp=0;g.round++;g.version++;save();
 assert(!F.view(g,'2').watch);
 const s=F.view(g,g.units[0].token).watch;
 assert(s&&s.units.every(x=>!('order'in x||'token'in x||'news'in x)));
 await wait(a,'.castSvg');await click(a,'watchNext');await wait(a,'.castPick');
 assert.equal(await a.locator('[data-f=lock]').count(),0);
 await a.reload();await click(a,'resume');await wait(a,'.castSvg');await click(a,'watchNext');
 g.round++;g.version++;save();await wait(a,'.castMap b:has-text("第 3 回合")');
 assert.equal(await a.locator('.castPick').count(),1);
 if(process.env.WATCH_SHOT)await a.screenshot({path:process.env.WATCH_SHOT});
 await click(o,'specExit');await wait(o,'[data-f=friends]');
 store['/users/100002']={uid:'100002',online:true,nickname:'好友乙',roomStatus:'playing',roomGame:'frontier',currentRoomId:'ABC123'};
 await click(o,'friends');await wait(o,'[data-soc="spectate:100002"]');
 store['/users/100002'].online=false;await o.click('#ps-sync-btn');await wait(o,'.ps-friend .offline');
 assert.equal(await o.locator('[data-soc="spectate:100002"]').count(),0);
 store['/users/100002'].online=true;await o.click('#ps-sync-btn');await o.click('[data-soc="spectate:100002"]');
 await wait(o,'.castPick[data-f="watchSeat:2"]');
 g.units[1].hp=0;g.version++;save();await wait(o,'.castPick[data-f="watchSeat:3"]');
 g.state='end';g.version++;g.result='好友3 获胜';save();
 await wait(o,'.castMap b:has-text("获胜")');await wait(a,'.meritActions');
 delete store[path];await wait(o,'.castEmpty');
 assert.deepEqual(errors,[]);console.log('Spectator lobby, live updates, death, focus, roster refresh, friend entry, results, room close OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
