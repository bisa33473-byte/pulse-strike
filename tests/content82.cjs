'use strict';
// V8.2.0「山河为界」内容测试：图鉴、练习题、文字教程与第 13 章「河桥七练」。
// Run with: node tests/content82.cjs
// 除了静态校验，本文件还用一个「参考适配器」把 chapter13 的 7 节真正喂给当前 script.js 的
// F.create / F.prepare / F.check / F.apply，逐条核对 expectBefore / expect 与 AP、耐久、水位、伤害。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../content-v82.js');
const F = require('../script.js');

const ROOT = path.join(__dirname, '..');
const SCRIPT = fs.readFileSync(path.join(ROOT, 'script.js'), 'utf8');
const CONTENT_SRC = fs.readFileSync(path.join(ROOT, 'content-v82.js'), 'utf8');

let passed = 0;
let checksRun = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed++; checksRun++; }
function eq(actual, expected, msg) { assert.deepEqual(actual, expected, msg); passed++; checksRun++; }
function nonempty(x) { return typeof x === 'string' && x.trim().length > 0; }
function hasEq(a) { return Object.prototype.hasOwnProperty.call(a, 'eq'); }

// ── 从 script.js 里取出「合并前/合并后」的旧 archive、checks、manual（与 tests/tutorial.cjs 同法）──
function section(from, to) {
  const s = SCRIPT.indexOf(from), e = SCRIPT.indexOf(to, s);
  assert(s >= 0 && e > s, '找不到 script.js 的段落标记：' + from);
  return SCRIPT.slice(s, e);
}
let legacy = null;
try {
  const definitions = [
    section('const course=', 'function lessonTip('),
    section('const workshops=', 'function academy('),
    section('function tideLesson(', 'const shelves='),
    section('const hunterCourse=', 'function intel('),
    section('const drill=', 'function why')
  ].join('\n');
  legacy = new Function('F', `
    let solo, token, training;
    function home() {} function refresh() {}
    ${definitions}
    return {archive, checks, manual, workshops};
  `)(F);
} catch (e) {
  console.log('! 未能从 script.js 抽取旧 archive（将改用基线 ID 列表校验）:', e.message);
}

// 基线 V8.1.0 的 114 个图鉴 ID；用于校验「新 ID 不撞旧 ID」「旧链接在新旧合并后仍可解析」。
const BASELINE_IDS = [
  'reload','guard','shoot','duck','spike','stone','heal','dash','scan','pause','sneak','toss','predict',
  'spread','watch','trap','march','plain','wood','rock','peak','center','fire','mirror','void','sun','well',
  'inn','star','echo','altar','tower','abyss','core','holy','mana','eye','fate','day','mist','night','rain',
  'storm','vision','sound','tracks','zone','field1','field2','field3','coop','gift0','gift1','gift2','gift3',
  'gift4','gift5','gift6','gift7','gift8','spot','meet','chasm','ridge','finale','rift','devlog','devlog-ai',
  'devlog-edit','devlog-tutorial','friends','online','invite','watchOut','spectate','frontier-return','ap','lock',
  'cooldown','heat','log','replay','chat','resume','save','aid-drill','terrain-drill','join-friend','room-chat',
  'wait-room','support','raidBoss','raidMob','raidEvent','raidPing','raidLevel','scoreboard','slide','aid','rush',
  'fort','ruins','smoke','cinder','stonework','river','swell','bridge','broken','cliff','exhaust','offset',
  'healStrain','riverLayout'
];
const BASELINE = new Set(BASELINE_IDS);

// ── 0. 模块形状 ──
ok(C && typeof C === 'object', 'content-v82.js 应导出对象');
eq(C.version, '8.2.0', '内容模块版本');
for (const key of ['archive', 'checks', 'chapter13', 'manualAdditions', 'tips', 'maps']) ok(C[key] != null, '缺少导出 ' + key);
for (const fn of ['mergeArchive', 'evaluateExpect']) ok(typeof C[fn] === 'function', '缺少辅助函数 ' + fn);
ok(Array.isArray(C.archive), 'archive 应为数组');
ok(Array.isArray(C.checks), 'checks 应为数组');
ok(Array.isArray(C.manualAdditions), 'manualAdditions 应为数组');
ok(typeof C.chapter13 === 'object' && C.chapter13, 'chapter13 应为对象');
ok(typeof C.tips === 'object' && C.tips, 'tips 应为对象');
ok(typeof C.maps === 'object' && C.maps, 'maps 应为对象');
ok(Array.isArray(C.overrideIds) && C.overrideIds.length > 0, 'overrideIds 应非空');
ok(!/Math\.random|new Date|Date\.now/.test(CONTENT_SRC), '内容模块不应含随机/时间源');
// UMD 浏览器路径：不依赖 module/exports，挂到 globalThis.PSContentV82。
{
  const vm = require('node:vm');
  const box = { globalThis: {} };
  vm.runInNewContext(CONTENT_SRC, box, { filename: 'content-v82.js' });
  const G = box.globalThis.PSContentV82;
  ok(G && Array.isArray(G.archive) && G.archive.length === C.archive.length, '浏览器全局 PSContentV82 应可用');
  ok(G && G.chapter13 && G.chapter13.stages.length === 7, '浏览器全局 chapter13 应可用');
}

// ── 1. 图鉴：8 字段、ID、链接、必需主题 ──
const REQUIRED = [
  '河流', '主河道', '浅滩', '涨水', '木桥', '石桥', '断桥', '跨河攻击',
  '桥梁破坏', '桥梁抢修', '河岸潜行与水声', '断流双岸', '三河洲', '孤城', '千岛水乡', '终局中的河流规则'
];
const REQUIRED_GROUPS = { '河流': '河流与桥梁', '主河道': '河流与桥梁', '浅滩': '河流与桥梁', '涨水': '河流与桥梁',
  '木桥': '河流与桥梁', '石桥': '河流与桥梁', '断桥': '河流与桥梁', '跨河攻击': '河流与桥梁',
  '桥梁破坏': '河流与桥梁', '桥梁抢修': '河流与桥梁', '河岸潜行与水声': '河流与桥梁', '终局中的河流规则': '河流与桥梁',
  '断流双岸': '山河地图', '三河洲': '山河地图', '孤城': '山河地图', '千岛水乡': '山河地图' };

const ids = C.archive.map(x => x[0]);
eq(new Set(ids).size, ids.length, '新图鉴 ID 不可重复');
for (const id of ids) ok(nonempty(id) && typeof id === 'string', '图鉴 ID 应非空');
for (const row of C.archive) {
  ok(Array.isArray(row), '图鉴条目应为数组');
  ok(row.length >= 8, '图鉴条目至少 8 字段: ' + row[0]);
  for (let i = 0; i < 8; i++) ok(nonempty(row[i]), `图鉴 ${row[0]} 第 ${i + 1} 字段为空`);
  if (row.length > 8) ok(row[8] === '' || typeof row[8] === 'string', '第 9 字段沿用旧空串: ' + row[0]);
  if (row.length > 9) {
    ok(Array.isArray(row[9]), '可选升级 more 应为数组: ' + row[0]);
    for (const pair of row[9]) ok(Array.isArray(pair) && nonempty(pair[0]) && nonempty(pair[1]), 'more 条目无效: ' + row[0]);
  }
  const linkKeys = row[6].split(/\s+/).filter(Boolean);
  ok(linkKeys.length > 0, `图鉴 ${row[0]} 缺少关联条目`);
  ok(!linkKeys.includes(row[0]), `图鉴 ${row[0]} 不应关联自己`);
  eq(new Set(linkKeys).size, linkKeys.length, `图鉴 ${row[0]} 关联条目重复`);
  ok(nonempty(row[7]), `图鉴 ${row[0]} 缺少分类`);
}

// 新增的 16 个主题必须都是独立条目。
const byName = new Map(C.archive.map(x => [x[1], x]));
for (const name of REQUIRED) {
  const row = byName.get(name);
  ok(row, '缺少必需图鉴主题：' + name);
  if (REQUIRED_GROUPS[name]) eq(row[7], REQUIRED_GROUPS[name], `主题「${name}」的分类`);
}
// 必需主题的写法要够具体（六段解释颗粒度：是什么/触发/AP 与效果/例子/例外/关联）。
const MUST = {
  '河流': [/边界/, /不占/, /沿河岸/, /主河/],
  '主河道': [/不能|不可/, /射击/, /地刺/],
  '浅滩': [/2 AP|2AP|\+2/, /3 AP|4 AP|暴雨|灵能风暴/, /水声/, /地刺/],
  '涨水': [/暴雨/, /灵能风暴/, /浅滩/, /桥/],
  '木桥': [/2/, /耐久/, /预判|瞄准/],
  '石桥': [/4/, /2 AP|抢修/, /少于木桥|比木桥少/],
  '断桥': [/抢修/, /端点/, /不可通行|不能通过|不能通过/],
  '跨河攻击': [/射击/, /预判/, /地刺/, /浅滩/],
  '桥梁破坏': [/每发.*1|1 点|1点/, /冷却|共用/, /不.*伤|不伤/],
  '桥梁抢修': [/1 AP/, /2 AP/, /端点/],
  '河岸潜行与水声': [/水声/, /潜行/, /精确/, /方向/],
  '断流双岸': [/2 座木桥|两座木桥/, /常开浅滩/, /主河/],
  '三河洲': [/三条支流|3 条支流/, /常开浅滩/, /石桥/],
  '孤城': [/环形河|环河/, /3–4|3-4/, /常开浅滩/, /内城/],
  '千岛水乡': [/4 条|四条/, /4 个|四个/, /浅滩/],
  '终局中的河流规则': [/14/, /最坏/, /端点|g\.lost/, /桥/]
};
for (const [name, list] of Object.entries(MUST)) {
  const row = byName.get(name);
  const all = row.slice(3, 6).join(' ');
  for (const re of list) ok(re.test(all), `图鉴「${name}」缺少要点 ${re}`);
  ok(row[3].length >= 70, `图鉴「${name}」rule 过短`);
  ok(row[4].length >= 40, `图鉴「${name}」example 过短`);
  ok(row[5].length >= 40, `图鉴「${name}」tip 过短`);
}
// 新 ID 不能与 V8.1 基线撞车；overrideIds 必须正好覆盖会撞旧 ID 的那批替换条目。
for (const row of C.archive) {
  if (!C.overrideIds.includes(row[0])) ok(!BASELINE.has(row[0]), '新增图鉴 ID 不应与旧 ID 重名: ' + row[0]);
}
const collisions = C.archive.filter(r => BASELINE.has(r[0])).map(r => r[0]).sort();
eq(collisions, C.overrideIds.slice().sort(), 'overrideIds 应正好等于与旧 ID 冲突的条目');
eq(C.overrideIds.length, 10, '本版原地替换 10 条旧图鉴');

// 链接：全部落在「旧 archive + 新 archive」之内。
const allLinkIds = new Set([...BASELINE_IDS, ...ids]);
for (const row of C.archive) for (const key of row[6].split(/\s+/).filter(Boolean)) ok(allLinkIds.has(key), `图鉴 ${row[0]} 的关联条目不存在: ${key}`);

// 合并旧 archive 后：旧链接仍解析、无重复 ID、旧河流矛盾文案被清掉。
if (legacy) {
  const merged = C.mergeArchive(legacy.archive);
  eq(new Set(merged.map(x => x[0])).size, merged.length, '旧+新合并后图鉴 ID 必须唯一（不能用 append 造成重 ID）');
  const mergedIds = new Set(merged.map(x => x[0]));
  for (const row of merged) {
    ok(row.length >= 8, '合并后条目缺少字段: ' + row[0]);
    for (const key of String(row[6]).split(/\s+/).filter(Boolean)) ok(mergedIds.has(key), `合并后 ${row[0]} 的链接失效: ${key}`);
  }
  for (const key of Object.keys(F.terrains)) ok(mergedIds.has(key), 'F.terrains 的键缺图鉴: ' + key);
  for (const key of Object.keys(F.skills)) ok(mergedIds.has(key), 'F.skills 的键缺图鉴: ' + key);
  for (const c of legacy.checks) ok(mergedIds.has(c[4]), '旧题目的关联图鉴缺失: ' + c[4]);
  const mergedText = merged.map(r => [r[1], r[3], r[4], r[5]].join(' ')).join(' ');
  for (const bad of [/浅河格/, /桥上玩家/, /强制移回/, /河中移动/, /进入浅河花/, /浅河会涨水/, /相邻一格的玩家[^。]*抢修/]) {
    ok(!bad.test(mergedText), '合并后的图鉴仍残留旧河格描述：' + bad);
  }
  // 幂等性：对已合并数组再 merge 一次，结果不变。
  eq(C.mergeArchive(merged).length, merged.length, 'mergeArchive 应对已合并数组幂等');
  eq(C.mergeArchive(merged).map(x => x[0]), merged.map(x => x[0]), 'mergeArchive 重复合并应保持顺序与数量');
  // 合并后的 manual 编号（若 lead 已接入我们的 47/48，也一起校验）。
  const ourNames = new Set(C.manualAdditions.map(m => m[0]));
  const hasOurs = legacy.manual.some(m => ourNames.has(m[0]));
  if (hasOurs) {
    legacy.manual.forEach((m, i) => eq(parseInt(m[0], 10), i + 1, '合并后 manual 编号应连续: ' + m[0]));
    for (const m of C.manualAdditions) ok(legacy.manual.some(x => x[0] === m[0]), 'manual 缺少新增节: ' + m[0]);
  } else {
    eq(legacy.manual.length, 46, '接入前纯文字教程应为 46 节');
  }
}

// 不出现占位/草稿字样。
const placeholder = /\bTODO\b|\bFIXME\b|待补|待写|占位符|placeholder|lorem ipsum/i;
const prose = [
  ...C.archive.map(r => r.slice(1, 6).join(' ')),
  ...C.checks.flat(),
  ...C.manualAdditions.flat(),
  ...Object.values(C.tips.hints), ...Object.values(C.tips.labels), ...Object.values(C.tips.log),
  ...Object.values(C.maps).map(m => [m.name, m.tag, m.summary, m.tip, ...(m.features || [])].join(' ')),
  ...C.chapter13.stages.flatMap(s => [s.title, s.goal, ...s.steps.flat(), ...s.expect.map(a => JSON.stringify(a))])
].join('\n');
ok(!placeholder.test(prose), '内容中不应有 TODA/FIXME/待补 等占位字样');

// ── 2. 练习题 ──
ok(C.checks.length >= 24, '练习题数量应足够覆盖新旧规则: ' + C.checks.length);
const qSeen = new Set();
for (const [q, options, answer, why, id] of C.checks) {
  ok(nonempty(q), '题目不能为空');
  ok(!qSeen.has(q), '题目重复: ' + q);
  qSeen.add(q);
  ok(Array.isArray(options) && options.length >= 2 && options.length <= 4, '选项数量异常: ' + q);
  for (const o of options) ok(nonempty(o), '选项为空: ' + q);
  ok(Number.isInteger(answer) && answer >= 0 && answer < options.length, '正确答案下标越界: ' + q);
  ok(nonempty(why), '缺解析: ' + q);
  ok(nonempty(id) && allLinkIds.has(id), '练习题关联图鉴不存在: ' + q + ' -> ' + id);
}
const coveredByQuiz = new Set(C.checks.map(c => c[4]));
for (const name of REQUIRED) {
  const row = byName.get(name);
  ok(coveredByQuiz.has(row[0]), '必需主题应有对应练习题：' + name + ' (' + row[0] + ')');
}
ok(coveredByQuiz.has('stonework'), '石工/抢修模式应有练习题');
ok(coveredByQuiz.has('riverLayout'), '地图总览应有练习题');

// 正确答案应符合契约口径（抽核心几题做二次确认，防止答案下标写错）。
const answerOf = q => { const c = C.checks.find(x => x[0].includes(q)); assert(c, '找不到题目: ' + q); return { options: c[1], answer: c[2] }; };
eq(answerOf('从满耐久的木桥').options[answerOf('从满耐久的木桥').answer], '2 发', '木桥 2 发题目答案');
eq(answerOf('站在它的端点用石头抢修').options[answerOf('站在它的端点用石头抢修').answer], '2 AP', '石桥抢修题目答案');
eq(answerOf('最早第几轮可以再次预判').options[answerOf('最早第几轮可以再次预判').answer], '第 8 轮', '预判冷却题目答案');
eq(answerOf('下轮它是什么状态').options[answerOf('下轮它是什么状态').answer], '受损，1 耐久，可通行', '同轮抢修+受击题目答案');

// ── 3. 文字教程新增节 ──
eq(C.manualAdditions.length, 2, '文字教程应新增 2 节（47 规则总览 + 48 实操 13）');
C.manualAdditions.forEach((m, i) => {
  ok(Array.isArray(m) && m.length >= 3, '教程节应为 [标题, ...段落]');
  ok(m.every(nonempty), '教程节存在空段落');
  ok(m[0].startsWith(String(47 + i) + '　'), '教程节编号应为 47/48: ' + m[0]);
});
ok(C.manualAdditions[0][0].includes('山河为界'), '47 节标题');
ok(C.manualAdditions[1][0].includes('实操 13'), '48 节应为实操 13');
const m47 = C.manualAdditions[0].join('\n');
for (const re of [/边界/, /浅滩/, /水声/, /断桥/, /抢修/, /涨水/, /终局/, /14 格/, /第 13 章/]) ok(re.test(m47), '47 节缺少要点 ' + re);
const m48 = C.manualAdditions[1].join('\n');
for (const stage of C.chapter13.stages) {
  for (const step of stage.steps) {
    for (const part of [step[2], step[3], step[4], step[5]]) ok(m48.includes(part), '48 节缺少第 ' + stage.section + ' 节步骤文字: ' + part.slice(0, 18));
  }
}

// ── 3b. 旧 manual 24/43 的替换稿（可选应用；保留原编号）与 referenceNotes 修正 ──
ok(Array.isArray(C.manualFixes) && C.manualFixes.length === 2, 'manualFixes 应提供 24/43 两节替换稿');
for (const f of C.manualFixes) {
  ok(nonempty(f.prefix) && /^(24|43)　$/.test(f.prefix), 'manualFixes.prefix 应匹配旧节名');
  ok(Array.isArray(f.section) && f.section.length >= 4 && f.section.every(nonempty), 'manualFixes.section 段落');
  ok(f.section[0].startsWith(f.prefix), '替换稿应保留原编号前缀: ' + f.section[0]);
  eq(parseInt(f.section[0], 10), parseInt(f.prefix, 10), '替换稿编号不变');
}
eq(C.manualFixes.map(f => f.prefix), ['24　', '43　'], '只替换旧 24 与 43 两节');
ok(C.manualFixes[1].section[0].includes('边界'), '43 节替换稿应改题');
const fix24 = C.manualFixes[0].section.join('\n'), fix43 = C.manualFixes[1].section.join('\n');
for (const re of [/边界/, /最坏/, /14 格/, /涨水/]) ok(re.test(fix24), '24 节替换稿缺少要点 ' + re);
for (const re of [/河流与桥梁/, /桥梁目标/, /抢修/, /14 格/, /第 47 节/, /水声/]) ok(re.test(fix43), '43 节替换稿缺少要点 ' + re);
for (const bad of [/浅河/, /河格/, /桥上玩家/, /强制移回/, /河中移动/, /四种河川布局/]) ok(!bad.test(fix24 + fix43), '替换稿仍残留旧河格措辞: ' + bad);
ok(C.referenceNotesFixes && nonempty(C.referenceNotesFixes.riverLayout), 'referenceNotesFixes.riverLayout 缺失');
ok(C.referenceNotesFixes.riverLayout.includes('五种') && C.referenceNotesFixes.riverLayout.includes('无河'), 'referenceNotes.riverLayout 应改为五种模板并保留无河');
ok(!/四种河川布局|双桥只/.test(C.referenceNotesFixes.riverLayout), 'referenceNotes.riverLayout 不应残留旧「四种布局」');

// ── 4. 局内提示 / 标签 / 战报文案 ──
for (const group of ['labels', 'hints', 'log']) {
  ok(C.tips[group] && typeof C.tips[group] === 'object', 'tips.' + group + ' 应为对象');
  const vals = Object.values(C.tips[group]);
  ok(vals.length >= 5, 'tips.' + group + ' 数量过少');
  for (const v of vals) ok(nonempty(v), 'tips.' + group + ' 含空文案');
}
for (const key of ['bridgeHit', 'bridgeDestroyed', 'bridgeRepair', 'shoalCross', 'waterSound', 'waterForecast']) ok(nonempty(C.tips.log[key]), '战报文案缺少 ' + key);
for (const key of ['river', 'shoal', 'woodBridge', 'stoneBridge', 'brokenBridge', 'bridgeTarget', 'waterSound', 'waterHigh']) ok(nonempty(C.tips.labels[key]), 'UI 标签缺少 ' + key);
for (const key of ['riverEdge', 'shoalCost', 'floodForecast', 'bridgeAttack', 'bridgeRepair', 'bridgeBroken', 'slideShoal', 'finaleWorst']) ok(nonempty(C.tips.hints[key]), '局内提示缺少 ' + key);

// ── 5. 地理模板 ──
eq(Object.keys(C.maps).sort(), ['citadel', 'marsh', 'plain', 'split', 'triple'], 'maps 应正好 5 个模板');
const MAP_NAMES = { plain: '旷野无河', split: '断流双岸', triple: '三河洲', citadel: '孤城', marsh: '千岛水乡' };
for (const [id, name] of Object.entries(MAP_NAMES)) {
  const m = C.maps[id];
  eq(m.name, name, '地图名: ' + id);
  eq(m.hasRiver, id !== 'plain', 'hasRiver: ' + id);
  for (const f of ['id', 'name', 'tag', 'summary', 'tip']) ok(nonempty(m[f]), '地图 ' + id + ' 缺 ' + f);
  ok(Array.isArray(m.features) && m.features.length >= 2 && m.features.every(nonempty), '地图 ' + id + ' features');
}
ok(C.maps.plain.summary.includes('没有') && C.maps.plain.features.some(x => x.includes('无河')), '旷野无河说明应明确“没有河”');
ok(C.maps.split.features.join('').includes('2 座木桥') || C.maps.split.summary.includes('2 座木桥'), '断流双岸说明 2 座木桥');
ok(C.maps.citadel.summary.includes('环形河') && C.maps.citadel.summary.includes('3–4'), '孤城说明环形河与 3–4 桥');
ok(C.maps.marsh.summary.includes('4 条支流') && C.maps.marsh.summary.includes('4 个区域'), '千岛水乡说明四区四支流');

// ── 6. 第 13 章：7 节结构与固定数据 ──
const C13 = C.chapter13;
eq(C13.number, 13, 'chapter13.number');
ok(nonempty(C13.title) && C13.title.includes('河桥'), 'chapter13.title');
ok(nonempty(C13.summary) && nonempty(C13.intro), 'chapter13 summary/intro');
eq(C13.stages.length, 7, '第 13 章必须正好 7 节');
eq(C13.fixed.rounds, [1, 2, 3, 4, 5, 6, 7], '7 节固定轮次');
ok(Number.isInteger(C13.fixed.seed), '固定种子应为整数');
eq(C13.fixed.radius, 4, '演练河段半径');
eq(C13.fixed.chain.length, 8, '固定河链边界数');
eq(C13.rules.pace, 'quick', '训练使用快速局规则');
for (const k of ['scan', 'fog']) eq(C13.rules[k], false, '训练关闭 ' + k);
eq(C13.rules.geo, 'none', '训练关闭随机河网（geo:none），固定边界由 chapter13 提供');
const allCells = new Set();
for (let q = -4; q <= 4; q++) for (let r = -4; r <= 4; r++) if (F.dist(q + ',' + r, '0,0') <= 4) allCells.add(q + ',' + r);
const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
function adjacent(a, b) {
  const [x, y] = a.split(',').map(Number), [u, v] = b.split(',').map(Number);
  return DIRS.some(d => x + d[0] === u && y + d[1] === v);
}
function canonEdge(a, b) { return a < b ? a + '|' + b : b + '|' + a; }
function validEdgeId(id) {
  if (typeof id !== 'string') return false;
  const p = id.split('|');
  if (p.length !== 2) return false;
  return allCells.has(p[0]) && allCells.has(p[1]) && canonEdge(p[0], p[1]) === id && adjacent(p[0], p[1]);
}
const EXPECT_TYPES = new Set(['unit', 'edge', 'bridgeHp', 'entry', 'melee', 'water', 'round', 'crossed', 'routeCost', 'repairCost', 'history']);
const UNIT_FIELDS = new Set(['pos', 'ap', 'ammo', 'hp', 'shield', 'predictAt', 'crossedShoal']);
const EDGE_FIELDS = new Set(['kind', 'hp', 'maxHp', 'passable', 'broken', 'damaged', 'cost', 'reason', 'flood']);
const WATER_FIELDS = new Set(['level', 'next', 'weather', 'nextWeather']);
const SEQUENCE = [/沿岸|沿河岸/, /过木桥|过桥|通过桥梁/, /涉水/, /炸桥|打桥|破坏.*桥/, /抢修/, /涨水/, /桥头/, /预判/];
const stageIds = new Set();
const stageTitles = new Set();

function assertAssertion(a, stage, where) {
  ok(a && typeof a === 'object' && EXPECT_TYPES.has(a.type), `${stage.id}.${where} 断言类型未知: ${JSON.stringify(a)}`);
  if (a.type === 'unit') {
    ok(['player', 'coach'].includes(a.unit), 'unit 断言单位: ' + stage.id);
    ok(UNIT_FIELDS.has(a.field), 'unit 断言字段: ' + a.field);
    ok(hasEq(a), 'unit 断言缺 eq: ' + stage.id);
  } else if (a.type === 'edge') {
    ok(validEdgeId(a.id), `${stage.id}.${where} 断言 edge id 非法: ${a.id}`);
    ok(EDGE_FIELDS.has(a.field), 'edge 断言字段: ' + a.field);
    ok(hasEq(a), 'edge 断言缺 eq: ' + stage.id);
    if (a.field === 'kind' && !['normal', 'river', 'shoal', 'wood', 'stone', 'broken'].includes(a.eq)) ok(false, 'edge kind 值非法: ' + a.eq);
  } else if (a.type === 'bridgeHp') {
    ok(validEdgeId(a.id), 'bridgeHp 断言 edge id 非法: ' + a.id);
    ok(stage.setup.edges[a.id] && ['wood', 'stone'].includes(stage.setup.edges[a.id].type), 'bridgeHp 断言目标不是桥: ' + a.id);
    ok(hasEq(a), 'bridgeHp 断言缺 eq');
  } else if (a.type === 'entry') {
    ok(allCells.has(a.from) && allCells.has(a.to) && adjacent(a.from, a.to), `${stage.id}.${where} entry 端点非法`);
    ok(hasEq(a), 'entry 断言缺 eq');
  } else if (a.type === 'melee') {
    ok(allCells.has(a.a) && allCells.has(a.b), `${stage.id}.${where} melee 端点非法`);
    ok(hasEq(a), 'melee 断言缺 eq');
  } else if (a.type === 'water') {
    ok(WATER_FIELDS.has(a.field), 'water 断言字段: ' + a.field);
    ok(hasEq(a), 'water 断言缺 eq');
  } else if (a.type === 'round') {
    ok(Number.isInteger(a.eq) && a.eq > 0, 'round 断言 eq 应为正轮次');
  } else if (a.type === 'crossed') {
    ok(['player', 'coach'].includes(a.unit) && validEdgeId(a.id), 'crossed 断言参数: ' + stage.id);
  } else if (a.type === 'routeCost') {
    ok(Array.isArray(a.path) && a.path.length >= 2 && hasEq(a), 'routeCost 断言参数');
    a.path.forEach((k, i) => {
      ok(allCells.has(k), `${stage.id}.${where} routeCost 格非法: ${k}`);
      if (i) ok(adjacent(a.path[i - 1], k), `${stage.id}.${where} routeCost 不连续: ${a.path[i - 1]} -> ${k}`);
    });
  } else if (a.type === 'repairCost') {
    ok(validEdgeId(a.id) && stage.setup.edges[a.id] && ['wood', 'stone'].includes(stage.setup.edges[a.id].type), 'repairCost 目标应为桥: ' + a.id);
    ok(hasEq(a), 'repairCost 断言缺 eq');
  } else if (a.type === 'history') {
    ok(['edgeHp', 'edge', 'edgeHit'].includes(a.field), 'history 断言字段: ' + a.field);
    if (a.field === 'edgeHp') ok(validEdgeId(a.id), 'history edgeHp 需合法边 id');
    else ok(['player', 'coach'].includes(a.unit), 'history ' + a.field + ' 需 unit');
    ok(hasEq(a), 'history 断言缺 eq');
  }
}

C13.stages.forEach((stage, i) => {
  eq(stage.section, i + 1, 'section 连续: ' + stage.id);
  eq(stage.round, C13.fixed.rounds[i], 'round 与固定轮次一致: ' + stage.id);
  ok(nonempty(stage.id) && !stageIds.has(stage.id), 'stage.id 唯一: ' + stage.id);
  stageIds.add(stage.id);
  ok(nonempty(stage.title) && !stageTitles.has(stage.title), 'stage.title 唯一: ' + stage.title);
  stageTitles.add(stage.title);
  ok(SEQUENCE[i].test(stage.title + ' ' + stage.goal), '第 ' + (i + 1) + ' 节主题不对: ' + stage.title);
  ok(nonempty(stage.goal), 'stage.goal 为空: ' + stage.id);

  // steps：正好 1 个 6 元组，和 workshops 的 [a,to,title,tip,why,limit] 同形。
  eq(stage.steps.length, 1, `${stage.id} 应正好一节一轮`);
  eq(stage.orders.length, 1, `${stage.id} orders 长度`);
  eq(stage.coach.length, 1, `${stage.id} coach 长度`);
  const st = stage.steps[0];
  ok(Array.isArray(st) && st.length === 6 && st.every(nonempty), `stage ${stage.id} steps 元组应 6 项非空`);
  eq(st.flatMap(x => [x]).filter(x => typeof x !== 'string').length, 0, 'steps 应为纯文本元组');

  // setup：固定地图/边界/单位/水情。
  const su = stage.setup;
  ok(su && typeof su === 'object', 'setup 缺失: ' + stage.id);
  eq(su.revealAll, true, `${stage.id} 应公开演练河段（revealAll）`);
  ok(su.map && typeof su.map === 'object', `${stage.id} setup.map`);
  for (const k of Object.keys(su.map)) ok(allCells.has(k), `${stage.id} setup.map 非法格: ${k}`);
  eq(Object.keys(su.edges).sort(), C13.fixed.chain.slice().sort(), `${stage.id} 必须铺满固定河链`);
  for (const [id, rec] of Object.entries(su.edges)) {
    ok(validEdgeId(id), `${stage.id} 非法边界 id: ${id}`);
    ok(rec && ['river', 'shoal', 'wood', 'stone'].includes(rec.type), `${stage.id} 边界 type 非法: ${id}`);
    if (rec.type === 'shoal') ok(typeof rec.flood === 'boolean', `${stage.id} 浅滩需 flood 布尔: ${id}`);
    if (rec.type === 'wood' || rec.type === 'stone') ok(!rec.flood, `${stage.id} 桥不应有 flood: ${id}`);
  }
  for (const [id, hp] of Object.entries(su.bridgeHp || {})) {
    ok(su.edges[id] && ['wood', 'stone'].includes(su.edges[id].type), `${stage.id} bridgeHp 指向非桥: ${id}`);
    const max = su.edges[id].type === 'wood' ? 2 : 4;
    ok(Number.isInteger(hp) && hp >= 0 && hp <= max, `${stage.id} bridgeHp 越界: ${id}=${hp}`);
  }
  for (const name of ['player', 'coach']) {
    const u = su.units[name];
    ok(u && allCells.has(u.pos), `${stage.id} 缺少 ${name} 出生位`);
    for (const f of ['hp', 'ap', 'ammo', 'shield']) ok(Number.isFinite(u[f]), `${stage.id}.${name}.${f} 应为数字`);
    eq(u.seen, 'all', `${stage.id}.${name}.seen 应为 'all'`);
  }
  // 水情数据必须与 seasons 自洽（不依赖引擎也可验算）。
  const wAt = round => {
    const s = (su.seasons || []).find(x => round >= x.r && round < x.r + x.len);
    if (s) return s.name || '';
    return round === stage.round ? (su.weather || '') : '';
  };
  const levelAt = t => ['rain', 'storm'].includes(wAt(t)) ? 'high' : 'normal';
  eq(su.water.level, levelAt(stage.round), `${stage.id} setup.water.level 与 seasons 不符`);
  eq(su.water.next, levelAt(stage.round + 1), `${stage.id} setup.water.next 与 seasons 不符`);
  eq(su.water.weather, wAt(stage.round), `${stage.id} setup.water.weather 与 seasons 不符`);
  eq(su.water.nextWeather, wAt(stage.round + 1), `${stage.id} setup.water.nextWeather 与 seasons 不符`);
  ok(Array.isArray(su.seasons), `${stage.id} seasons 应为数组`);
  for (const s of su.seasons) ok(nonempty(s.name) && Number.isInteger(s.r) && Number.isInteger(s.len) && s.len > 0, `${stage.id} seasons 条目无效`);

  // orders / coach：字段、合法格/边。
  const o = stage.orders[0], co = stage.coach[0];
  ok(o && ['guard', 'dash', 'shoot', 'stone'].includes(o.a), `${stage.id} order.a 非法`);
  ok(allCells.has(o.to), `${stage.id} order.to 非法: ${o.to}`);
  ok(co && ['reload', 'guard', 'dash'].includes(co.a), `${stage.id} coach.a 非法`);
  ok(allCells.has(co.to), `${stage.id} coach.to 非法: ${co.to}`);
  if (o.edge != null) {
    ok(o.a === 'shoot' && validEdgeId(o.edge) && su.edges[o.edge] && ['wood', 'stone'].includes(su.edges[o.edge].type), `${stage.id} order.edge 非法`);
    ok(Number.isInteger(o.n) && o.n >= 1 && o.n <= 5, `${stage.id} order.n（弹量）非法`);
    ok(o.aim == null && !o.work && !o.rush && !o.volley && !o.sentry, `${stage.id} 桥梁目标不应同时带 aim/work/volley/sentry/rush`);
  }
  if (o.work != null) {
    ok(o.a === 'stone' && o.work === 'repair' && o.to === su.units.player.pos, `${stage.id} 抢修订单应原地用石头`);
    ok(validEdgeId(o.aim) && su.edges[o.aim] && ['wood', 'stone'].includes(su.edges[o.aim].type), `${stage.id} 抢修 aim 应为桥 id`);
    ok((su.edges[o.aim].type === 'wood' ? 1 : 2), `${stage.id} 抢修桥类型`);
  }
  if (o.aim != null && o.work == null) {
    ok(o.a === 'shoot' && allCells.has(o.aim), `${stage.id} 预判格非法`);
    ok(Number.isInteger(o.n) && o.n >= 1 && o.n <= 5, `${stage.id} 预判弹量非法`);
  }
  // 断言。
  ok(Array.isArray(stage.expectBefore) && stage.expectBefore.length > 0, `${stage.id} 缺 expectBefore`);
  ok(Array.isArray(stage.expect) && stage.expect.length > 0, `${stage.id} 缺 expect`);
  stage.expectBefore.forEach(a => assertAssertion(a, stage, 'expectBefore'));
  stage.expect.forEach(a => assertAssertion(a, stage, 'expect'));
});

// 七节分别要练到的关键点（结构性要求，不依赖引擎）。
const S = Object.fromEntries(C13.stages.map(s => [s.id, s]));
eq(S.bank.orders[0], { a: 'guard', to: '0,1' }, '第 1 节：沿河岸走一步');
eq(S.bank.setup.edges['0,0|1,0'].type, 'river', '第 1 节：0,0 与 1,0 隔主河');
eq(S.bridge.orders[0], { a: 'guard', to: '1,0' }, '第 2 节：过桥到对岸');
eq(S.bridge.setup.edges['0,0|1,0'].type, 'wood', '第 2 节：木桥');
eq(S.shoal.orders[0], { a: 'dash', to: '2,0' }, '第 3 节：涉水到 2,0');
eq(S.shoal.setup.edges['0,0|1,0'], { type: 'shoal', flood: false }, '第 3 节：常开浅滩');
ok(S.shoal.expectBefore.some(a => a.type === 'routeCost' && a.eq === 6), '第 3 节：必须有 6 AP 的绕行对比');
ok(S.shoal.expectBefore.some(a => a.type === 'routeCost' && a.eq === 4), '第 3 节：必须有 4 AP 的涉水对比');
ok(S.shoal.expectBefore.some(a => a.type === 'melee' && a.eq === false), '第 3 节：浅滩不能地刺');
eq(S.demolish.orders[0].edge, '0,0|1,0', '第 4 节：瞄准木桥');
eq(S.demolish.orders[0].n, 2, '第 4 节：2 发打掉 2 耐久');
eq(S.demolish.coach[0], { a: 'guard', to: '1,0' }, '第 4 节：教官走到桥头 1,0');
ok(S.demolish.expect.some(a => a.type === 'edge' && a.field === 'kind' && a.eq === 'broken'), '第 4 节：木桥变断桥');
eq(S.repair.orders[0].work, 'repair', '第 5 节：抢修');
eq(S.repair.orders[0].aim, '0,0|1,0', '第 5 节：修石桥');
eq(S.repair.setup.edges['0,0|1,0'].type, 'stone', '第 5 节：练石桥 2 AP');
eq(S.repair.setup.edges['0,0|1,-1'].type, 'wood', '第 5 节：同场给木桥对照 1 AP');
eq(S.repair.setup.bridgeHp, { '0,0|1,0': 0, '0,0|1,-1': 0 }, '第 5 节：两座桥都断着');
eq(S.repair.setup.units.player.pos, '0,0', '第 5 节：站在桥端点');
eq(S.flood.setup.seasons, [{ name: 'rain', r: 7, len: 1 }], '第 6 节：下一轮暴雨（固定）');
eq(S.flood.setup.edges['0,1|1,0'], { type: 'shoal', flood: true }, '第 6 节：会涨水关闭的浅滩');
eq(S.flood.orders[0], { a: 'dash', to: '2,0' }, '第 6 节：撤离到 2,0');
ok(S.flood.expect.some(a => a.type === 'water' && a.field === 'level' && a.eq === 'high'), '第 6 节：结算后涨水');
ok(S.flood.expect.some(a => a.type === 'edge' && a.field === 'passable' && a.eq === false), '第 6 节：浅滩被涨水关闭');
eq(S.head.orders[0].aim, '0,0', '第 7 节：预判桥头 0,0');
eq(S.head.orders[0].n, 2, '第 7 节：2 发预判');
eq(S.head.coach[0], { a: 'dash', to: '0,0' }, '第 7 节：教官疾行到桥头');
eq(S.head.setup.edges['0,0|1,0'].type, 'wood', '第 7 节：走木桥');
ok(S.head.expect.some(a => a.type === 'unit' && a.unit === 'coach' && a.field === 'hp' && a.eq === 5), '第 7 节：中心命中打掉 3 血');
ok(S.head.expect.some(a => a.type === 'unit' && a.unit === 'player' && a.field === 'predictAt' && a.eq === 10), '第 7 节：预判进入 3 轮冷却');

// 统一口径复核：凡是跨浅滩的近身断言，一律 false；普通边界 / 完好桥才允许 true。
let shoalMelee = 0;
for (const stage of C13.stages) for (const a of [...stage.expectBefore, ...stage.expect]) {
  if (a.type !== 'melee') continue;
  const pair = [a.a, a.b].sort().join('|');
  const rec = stage.setup.edges[pair];
  if (rec && rec.type === 'shoal') { eq(a.eq, false, `浅滩不能近身地刺: ${stage.id} ${pair}`); shoalMelee++; }
  if (a.eq === true) ok(!rec || ['normal', 'wood', 'stone'].includes(rec.type), `只有普通边界或完好桥能近身: ${stage.id} ${pair}`);
}
ok(shoalMelee >= 3, '至少 3 条浅滩近身 false 断言（第 3、6 节）');

// ── 7. 章节 13 引擎演练（参考适配器）──
// 说明：lead 的 riverStage 适配器可以照这个顺序实现；本段直接用当前 script.js 做真实验证。
function makeGame() {
  const g = F.create('free', '学员', 'student');
  Object.assign(g.rules, C13.rules);
  F.apply(g, 'coach', { type: 'join', name: '教官' });
  F.apply(g, 'coach', { type: 'ready', value: true });
  F.apply(g, 'student', { type: 'start' });
  return g;
}
function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
function applyStage(g, stage) {
  const su = stage.setup;
  g.round = stage.round; g.state = 'fight'; g.choosing = false;
  for (const [k, v] of Object.entries(C13.reset)) g[k] = (v && typeof v === 'object') ? clone(v) : v;
  for (const k in g.base) { g.base[k] = 'plain'; g.map[k] = 'plain'; }
  Object.assign(g.base, clone(su.map)); Object.assign(g.map, clone(su.map));
  g.edges = clone(su.edges); g.bridgeHp = clone(su.bridgeHp || {});
  g.weather = su.weather || ''; g.seasons = clone(su.seasons || []);
  g.fog = []; g.warn = []; g.outlook = []; g.burned = {}; g.history = [];
  const [p, t] = g.units;
  const all = Object.keys(g.base);
  for (const [name, u] of [['player', p], ['coach', t]]) {
    Object.assign(u, clone(C13.unitDefaults), clone(su.units[name]));
    u.seen = all.slice(); u.knownMap = Object.assign({}, g.map);
    delete u.knownEdges; delete u.bridgeMemory;
  }
  F.prepare(g);
  return g;
}
function runStage(stage) {
  const g = makeGame();
  applyStage(g, stage);
  const before = C.evaluateExpect(g, F, stage.expectBefore);
  eq(before, [], `第 ${stage.section} 节（${stage.id}）expectBefore 未通过: ` + JSON.stringify(before));
  const [p] = g.units;
  F.check(g, p, stage.orders[0]);                       // 和 workshops 的 workshopTurn 一样先校验
  F.apply(g, 'coach', { type: 'order', session: g.session, round: g.round, order: clone(stage.coach[0]) });
  F.apply(g, 'student', { type: 'order', session: g.session, round: g.round, order: clone(stage.orders[0]) });
  const after = C.evaluateExpect(g, F, stage.expect);
  eq(after, [], `第 ${stage.section} 节（${stage.id}）expect 未通过: ` + JSON.stringify(after));
  // JSON 复制会把 Infinity 变成 null；evaluateExpect 必须能把阻断断言按 Infinity 还原。
  const roundTrip = C.evaluateExpect(g, F, JSON.parse(JSON.stringify(stage.expect)));
  eq(roundTrip, [], `第 ${stage.section} 节（${stage.id}）JSON 复制后的 expect 未通过: ` + JSON.stringify(roundTrip));
  eq(g.state, 'fight', `第 ${stage.id} 节结算后应仍在训练中`);
  eq(g.round, stage.round + 1, `第 ${stage.id} 节结算后应进入下一轮`);
  const v = F.view(g, 'student');
  ok(v && v.state === 'fight', `第 ${stage.id} 节 F.view 应能正常生成`);
  return { id: stage.id, round: g.round, p: { pos: p.pos, ap: p.ap, ammo: p.ammo, shield: p.shield }, coach: { pos: g.units[1].pos, hp: g.units[1].hp } };
}
const runLog = C13.stages.map(runStage);
eq(runLog.length, 7, '7 节引擎演练应全部执行');
eq(runLog.map(x => x.id), ['bank', 'bridge', 'shoal', 'demolish', 'repair', 'flood', 'head'], '7 节执行顺序');
// 关键结果留档（与 expect 重复确认，避免断言因类型写错被跳过）。
eq(runLog[0].p, { pos: '0,1', ap: 4, ammo: 0, shield: 1 }, '第 1 节结果');
eq(runLog[1].p, { pos: '1,0', ap: 4, ammo: 0, shield: 1 }, '第 2 节结果');
eq(runLog[2].p, { pos: '2,0', ap: 2, ammo: 0, shield: 0 }, '第 3 节涉水后 AP');
eq(runLog[3].p, { pos: '0,0', ap: 6, ammo: 1, shield: 0 }, '第 4 节打桥后弹药/AP');
eq(runLog[3].coach.pos, '1,0', '第 4 节教官走到桥头');
eq(runLog[4].p, { pos: '0,0', ap: 5, ammo: 0, shield: 0 }, '第 5 节石桥抢修后 AP');
eq(runLog[5].p, { pos: '2,0', ap: 2, ammo: 0, shield: 0 }, '第 6 节撤离后位置/AP');
eq(runLog[6].coach, { pos: '0,0', hp: 5 }, '第 7 节桥头预判命中 3 血');

// 第 6 节结算后的高水位，应在引擎的 waterInfo / edgeInfo 上真实生效（不只写在数据里）。
{
  const g = makeGame(); applyStage(g, C13.stages[5]);
  eq(F.waterInfo(g).level, 'normal', '第 6 节开始：正常水位');
  eq(F.waterInfo(g).next, 'high', '第 6 节开始：下一轮涨水');
  eq(F.waterInfo(g).nextWeather, 'rain', '第 6 节开始：下一轮暴雨');
  eq(F.edgeInfo(g, '0,1|1,0').passable, true, '第 6 节开始：会涨水浅滩仍可过');
  const [p] = g.units;
  F.check(g, p, C13.stages[5].orders[0]);
  F.apply(g, 'coach', { type: 'order', session: g.session, round: g.round, order: { a: 'reload', to: '3,0' } });
  F.apply(g, 'student', { type: 'order', session: g.session, round: g.round, order: clone(C13.stages[5].orders[0]) });
  eq(F.waterInfo(g).level, 'high', '第 6 节结算后：已涨水');
  eq(F.edgeInfo(g, '0,1|1,0').passable, false, '第 6 节结算后：会涨水浅滩关闭');
  eq(F.edgeInfo(g, '0,1|1,0').reason, 'highwater', '第 6 节结算后：关闭原因 highwater');
  eq(F.edgePassable(g, '1,0', '0,1'), false, '涨水浅滩双向都不可过');
}

// ── 8. 题目与图鉴最终汇总 ──
console.log(`content-v82: ${C.archive.length} 条图鉴 / ${C.checks.length} 题 / ${C.manualAdditions.length} 节文字教程 / 7 节河桥实操 / 5 张地图说明`);
console.log(`legacy archive: ${legacy ? legacy.archive.length + ' 条 → 合并 ' + C.mergeArchive(legacy.archive).length + ' 条' : '未抽取（用基线 ID 校验）'}`);
console.log(`river chapter simulation: 7 stages, all expectBefore/expect passed; ${runLog.map(x => x.id + ':' + x.round).join(' ')}`);
console.log(`${passed} assertions passed (${checksRun} checks)`);
