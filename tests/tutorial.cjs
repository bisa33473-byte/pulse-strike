// Run with node tests/tutorial.cjs. Load the actual browser lesson definitions without starting the UI.
const assert = require('node:assert/strict');
const F = require('../script.js');
const C13 = require('../content-v82.js').chapter13;
const src = require('node:fs').readFileSync(require.resolve('../script.js'), 'utf8');
function section(from, to) {
  const start = src.indexOf(from), end = src.indexOf(to, start);
  assert(start >= 0 && end > start, from);
  return src.slice(start, end);
}
const definitions = [
  section('const course=', 'function lessonTip('),
  section('const workshops=', 'function academy('),
  section('function tideLesson(', 'const shelves='),
  section('const hunterCourse=', 'function intel('),
  section('const drill=', 'function why'),
].join('\n');
const {manual, archive, checks, lessonNotes, workshops, workshopStart, workshopTurn, chapters, current} = new Function('F', `
  let solo, token, training;
  function home() {} function refresh() {}
  ${definitions}
  return {workshops,workshopStart,workshopTurn,manual,archive,checks,lessonNotes,current:()=>solo,chapters:[
    [lesson,course,teach],[tideLesson,tideSteps,tideTeach],
    [drillStart,drill,drillTeach],[hunterLesson,hunterCourse,hunterTeach]
  ]}`)(F);
const ids = new Set(archive.map(x=>x[0]));
assert.equal(ids.size, archive.length);
for (const [id,name,tag,rule,example,tip,links,group] of archive) {
  assert([id,name,tag,rule,example,tip,links,group].every(Boolean), id);
  for (const key of links.split(' ')) assert(ids.has(key), `${id} -> ${key}`);
}
for (const key of [...Object.keys(F.terrains), ...Object.keys(F.skills)]) assert(ids.has(key),key);
for (const [question,options,answer,why,id] of checks) assert(options[answer] && why && ids.has(id),question);
manual.forEach(([name],i)=>assert.equal(parseInt(name),i+1));
const text=manual.slice(18,23).flat();
let index=0;
for (const [start,steps,teach] of chapters) {
  start();
  const g=current(), p=g.units[0];
  function send(type, data={}) {
    const cmd={type,session:g.session,round:g.round,...data};
    teach(cmd); F.apply(g,'student',cmd);
  }
  for (const [a,k,title,tip] of steps) {
    assert.deepEqual(lessonNotes[index].slice(0,2),[title,tip]);
    assert(text.includes(tip),tip);
    if (p.offer) send('pick',{level:p.branches.length,pick:p.offer[0]});
    if (index===10 || index===22) send('scan',{dir:0});
    const order={a,to:k,n:1};
    if (a==='shoot') {
      if (index===1) order.id=2;
      else Object.assign(order,{to:p.pos,aim:index===9?'0,0':k,n:index===9?2:1});
    }
    if (a==='toss') Object.assign(order,{to:p.pos,noise:k});
    const before=g.round;
    send('order',{order});
    assert(g.round===before+1 || g.state==='end',title);
    if (index===8) assert(p.hidden && g.units[1].hidden);
    if (index===9) assert.equal(g.state,'end');
    if (index===11) assert(g.taken);
    if (index===14 || index===17 || index===20) assert.equal(p.predictAt,before+3);
    if (index===26) assert(p.hidden);
    index++;
  }
}
assert.equal(index,lessonNotes.length);
for (const [id,lab] of Object.entries(workshops).filter(([id])=>id!=='river')) {
  workshopStart(id);
  const g=current(), p=g.units[0];
  for (const step of lab.steps) {
    const [a,to,,tip]=step,kind=id==='raid'?step[6]:undefined,work=(id==='earth'||id==='finale')?step[7]:undefined,target=(id==='earth'||id==='finale')?step[8]:undefined;
    assert(manual.flat().includes(tip));
    const cmd={type:'order',session:g.session,round:g.round};
    assert.throws(()=>workshopTurn({...cmd,order:{a:id==='finale'&&a==='dash'?'reload':'dash',to}}),{message:tip});
    assert(!g.units[1].order);
    const view=F.view(g,'student');
    const order=id==='earth'?(work?{a,to,work,aim:target}:a==='shoot'?{a,to,edge:target,n:2}:{a,to}):id==='finale'?(a==='stone'?{a,to,work,aim:target}:a==='shoot'?{a,to,id:2,n:1}:{a,to}):id==='forge'&&a==='shoot'?{a,to,aim:'2,0',n:2}:a==='support'?{a,to,id:2,kind}:{a,to,rush:id==='motion'&&a==='reload'};
    F.check(view,view.units[0],order);
    workshopTurn({...cmd,order});
    const i=cmd.round-1;
    if(id==='forge'){
      assert.equal(p.hp,p.max);
      if(i<2)assert.equal(g.map['0,0'],'fort');
      if(i===3){assert.equal(g.map['2,0'],'ruins');assert.equal(g.map['1,0'],'smoke');assert(!F.clear(g,'0,0','2,0'))}
      if(i===4){assert.equal(g.map['1,0'],'cinder');assert(F.clear(g,'0,0','2,0'))}
    }else if(id==='raid') {
      assert.equal(g.lit.length,i===0?0:2);
      if(i===1)assert.equal(g.units[1].down,3);
      if(i===2)assert.equal(g.units[1].hp,3);
      if(i===3)assert.equal(p.hp,p.max);
      if(i===4)assert.equal(p.stats.give,1);
    }else if(id==='motion'){
      assert.equal(p.hp,p.max-[3,2,2,2,0,0][i]);
      assert.equal(p.ap,[4,3,5,6,6,4][i]);
      if(!i)assert(p.dodged);
      if(i===5)assert(p.rushed);
    }else if(id==='earth'){
      if(i===0)assert.equal(g.map['1,0'],'ruins');
      if(i===2)assert.equal(F.edgeInfo(g,'2,0|3,0').kind,'broken');
      if(i===3){assert.equal(p.pos,'2,0');assert.equal(p.ap,4)}
      if(i===4){assert.equal(F.edgeInfo(g,'2,0|3,0').kind,'wood');assert.equal(F.edgeInfo(g,'2,0|3,0').hp,2)}
    }else if(id==='finale'){
      if(i===0){assert.equal(g._finaleStep,1);assert.equal(g.round,17);assert.equal(g.history.at(-1).units[0].end,'1,0')}
      if(i===1){assert.equal(g._finaleStep,2);assert.equal(g.round,18);assert.equal(g.map['1,0'],'ruins');assert.equal(p.pos,'1,0')}
      if(i===2){assert.equal(g._finaleStep,3);assert.equal(g.round,30);assert.equal(g.history.at(-1).units[0].end,'4,0')}
      if(i===3){assert.equal(g.state,'end');assert.equal(p.hp,2);assert.equal(g.units[1].hp,5);assert.equal(g.history.at(-1).units[0].offset,true);assert(g.history.at(-1).units[0].damageParts.some(x=>x.offset))}
    }else if(id==='aid') {
      assert.equal(p.shield,[1,2,0,0,1,2,0][i]);
      assert.equal(p.hp,p.max-[2,2,1,1,1,1,0][i]);
      assert.equal(p.cd,[0,0,2,1,0,0,2][i]);
      if(i===3) assert(p.dodged);
    } else {
      assert.equal(p.heat,[2,0,2,0,0][i]);
      assert.equal(p.ammo,[2,2,4,4,4][i]);
      assert.equal(p.hp,p.max);
      assert.equal(p.shield,i>=3?1:0);
    }
    index++;
  }
  assert.equal(F.view(g,'student').state,'end');
  assert.equal(g.history.length,lab.steps.length);
}
// 第 13 章河桥七练：走真实 riverStage / riverTurn，与 content82 的逐节断言互为验证。
workshopStart('river');
for (let i=0;i<C13.stages.length;i++) {
  const st=C13.stages[i],g=current(),p=g.units[0];
  assert.equal(g._riverStage,i);
  assert.equal(g.round,st.round);
  assert(!g.units[1].order);
  assert(manual.flat().includes(st.steps[0][3]));
  const view=F.view(g,'student'),order=JSON.parse(JSON.stringify(st.orders[0]));
  F.check(view,view.units[0],order);
  workshopTurn({type:'order',session:g.session,round:g.round,order});
  if(i+1<C13.stages.length){assert.equal(g._riverStage,i+1);assert.equal(g.units[1].order,null);}
  else {assert.equal(g.state,'end');assert.match(g.result,/河桥七练/);}
  index++;
}
// Advance the same map through the default roaming threshold for each pace.
for (const [pace,shrink,roam] of [['quick',16,20],['hunt',44,52]]) {
  const g=F.create('free','P1','student');
  Object.assign(g.rules,{pace,zone:'roam',fog:false,sky:false});
  F.apply(g,'student',{type:'bot'});
  F.apply(g,'student',{type:'start'});
  g.round=shrink; F.prepare(g);
  const center=g.z.c;
  assert.equal(g.finaleCells.length,37);
  g.round=roam; F.prepare(g);
  assert.equal(g.z.c,center);
  assert.equal(g.next.c,center);
  const [p,t]=g.units;
  p.pos='0,0'; t.pos='3,0';
  for (const k in g.map) g.map[k]='plain';
  assert.equal(F.detect(g,p,t),1);
  g.map[t.pos]='ridge';
  assert.equal(F.detect(g,p,t),2);
  assert.equal(F.detect(g,t,p),2);
}
console.log(`${manual.length} sections, ${archive.length} entries, ${checks.length} questions, ${index} steps OK`);

// Check the same release data used by the homepage and the full log.
const fs=require('node:fs');
const path=require('node:path');
const file=name=>path.join(__dirname,'..',name);
const read=name=>fs.readFileSync(file(name),'utf8');
const {version}=JSON.parse(read('version.json'));
const logs=new Function('devlogRemote',section('const DEVLOG_SEED=', 'let devlogRemote=')+
  section('function devlogEntries(', 'function devlogMissingAi(')+'return devlogCurrentEntries()');
const bundled=logs(null);
assert.equal(bundled[0].version,version);
assert.equal(new Set(bundled.map(e=>e.id)).size,bundled.length);
assert.equal(logs({entries:bundled.slice(2)})[0].version,version);
const edited={...bundled[0],title:'人工修订'};
assert.equal(logs([edited])[0].title,edited.title);
assert(logs([edited]).some(e=>e.version==='6.7.6'));
assert(!logs({entries:{new:{id:edited.id,deleted:true}}}).some(e=>e.id===edited.id));
for(const name of ['README.md','devhub.html','index.html','sw.js','account.js','pwa.js'])assert(read(name).includes(version),name);

// Regenerate the printable guide from the in-game definitions, keeping the standalone appendix.
const guide='Pulse-Strike-V6.7-Guide.txt';
if(process.argv.includes('--write-guide')){
  const old=read(guide), start=old.indexOf('【账号、世界频道'), end=old.indexOf('\n终局地貌与风暴眼裂隙',start);
  assert(start>0 && end>start);
  const notes=new Function(section('const referenceNotes=', 'function entry63(')+'return referenceNotes')();
  const names=Object.fromEntries(archive.map(([id,name])=>[id,name]));
  const letter=i=>String.fromCharCode(65+i);
  const parts=[`圣魔机缘 · 焦土战线  V${version}`,`文字教程 ${manual.length} 节　实操 ${chapters.length+1+Object.keys(workshops).length} 章 ${index} 步　图鉴 ${archive.length} 项　练习 ${checks.length} 题`,
    ...manual.flat(),'战场图鉴',
    ...archive.map(([id,name,tag,rule,example,tip,links,group,,more])=>[
      `【${group}】${name}　${tag}`,rule,'举例：'+example,'限制：'+tip,notes[id],
      ...(more||[]).map(([title,desc])=>title+'：'+desc),'关联：'+links.split(' ').map(k=>names[k]).join('、')
    ].filter(Boolean).join('\n')),'练习题',
    ...checks.map(([q,options],i)=>`${i+1}. ${q}\n`+options.map((x,j)=>letter(j)+'　'+x).join('　 ')),
    '答案与解析',...checks.map(([,,answer,why,id],i)=>`${i+1}. ${letter(answer)}　${why}　详见「${names[id]}」`),
    old.slice(start,end).trim(),'终局地貌与风暴眼裂隙请参阅第 24 节，开发日志请参阅第 25 节。'];
  fs.writeFileSync(file(guide),parts.join('\n\n').replace(/\r?\n/g,'\r\n')+'\r\n');
}
assert(read(guide).startsWith('圣魔机缘 · 焦土战线  V'+version+'\r\n')||read(guide).startsWith('圣魔机缘 · 焦土战线  V'+version+'\n'));
console.log(`V${version} release notes and guide OK`);
