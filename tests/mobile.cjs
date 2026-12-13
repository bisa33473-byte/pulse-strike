const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'});page.setDefaultTimeout(3500);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const users={'100000':{uid:'100000',nickname:'通讯测试',friends:{100001:'好友甲',100002:'好友乙',100003:'好友丙',100004:'好友丁',100005:'未读取'}},100001:{uid:'100001',nickname:'在线测试',online:true},100002:{uid:'100002',nickname:'已过期',online:true,updatedAt:Date.now()-181000},100003:{uid:'100003',nickname:'等候测试',online:true,roomStatus:'waiting',roomGame:'frontier',currentRoomId:'123456'},100004:{uid:'100004',nickname:'战斗测试',online:true,roomStatus:'playing',roomGame:'frontier',roomRound:10}};
 await page.route(/^https?:/,r=>{const id=r.request().url().match(/users\/(\d+)\.json/);return r.fulfill({json:id?users[id[1]]||null:null,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'*'}})});
 await page.goto(require('url').pathToFileURL(require('path').resolve(__dirname,'../index.html')).href);
 await page.evaluate(()=>PSAccount.openPanel());
 await page.locator('.ps-account-x').tap();
 await page.evaluate(me=>{window.PSAccount={isLoggedIn:()=>true,profile:()=>me,DEFAULT_AVATAR:'data:,'};PSSocial.start();PSSocial.setRoom({code:'000000',status:'waiting'})},users['100000']);
 const cdp=await page.context().newCDPSession(page);
 for(const [width,height,top,bottom,side] of [[390,844,59,34,0],[320,568,20,0,0],[844,390,0,21,54],[667,320,0,0,0],[360,300,32,0,0],[1280,800,0,0,0]]){
 await page.setViewportSize({width,height});
 await cdp.send('Emulation.setSafeAreaInsetsOverride',{insets:{top,bottom,left:side,right:side}});
 async function check(selector){const el=page.locator(selector).first();await el.waitFor();const b=await el.boundingBox();assert(b.x>=side&&b.y>=top&&b.x+b.width<=width-side+1&&b.y+b.height<=height-bottom+1&&b.height>=44,`${selector} ${width} ${JSON.stringify(b)}`);assert(await el.evaluate(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}),selector);}
 for(const sel of ['.ps-chat-x','.ps-chat-exit']){await page.evaluate(()=>PSChat.open());await page.waitForTimeout(120);await check(sel);await page.locator(sel).tap();await page.locator('.ps-chat-overlay').waitFor({state:'hidden'})}
 await page.evaluate(()=>PSSocial.openFriends());await page.locator('#ps-friends-list .ps-presence').first().waitFor();await check('#ps-social-overlay .ps-social-x');
 assert.equal(await page.locator('#ps-online-count').textContent(),'在线 3 / 5');assert.deepEqual((await page.locator('#ps-friends-list .ps-presence').allTextContents()).sort(),['在线','在线','在线','离线','状态未知'].sort());
 assert(await page.locator('.ps-social-panel').first().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await page.evaluate(()=>PSSocial.openProfile('100004'));
 await page.locator('.ps-profile-status .online').waitFor();
 await check('#ps-friend-profile .ps-social-x');
 await page.locator('#ps-friend-profile .ps-social-x').tap();
 await page.locator('#ps-social-overlay .ps-social-x').tap();console.log(width,height,'OK');
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
