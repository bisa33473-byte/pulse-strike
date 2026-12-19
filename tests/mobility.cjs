// Exercise commands through the same view, order and resolve paths as an online room.
const assert=require('node:assert/strict'),F=require('../script.js');
function duel(A={},B={},terrain={}){
 const g=F.create('free','甲','a');
 Object.assign(g.rules,{pace:'quick',fog:false,scan:false,sky:false,woods:false,area:true,intercept:true,geo:'none'});
 F.apply(g,'b',{type:'join',name:'乙'});F.apply(g,'b',{type:'ready',value:true});F.apply(g,'a',{type:'start'});
 for(const k in g.base)g.base[k]='plain';
 Object.assign(g.base,terrain);
 const [a,b]=g.units;
 for(const u of [a,b])Object.assign(u,{seen:[],knownMap:{},hp:10,max:10,ammo:5,shield:0,ap:6});
 Object.assign(a,{pos:'0,0'},A);Object.assign(b,{pos:'0,1'},B);F.prepare(g);
 const submit=(id,order)=>F.apply(g,id,{type:'order',round:g.round,session:g.session,order});
 const play=(x,y={a:'reload'})=>{
  const v=F.view(g,'a');
  F.check(v,v.units[0],{to:a.pos,...x});submit('a',{to:a.pos,...x});
  assert.equal(F.view(g,'a').units[0].order.rush,!!x.rush);
  assert(!F.view(g,'b').units[0].order);
  submit('b',{to:b.pos,...y});
 };
 return {g,a,b,play};
}
const shot={a:'shoot',id:2,n:3,rush:true,to:'2,0'};
{
 const {g,a}=duel({}, {pos:'1,0'});
 for(const x of [{n:4},{n:5},{to:'1,0'},{to:'0,0'},{aim:'1,0'},{sentry:true},{volley:['1,0']},...['heal','aid','spike','slide','duck','toss','stone','dash','support'].map(a=>({a}))])
  assert.throws(()=>F.check(g,a,{...shot,...x}));
 a.ap=4;assert.throws(()=>F.check(g,a,shot));
 assert.equal(F.check(g,a,{...shot,rush:false,to:a.pos,n:5}).cost,0);
 a.core=4;a.branches=[0];assert.equal(F.check(g,a,shot).cost,3);
 a.ap=6;a.core=0;assert.throws(()=>F.check(g,a,shot));
 a.core=null;assert.equal(F.routes(g,a,'dash')['4,0'].cost,4);
 assert(!F.routes(g,a,'reload',true)['4,0']);
}
for(const [action,hp] of [['reload',7],['guard',8],['duck',10],['slide',10],['spike',10]]){
 const {a,b,play}=duel({}, {pos:'1,0'});
 play(shot,{a:action,id:1,...(action==='slide'?{to:'1,1'}:{})});
 assert.equal(b.hp,hp,action);assert.equal(a.ap,2);assert.equal(a.ammo,2);
 assert(a.rushed);assert.equal(a.pos,'2,0');
}
for(const [action,damage] of [['spike',2],['shoot',0]]){
 const {a,play}=duel();play({a:'slide',to:'1,0'},{a:action,id:1,n:5});
 assert.equal(a.hp,10-damage);assert.equal(a.ap,4);
}
{
 const {g,a,play}=duel({hp:6,shield:5});
 play({a:'heal',to:'1,0'});assert.deepEqual([a.hp,a.shield,a.ap,a.cd],[7,3,5,2]);
 for(let i=0;i<2;i++){
  for(const act of ['heal','aid'])assert.throws(()=>F.check(g,a,{a:act,to:a.pos}));
  play({a:'duck'});
 }
 assert.throws(()=>F.check(g,a,{a:'aid',to:'0,0'}));
 play({a:'aid'});assert.deepEqual([a.hp,a.shield,a.ap,a.cd],[9,0,6,3]);
}
{
 const {a,play}=duel({hp:5,shield:2,ammo:1,core:1,branches:[0,1]});
 play({a:'aid'});assert.deepEqual([a.hp,a.shield,a.ammo],[8,0,2]);
}
{
 const {a,play}=duel({ammo:0},{pos:'1,0'},{'2,0':'center'});
 play({a:'reload',to:'2,0',rush:true});assert.deepEqual([a.ap,a.ammo],[4,2]);
}
{
 const {a,play}=duel({ammo:0},{pos:'1,1'},{'1,0':'wood'});
 play({a:'guard',to:'2,0',rush:true});assert.deepEqual([a.ap,a.shield],[2,1]);
}
for(const [to,damage] of [['2,0',5],['3,0',4],['4,0',2]]){
 const {b,play}=duel({}, {pos:'1,0'});play({a:'shoot',aim:'2,0',n:4},{a:'dash',to});assert.equal(b.hp,10-damage,to);
}
{
 const {a,play}=duel({ammo:0},{pos:'1,1'});play({a:'reload',rush:true,to:'2,0'},{a:'spike',aim:'1,0'});assert.equal(a.ap,4);
}
console.log('Combo, burst caps, medical cooldowns, slide counters, talents, terrain and prediction OK');
{
 const {g,a,play}=duel({ammo:0},{pos:'1,1'});g.rules.snare=true;
 play({a:'reload',rush:true,to:'2,0'},{a:'spike',aim:'1,0'});
 assert.equal(a.pos,'1,0');assert.equal(a.hp,9);assert.equal(a.ap,5);assert.equal(a.ammo,1);
 assert(g.history[0].units[0].rush);
}
