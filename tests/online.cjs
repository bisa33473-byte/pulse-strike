// Offline end-to-end checks with separate browser contexts and a shared, ETag-aware room store.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const url=require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../index.html')).href;
const store={};
const errors=[];
let revision=0, conflicts=0, forceConflict=false;
async function mock(route){
 const req=route.request(), path=new URL(req.url()).pathname.replace(/\.json$/,'');
 const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*','Access-Control-Expose-Headers':'ETag'};
 const reply=(data,status=200)=>route.fulfill({headers,json:data??null,status});
 if(req.method()==='OPTIONS')return reply(null);
 const key='/'+path.split('/').slice(-2).join('/');
 if(key.startsWith('/frontier_v5/')){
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
async function checkLayout(p){
 const cdp=await p.context().newCDPSession(p);
 for(const [width,height,top,bottom,side] of [[393,852,59,34,0],[320,568,20,0,0],[375,667,24,0,0],[844,390,0,21,50],[667,320,0,0,0],[1280,800,0,0,0]]){
  await p.setViewportSize({width,height});
  await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom,left:side,right:side}});
  await p.waitForTimeout(120);
  if(process.env.PREVIEW && (width===393||width===320||width===667))await p.screenshot({path:'.layout-'+width+'.png'});
  const bad=await p.evaluate(({width,height,top,bottom,side})=>{
   const issues=[];
   for(const n of document.querySelectorAll('.fgame header button,.fbrief button,.vMeter,.fcmds button,.forder button,#fbig,.fcrew')){
    const r=n.getBoundingClientRect();
    if(!r.width||r.left<side-1||r.right>width-side+1||r.top<top-1||r.bottom>height-bottom+1)issues.push([n.dataset.f||n.className,r.x,r.y,r.width,r.height]);
   }
   for(const n of document.querySelectorAll('#front,.fgame,.fdock,.fmap'))if(n.scrollWidth>n.clientWidth+1)issues.push([n.id||n.className,n.scrollWidth,n.clientWidth]);
   return issues;
  },{width,height,top,bottom,side});
  console.log('layout',width,height,bad);assert.deepEqual(bad,[]);
 }
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 try{
  const a=await client(browser,'100001','100002'),b=await client(browser,'100002','100001');
  await click(a,'online');
  if(process.env.RAID_TEST)await click(a,'mode:coop');
  await click(a,'create');await wait(a,'.fseats');
  await click(a,'friends');await a.locator('[data-soc="invite:100002"]').click();await wait(a,'#ps-social-feedback:not(:empty)');
  assert(store['/frontier_invites/100002']?.roomId);
  await a.locator('#ps-social-overlay [data-soc="close"]').click();
  await b.locator('[data-invite="accept"]').click({timeout:10000});
  await wait(b,'.fseats');await wait(a,'.fseats>div:nth-child(2)');
  await click(b,'exit');await click(b,'leave');await wait(b,'.fhome');
  await a.locator('.fseats>div:nth-child(2)').waitFor({state:'detached'});
  await click(b,'friends');await b.locator('[data-soc="join:100001"]').click();await wait(b,'.fseats');
  await wait(a,'.fseats>div:nth-child(2)');
  console.log('invite and friend join OK');
  await Promise.all([click(a,'roomChat'),click(b,'roomChat')]);
  const text=`你好 <>&'" 🎮`;
  await a.fill('#frInput',text);await b.fill('#frInput','收到');forceConflict=true;
  await Promise.all([a.click('#frForm button'),b.click('#frForm button')]);
  for(const page of [a,b]){
   await wait(page,'#frMessages>div:nth-child(2)');
   assert((await page.locator('#frMessages').textContent()).includes(text));
   await page.locator('#frPane [data-f="frClose"]').last().click();
  }
  assert(conflicts>0);console.log('concurrent chat and retries OK');
  for(let i=3;i<=(process.env.RAID_TEST?3:6);i++){await click(a,'bot');await wait(a,`.fseats>div:nth-child(${i})`)}
  await click(b,'ready');await a.getByText('已就绪',{exact:true}).waitFor();
  await click(a,'bless');await b.getByText('机缘已关闭',{exact:true}).waitFor();
  await b.locator('#front').getByText('准备就绪',{exact:true}).waitFor();
  await click(b,'ready');await a.getByText('已就绪',{exact:true}).waitFor();await click(a,'start');
  await wait(a,'#fbig');await wait(b,'#fbig');
  if(process.env.RAID_TEST){
   await click(a,'raidMark');await a.locator('[data-f^="ping:0:"]').click();
   await b.locator('.raidHUD').filter({hasText:'集合'}).waitFor();
   assert.equal(await a.locator('.raidHUD').textContent(),await b.locator('.raidHUD').textContent());
  }
  await checkLayout(a);
  await click(a,'lock');await wait(a,'#fWait');
  await a.locator('#fWait [data-f="undo"]').click();await wait(a,'[data-f="lock"]');
  await click(a,'lock');await wait(a,'#fWait');
  await a.locator('#fWait [data-f="roomChat"]').click();await a.fill('#frInput','已锁定');await a.click('#frForm button');
  await wait(b,'.roomChatBtn.unread');await click(b,'lock');
  for(const p of [a,b])await p.locator('.fbrief b').filter({hasText:'第 2 回合'}).waitFor();
  await a.click('#frPane [data-f=frClose]');
  await Promise.all([click(a,'lock'),click(b,'lock')]);
  for(const p of [a,b])await p.locator('.fbrief b').filter({hasText:'第 3 回合'}).waitFor();
  await click(a,'exit');await a.locator('#fpop [data-f="home"]').click();await click(a,'resume');
  await a.locator('.fbrief b').filter({hasText:'第 3 回合'}).waitFor();
  await click(a,'exit');await click(a,'leave');await wait(b,'.fhome');
  assert.deepEqual(errors,[]);console.log('lock, undo, cross-round chat, simultaneous action OK');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

