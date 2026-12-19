// V8.0.0.3 · 地脉改道：裂崖、木桥、浅河与石工子菜单。
// Uses the same checked orders and apply path as solo, LAN, Firebase and tests.
const assert=require('node:assert/strict'),F=require('../script.js');
let seed=88031;Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
function duel(terrain={},A={},B={},rules={}){
 const g=F.create('free','甲','a');
 Object.assign(g.rules,{pace:'quick',fog:false,scan:false,sky:false,woods:false,area:true,intercept:true,burn:false,geo:'legacy'},rules);
 F.apply(g,'b',{type:'join',name:'乙'});F.apply(g,'b',{type:'ready',value:true});F.apply(g,'a',{type:'start'});
 for(const k in g.base)g.base[k]='plain';Object.assign(g.base,terrain);
 const [a,b]=g.units;
 for(const u of [a,b])Object.assign(u,{seen:[],knownMap:{},hp:10,max:10,ammo:5,shield:0,ap:6});
 Object.assign(a,{pos:'0,0'},A);Object.assign(b,{pos:'4,-2'},B);
 F.prepare(g);return {g,a,b}
}
function play(g,a,b,order,bOrder={a:'guard',to:b.pos}){
 F.check(g,a,{to:a.pos,...order});
 F.apply(g,'a',{type:'order',round:g.round,session:g.session,order:{to:a.pos,...order}});
 F.apply(g,'b',{type:'order',round:g.round,session:g.session,order:bOrder})
}
function warningFixture(){
 const {g,a,b}=duel();g.round=16;F.prepare(g);
 const target=g.fall.cells.find(k=>F.around(k).some(j=>g.finaleCells.includes(j)&&!g.fall.cells.includes(j)&&!g.lost?.[j]));
 const from=F.around(target).find(j=>g.finaleCells.includes(j)&&!g.fall.cells.includes(j)&&!g.lost?.[j]);
 return {g,a,b,target,from}
}
// 1. Every free map keeps a river, 1 or 2 bridges, two adjacent cliffs; walkability and bridge-free detour stay connected.
for(const pace of ['quick','hunt'])for(const n of [2,3,4,6])for(const field of [1,2,3]){
 const g=F.create('free','甲','a');g.rules.pace=pace;g.rules.bless=false;g.layout=field;g.rules.geo='legacy';
 for(let i=1;i<n;i++)F.apply(g,'a',{type:'bot'});
 F.apply(g,'a',{type:'start'});
 const tiles=Object.values(g.map),cliffs=Object.keys(g.map).filter(k=>g.map[k]==='cliff');
  const bridges=Object.keys(g.map).filter(k=>g.map[k]==='bridge');
  assert(bridges.length>=1&&bridges.length<=2,`${pace}/${n}/${field} bridge count ${bridges.length}`);
  if(bridges.length===2){assert(g.radius>=5,`${pace}/${n}/${field} twin bridge only on large maps`);assert(F.dist(bridges[0],bridges[1])>=3,`${pace}/${n}/${field} bridge spacing`)}
  assert(cliffs.length===2&&F.around(cliffs[0]).includes(cliffs[1]),`${pace}/${n}/${field} cliffs`);
  assert(tiles.filter(t=>t==='river').length>=3);
 const pass=Object.keys(g.map).filter(k=>!F.blockedTile(g.map[k]));
 assert(F.connected(pass),`${pace}/${n}/${field} walkable`);
 assert(F.connected(pass.filter(k=>g.map[k]!=='bridge')),`${pace}/${n}/${field} river detour`);
 assert(g.units.every(u=>!F.blockedTile(g.map[u.pos])),`${pace}/${n}/${field} spawn`);
}
for(const [mode,label] of [['team','分队'],['coop','讨伐']]){
 const g=F.create(mode,'甲','a');g.rules.bless=false;g.rules.pace='quick';g.rules.geo='none';
 if(mode==='coop'){for(let i=0;i<2;i++)F.apply(g,'a',{type:'bot'})}else F.apply(g,'a',{type:'bot'});
 F.apply(g,'a',{type:'start'});
 assert(!Object.values(g.map).some(t=>['river','swell','bridge','broken','cliff'].includes(t)),label+' must keep old terrain rules');
}
assert.equal(F.create('free','甲','a').protocol,90);
assert.equal(F.create('coop','甲','a').protocol,91);
// 审查复现：只有零星草甸的边界图也必须落成完整浅河/木桥/双裂崖。
{
 const saved=Math.random;
 Math.random=()=>3012243919/4294967296;
 try{
  const g=F.create('free','甲','a');g.rules.pace='quick';g.rules.bless=false;g.layout=1;g.rules.geo='legacy';
  F.apply(g,'a',{type:'bot'});F.apply(g,'a',{type:'start'});
  const tiles=Object.values(g.map);
  assert(tiles.filter(t=>t==='bridge').length>=1&&tiles.filter(t=>t==='bridge').length<=2,'sparse map bridge');
  assert.equal(tiles.filter(t=>t==='cliff').length,2,'sparse map cliffs');
  assert(tiles.filter(t=>t==='river').length>=3,'sparse map river');
 }finally{Math.random=saved}
}
// 追加 150 张不同种子的快速 2 人图，覆盖“零星草甸”回退分支。
{
 const saved=Math.random;let s=0x1234567,bad=0;
 try{
  for(let i=0;i<150;i++){
   s=(Math.imul(s,1664525)+1013904223)>>>0;const val=s/4294967296;Math.random=()=>val;
   const g=F.create('free','甲','a');g.rules.pace='quick';g.rules.bless=false;g.layout=1+i%3;g.rules.geo='legacy';
   F.apply(g,'a',{type:'bot'});F.apply(g,'a',{type:'start'});
   const tiles=Object.values(g.map),pass=Object.keys(g.map).filter(k=>!F.blockedTile(g.map[k]));
    const bridgeN=tiles.filter(t=>t==='bridge').length;
    if(!(bridgeN>=1&&bridgeN<=2&&tiles.filter(t=>t==='cliff').length===2&&tiles.filter(t=>t==='river').length>=3&&F.connected(pass)&&F.connected(pass.filter(k=>g.map[k]!=='bridge'))))bad++;
  }
 }finally{Math.random=saved}
 assert.equal(bad,0,'150 random maps missing relief or disconnected');
}
console.log('maps, detours, protocol and old-mode isolation OK');

// 2. River gets slower in rain/storm and recovers afterwards; bridges and rivers cost as documented.
{
 const {g,a}=duel({'1,0':'river','2,0':'river','3,0':'bridge'});
 assert.equal(F.entry(g,a,'0,0','1,0'),2);assert.equal(F.entry(g,a,'1,0','2,0'),1);
 g.rules.pace='hunt';g.seasons=[{name:'rain',r:1,len:5}];g.round=1;F.prepare(g);
 assert.equal(g.weather,'rain');assert.equal(g.map['1,0'],'swell');assert.equal(F.entry(g,a,'0,0','1,0'),3);assert.equal(F.entry(g,a,'1,0','2,0'),2);
 g.round=6;F.prepare(g);assert.equal(g.weather,'');assert.equal(g.map['1,0'],'river');assert.equal(F.entry(g,a,'0,0','1,0'),2);assert.equal(F.entry(g,a,'1,0','2,0'),1);
 assert.equal(F.entry(g,a,'2,0','3,0'),1);
}
// 已见过的河格在暴雨中应更新记忆；规划与实际行走必须按涨水河计费。
{
 const {g,a,b}=duel({'3,0':'river'});
 g.rules.pace='hunt';g.seasons=[{name:'rain',r:1,len:5}];g.round=1;
 a.pos='0,0';b.pos='-4,0';a.ap=20;a.blind=true;
 a.seen=['0,0','1,0','2,0','3,0'];a.knownMap={'0,0':'plain','1,0':'plain','2,0':'plain','3,0':'river'};
 F.prepare(g);
 assert.equal(a.knownMap['3,0'],'swell');
 assert.equal(F.view(g,'a').map['3,0'],'swell');
 assert.equal(F.view(g,'a').water,true);
 assert.equal(F.routes(g,a,'dash')['3,0'].cost,5); // 1 + 1 + 3（疾行本身不收附加费）
 play(g,a,b,{a:'dash',to:'3,0'});
 assert.equal(a.pos,'3,0','rain memory must not stop dash on old river cost');
}
console.log('river weather costs OK');

// 3. Cliff blocks view/path until predictions crack it into a passable sightline.
{
 const {g,a}=duel({'1,0':'cliff'});
 assert(!F.clear(g,'0,0','2,0'));assert(!F.routes(g,a,'dash')['1,0']);
 F.fieldWork(g,[{order:{a:'shoot',aim:'1,0',n:1},pos:a.pos,news:[]}]);
 assert.equal(g.works['1,0'].hp,1);
 a.ammo=2;play(g,a,g.units[1],{a:'shoot',aim:'1,0',n:2});
 assert.equal(g.map['1,0'],'ruins');assert(F.clear(g,'0,0','2,0'));assert(F.routes(g,a,'dash')['1,0']);
 assert.equal(a.ammo,0);
}
{
 const {g,a}=duel({'1,0':'cliff'});
 assert.equal(F.check(g,a,{a:'stone',to:a.pos,work:'crack',aim:'1,0'}).cost,1);
 play(g,a,g.units[1],{a:'stone',work:'crack',aim:'1,0'});
 assert.equal(g.map['1,0'],'ruins');assert.equal(a.ap,6);
 assert.equal(g.history[0].units.find(u=>u.work==='crack').workTarget,'1,0');
}
// 同一块非预告裂崖被两人同时震裂：都付 1 AP，但只产生一次碎石地，不会变成断层。
{
 const {g,a,b}=duel({'1,0':'cliff'});
 a.pos='0,0';b.pos='0,1';
 for(const u of [a,b]){u.ap=1;u.seen=[...new Set([...u.seen,'1,0'])];u.knownMap={...u.knownMap,'1,0':'cliff'}}
 F.check(g,a,{a:'stone',to:a.pos,work:'crack',aim:'1,0'});F.check(g,b,{a:'stone',to:b.pos,work:'crack',aim:'1,0'});
 F.apply(g,'a',{type:'order',round:g.round,session:g.session,order:{a:'stone',to:a.pos,work:'crack',aim:'1,0'}});
 F.apply(g,'b',{type:'order',round:g.round,session:g.session,order:{a:'stone',to:b.pos,work:'crack',aim:'1,0'}});
 assert.equal(g.map['1,0'],'ruins');assert.equal(a.ap,3);assert.equal(b.ap,3);
 assert(!g.lost?.['1,0'],'duplicate cliff crack must not become chasm');
}
console.log('cliff crack via shots and stonework OK');

// 4. Bridge: 2 centre shots break it, crossing stops, nearby stonework rebuilds it; occupant is moved safely.
{
 const {g,a,b}=duel({'1,0':'river','2,0':'bridge','3,0':'river'});
 a.ammo=2;play(g,a,b,{a:'shoot',aim:'2,0',n:2});
 assert.equal(g.map['2,0'],'broken');assert.equal(a.ammo,0);
 assert(!F.routes(g,a,'dash')['2,0']);
 a.pos='1,0';b.pos='4,-2';
 assert.equal(F.check(g,a,{a:'stone',to:a.pos,work:'repair',aim:'2,0'}).cost,1);
 play(g,a,b,{a:'stone',work:'repair',aim:'2,0'});
 assert.equal(g.map['2,0'],'bridge');assert.equal(a.ap,6);
}
{
 const {g,a,b}=duel({'1,0':'river','2,0':'bridge','3,0':'river'},{},{pos:'2,0',hp:20,max:20});
 a.ammo=2;play(g,a,b,{a:'shoot',aim:'2,0',n:2});
 assert.equal(b.hp,18);assert(g.map['2,0']==='broken');
 assert.notEqual(b.pos,'2,0');assert(!F.blockedTile(g.map[b.pos]),'occupant must be moved off broken bridge');
 assert(F.connected(Object.keys(g.map).filter(k=>!F.blockedTile(g.map[k]))));
}
console.log('bridge destruction, repair and occupant relocation OK');

// 5. Ruins repair and invalid work guards.
{
 const {g,a}=duel({'1,0':'ruins'});play(g,a,g.units[1],{a:'stone',work:'repair',aim:'1,0'});
 assert.equal(g.map['1,0'],'rock');assert.equal(a.ap,6);
}
{
 const {g,a}=duel({'1,0':'plain'});
 assert.throws(()=>F.check(g,a,{a:'stone',to:a.pos,work:'repair',aim:'1,0'}));
 assert.throws(()=>F.check(g,a,{a:'stone',to:a.pos,work:'crack',aim:'1,0'}));
 assert.throws(()=>F.check(g,a,{a:'shoot',to:a.pos,work:'crack',aim:'1,0'}));
}
{
 const {g,a}=duel({'1,0':'cliff'},{ap:0});
 assert.throws(()=>F.check(g,a,{a:'stone',to:a.pos,work:'crack',aim:'1,0'}),/行动点不足/);
}
console.log('ruins repair and invalid-work guards OK');

// 6. Stonework can accelerate a gold-2 finale wave; victim takes 1 damage and is moved; other warnings remain.
{
 const {g,a,b}=duel();
 g.round=16;F.prepare(g);
 const target=g.fall.cells.find(k=>F.around(k).some(j=>g.finaleCells.includes(j)&&!g.fall.cells.includes(j)&&!g.lost?.[j]));
 assert(target,'fixture must contain a rim warning cell');
 const from=F.around(target).find(j=>g.finaleCells.includes(j)&&!g.fall.cells.includes(j)&&!g.lost?.[j]);
 a.pos=target;b.pos=from;for(const u of [a,b]){u.hp=u.max=10;u.ap=6;u.ammo=2;u.seen=[...new Set([...u.seen,...g.finaleCells])]}
 const before=g.fall.cells.length;
 F.apply(g,'a',{type:'order',round:16,session:g.session,order:{a:'duck',to:target}});
 F.apply(g,'b',{type:'order',round:16,session:g.session,order:{a:'stone',to:from,work:'crack',aim:target}});
 assert.equal(g.round,17);assert.equal(g.lost[target],16);
 assert.equal(a.hp,9);assert.notEqual(a.pos,target);assert(!F.blockedTile(g.map[a.pos]));
 assert(!g.fall.cells.includes(target));assert.equal(g.fall.cells.length,before-1);assert.equal(g.standing,36);
 assert.deepEqual(g.hasten,[]);
}
console.log('accelerated collapse, damage and evacuation OK');

// 6b. 预告与裂崖重叠时以预告为准：金 2 变本轮末断层（非碎石地）；红 1 不可再震裂。
{
 const {g,a,b,target,from}=warningFixture();
 g.map[target]='cliff';b.pos=from;a.pos=g.finaleCells.find(k=>!g.fall.cells.includes(k)&&k!==from);
 b.seen=[...new Set([...b.seen,target])];
 F.check(g,b,{a:'stone',to:from,work:'crack',aim:target});
 F.apply(g,'a',{type:'order',round:16,session:g.session,order:{a:'guard',to:a.pos}});
 F.apply(g,'b',{type:'order',round:16,session:g.session,order:{a:'stone',to:from,work:'crack',aim:target}});
 assert.equal(g.lost[target],16);assert(!g.fall.cells.includes(target));
 assert.equal(g.map[target],'chasm');assert.notEqual(g.works?.[target]?.type,'ruins');
}
{
 const {g,b,target,from}=warningFixture();
 g.map[target]='cliff';b.pos=from;b.seen=[...new Set([...b.seen,target])];g.round=17;
 assert.throws(()=>F.check(g,b,{a:'stone',to:from,work:'crack',aim:target}),/这里无法施工/,'red-1 warned cliff cannot be cracked');
}
// 6c. 终局圈内已生成的新地貌被保留；岩石/松林/断脊/火区的最低数量仍满足。
{
 const saved=Math.random;let reps=0,preserved=0;
 try{
  for(let i=0;i<40;i++){
   const val=((i*2654435761+12345)>>>0)/4294967296;Math.random=()=>val;
   const g=F.create('free','甲','a');g.rules.pace='quick';g.rules.bless=false;g.layout=1+i%3;g.rules.geo='legacy';
   F.apply(g,'a',{type:'bot'});F.apply(g,'a',{type:'start'});
   const before={...g.map};g.round=16;F.prepare(g);
   for(const k of g.finaleCells)if(['river','bridge','cliff'].includes(before[k])){
    reps++;
    if(k!==g.finaleCenter){assert.equal(g.map[k],before[k],`finale overwrote ${before[k]} at ${k}`);preserved++}
   }
   const count=t=>g.finaleCells.filter(k=>g.map[k]===t).length;
   assert(count('rock')>=2&&count('wood')>=2&&count('ridge')>=1&&count('fire')>=1,`finale shape guarantee at seed ${i}`);
   assert.equal(g.standing,37);assert(F.connected(g.finaleCells.filter(k=>!F.blockedTile(g.map[k]))));
  }
 }finally{Math.random=saved}
 assert(reps>0&&preserved>0,'fixture should include new terrain inside the finale');
}
console.log('warning-cliff priority and finale terrain preservation OK');

// 7. AI can use new stonework, and never ends a simulated turn on blocked terrain.
{
 let crackUse=0,repairUse=0;
 for(let i=0;i<40;i++){
  const {g,a,b}=duel({'1,0':'cliff'},{}, {}, {area:true});
  a.ai=true;b.ai=true;a.style=4;b.style=4;g.watchBots=true;
  F.resolve(g);
  if(g.history[0].units.some(u=>u.work==='crack'))crackUse++;
  assert(!g.units.some(u=>u.hp&&F.blockedTile(g.map[u.pos])));
 }
 for(let i=0;i<40;i++){
  const {g,a,b}=duel({'0,0':'ruins', '1,0':'plain'},{}, {}, {area:true});
  a.ai=true;b.ai=true;a.style=4;b.style=4;g.watchBots=true;
  F.resolve(g);
  if(g.history[0].units.some(u=>u.work==='repair'))repairUse++;
 }
 assert(crackUse>0,'AI should be able to 震裂 a cliff');assert(repairUse>0,'AI should be able to 抢修 ruins');
 console.log('AI stonework trials:',{crackUse,repairUse,trials:40});
}
console.log('AI stonework OK');

// 8. View layer: exact durability is sent only for currently visible structures.
{
 const {g,a}=duel({'2,0':'cliff','4,0':'bridge'});
 const v=F.view(g,'a');
 assert(v.buildings['2,0']);assert.equal(v.buildings['2,0'].hp,2);
 assert(!('4,0' in v.buildings));
 assert(!JSON.stringify(v).includes('"4,0":{"hp"'));
}
console.log('fog-safe durability OK');
console.log('All earthworks checks passed');
