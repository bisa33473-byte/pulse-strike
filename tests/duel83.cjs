// node tests/duel83.cjs — submit real orders on small, deterministic boards.
'use strict';
const assert=require('node:assert/strict');
const F=require('../script.js');
const keys=['me','foe','third'];
function setup(specs=[{},{}],{tiles={},edges={},weather='',mode='free',rules={}}={}){
 const g=F.create(mode,'甲',keys[0]);
 Object.assign(g.rules,{pace:'hunt',geo:'none',fog:false,core:'off',...rules});
 for(let i=1;i<specs.length;i++){
  F.apply(g,keys[i],{type:'join',name:keys[i]});
  F.apply(g,keys[i],{type:'ready',value:true});
 }
 F.apply(g,keys[0],{type:'start'});
 for(const k in g.base)g.base[k]='plain';
 Object.assign(g.base,tiles);
 Object.assign(g,{seasons:weather?[{name:weather,r:1,len:3}]:[],edges,bridgeHp:{},works:{},readyAt:{}});
 g.units.forEach((p,i)=>Object.assign(p,{pos:i+',0',hp:6,ammo:4,shield:0,ap:6,seen:[],knownMap:{},knownEdges:{}},specs[i]));
 F.prepare(g);
 const view=(i=0)=>F.view(g,keys[i]);
 function send(i,data){
  const order={to:g.units[i].pos,...data},v=view(i);
  F.check(v,v.units[i],order);
  F.apply(g,keys[i],{type:'order',round:g.round,session:g.session,order});
 }
 return {g,view,send,play:(...orders)=>orders.forEach((o,i)=>send(i,o)),a:g.units[0],b:g.units[1]}
}
const wait={a:'reload'},guard={a:'guard'},light={...guard,cast:true},shoot={a:'shoot',id:1,n:4};
for(const attack of [shoot,{a:'shoot',aim:'0,0',n:3}]){
 for(const aim of [null,'0,0','1,0']){
  const {play,a}=setup();
  play(aim?{a:'spike',aim}:{a:'spike',id:2},attack);
  assert.equal(a.hp,aim?2:6);
  assert.equal(a.dodged,!aim);
 }
}
for(const aim of [null,'1,0']){
 const {play,a,b}=setup();
 play(aim?{a:'spike',aim}:{a:'spike',id:2},{a:'stone'});
 assert.equal(a.hp,5);assert.match(b.readout,/反弹/);
}
{
 const {play,b}=setup([{}, {pos:'2,0'}]);
 play({a:'spike',aim:'1,0'},{a:'slide',to:'1,0'});
 assert.equal(b.hp,4);
}
for(const [n,precise,expected] of [[4,true,3],[4,false,4],[1,true,1]]){
 const {play,a,b}=setup([{}, {pos:'2,0'}],{rules:{precise}});
 play({a:'shoot',aim:'1,0',n},wait);
 assert.equal(b.hp,6-expected);assert.equal(a.grade,'邻格命中');
}
for(const o of [guard,{a:'duck'}]){
 const {g,a,view,play}=setup([{}, {shield:3}]);
 play({a:'shoot',aim:'1,0',n:2},o);
 assert.equal(a.grade,'');assert.equal(a.directHit,false);
 assert.equal(view().units[0].readout,'中心 · '+(o.a==='duck'?'对方闪避':'被抵挡'));
 assert.equal(g.history[0].units[0].readout,a.readout);
 assert.equal(view(1).units[0].readout,undefined);
}
const tank={core:0,shield:1,branches:[0,1]};
{
 const {g,view,send,play,a,b}=setup([{...tank,ap:1},{pos:'2,0'}]);
 assert.throws(()=>send(0,{...light,to:'1,0'}),/机缘/);
 const initial=view(1).units[0];
 assert.deepEqual(initial.tell,{core:0,light:'就绪',load:'重弹'});
 for(const k of ['hp','ammo','shield','core','branches','skillCD','order','ap'])assert.equal(initial[k],undefined,k);
 send(0,light);
 assert.deepEqual(view(1).units[0].tell,initial.tell);
 assert.equal(view(1).units[0].order,undefined);
 send(1,shoot);
 assert.deepEqual([a.hp,a.ap,a.shield,a.skillCD,b.ammo],[7,3,0,5,0]);
 assert.equal(view(1).units[0].tell.light,'冷却 5');
 assert.equal(b.directHit,false);assert.match(b.readout,/圣光挡下/);
 for(let i=5;i;i--){
  assert.equal(a.skillCD,i);assert.throws(()=>send(0,light),/机缘/);
  play(guard,wait);
 }
 assert.equal(g.round,7);assert(F.lightReady(g,a));
 play(light,wait);assert.equal(a.hp,7);assert.equal(a.shield,4);assert.match(a.readout,/落空/);
}
{
 const {play,a}=setup([tank,{}, {pos:'0,1'}]);
 play(light,shoot,shoot);
 assert.equal(a.hp,7);assert.equal(a.hits,8);assert.equal(a.restore,1);
}
{
 const {send,play,a,b}=setup([{core:0},{}]);
 assert.throws(()=>send(0,light),/机缘/);
 play(guard,shoot);assert.equal(a.hp,4);assert.equal(b.ammo,0);
}
{
 const {play,a}=setup([{...tank,branches:[2]},{}]);
 play(light,wait);play(guard,wait);play({a:'shoot',cast:true,id:2,n:2},wait);
 assert.equal(a.shield,1);assert.equal(a.extra,1);
}
{
 const {g,view,b}=setup([{}, {...tank,pos:'3,0'}]);
 assert.equal(view().units[1].tell,undefined);
 b.pos='2,0';b.veil=1;
 assert.equal(view().units[1].tell,undefined);
 assert.equal(F.watch(g).units[1].tell,undefined);
}
{
 const {view,play}=setup([{}, {pos:'2,0',core:6,branches:[1],ammo:2}]);
 play(wait,{a:'reload',cast:true,to:'3,0'});
 const echo=view().units[1];
 assert.equal(echo.pos,'2,0');assert.deepEqual(echo.tell,{core:6,load:'有弹'});
 assert.equal(echo.ammo,undefined);
}
for(const moveFirst of [true,false]){
 const {g,a,b,play}=setup([{pos:moveFirst?'0,0':'1,0'},{pos:moveFirst?'1,0':'0,0'}],{tiles:{'1,0':'well'}});
 const enter={a:'guard',to:'1,0'};
 play(enter,enter);
 assert.deepEqual([a.hp,b.hp,a.shield,b.shield],[6,6,1,1]);
 assert(!g.readyAt['1,0']);assert.match(a.readout,/争夺/);
 play(guard,wait);
 assert.equal(a.hp,8);assert.equal(g.readyAt['1,0'],6);
}
{
 const {g,a,b,play}=setup([{pos:'0,0'},{pos:'2,0'}],{tiles:{'1,0':'well'}});
 g.mode='team';a.side=b.side=1;
 play({a:'guard',to:'1,0'},{a:'guard',to:'1,0'});
 assert.equal(a.hp,8);assert.equal(b.hp,8);
}
for(const type of ['wood','stone'])for(const weather of ['rain','storm',''])for(const silent of [false,true]){
 const {a,play,view}=setup([{}, {pos:'4,0'}],{weather,edges:{[F.edgeId('4,0','3,0')]:{type}}});
 play(wait,{a:silent?'sneak':'reload',to:'3,0'});
 const sound=a.signals.find(s=>s.type.includes('桥响'));
 assert.equal(!!sound,!!weather&&!silent,type+' '+weather+' '+silent);
 if(sound)assert.deepEqual(sound,{dir:0,type:'近 · 桥响'});
 assert(!view().units[1].pos);
}
// Fresh/legacy games may not have listen yet. Never treat a missing bonus as infinite range.
for(const action of ['reload','pause','guard']){
 const {a,play}=setup([{}, {pos:'4,0'}],{weather:'rain',edges:{[F.edgeId('4,0','5,0')]:{type:'wood'}},tiles:{'0,0':'echo'}});
 delete a.listen;
 play({a:action},{a:'reload',to:'5,0'});
 assert.equal(a.signals.some(s=>s.type.endsWith('桥响')),action!=='reload');
 assert(!a.signals.some(s=>s.type.endsWith('装弹')));
}
{
 const {play,a}=setup([{hp:8,...tank},{}]);
 play(light,shoot);
 assert.equal(a.hp,8);assert.match(a.readout,/已满/);
}
{
 const {play,a}=setup([{core:7},{}]);
 play({a:'duck'},shoot);
 assert.equal(a.ammo,5);assert.match(a.readout,/镜中人/);
}
{
 const {play,a}=setup([{},{}],{rules:{sentry:true}});
 play({a:'spike',aim:'0,0'},{a:'shoot',aim:'0,0',sentry:true,n:1});
 assert.equal(a.hp,6,'sentry needs movement');
}
console.log('V8.3 duel, precision, light, fog, decoys, stations and bridge sound OK');
