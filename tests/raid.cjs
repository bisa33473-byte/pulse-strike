// Shared engine regression tests. All commands cross a JSON boundary like remote rooms.
const assert=require('node:assert/strict');
const F=require('../script.js');
const tokens=['a','b','c'];
function start(level='normal',bots=false){
 const g=F.create('coop','P1','a');g.rules.difficulty=level;g.rules.pace='quick';
 for(const token of tokens.slice(1)){
  if(bots)F.apply(g,'a',{type:'bot'});
  else {F.apply(g,token,{type:'join',name:token});F.apply(g,token,{type:'ready',value:true})}
 }
 F.apply(g,'a',{type:'start'});return g;
}
function turn(g,orders={}){
 const round=g.round;
 for(const p of g.units.filter(u=>!u.ai&&u.hp)){
  const order={a:p.last==='stone'?'guard':'stone',to:p.pos,...orders[p.id]};
  F.apply(g,p.token,{type:'order',round,session:g.session,order});
 }
 assert(g.round>round||g.state==='end');
 for(const p of g.units.filter(u=>!u.ai)){
  const v=F.view(JSON.parse(JSON.stringify(g)),p.token);
  assert.equal(v.raid.phase,g.raid.phase);assert.deepEqual(v.lit,g.lit);assert(!('report' in v.raid));
  assert(!JSON.stringify(v).includes('"token":'));
 }
}
for(const [level,label] of Object.keys(F.difficulty).entries()){
 const g=start(label),boss=F.at(g,6);
 assert.equal(g.units.length,7+level);assert.equal(boss.max,20+10*level);
 const home=boss.pos;turn(g);assert.notEqual(boss.pos,home);assert(F.dist(home,boss.pos)<=2);
 const [a,b,c]=g.units;
 a.pos=F.towers[0];b.pos=F.towers[1];c.pos=F.towers[2];
 turn(g,{1:{a:'guard'},2:{a:'guard'},3:{a:'guard'}});
 assert.equal(g.lit.length,3);assert.equal(g.raid.pool,1);assert.equal(g.raid.phase,1);
 assert.equal(g.raid.warning.name,'深渊震荡');
 boss.hp=Math.floor(boss.max*.4);turn(g);
 assert.equal(g.raid.phase,2);assert(g.units.filter(x=>x.foe&&!x.boss&&x.hp).length<=g.raid.cap);
}
{
 const g=start();g.raid.practice=true;
 const [a,b,c]=g.units;
 a.pos='-3,0';b.pos='-3,1';c.pos='-4,0';
 g.base[b.pos]=g.map[b.pos]='plain';
 b.hp=1;g.raid.warning={name:'测试',damage:2,cells:[b.pos]};
 turn(g);assert.equal(b.down,3);assert.equal(b.hp,0);
 const support=kind=>({a:'support',kind,id:2});
 assert.throws(()=>F.check(g,a,support('ammo')));
 turn(g,{1:support('rescue')});assert.equal(b.hp,3);assert.equal(a.stats.rescue,1);
 const ammo=b.ammo;turn(g,{1:support('ammo')});assert.equal(b.ammo,ammo+1);
 a.shield=3;turn(g,{1:support('life')});assert.equal(b.hp,4);
 turn(g,{1:support('shield')});assert.equal(a.stats.give,3);
 F.apply(g,'a',{type:'ping',kind:2,k:a.pos,session:g.session,round:g.round});
 assert.equal(F.view(g,'c').raid.marks.length,1);
 for(let i=0;i<3;i++)turn(g);assert.equal(g.raid.marks.length,0);
 b.hp=1;g.raid.warning={name:'测试',damage:2,cells:[b.pos]};turn(g);assert.equal(b.down,0);
}
{
 const g=start('normal',true),[a,b,c]=g.units;
 // Isolate rescue from a simultaneous tower reward (+2 HP) by keeping the other bot off towers.
 c.pos='-4,-1';c.ap=0;
 a.pos='-5,0';b.pos='-5,1';b.ap=0;a.hp=1;g.raid.warning={name:'测试',damage:2,cells:[a.pos]};
 turn(g);assert.equal(g.state,'fight');assert.equal(a.hp,3);assert.equal(g.round,3);
}
{
 const g=start(),boss=F.at(g,6),[a,b,c]=g.units;
 g.units=[a,b,c,boss];a.pos='2,0';b.pos='-5,0';c.pos='-4,1';
 const shoot={a:'shoot',id:6,n:1};turn(g,{1:shoot});assert.equal(boss.hp,boss.max);
 g.lit=F.towers.slice(0,2);g.raid.phase=1;g.raid.nextSkill=50;
 boss.pos='3,0';boss.ammo=4;turn(g,{1:shoot});assert(g.raid.alert>=g.round);
 boss.hp=1;boss.pos='3,0';boss.ammo=4;a.ammo=5;turn(g,{1:{...shoot,n:5}});
 assert.equal(g.result,'讨伐成功');const report=F.view(g,'a').raid.summary;
 assert.equal(report.grade,'S');assert(report.rows[0].honors.includes('深渊终结者'));
 F.apply(g,'a',{type:'reset'});assert(!g.raid);assert.equal(g.units.length,3);
}
console.log('Raid tiers, movement, towers, rage, support, pings, solo recovery and honors OK');
