const fs=require('fs'),assert=require('node:assert/strict');
const js=fs.readFileSync(__dirname+'/../script.js','utf8');
const F=Function(js.slice(js.indexOf('const Frontier='),js.indexOf('// Optional local network host')).replace('return {medical,fee','return {fieldWork,overlayWorks,resolve,connected,medical,fee')+';return Frontier')();
let seed=8001;Math.random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
function start(n,pace,mode='free'){
 const g=F.create(mode,'A','a');g.rules.pace=pace;g.bless=false;
 for(let i=1;i<n;i++)F.apply(g,'a',{type:'bot'});
 F.apply(g,'a',{type:'start'});return g
}
for(const pace of ['quick','hunt'])for(const n of [2,3,4,6]){
 const g=start(n,pace),r=pace==='hunt'?44:16;
 g.round=r-1;F.prepare(g);const c=g.next.c;
 for(let t=0;t<=8;t++){
  g.round=t+r;F.prepare(g);
  assert.equal(c,g.z.c);assert.equal(g.standing,[37,31,25,19,14][t>>1]);assert(F.connected(g.finaleCells.filter(k=>!g.lost?.[k])));
  if(g.fall){assert(!g.rift?.cells.some(k=>g.fall.cells.includes(k)));if(t%2){g.lost??={};for(const k of g.fall.cells)g.lost[k]=g.round}}
 }
}
const demo=start(2,'quick');demo.round=16;F.prepare(demo);const k=demo.fall.cells[0];demo.round++;F.prepare(demo);
for(const u of demo.units){u.ai=false;u.pos=k;u.order=F.check(demo,u,{a:'duck',to:k})}
F.resolve(demo);assert.equal(demo.map[k],'chasm');
for(const u of demo.units){assert.equal(u.damage,1);assert(!demo.lost[u.pos]);assert(!F.routes(demo,u,'dash')[k])}
console.log('waves, connectivity, relocation, damage, paths OK');
for(const pace of ['quick','hunt'])for(const n of [2,3,4,6]){
 let total=0,finals=0,fall=0,draws=0;
 const runs=+(process.argv[2]||2);
 for(let round=0;round<runs;round++){
  const g=start(n,pace);g.watchBots=true;g.units[0].ai=true;g.units[0].style=2;
  while(g.state==='fight'&&g.round<=71){F.resolve(g);fall+=g.units.filter(x=>x.hp&&x.fx.fall).length;assert(!g.units.some(x=>x.hp&&g.map[x.pos]==='chasm'))}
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
console.log('Fire, rain and spread limit OK')
