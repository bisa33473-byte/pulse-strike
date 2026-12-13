// Run with node tests/tutorial.cjs. Load the actual browser lesson definitions without starting the UI.
const assert = require('node:assert/strict');
const F = require('../script.js');
const src = require('node:fs').readFileSync(require.resolve('../script.js'), 'utf8');
function section(from, to) {
  const start = src.indexOf(from), end = src.indexOf(to, start);
  assert(start >= 0 && end > start, from);
  return src.slice(start, end);
}
const definitions = [
  section('const course=', 'function lessonTip('),
  section('const tideSteps=', 'function academy('),
  section('function tideLesson(', 'const shelves='),
  section('const hunterCourse=', 'function intel('),
  section('const drill=', 'function why'),
].join('\n');
const {manual, archive, checks, lessonNotes, chapters, current} = new Function('F', `
  let solo, token, training;
  function home() {} function refresh() {}
  ${definitions}
  return {manual,archive,checks,lessonNotes,current:()=>solo,chapters:[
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
// Advance the same map through the default roaming threshold for each pace.
for (const [pace,shrink,roam] of [['quick',16,20],['hunt',44,52]]) {
  const g=F.create('free','P1','student');
  Object.assign(g.rules,{pace,zone:'roam',fog:false,sky:false});
  F.apply(g,'student',{type:'bot'});
  F.apply(g,'student',{type:'start'});
  g.round=shrink; F.prepare(g);
  const center=g.z.c;
  assert.equal(g.finaleCells.length,19);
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
