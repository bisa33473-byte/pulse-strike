// Reproducible AI simulation for V8.0.0.3. Run: node tests/sim8.cjs [runsPerCell=20] [blessRuns=60]
// Every game uses the real Frontier engine with watchBots, automatic chaining and the same order checks as online rooms.
const assert=require('node:assert/strict'),F=require('../script.js');
const BASE_RUNS=+(process.argv[2]||20),BLESS_RUNS=+(process.argv[3]||60);
let seed=880031;Math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const r1=x=>Math.round(x*10)/10;
function game(n,pace,bless){
 const g=F.create('free','模拟','a');g.rules.pace=pace;g.bless=bless;
 for(let i=1;i<n;i++)F.apply(g,'a',{type:'bot'});
 F.apply(g,'a',{type:'start'});g.watchBots=true;
 g.units[0].ai=true;
 // start() opens the first blessing offer for the human seat; resolve it deterministically like an AI would.
 if(g.units[0].offer){g.units[0].core=g.units[0].offer[Math.floor(Math.random()*g.units[0].offer.length)];g.units[0].offer=null}
 g.choosing=g.units.some(p=>p.offer);
 return g
}
function bucket(bless=false){return{games:0,rounds:0,finals:0,finaleRounds:0,draws:0,mutual:0,finalAlive:0,deaths:0,deathsWith3plus:0,lowHpCleanup:0,multiAttacker:0,envInvolved:0,envOnly:0,predAttempts:0,predHits:0,terrainPred:0,works:{},actions:{},bridgeBroken:0,cliffCollapsed:0,floodRounds:0,ebbRounds:0,gifts:{},bless}}
function collect(g,s){
 while(g.state==='fight'&&g.round<=71){
  const alive=g.units.filter(p=>p.hp>0),beforeHp=new Map(alive.map(p=>[p.id,p.hp])),mapBefore={...g.map};
  F.resolve(g);
  const record=g.history.at(-1);
  for(const row of record.units){
   if(row.a)s.actions[row.a]=(s.actions[row.a]||0)+1;
   if(row.work)s.works[row.work]=(s.works[row.work]||0)+1;
   if(row.a==='shoot'&&row.aim&&!row.sentry&&!row.volley){
    if(['bridge','cliff','rock','fort'].includes(mapBefore[row.aim]))s.terrainPred++;
    else{s.predAttempts++;if(row.grade)s.predHits++}
   }
  }
  for(const p of alive){
   if(p.hp>0)continue;
   s.deaths++;
   const startHp=beforeHp.get(p.id)??p.hp,src=p.sources||[],player=src.reduce((n,x)=>n+x[1],0),env=Math.max(0,(p.damage||0)-player);
   if(env>0)s.envInvolved++;if(env>0&&player===0)s.envOnly++;
   if(new Set(src.map(x=>x[0])).size>=2)s.multiAttacker++;
   if(startHp<=3&&alive.length>=3)s.lowHpCleanup++;
   if(alive.length>=3)s.deathsWith3plus++;
  }
  for(const k in mapBefore){
   if(mapBefore[k]==='bridge'&&g.map[k]==='broken')s.bridgeBroken++;
   if(mapBefore[k]==='cliff'&&g.map[k]==='ruins')s.cliffCollapsed++;
   if(mapBefore[k]==='river'&&g.map[k]==='swell')s.floodRounds++;
   if(mapBefore[k]==='swell'&&g.map[k]==='river')s.ebbRounds++;
  }
 }
 assert(g.state==='end',`game did not end at ${g.round}`);
 s.games++;s.rounds+=g.round;s.draws+=+g.result.includes('平局');s.mutual+=+g.result.includes('同归于尽');
 if(g.finaleTurn){s.finals++;s.finaleRounds+=g.round-g.finaleTurn+1}
 s.finalAlive+=g.units.filter(p=>p.hp>0).length;
 if(s.bless)for(const p of g.units){
  if(p.core==null)continue;const key=String(p.core);s.gifts[key]??={seats:0,wins:0};s.gifts[key].seats++;
  if(g.result===F.clean(p.name)+' 获胜')s.gifts[key].wins++;
 }
}
function aggregate(list){
 const out=bucket();
 const add=(a,b)=>{for(const k of Object.keys(b)){if(k==='bless')continue;if(a[k]&&typeof a[k]==='object'){add(a[k],b[k])}else if(typeof b[k]==='number')a[k]=(a[k]||0)+b[k]}}
 for(const {s} of list)add(out,s);
 const n=out.games||1;
 return {games:out.games,avgRounds:r1(out.rounds/n),finals:out.finals,avgFinaleRounds:r1(out.finaleRounds/Math.max(1,out.finals)),draws:out.draws,mutualEndings:out.mutual,
  predictionAttempts:out.predAttempts,predictionHits:out.predHits,predictionHitRate:out.predAttempts?r1(100*out.predHits/out.predAttempts)+'%':'n/a',terrainPredictionAttempts:out.terrainPred,
  deaths:out.deaths,envDeathsOnly:out.envOnly,envDeathsInvolved:out.envInvolved,envOnlyOfDeaths:out.deaths?r1(100*out.envOnly/out.deaths)+'%':'n/a',envInvolvedOfDeaths:out.deaths?r1(100*out.envInvolved/out.deaths)+'%':'n/a',
  deathsWith3plus:out.deathsWith3plus,lowHpCleanupWhile3plus:out.lowHpCleanup,multiAttackerKills:out.multiAttacker,
  works:out.works,actions:out.actions,workActionRate:Object.values(out.actions).reduce((a,b)=>a+b,0)?r1(100*Object.values(out.works).reduce((a,b)=>a+b,0)/Object.values(out.actions).reduce((a,b)=>a+b,0))+'%':'n/a',
  bridgeBroken:out.bridgeBroken,cliffCollapsed:out.cliffCollapsed,floodRounds:out.floodRounds,ebbRounds:out.ebbRounds}
}
const cells=[];
for(const pace of ['quick','hunt'])for(const n of [2,3,4,6]){
 const s=bucket();
 for(let i=0;i<BASE_RUNS;i++)collect(game(n,pace,false),s);
 cells.push({pace,n,s});
}
const base=aggregate(cells);
const b=bucket(true);
for(let i=0;i<BLESS_RUNS;i++)collect(game(i%2?3:4,i%2?'hunt':'quick',true),b);
const gifts=Object.fromEntries(Object.entries(b.gifts).sort((x,y)=>y[1].wins-x[1].wins).map(([k,v])=>[k,{name:F.gifts[Number(k)]?.[0]||k,seats:v.seats,wins:v.wins,winRate:v.seats?r1(100*v.wins/v.seats)+'%':'n/a'}]));
const summary={base:base,byCell:cells.map(({pace,n,s})=>({pace,n,games:s.games,avgRounds:r1(s.rounds/s.games),finals:s.finals,avgFinaleRounds:r1(s.finaleRounds/Math.max(1,s.finals)),workActions:Object.values(s.works).reduce((a,c)=>a+c,0),bridgeBroken:s.bridgeBroken,cliffCollapsed:s.cliffCollapsed})),blessGames:b.games,blessGifts:gifts};
console.log(JSON.stringify(summary,null,2));
