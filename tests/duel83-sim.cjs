// Optional AI observation run. No files, network, saved games or production credentials.
// Count hearing events per listener, contests per participant, plus games containing each.
// A completed game checks the engine, not how much a human enjoyed that game.
'use strict';
const F=require('../script.js'),assert=require('node:assert/strict');
const playerCounts=[2,3,4,6],maps=['split','triple','citadel','marsh'];
let seed=169034;
Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const report={ringingCrossings:0,decoyTosses:0,verifiedSounds:0,games:0,rounds:0,withTank:0,cast:0,blocked:0,bridgeSounds:0,disputes:0,bridges:0,highWater:0,orderCount:0,withBridgeSounds:0,withContests:0};
for(let j=0;j<80;j++){
 const g=F.create('free','模拟','a');
 g.bless=true;
 Object.assign(g.rules,{pace:'hunt',stamina:true,spread:true,snare:true,sentry:true,geo:maps[j%maps.length]});
 for(let i=1;i<playerCounts[Math.floor(j/maps.length)%playerCounts.length];i++)F.apply(g,'a',{type:'bot'});
 g.watchBots=true;
 F.apply(g,'a',{type:'start'});
 F.apply(g,'a',{type:'pick',level:-1,pick:g.units[0].offer[0],session:g.session,round:g.round});
 g.units.forEach(x=>x.ai=true);
 if(g.units.some(p=>p.core===0))report.withTank++;
 let high=0,sound=0,disputes=0;
 let turns=0;
 while(g.state==='fight'&&++turns<=70){
   const live=g.units.filter(p=>p.hp>0);
   if(g.waterLevel==='high')high++;
   F.resolve(g);report.rounds++;
   for(const u of live){
    report.orderCount++;
    if(u.fx.bridgeNoise){
     if(u.last==='toss')report.decoyTosses++;else report.ringingCrossings++
    }
    report.verifiedSounds+=u.signals.filter(s=>/真实桥响|投石假响/.test(s.type)&&!s.type.startsWith('上轮')).length;
    if(u.fx.light){report.cast++;if(u.fx.blocked)report.blocked++}
    if(u.contested)disputes++;
    sound+=u.signals.filter(s=>/桥响|投石假响/.test(s.type)&&!s.type.startsWith('上轮')).length;
    report.bridges+=u.crossedEdges.filter(e=>['wood','stone'].includes(e.kind)).length
   }
 }
 assert.equal(g.state,'end');
 report.bridgeSounds+=sound;report.highWater+=high;report.disputes+=disputes;report.games++;
 if(sound)report.withBridgeSounds++;if(disputes)report.withContests++
}
for(const key of ['cast','blocked','bridgeSounds','disputes'])assert(report[key]>0,'not exercised: '+key);
console.log(report);
