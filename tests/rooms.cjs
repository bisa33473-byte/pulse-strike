const assert = require('node:assert/strict');
const F = require('../script.js');
const g = F.create('free', '房主', 'host');
const act = (token, type, data={}) => F.apply(g,token,{
  type,session:g.session,round:g.round,configRev:g.configRev||0,...data
});
act('peer','join',{name:'好友'});
act('peer','ready',{value:true});
act('host','bless',{value:true});
assert.equal(g.units[1].ready,false);
assert.throws(()=>act('peer','ready',{value:true,configRev:0}),/房间设置/);
assert.throws(()=>act('host','start'),/准备/);
act('peer','ready',{value:true});
act('host','start');
const chat = (n,text='消息')=>({text,key:n.toString(16).padStart(16,'0')});
assert.throws(()=>act('stranger','roomChat',chat(0)),/离开/);
for(const text of ['  ','a'.repeat(81)])assert.throws(()=>act('peer','roomChat',chat(0,text)),/80/);
for(let i=0;i<45;i++)act('host','roomChat',chat(i));
const version=g.version;
act('host','roomChat',chat(44));
assert.equal(g.version,version);
assert.equal(g.chat.length,40);
assert.equal(g.chat[0].seq,6);
assert.equal(g.round,1);
assert.equal(g.choosing,true);
for(const [i,who] of ['host','peer'].entries()){
  act(who,'pick',{level:-1,pick:g.units[i].offer[0]});
  if(!i)assert.deepEqual(F.view(g,'host').progress,{done:1,total:2});
}
const order=i=>({order:{a:'guard',to:g.units[i].pos}});
act('host','order',order(0));
act('peer','roomChat',chat(45,'等待中'));
assert.deepEqual(F.view(g,'host').progress,{done:1,total:2});
assert(!F.view(g,'peer').units[0].order);
act('peer','order',order(1));
assert.equal(g.round,2);
assert.throws(()=>act('host','order',{...order(0),round:1}),/回合已更新/);
assert.equal(g.history.length,1);
console.log('Room commands, stale ready/order, chat, choice and wait progress OK');
