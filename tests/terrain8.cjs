const fs=require('fs'),assert=require('node:assert/strict');
const js=fs.readFileSync(__dirname+'/../script.js','utf8');
const F=Function(js.slice(js.indexOf('const Frontier='),js.indexOf('// Optional local network host')).replace('return {medical,fee','return {fieldWork,overlayWorks,resolve,connected,medical,fee')+';return Frontier')();
let seed=8001;Math.random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
function start(n,pace,mode='free'){
 const g=F.create(mode,'A','a');g.rules.pace=pace;g.bless=false;
 for(let i=1;i<n;i++)F.apply(g,'a',{type:'bot'});
 F.apply(g,'a',{type:'start'});return g
}
const openCells=g=>g.finaleCells.filter(k=>!g.lost?.[k]&&!F.blockedTile(g.works?.[k]?.type||g.map[k]));
const durableCells=g=>openCells(g).filter(k=>(g.works?.[k]?.type||g.map[k])!=='bridge');
for(const pace of ['quick','hunt'])for(const n of [2,3,4,6]){
 const g=start(n,pace),r=pace==='hunt'?44:16;
 g.round=r-1;F.prepare(g);const c=g.next.c;
 for(let t=0;t<=8;t++){
  g.round=r+t;F.prepare(g);
  const open=openCells(g),durable=durableCells(g);
  assert.equal(c,g.z.c);
  assert.equal(g.standing,g.finaleCells.filter(k=>!g.lost?.[k]).length);
  assert.equal(g.passable,open.length);assert.equal(g.durable,durable.length);
  assert(g.standing>=g.passable&&g.passable>=14&&g.durable>=14,`${pace}/${n} t${t} quota`);
  assert(F.connected(open),`${pace}/${n} t${t} passable connected`);
  assert(F.connected(durable),`${pace}/${n} t${t} bridge-free connected`);
  if(g.fall){
   assert(g.fall.cells.length<=6,`${pace}/${n} t${t} wave limit`);
   assert(g.fall.cells.every(k=>!g.lost?.[k]&&!F.blockedTile(g.works?.[k]?.type||g.map[k])),`${pace}/${n} t${t} fall valid`);
   assert(!g.rift?.cells.some(k=>g.fall.cells.includes(k)),`${pace}/${n} t${t} rift/fall overlap`);
  }
  if(g.rift)assert(g.rift.cells.every(k=>!g.lost?.[k]&&!F.blockedTile(g.works?.[k]?.type||g.map[k])),`${pace}/${n} t${t} rift legal`);
  if(g.fall&&t%2===1){g.lost??={};for(const k of g.fall.cells)g.lost[k]=g.round}
  if(t===8)assert.equal(g.fall,null,`${pace}/${n} t8 no extra wave`);
 }
}
const demo=start(2,'quick');demo.round=16;F.prepare(demo);const k=demo.fall.cells[0];demo.round=17;F.prepare(demo);
for(const u of demo.units){u.ai=false;u.pos=k;u.order=F.check(demo,u,{a:'duck',to:k})}
F.resolve(demo);assert.equal(demo.map[k],'chasm');
for(const u of demo.units){assert.equal(u.damage,1);assert(!demo.lost[u.pos]);assert(!F.blockedTile(demo.map[u.pos]));assert(!F.routes(demo,u,'dash')[k])}
console.log('waves, connectivity, bridge reserve, legal rifts, relocation and damage OK');
for(const pace of ['quick','hunt'])for(const n of [2,3,4,6]){
 let total=0,finals=0,fall=0,draws=0;
 const runs=+(process.argv[2]||2);
 for(let round=0;round<runs;round++){
  const g=start(n,pace);g.watchBots=true;g.units[0].ai=true;g.units[0].style=2;
  while(g.state==='fight'&&g.round<=71){F.resolve(g);fall+=g.units.filter(x=>x.hp&&x.fx.fall).length;assert(!g.units.some(x=>x.hp&&F.blockedTile(g.map[x.pos])))}
  assert.equal(g.state,'end');total+=g.round;finals+=+!!g.finaleCenter;draws+=+g.result.includes('平局')
 }
 console.log({pace,n,runs,avg:total/runs,finals,fall,draws})
}
const fire=start(2,'quick'), a='0,0',b='1,0',c='2,0';
fire.sign=1;fire.wind=0;fire.rules.burn=true;
for(const k of [a,b,c])fire.map[k]='wood';
F.fieldWork(fire,[{order:{a:'shoot'},pos:a,news:[]}]);
const step=g=>{g.round++;F.overlayWorks(g);F.fieldWork(g,[])};
step(fire);assert.equal(fire.map[a],'smoke');assert.equal(fire.map[b],'wood');
const rain=structuredClone(fire);rain.weather='rain';step(rain);assert(!Object.values(rain.map).includes('smoke'));
step(fire);assert.equal(fire.map[b],'smoke');assert.equal(fire.map[a],'cinder');
step(fire);assert.equal(fire.map[c],'wood');assert.equal(fire.map[b],'cinder');
console.log('Fire, rain and spread limit OK');
