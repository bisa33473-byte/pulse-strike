const assert=require('node:assert/strict'),{chromium}=require('playwright'),F=require('../script.js');
const url=require('node:url').pathToFileURL(require('path').resolve(process.env.PREVIEW_FILE||'index.html')).href;
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
 try{
 const p=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:393,height:852},reducedMotion:'reduce'});
 const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.log(e.stack)});
 p.setDefaultTimeout(4200);await p.route(/^https?:/,r=>r.abort());await p.goto(url);
 const click=id=>p.locator('[data-f="'+id+'"]:visible').last().tap();
 const move=k=>p.locator('#fbig [data-cell="'+k+'"]').first().tap();
 // 实操 11：震裂 → 走新路 → 拆桥 → 涉浅河 → 抢修。
 await click('academy');await click('track:field');await click('workshop:earth');
 await p.locator('.fbrief b').filter({hasText:'第 1 回合'}).waitFor();
 await click('act:stone');
 for(const mode of ['auto','build','repair','crack'])assert(await p.locator('[data-f="stoneOp:'+mode+'"]:visible').count(),'stone submenu '+mode);
 await click('stoneOp:crack');await move('1,0');
 assert((await p.locator('[data-f="lock"]:visible').innerText()).includes('/1 AP'));
 await click('lock');
 await p.locator('.fbrief b').filter({hasText:'第 2 回合'}).waitFor();
 await click('act:guard');await move('1,0');await click('lock');
 await p.locator('.fbrief b').filter({hasText:'第 3 回合'}).waitFor();
 await click('act:shoot');await click('aimMode');
 const bb=await p.locator('.psb-hotspot[data-psb-edge="2,0|3,0"]').first().boundingBox();assert(bb,'bridge aim hotspot');await p.touchscreen.tap(bb.x+bb.width/2,bb.y+bb.height/2);
 await p.selectOption('#fshots',{label:'2'});await click('lock');
 await p.locator('.fbrief b').filter({hasText:'第 4 回合'}).waitFor();
 await click('act:guard');await move('2,0');await click('lock');
 await p.locator('.fbrief b').filter({hasText:'第 5 回合'}).waitFor();
 await click('act:stone');await click('stoneOp:repair');
 const bb2=await p.locator('.psb-hotspot[data-psb-edge="2,0|3,0"]').first().boundingBox();assert(bb2,'bridge repair hotspot');await p.touchscreen.tap(bb2.x+bb2.width/2,bb2.y+bb2.height/2);
 assert((await p.locator('[data-f="lock"]:visible').innerText()).includes('/1 AP'));
 await click('lock');
 await p.locator('#fpop h2').filter({hasText:'训练完成'}).waitFor();
 if(process.env.SHOT)await p.screenshot({path:process.env.SHOT});
 // 真实自由混战视图：读取断桥/浅河/裂崖耐久，检查石工菜单与横竖屏。
 const g=F.create('free','地脉测试','a');g.rules.pace='quick';g.rules.bless=false;g.rules.fog=false;g.rules.sky=false;g.rules.woods=false;g.rules.geo='none';
 F.apply(g,'a',{type:'bot'});F.apply(g,'a',{type:'start'});
 for(const k in g.base)g.base[k]='plain';
 Object.assign(g.base,{'1,0':'cliff','2,0':'river','3,0':'bridge','4,0':'river'});
 g.units.forEach((u,i)=>Object.assign(u,{pos:i?'4,-2':'0,0',seen:[],knownMap:{},hp:8,max:8,ammo:1,shield:0,ap:5}));
 F.prepare(g);
 g.works??={};g.works['1,0']={type:'cliff',hp:1}; // 受损裂崖：检查裂纹与剩余耐久渲染
 await p.evaluate(g=>localStorage.setItem('ps.front8.solo',JSON.stringify({g,token:'a'})),g);
 await p.reload();await click('continue');await p.waitForSelector('#fbig');await p.waitForTimeout(3300);
 await click('act:stone');
 assert(await p.locator('.fstone [data-f="stoneOp:crack"]:visible').isVisible());
 const focused=await p.evaluate(()=>document.activeElement?.tagName);
 for(const [width,height] of [[393,852],[320,568],[844,390],[1280,800]]){
  await p.setViewportSize({width,height});await p.waitForTimeout(260);
  assert(await p.locator('.fstone:visible').count(),'stone submenu visible '+width);
  assert(await p.locator('[data-f="lock"]:visible').isEnabled(),'lock enabled '+width);
  const ok=await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2);
  assert(ok,'horizontal overflow '+width);
  if(width===320&&process.env.SHOT2)await p.screenshot({path:process.env.SHOT2});
 }
 // 图鉴能查到新地形，教程有对应章节。
 await p.setViewportSize({width:393,height:852});await click('guide');
 const book=await p.locator('#learnBody').innerText();
 assert(book.includes('裂崖、桥梁与边界速览')&&book.includes('实操 11'),'manual updated');
 await p.locator('#learnQuery').fill('涨水');await p.waitForTimeout(100);
 assert(await p.locator('#learnHit').innerText().then(t=>t.includes('找到')));
 await p.locator('[data-f="close"]:visible').last().tap();
 await click('guide');await click('library63');
 await p.locator('#find63').fill('木桥');await p.waitForTimeout(100);
 const list=await p.locator('#list63').innerText();
 assert(list.includes('木桥')||list.includes('断桥'));
 assert.deepEqual(errors,[]);console.log('Earthworks workshop, submenu, responsive view and codex OK');
 }finally{await browser.close()}
})().catch(e=>{console.log(e);process.exitCode=1});
