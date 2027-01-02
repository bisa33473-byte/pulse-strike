// node tests/bridge86.cjs · 真实指令、可见信息与回听
'use strict';
const assert=require('node:assert/strict');
const F=require('../script.js');
const id=F.edgeId('2,0','3,0');
function setup({fake=true,weather='mist',echo=false,contest=false,listener='0,0',action='guard',hp=2,end='plain',type='wood',sign=-1}={}){
 const g=F.create('free','听者','a');
 Object.assign(g.rules,{pace:'hunt',geo:'none',fog:true,sky:true,core:'off',woods:false});
 const keys=contest?['a','b','c']:['a','b'];
 for(const k of keys.slice(1)){
  F.apply(g,k,{type:'join',name:k});
  F.apply(g,k,{type:'ready',value:true});
 }
 F.apply(g,'a',{type:'start'});
 for(const k in g.base)g.base[k]='plain';
 g.base[listener]=echo?'echo':'plain';g.base['3,0']=end;
 Object.assign(g,{seasons:weather?[{name:weather,r:1,len:3}]:[],edges:{[id]:{type}},bridgeHp:{[id]:hp},sign,wind:0,works:{},readyAt:{}});
 g.units.forEach((u,i)=>Object.assign(u,{pos:i===1?(fake?'4,0':'2,0'):listener,ap:6,hp:6,seen:[],knownMap:{},knownEdges:{}}));
 F.prepare(g);
 function send(key,order){
  const v=F.view(g,key),p=F.at(v,v.me);
  order={to:p.pos,...order};F.check(v,p,order);
  F.apply(g,key,{type:'order',round:g.round,session:g.session,order})
 }
 function play(a=action){
  send('b',fake?{a:'toss',noise:'3,0'}:{a:'guard',to:'3,0'});
  if(contest)send('c',{a:'guard'});
  send('a',{a});
  return F.view(g,'a')
 }
 return {g,play,send}
}
module.exports=setup;
if(require.main===module){
 const ear=(options)=>setup(options).play().units[0].signals;
 for(const weather of ['mist','storm','rain']){
  for(const type of ['wood','stone']){
   const pair=[false,true].map(fake=>{
    const {play,g}=setup({fake,weather,type,hp:1});
    const v=play(),[p,t]=v.units;
    assert.equal(g.history[0].units[1].rangBridge,true);
    assert.equal(!!g.history[0].units[1].noise,fake);
    assert.equal(v.history,undefined);
    for(const key of ['noise','fx','pos','trace','recent','order','rangBridge'])assert(!(key in t),key);
    assert.deepEqual(p.signals,[{dir:0,type:'近 · 桥响'}]);
    return p.news
   });
   assert.deepEqual(pair[0],pair[1])
  }
 }
 assert.equal(ear({echo:true})[0].type,'近 · 投石假响');
 assert.equal(ear({echo:true,fake:false})[0].type,'近 · 真实桥响');
 assert.equal(ear({echo:true,contest:true})[0].type,'近 · 桥响');
 assert.equal(ear({listener:'-2,0'}).length,0);
 assert.equal(ear({listener:'-2,0',action:'pause'})[0].type,'中 · 桥响');
 for(const input of [{weather:''},{sign:1},{hp:0},{end:'void'},{type:'shoal'}])
  assert(!ear(input).some(x=>x.type.includes('桥响')),JSON.stringify(input));
 {
  const {play,send,g}=setup({echo:true,action:'reload'});play();
  send('b',{a:'guard'});send('a',{a:'guard'});
  assert.deepEqual(g.units[0].signals,[{dir:0,type:'上轮近 · 桥响'}])
 }
 {
  const {send,g}=setup({fake:false});
  send('b',{a:'sneak',to:'3,0'});send('a',{a:'guard'});
  assert.deepEqual(g.units[0].signals,[])
 }
 {
  const {g}=setup();const rings=()=>F.ringingBridge(g,'2,0','3,0');
  assert(rings());g.rules.pace='quick';assert(!rings());
  g.rules.pace='hunt';g.mode='coop';assert(!rings());
  g.mode='team';assert(rings());g.lost={'2,0':true};assert(!rings())
 }
 // 伺机 AI 只追未被识破的线索，不读取对手已提交指令。
 for(const type of ['近 · 桥响','近 · 投石假响']){
  const {g,send}=setup({weather:'rain'}),[p,t]=g.units;
  Object.assign(p,{hp:p.max,style:3,ammo:0,signals:[{dir:3,type}]});
  send('b',{a:'guard'});p.ai=true;
  const rand=Math.random;
  try{Math.random=()=>.23;F.resolve(g)}finally{Math.random=rand}
  if(type.endsWith('假响'))assert.notEqual(p.last,'toss');
  else{
   assert.equal(p.fx.noise,'2,0');
   assert.deepEqual(t.signals,[{dir:3,type:'近 · 桥响'}])
  }
 }
 console.log('Bridge OK · mist, high water, stealth, fake, cooldown, contest, memory and hidden orders')
}
