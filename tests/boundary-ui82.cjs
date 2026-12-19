'use strict';
/* Pulse Strike V8.2.0「山河为界」· boundary-ui.js 单元测试与演示 fixture 生成
 *
 * 运行：node tests/boundary-ui82.cjs
 * 覆盖：UMD（浏览器全局 + Node require）、几何、边界状态归一化、水位/迷雾、
 *       河/岸/浅滩/木桥/石桥/受损/断桥/塌陷、热点尺寸与命中、路径费用与标识、
 *       小地图、缓存键、提示框 HTML 安全、输入不修改、确定性、最终演示 SVG。
 * 依赖：仅 Node 内置模块 + 同仓库 boundary-ui.js；不联网、不启动浏览器。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const UI = require(path.join(ROOT, 'boundary-ui.js'));
const SRC = fs.readFileSync(path.join(ROOT, 'boundary-ui.js'), 'utf8');
const CSS_PATH = path.join(ROOT, 'boundary-ui.css');
const FIXTURE = path.join(__dirname, 'boundary-ui82-demo.svg');

/* ------------------------------------------------------------------ 基础工具 */

const center = k => {
  const p = String(k).split(','), q = +p[0], r = +p[1];
  return [87 * (q + r / 2), 59 * r];
};
const GEO = { center, shape: { hx: 43.5, hy: 39.5, my: 19.7 } };

function clone(x) { return JSON.parse(JSON.stringify(x)); }
function approx(a, b, eps) { assert.ok(Math.abs(a - b) <= (eps == null ? 1e-6 : eps), `${a} ≉ ${b}`); }
function count(s, re) { const m = String(s).match(re); return m ? m.length : 0; }
function tagCount(s, tag) { return count(s, new RegExp('<' + tag + '[\\s>/]', 'g')); }
function snapshot(o) { return JSON.stringify(o); }

// 解冻的深拷贝（用于比较输入是否被修改），同时冻结对象本身来抓写入。
function freezeDeep(o) {
  if (!o || typeof o !== 'object' || Object.isFrozen(o)) return o;
  if (Array.isArray(o) || Object.getPrototypeOf(o) === Object.prototype) {
    for (const k of Object.keys(o)) freezeDeep(o[k]);
    Object.freeze(o);
  }
  return o;
}

/* ------------------------------------------------------------------ SVG/HTML 校验 */
// 严格 XML 风格自检：标签闭合、允许标签、属性必须双引号且无裸 < &、无事件/外链、无 NaN/undefined。
const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'text', 'title', 'defs', 'radialGradient', 'linearGradient', 'stop', 'polygon', 'line', 'polyline', 'use', 'clipPath']);
const BAD_NUM = /\bNaN\b|\bundefined\b|\bInfinity\b|\bnull\b/;

function validateSvg(markup, label, isDocument) {
  const xml = isDocument ? String(markup) : '<svg xmlns="http://www.w3.org/2000/svg">' + String(markup) + '</svg>';
  assert.ok(xml.startsWith('<svg'), label + ': missing root');
  assert.ok(!/<script/i.test(xml) && !/<foreignObject/i.test(xml) && !/<style/i.test(xml), label + ': forbidden element');
  assert.ok(!BAD_NUM.test(xml.replace(/xmlns="[^"]*"/g, '')), label + ': NaN/undefined/Infinity/null in output: ' + (xml.match(BAD_NUM) || [''])[0]);

  const stack = [];
  function checkText(s) {
    if (!s) return;
    assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(s), label + ': unescaped & in text: ' + s.slice(0, 60));
    assert.ok(!s.includes(']]>'), label + ': ]]> in text');
  }
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) { checkText(xml.slice(i)); break; }
    checkText(xml.slice(i, lt));
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      assert.ok(end > 0, label + ': unterminated comment');
      i = end + 3; continue;
    }
    assert.ok(!xml.startsWith('<?', lt) && !xml.startsWith('<!', lt), label + ': unexpected declaration at ' + lt);
    let j = lt + 1, q = null;
    for (; j < xml.length; j++) {
      const ch = xml[j];
      if (q) { if (ch === q) q = null; }
      else if (ch === '"' || ch === "'") q = ch;
      else if (ch === '>') break;
    }
    assert.ok(j < xml.length, label + ': unterminated tag at ' + lt);
    const raw = xml.slice(lt + 1, j);
    if (raw[0] === '/') {
      const name = raw.slice(1).trim();
      const top = stack.pop();
      assert.equal(name, top, label + ': closing </' + name + '> does not match <' + top + '>');
    } else {
      const trimmed = raw.replace(/\s+$/, '');
      const self = trimmed.endsWith('/');
      const body = self ? trimmed.slice(0, -1).replace(/\s+$/, '') : trimmed;
      const m = /^([A-Za-z][A-Za-z0-9:_-]*)/.exec(body);
      assert.ok(m, label + ': bad tag name near ' + body.slice(0, 40));
      const name = m[1];
      assert.ok(SVG_TAGS.has(name), label + ': unexpected SVG tag <' + name + '>');
      const rest = body.slice(name.length);
      let last = 0, mm;
      const attrRe = /\s+([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*"([^"]*)"/g;
      while ((mm = attrRe.exec(rest))) {
        assert.equal(mm.index, last, label + ': malformed attribute text in <' + name + '>: ' + rest.slice(last, last + 48));
        const k = mm[1], v = mm[2];
        assert.ok(!/^on/i.test(k), label + ': event attribute ' + k);
        assert.ok(!/(?:^|:)href$/i.test(k), label + ': href attribute ' + k);
        assert.ok(!/javascript:/i.test(v), label + ': javascript URL in ' + k);
        assert.ok(!/[<>]/.test(v), label + ': raw angle bracket in attribute ' + k);
        assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(v), label + ': unescaped & in attribute ' + k);
        last = attrRe.lastIndex;
      }
      assert.equal(rest.slice(last).trim(), '', label + ': stray text in tag <' + name + '>: ' + rest.slice(last, last + 48));
      if (!self) stack.push(name);
    }
    i = j + 1;
  }
  assert.equal(stack.length, 0, label + ': unclosed tags: ' + stack.join(' > '));
  return xml;
}

// 提示框 HTML：只允许 div/span/i/b，标签配平、无脚本/事件/危险链接、& 均转义。
function validateHtml(html, label) {
  assert.ok(html.startsWith('<div class="psb-tip'), label + ': root missing');
  assert.ok(!/<(?!\/?(?:div|span|i|b)(?=[\s>]))/.test(html), label + ': unexpected tag');
  assert.ok(!/<script/i.test(html) && !/<img/i.test(html), label + ': unsafe html');
  assert.ok(!/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(html), label + ': unescaped &');
  for (const tag of ['div', 'span', 'i', 'b']) {
    const opens = count(html, new RegExp('<' + tag + '[\\s>]', 'g'));
    const closes = count(html, new RegExp('</' + tag + '>', 'g'));
    assert.equal(opens, closes, label + ': unbalanced <' + tag + '> (' + opens + '/' + closes + ')');
  }
  return html;
}

function edgePoint(id) {
  const p = id.split('|');
  return UI.edgeGeometry(p[0], p[1], GEO);
}

/* ------------------------------------------------------------------ 样张输入 */

const DEMO = UI.demoBoard({ waterLevel: 'normal' });
const BASE = DEMO.input;
const HIGH = Object.assign({}, BASE, { waterLevel: 'high', weather: 'rain' });
const STORM = Object.assign({}, BASE, { waterLevel: 'high', weather: 'storm' });

/* ------------------------------------------------------------------ 测试收集 */

const tests = [];
function test(name, fn) { tests.push([name, fn]); }
function section(title) { tests.push([null, title]); }

/* ================================================================== 1. 模块与 UMD */

section('模块 / UMD');

test('导出 API 齐全且版本为 8.2.0', () => {
  const names = ['VERSION', 'ART_VERSION', 'DEFAULT_SHAPE', 'DEFAULT_SCALE', 'HOTSPOT_MIN_PX', 'KIND_LABELS', 'REASON_LABELS', 'WATER_LABELS', 'WEATHER_LABELS',
    'shapeOf', 'hexVertices', 'hexVerticesAt', 'edgeId', 'edgeKey', 'edgeGeometry', 'normalizeEdges', 'waterStateOf', 'waterLabel', 'reasonLabel',
    'renderBoard', 'renderWaterLayer', 'renderBridgeLayer', 'renderOverlayLayer', 'renderMinimap', 'renderRouteOverlay',
    'buildHotspots', 'hotspotsAt', 'hotspotAt', 'routeInfo', 'boundarySummary', 'bridgeSummary', 'edgeTooltipHTML', 'bridgeTooltipHTML',
    'layerKeys', 'riverChainPaths', 'hashString', 'demoBoard', 'demoSvg'];
  for (const n of names) assert.ok(UI[n] !== undefined, 'missing export ' + n);
  assert.equal(UI.VERSION, '8.2.0');
  assert.equal(UI.HOTSPOT_MIN_PX, 56);
  assert.ok(UI.HOTSPOT_MIN_PX >= 48);
  assert.ok(UI.DEFAULT_SCALE > 0 && UI.DEFAULT_SCALE <= 1);
  assert.equal(UI.KIND_LABELS.broken, '断桥');
  assert.equal(UI.REASON_LABELS.highwater, '涨水封滩');
  assert.equal(UI.WATER_LABELS.high, '涨水');
  assert.equal(UI.WATER_LABELS.normal, '正常水位');
});

test('UMD：无 module 的浏览器上下文挂到 globalThis.PSBoundaryUI', () => {
  const sandbox = { globalThis: {} };
  sandbox.self = sandbox.globalThis;
  vm.runInNewContext(SRC, sandbox, { filename: 'boundary-ui.js' });
  assert.ok(sandbox.globalThis.PSBoundaryUI, 'browser global missing');
  assert.equal(typeof sandbox.globalThis.PSBoundaryUI.renderBoard, 'function');
  assert.equal(sandbox.globalThis.PSBoundaryUI.VERSION, '8.2.0');
  // Node 侧也同时暴露 global，便于控制台调试
  assert.ok(globalThis.PSBoundaryUI && globalThis.PSBoundaryUI === UI);
});

test('源码不依赖 DOM / 计时器 / 随机数 / 外部模块（去注释后检查）', () => {
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  for (const bad of [/document\./, /window\./, /localStorage/, /sessionStorage/, /querySelector/, /getElementById/, /createElementNS/,
    /requestAnimationFrame/, /setTimeout/, /setInterval/, /Math\.random/, /Date\.now/, /new Date\b/, /performance\.now/,
    /XMLHttpRequest/, /\bfetch\s*\(/, /require\s*\(/, /^\s*import\s/m]) {
    assert.ok(!bad.test(code), 'forbidden API in boundary-ui.js: ' + bad);
  }
  assert.ok(/globalThis/.test(SRC), 'must expose browser global');
  assert.ok(/module\.exports/.test(SRC), 'must support Node require');
});

test('无随机/时间：同输入两次输出完全一致', () => {
  const a = UI.renderBoard(BASE), b = UI.renderBoard(BASE);
  assert.equal(a.svg, b.svg);
  assert.deepEqual(a.keys, b.keys);
  assert.equal(UI.demoSvg({ waterLevel: 'normal' }), UI.demoSvg({ waterLevel: 'normal' }));
  assert.equal(UI.hashString('x'), UI.hashString('x'));
  assert.notEqual(UI.hashString('x'), UI.hashString('y'));
});

/* ================================================================== 2. 几何 */

section('几何');

test('shapeOf / hexVertices 与旧棋盘 hex 字符串一致', () => {
  assert.deepEqual(UI.shapeOf(), { hx: 43.5, hy: 39.5, my: 19.7 });
  const legacy = '0,-39.5 43.5,-19.7 43.5,19.7 0,39.5 -43.5,19.7 -43.5,-19.7'.split(' ').map(s => s.split(',').map(Number));
  const pts = UI.hexVerticesAt(0, 0);
  assert.equal(pts.length, 6);
  for (let i = 0; i < 6; i++) { approx(pts[i][0], legacy[i][0], 1e-9); approx(pts[i][1], legacy[i][1], 1e-9); }
  const moved = UI.hexVerticesAt(87, 59);
  approx(moved[0][0], 87); approx(moved[0][1], 19.5, 1e-9);
});

test('edgeGeometry 东侧共享边：端点 / 中点 / 跨河方向', () => {
  const g = UI.edgeGeometry('0,0', '1,0', GEO);
  assert.ok(g);
  assert.equal(g.dir, 0);
  approx(g.p0.x, 43.5); approx(g.p0.y, -19.7);
  approx(g.p1.x, 43.5); approx(g.p1.y, 19.7);
  approx(g.mx, 43.5); approx(g.my, 0);
  approx(g.len, 39.4, 1e-9);
  approx(g.tx, 0); approx(g.ty, 1);
  approx(g.ex, 1); approx(g.ey, 0);
  approx(g.angle, 0);
  approx(g.span, 87);
});

test('edgeGeometry 东北侧共享边（斜向）与桥旋转角', () => {
  const g = UI.edgeGeometry('0,0', '1,-1', GEO);
  assert.ok(g);
  assert.equal(g.dir, 5);
  const ends = [[0, -39.5], [43.5, -19.7]];
  const got = [[g.p0.x, g.p0.y], [g.p1.x, g.p1.y]].sort((a, b) => a[0] - b[0]);
  assert.deepEqual(got, ends);
  approx(g.mx, 21.75); approx(g.my, -29.6);
  approx(g.angle, -53.599, 0.01); // 中心→中心连线
  approx(Math.hypot(g.ex, g.ey), 1);
  // 旧棋盘 hex 略扁，中心连线并不严格垂直共享边；桥仍应沿中心连线方向。
  assert.ok(Math.abs(g.ex * g.tx + g.ey * g.ty) > 0.05);
});

test('无向对称：a→b 与 b→a 得到同一条边（方向可反）', () => {
  const a = UI.edgeGeometry('0,0', '1,0', GEO), b = UI.edgeGeometry('1,0', '0,0', GEO);
  approx(a.mx, b.mx); approx(a.my, b.my);
  approx(a.len, b.len);
  assert.equal(UI.edgeId('0,0', '1,0'), UI.edgeId('1,0', '0,0'));
  assert.equal(UI.edgeId('0,0', '1,0'), '0,0|1,0');
  assert.equal(UI.edgeId('0,0|1,0'), '0,0|1,0');
  assert.equal(UI.edgeKey, UI.edgeId);
  const c = UI.edgeGeometry('0,0', '1,-1', GEO), d = UI.edgeGeometry('1,-1', '0,0', GEO);
  approx(c.mx, d.mx); approx(c.my, d.my);
  assert.ok(Math.abs(Math.abs(c.angle - d.angle) - 180) < 0.01 || Math.abs(c.angle - d.angle) < 0.01);
});

test('非法 / 不相邻 / 缺 center 的边返回 null', () => {
  assert.equal(UI.edgeGeometry('0,0', '0,0', GEO), null);
  assert.equal(UI.edgeGeometry('0,0', '2,0', GEO), null);
  assert.equal(UI.edgeGeometry('0,0', '1,1', GEO), null);
  assert.equal(UI.edgeGeometry('0,0', '1,0'), null);
  assert.equal(UI.edgeGeometry('', '1,0', GEO), null);
  assert.equal(UI.edgeGeometry(null, '1,0', GEO), null);
  assert.equal(UI.edgeId('a', 'a'), '');
  assert.equal(UI.edgeId('', 'a'), '');
  assert.equal(UI.edgeId(1, 2), '');
  assert.equal(UI.edgeId('no-pipe'), '');
});

test('显式 p0/p1 与 edgeRecord 形式；无 center 也可用', () => {
  const rec = { a: '0,0', b: '1,0', p0: [10, 20], p1: [10, 40] };
  const g = UI.edgeGeometry(rec, { center });
  assert.ok(g);
  approx(g.mx, 10); approx(g.my, 30);
  approx(g.len, 20);
  approx(g.angle, 0, 1e-9);
  const g2 = UI.edgeGeometry({ a: 'x', b: 'y', p0: { x: 0, y: 0 }, p1: { x: 0, y: 20 } });
  assert.ok(g2);
  approx(g2.mx, 0); approx(g2.my, 10);
  approx(Math.abs(g2.ex), 1);
});

test('shapeOf 支持 radius 与非法 shape 回退', () => {
  const s = UI.shapeOf({ radius: 39.5 });
  approx(s.hx, 43.5); approx(s.hy, 39.5); approx(s.my, 19.7);
  assert.deepEqual(UI.shapeOf({ hx: -1, hy: 0 }), { hx: 43.5, hy: 39.5, my: 19.7 });
  assert.deepEqual(UI.shapeOf('nonsense'), { hx: 43.5, hy: 39.5, my: 19.7 });
  assert.deepEqual(UI.shapeOf({ hx: 50, hy: 40 }), { hx: 50, hy: 40, my: 40 * 19.7 / 39.5 });
  const g = UI.edgeGeometry('0,0', '1,0', { center, shape: { radius: 39.5 } });
  approx(g.mx, 43.5); approx(g.len, 39.4, 1e-9);
});

test('几何函数不修改传入对象', () => {
  const geo = { center, shape: { hx: 43.5, hy: 39.5, my: 19.7 } };
  const before = snapshot({ hx: geo.shape.hx, hy: geo.shape.hy, my: geo.shape.my });
  UI.edgeGeometry('0,0', '1,0', geo);
  UI.hexVerticesAt(0, 0, geo.shape);
  assert.equal(before, snapshot({ hx: geo.shape.hx, hy: geo.shape.hy, my: geo.shape.my }));
});

/* ================================================================== 3. 归一化 */

section('边界归一化');

const RAW = {
  '0,0|1,0': { type: 'wood' },
  '0,0|1,-1': { type: 'river' },
  '0,0|0,1': { type: 'shoal', flood: true },
  '0,-1|1,-1': { type: 'shoal' },
  '1,0|1,-1': { type: 'stone' }
};

test('默认耐久：木桥 2、石桥 4、未受损、可通行、过桥 0 AP', () => {
  const st = UI.normalizeEdges({ edges: RAW, center });
  assert.equal(st.length, 5);
  const w = st.find(s => s.id === '0,0|1,0');
  assert.equal(w.kind, 'wood'); assert.equal(w.baseType, 'wood'); assert.equal(w.hp, 2); assert.equal(w.maxHp, 2);
  assert.equal(w.damaged, false); assert.equal(w.broken, false); assert.equal(w.passable, true); assert.equal(w.cost, 0); assert.equal(w.reason, '');
  const s = st.find(x => x.id === '1,0|1,-1');
  assert.equal(s.kind, 'stone'); assert.equal(s.hp, 4); assert.equal(s.maxHp, 4); assert.equal(s.passable, true);
  const r = st.find(x => x.id === '0,0|1,-1');
  assert.equal(r.kind, 'river'); assert.equal(r.passable, false); assert.equal(r.cost, Infinity); assert.equal(r.reason, 'river');
  assert.deepEqual(st.map(x => x.id), [...st.map(x => x.id)].sort());
});

test('bridgeHp：受损 / 断桥 / 越界夹取', () => {
  const st = UI.normalizeEdges({ edges: RAW, bridgeHp: { '0,0|1,0': 1, '1,0|1,-1': 0 }, center });
  const w = st.find(s => s.id === '0,0|1,0');
  assert.equal(w.hp, 1); assert.equal(w.damaged, true); assert.equal(w.broken, false); assert.equal(w.passable, true);
  const s = st.find(x => x.id === '1,0|1,-1');
  assert.equal(s.hp, 0); assert.equal(s.kind, 'broken'); assert.equal(s.baseType, 'stone'); assert.equal(s.broken, true);
  assert.equal(s.passable, false); assert.equal(s.cost, Infinity); assert.equal(s.reason, 'broken'); assert.equal(s.blocked, true);
  const clamped = UI.normalizeEdges({ edges: RAW, bridgeHp: { '0,0|1,0': 99, '1,0|1,-1': -4 } });
  assert.equal(clamped.find(x => x.id === '0,0|1,0').hp, 2);
  assert.equal(clamped.find(x => x.id === '1,0|1,-1').hp, 0);
});

test('浅滩：常开 2 AP；涨水常开 3/4；涨水封闭；平水开放', () => {
  const normal = UI.normalizeEdges({ edges: RAW, waterLevel: 'normal' });
  const flood = normal.find(x => x.id === '0,0|0,1'), open = normal.find(x => x.id === '0,-1|1,-1');
  assert.equal(flood.kind, 'shoal'); assert.equal(flood.flood, true); assert.equal(flood.closed, false);
  assert.equal(flood.passable, true); assert.equal(flood.cost, 2); assert.equal(open.cost, 2);

  const rain = UI.normalizeEdges({ edges: RAW, waterLevel: 'high', weather: 'rain' });
  const rf = rain.find(x => x.id === '0,0|0,1'), ro = rain.find(x => x.id === '0,-1|1,-1');
  assert.equal(rf.closed, true); assert.equal(rf.passable, false); assert.equal(rf.cost, Infinity); assert.equal(rf.reason, 'highwater'); assert.equal(rf.blocked, true);
  assert.equal(ro.closed, false); assert.equal(ro.passable, true); assert.equal(ro.cost, 3); assert.equal(ro.highWater, true);

  const storm = UI.normalizeEdges({ edges: RAW, waterLevel: 'high', weather: 'storm' });
  assert.equal(storm.find(x => x.id === '0,-1|1,-1').cost, 4);
  assert.equal(storm.find(x => x.id === '0,0|0,1').reason, 'highwater');

  // 水位显式 normal 时优先于 weather（水位字段是唯一真值）
  const odd = UI.normalizeEdges({ edges: RAW, waterLevel: 'normal', weather: 'rain' });
  assert.equal(odd.find(x => x.id === '0,0|0,1').closed, false);
  assert.equal(odd.find(x => x.id === '0,-1|1,-1').cost, 2);
});

test('水位推导：water 布尔 / weather / highWater；涨水不影响桥梁', () => {
  assert.equal(UI.waterStateOf({ water: true }).level, 'high');
  assert.equal(UI.waterStateOf({ weather: 'storm' }).level, 'high');
  assert.equal(UI.waterStateOf({ weather: 'storm' }).weather, 'storm');
  assert.equal(UI.waterStateOf({ weather: 'mist' }).level, 'normal');
  assert.equal(UI.waterStateOf({ waterLevel: 'high' }).level, 'high');
  assert.equal(UI.waterStateOf({ waterLevel: 'normal', water: true }).level, 'normal');
  const high = UI.normalizeEdges({ edges: RAW, waterLevel: 'high', weather: 'rain' });
  for (const id of ['0,0|1,0', '1,0|1,-1']) {
    const b = high.find(x => x.id === id);
    assert.equal(b.passable, true); assert.equal(b.cost, 0); assert.equal(b.reason, '');
  }
});

test('lost 端点塌陷：桥不可用 / 浅滩封闭 / 主河 reason collapsed', () => {
  const st = UI.normalizeEdges({ edges: RAW, lost: { '0,0': 3 } });
  const w = st.find(x => x.id === '0,0|1,0');
  assert.equal(w.collapsed, true); assert.equal(w.endpointLost, true); assert.equal(w.passable, false);
  assert.equal(w.reason, 'collapsed'); assert.equal(w.cost, Infinity); assert.equal(w.broken, false); assert.equal(w.kind, 'wood');
  const sh = st.find(x => x.id === '0,0|0,1');
  assert.equal(sh.collapsed, true); assert.equal(sh.closed, true); assert.equal(sh.passable, false); assert.equal(sh.reason, 'collapsed');
  const river = st.find(x => x.id === '0,0|1,-1');
  assert.equal(river.reason, 'collapsed'); assert.equal(river.passable, false);
  // 数组形式 & Set 形式
  assert.equal(UI.normalizeEdges({ edges: RAW, lost: ['0,0'] }).find(x => x.id === '0,0|1,0').collapsed, true);
  assert.equal(UI.normalizeEdges({ edges: RAW, lost: new Set(['0,0']) }).find(x => x.id === '0,0|1,0').collapsed, true);
});

test('接受 edgeInfo 数组（含 kind/baseType/hp/broken/endpointLost/waterLevel）', () => {
  const infos = [
    { id: '0,0|1,0', a: '0,0', b: '1,0', kind: 'wood', baseType: 'wood', hp: 1, maxHp: 2, damaged: true, broken: false, passable: true, cost: 0, blocked: false, reason: '', flood: false, weather: '', waterLevel: 'normal', endpointLost: false },
    { id: '0,0|1,-1', a: '0,0', b: '1,-1', kind: 'broken', baseType: 'stone', hp: 0, maxHp: 4, damaged: false, broken: true, passable: false, cost: Infinity, blocked: true, reason: 'broken', flood: false, weather: '', waterLevel: 'normal', endpointLost: false },
    { id: '1,0|1,-1', a: '1,0', b: '1,-1', kind: 'wood', baseType: 'wood', hp: 2, maxHp: 2, damaged: false, broken: false, passable: false, cost: Infinity, blocked: true, reason: 'collapsed', flood: false, weather: '', waterLevel: 'normal', endpointLost: true }
  ];
  const st = UI.normalizeEdges({ edges: infos });
  assert.equal(st.length, 3);
  const a = st.find(x => x.id === '0,0|1,0');
  assert.equal(a.kind, 'wood'); assert.equal(a.damaged, true); assert.equal(a.passable, true);
  const b = st.find(x => x.id === '0,0|1,-1');
  assert.equal(b.kind, 'broken'); assert.equal(b.baseType, 'stone'); assert.equal(b.broken, true);
  const c = st.find(x => x.id === '1,0|1,-1');
  assert.equal(c.collapsed, true); assert.equal(c.passable, false); assert.equal(c.reason, 'collapsed');
});

test('断桥无 baseType 时按 maxHp 推断（4=石桥，否则木桥）', () => {
  const st = UI.normalizeEdges({ edges: [{ a: '0,0', b: '1,0', kind: 'broken', maxHp: 4, hp: 0 }, { a: '0,0', b: '1,-1', kind: 'broken' }] });
  assert.equal(st.find(x => x.id === '0,0|1,0').baseType, 'stone');
  assert.equal(st.find(x => x.id === '0,0|1,-1').baseType, 'wood');
  assert.ok(st.every(x => x.broken && !x.passable && x.cost === Infinity));
});

test('忽略 normal / 非法记录；去重；排序与输入顺序无关', () => {
  const st = UI.normalizeEdges({
    edges: [
      { a: '0,0', b: '1,0', type: 'normal' },
      { a: '0,0', b: '1,0', kind: 'normal', baseType: 'normal' },
      null, 5, 'x',
      { a: '0,0', b: '1,0', baseType: 'wood', hp: 2 },
      { a: '0,0', b: '1,0', baseType: 'wood', hp: 1 },
      { a: 'x' },
      { id: 'bad' }
    ]
  });
  assert.equal(st.length, 1);
  assert.equal(st[0].hp, 1, '后者应覆盖');
  const a = UI.normalizeEdges({ edges: { '0,0|1,0': { type: 'wood' }, '0,0|1,-1': { type: 'river' } } });
  const b = UI.normalizeEdges({ edges: { '0,0|1,-1': { type: 'river' }, '0,0|1,0': { type: 'wood' } } });
  assert.deepEqual(a.map(x => x.id), b.map(x => x.id));
  assert.deepEqual(a.map(x => x.id), ['0,0|1,-1', '0,0|1,0']);
  // 垃圾输入不抛错
  assert.deepEqual(UI.normalizeEdges(null), []);
  assert.deepEqual(UI.normalizeEdges({ edges: 'nonsense' }), []);
  assert.deepEqual(UI.normalizeEdges({ edges: [] }), []);
});

test('可见性：vis / seen / remembered / hpKnown / 显式 visible 覆盖', () => {
  const input = { edges: RAW, bridgeHp: { '0,0|1,0': 2, '1,0|1,-1': 4 }, vis: ['0,0'], seen: ['0,0', '1,0', '1,-1', '0,1'] };
  const st = UI.normalizeEdges(input);
  const by = Object.fromEntries(st.map(x => [x.id, x]));
  // 0,0|1,0：0,0 可见 → visible；1,0 已知
  assert.equal(by['0,0|1,0'].visible, true); assert.equal(by['0,0|1,0'].known, true); assert.equal(by['0,0|1,0'].remembered, false); assert.equal(by['0,0|1,0'].hpKnown, true);
  // 1,0|1,-1：仅已知、不可见 → 记忆态，耐久非实时
  assert.equal(by['1,0|1,-1'].visible, false); assert.equal(by['1,0|1,-1'].known, true); assert.equal(by['1,0|1,-1'].remembered, true); assert.equal(by['1,0|1,-1'].hpKnown, false);
  // 0,0|1,-1：0,0 可见 → visible
  assert.equal(by['0,0|1,-1'].visible, true);
  // 未知边：两端都不在 seen → 不显示
  const unseen = UI.normalizeEdges({ edges: { '5,5|6,5': { type: 'river' } }, vis: ['0,0'], seen: ['0,0'] });
  assert.equal(unseen[0].known, false); assert.equal(unseen[0].visible, false); assert.equal(unseen[0].remembered, false);
  // 显式 visible 覆盖：隐藏 / 强制显示
  const ov = UI.normalizeEdges({ edges: [
    { id: '0,0|1,0', a: '0,0', b: '1,0', type: 'wood', visible: false },
    { id: '5,5|6,5', a: '5,5', b: '6,5', type: 'wood', visible: true },
    { id: '0,0|1,-1', a: '0,0', b: '1,-1', type: 'wood', hpKnown: false }
  ], vis: ['0,0'], seen: ['0,0'] });
  assert.equal(ov.find(x => x.id === '0,0|1,0').visible, false);
  assert.equal(ov.find(x => x.id === '5,5|6,5').visible, true);
  assert.equal(ov.find(x => x.id === '5,5|6,5').known, true);
  assert.equal(ov.find(x => x.id === '0,0|1,-1').hpKnown, false);
  // 只给 visible 数组也识别
  assert.equal(UI.normalizeEdges({ edges: RAW, visibleCells: ['0,0'] }).find(x => x.id === '0,0|1,0').visible, true);
  // 只给 seen 时，已知即可见（不区分记忆）
  const onlySeen = UI.normalizeEdges({ edges: RAW, seen: ['0,0'] });
  assert.equal(onlySeen.find(x => x.id === '0,0|1,0').visible, true);
  assert.equal(onlySeen.find(x => x.id === '0,0|1,0').remembered, false);
  assert.equal(onlySeen.find(x => x.id === '1,0|1,-1').known, false);
});

test('edgeInfo 自带 cost 优先（仅浅滩）；天气与水位字段读取', () => {
  const st = UI.normalizeEdges({ edges: [{ a: '0,0', b: '0,1', kind: 'shoal', baseType: 'shoal', flood: false, cost: 4, passable: true }], waterLevel: 'high', weather: 'storm' });
  assert.equal(st[0].cost, 4);
  const st2 = UI.normalizeEdges({ edges: [{ a: '0,0', b: '0,1', kind: 'shoal', baseType: 'shoal', flood: false }], waterLevel: 'high', weather: 'storm' });
  assert.equal(st2[0].cost, 4);
  // 单条 edgeInfo 自带 waterLevel/weather 时也可读取
  const st3 = UI.normalizeEdges({ edges: [{ a: '0,0', b: '0,1', kind: 'shoal', baseType: 'shoal', flood: true, waterLevel: 'high', weather: 'rain', passable: false, blocked: true, reason: 'highwater' }] });
  assert.equal(st3[0].closed, true); assert.equal(st3[0].reason, 'highwater');
});

test('normalizeEdges 不修改入参', () => {
  const input = freezeDeep({ edges: clone(RAW), bridgeHp: { '0,0|1,0': 1 }, vis: ['0,0'], seen: ['0,0', '1,0'], lost: ['0,1'], center, shape: { hx: 43.5, hy: 39.5, my: 19.7 } });
  const before = snapshot(input);
  const st = UI.normalizeEdges(input);
  assert.ok(st.length > 0);
  assert.equal(snapshot(input), before);
});

/* ================================================================== 4. 主渲染 */

section('主渲染：水层 / 桥层 / 状态');

test('demo 棋盘渲染：统计、图层齐全、SVG 合法', () => {
  const res = UI.renderBoard(BASE);
  assert.equal(res.waterLevel, 'normal');
  assert.equal(res.visibility, 'visible');
  assert.equal(res.states.length, 23);
  assert.deepEqual(res.stats, { edges: 23, shown: 23, rivers: 14, shoals: 3, shoalsClosed: 0, wood: 3, stone: 3, damaged: 2, broken: 2, collapsed: 0, hotspots: 0 });
  for (const key of ['svg', 'under', 'water', 'bridges', 'mid', 'overlay', 'hotspotSvg', 'hotspots', 'markers', 'highlight', 'previewSvg', 'keys']) assert.ok(res[key] !== undefined, 'missing ' + key);
  validateSvg(res.svg, 'board.svg');
  validateSvg(res.under, 'board.under');
  validateSvg(res.water, 'board.water');
  validateSvg(res.bridges, 'board.bridges');
  assert.equal(res.mid, '');
  assert.equal(res.hotspotSvg, '');
  assert.equal(res.overlay, '');
  assert.equal(res.svg, '<g class="psb-board" data-psb-water-level="normal" data-psb-weather="" data-psb-art="' + UI.ART_VERSION + '">' + res.under + '</g>');
  assert.ok(res.under.includes(res.water) && res.under.includes(res.bridges));
});

test('图层顺序：岸 → 浅水 → 深水 → 浅滩 → 桥；水在桥下', () => {
  const res = UI.renderBoard(BASE);
  const w = res.water, u = res.under;
  const iBank = w.indexOf('psb-stroke psb-bank');
  const iWet = w.indexOf('psb-stroke psb-wet');
  const iShallow = w.indexOf('psb-stroke psb-shallow');
  const iMid = w.indexOf('psb-stroke psb-mid');
  const iDeep = w.indexOf('psb-stroke psb-deep');
  const iShoal = w.indexOf('class="psb-shoal');
  assert.ok(iBank > 0 && iWet > iBank && iShallow > iWet && iMid > iShallow && iDeep > iMid, '水层层次顺序不对');
  assert.ok(iShoal > iDeep, '浅滩叠层应在深水之后');
  assert.ok(u.indexOf('psb-layer psb-water') < u.indexOf('psb-layer psb-bridges'), '桥层应在水层之后');
  assert.equal(res.under, '<g class="psb-under">' + res.water + res.bridges + '</g>');
  assert.ok(w.includes('psb-water-bank') && w.includes('psb-water-body') && w.includes('psb-water-detail'));
});

test('riverChainPaths：连续二次曲线；分汊拆链，围绕单格形成闭环', () => {
  const chains = UI.riverChainPaths(BASE);
  assert.ok(chains.length >= 2, '分汊棋盘应拆成多条链');
  let total = 0;
  for (const c of chains) {
    assert.ok(c.d.startsWith('M'));
    assert.ok(c.d.includes('Q'), '应使用曲线而非折线');
    assert.ok(!/NaN|undefined|Infinity/.test(c.d));
    assert.equal(c.ids.length, c.segCount);
    total += c.segCount;
    validateSvg('<path d="' + c.d + '" fill="none" stroke="#000"/>', 'chain path');
  }
  assert.equal(total, 23, '所有 water 边都应被链覆盖且只覆盖一次');
  assert.ok(chains.every(c => !c.closed), '演示图靠渡口拆链，不应有闭环');
  // 围住 (0,0) 的 6 条边 → 单条闭环
  const loopEdges = {};
  for (const n of ['1,0', '0,1', '-1,1', '-1,0', '0,-1', '1,-1']) loopEdges[UI.edgeId('0,0', n)] = { type: 'river' };
  const loop = UI.riverChainPaths({ edges: loopEdges, center });
  assert.equal(loop.length, 1);
  assert.equal(loop[0].closed, true);
  assert.ok(loop[0].d.endsWith('Z'));
  assert.equal(loop[0].segCount, 6);
  assert.equal(loop[0].ids.length, 6);
  validateSvg('<path d="' + loop[0].d + '" fill="none" stroke="#000"/>', 'loop path');
  // 雾中只返回可见边
  const fog = UI.riverChainPaths({ edges: BASE.edges, center, shape: BASE.shape, vis: ['0,0'] });
  const fogTotal = fog.reduce((n, c) => n + c.segCount, 0);
  assert.equal(fogTotal, 3, '只统计接触可见格的水边');
});

test('桥梁状态齐全：完好 / 受损 / 断桥 / 两种材质', () => {
  const res = UI.renderBoard(BASE);
  const b = res.bridges;
  const expect = {
    '-1,-2|0,-3': ['stone', 'intact'],
    '0,-2|0,-3': ['stone', 'broken'],
    '0,-2|1,-2': ['wood', 'intact'],
    '0,0|1,0': ['wood', 'damaged'],
    '-1,2|0,2': ['stone', 'damaged'],
    '0,2|0,3': ['wood', 'broken']
  };
  for (const [id, [kind, state]] of Object.entries(expect)) {
    const re = new RegExp('<g class="psb-bridge[^"]*" data-psb-edge="' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*data-psb-state="' + state + '"');
    assert.ok(re.test(b), `${id} 应为 ${state}`);
    assert.ok(b.includes('data-psb-edge="' + id + '"'), id + ' 未渲染');
    assert.ok(b.includes('psb-' + kind), kind + ' 类缺失');
  }
  assert.equal(count(b, /class="psb-bridge /g), 6);
  assert.equal(count(b, /psb-damaged/g), 2);
  assert.equal(count(b, /psb-broken/g), 2);
  assert.equal(count(b, /psb-collapsed/g), 0);
  assert.ok(count(b, /psb-stub/g) > 6, '断桥应有残骸');
  assert.ok(count(b, /psb-debris/g) >= 2, '断桥应有碎屑');
  assert.ok(/psb-hp-plate/.test(b));
  validateSvg(b, 'bridges');
});

test('桥面耐久点：默认显示可见桥；showHp:false 隐藏且不影响水层', () => {
  const res = UI.renderBoard(BASE);
  assert.equal(count(res.bridges, /class="psb-hp-plate"/g), 4); // 4 座完好/受损桥
  // 耐久点总数：石桥完好 4 + 木桥完好 2 + 受损木桥 2 + 受损石桥 4 = 12；亮 9、灭 3
  assert.equal(count(res.bridges, /class="psb-hp-pip psb-(?:on|off)"/g), 12);
  assert.equal(count(res.bridges, /class="psb-hp-pip psb-on"/g), 9);
  assert.equal(count(res.bridges, /class="psb-hp-pip psb-off"/g), 3);
  const noHp = UI.renderBoard(Object.assign({}, BASE, { showHp: false }));
  assert.equal(count(noHp.bridges, /psb-hp-plate/g), 0);
  assert.equal(noHp.water, res.water);
  assert.notEqual(noHp.keys.bridges, res.keys.bridges);
  assert.equal(noHp.keys.water, res.keys.water);
  // 断桥不应有耐久点
  const brokenOnly = UI.renderBoard({ edges: { '0,2|0,3': { type: 'wood' } }, bridgeHp: { '0,2|0,3': 0 }, center, shape: UI.DEFAULT_SHAPE });
  assert.ok(brokenOnly.bridges.includes('psb-broken'));
  assert.equal(count(brokenOnly.bridges, /psb-hp-plate/g), 0);
  validateSvg(noHp.bridges, 'noHp bridges');
});

test('受损与完好输出不同；hp 差异产生不同桥面', () => {
  const mk = hp => UI.renderBridgeLayer({ edges: { '0,0|1,0': { type: 'wood' } }, bridgeHp: { '0,0|1,0': hp }, center });
  const full = mk(2), dmg = mk(1), broken = mk(0);
  assert.equal(count(full, /psb-damaged/g), 0);
  assert.equal(count(dmg, /psb-damaged/g), 1);
  assert.equal(count(dmg, /psb-damage"/g), 1);
  assert.ok(broken.includes('psb-broken') && broken.includes('psb-stub'));
  assert.notEqual(full, dmg); assert.notEqual(dmg, broken);
  const stone2 = UI.renderBridgeLayer({ edges: { '0,0|1,0': { type: 'stone' } }, bridgeHp: { '0,0|1,0': 2 }, center });
  const stone4 = UI.renderBridgeLayer({ edges: { '0,0|1,0': { type: 'stone' } }, bridgeHp: { '0,0|1,0': 4 }, center });
  assert.notEqual(stone2, stone4);
  assert.ok(stone2.includes('psb-damaged'));
  validateSvg(full, 'full bridge'); validateSvg(dmg, 'damaged bridge'); validateSvg(broken, 'broken bridge');
});

test('端点为此时塌陷：桥梁渲染残骸 + collapsed 类；浅滩显示封闭徽标', () => {
  const input = { edges: { '0,0|1,0': { type: 'wood' }, '0,0|0,1': { type: 'shoal' } }, bridgeHp: { '0,0|1,0': 2 }, lost: ['0,0'], center, shape: UI.DEFAULT_SHAPE };
  const res = UI.renderBoard(input);
  assert.equal(res.stats.collapsed, 1);
  assert.ok(res.bridges.includes('psb-collapsed'));
  assert.ok(res.bridges.includes('data-psb-state="collapsed"'));
  assert.ok(res.bridges.includes('psb-broken'));
  assert.ok(res.water.includes('psb-shoal-closed'));
  assert.ok(res.water.includes('psb-shoal-lock'));
  assert.equal(res.states.find(s => s.id === '0,0|1,0').broken, false);
  assert.equal(res.states.find(s => s.id === '0,0|1,0').collapsed, true);
  validateSvg(res.svg, 'collapsed board');
  // 只剩塌陷残桥的渲染也合法
  const only = UI.renderBoard({ edges: { '0,0|1,0': { type: 'stone' } }, bridgeHp: { '0,0|1,0': 4 }, lost: ['1,0'], center });
  assert.ok(only.bridges.includes('psb-collapsed'));
  validateSvg(only.svg, 'collapsed stone');
});

test('平水 vs 涨水：颜色/宽度/泡沫/封闭徽标与小地图标记明显不同', () => {
  const n = UI.renderBoard(BASE), h = UI.renderBoard(HIGH);
  assert.ok(n.water.includes('data-psb-water-level="normal"'));
  assert.ok(h.water.includes('data-psb-water-level="high"'));
  assert.ok(h.water.includes('psb-high'));
  assert.ok(!n.water.includes('psb-high'));
  assert.notEqual(n.water, h.water);
  assert.equal(count(n.water, /psb-shoal-closed/g), 0);
  assert.equal(count(n.water, /psb-shoal-lock/g), 0);
  assert.equal(count(h.water, /psb-shoal-closed/g), 1);
  assert.equal(count(h.water, /psb-shoal-lock/g), 1);
  assert.equal(count(h.water, /psb-shoal-high/g), 3);
  assert.ok(h.water.includes('psb-flood-wash'));
  assert.ok(!n.water.includes('psb-flood-wash'));
  assert.ok(count(h.water, /psb-foam/g) >= 3);
  // 桥的 hp 未变 → 桥层应完全一致
  assert.equal(n.bridges, h.bridges);
  assert.equal(h.stats.shoalsClosed, 1);
  assert.notEqual(n.keys.water, h.keys.water);
  assert.equal(n.keys.bridges, h.keys.bridges);
  validateSvg(h.svg, 'high board');
});

test('灵能风暴 vs 暴雨：水位同为 high，但天气标记与代价不同', () => {
  const rain = UI.renderBoard(HIGH), storm = UI.renderBoard(STORM);
  assert.equal(storm.waterLevel, 'high');
  assert.ok(storm.water.includes('data-psb-weather="storm"'));
  assert.ok(rain.water.includes('data-psb-weather="rain"'));
  assert.notEqual(rain.water, storm.water);
  assert.equal(storm.states.find(s => s.id === '-1,1|0,1').cost, 4);
  assert.equal(rain.states.find(s => s.id === '-1,1|0,1').cost, 3);
  assert.equal(storm.stats.shoalsClosed, 1);
  validateSvg(storm.svg, 'storm board');
});

test('迷雾：默认 visible 只画可见边；known 会画记忆桥且更暗、无实时耐久点', () => {
  const fog = Object.assign({}, BASE, { vis: ['0,0'], seen: ['0,0', '1,0', '0,1', '-1,1', '1,1', '0,2', '-1,2'] });
  const st = UI.normalizeEdges(fog);
  const visibleIds = st.filter(s => s.visible).map(s => s.id).sort();
  assert.deepEqual(visibleIds, ['0,0|0,1', '0,0|1,0', '0,0|1,-1'].sort());
  const res = UI.renderBoard(fog);
  assert.equal(res.visibility, 'visible');
  assert.equal(res.stats.shown, 3);
  assert.ok(res.bridges.includes('data-psb-edge="0,0|1,0"'));
  assert.ok(!res.bridges.includes('-1,2|0,2'));
  assert.ok(!res.water.includes('data-psb-edge="-1,1|0,1"'));
  validateSvg(res.svg, 'fog board');

  const known = UI.renderBoard(Object.assign({}, fog, { visibility: 'known' }));
  assert.equal(known.visibility, 'known');
  const knownIds = st.filter(s => s.known).map(s => s.id).sort();
  assert.equal(known.stats.shown, knownIds.length);
  assert.ok(knownIds.includes('-1,2|0,2') && knownIds.includes('0,2|0,3') && knownIds.includes('-1,1|0,1'));
  for (const id of ['-1,2|0,2', '0,2|0,3']) {
    assert.ok(known.bridges.includes('data-psb-edge="' + id + '"'), id + ' 记忆桥应渲染');
  }
  assert.ok(known.bridges.includes('opacity=".72"'));
  assert.equal(count(known.bridges, /opacity="\.72"/g), 2, '两条记忆桥应降低不透明度');
  assert.equal(count(known.bridges, /psb-hp-plate/g), 1, '仅可见桥显示实时耐久点');
  assert.ok(known.bridges.includes('psb-remembered'));
  assert.ok(!known.water.includes('data-psb-edge="-1,-2|0,-3"'), '完全未知的桥不应出现在 known 模式');
  validateSvg(known.svg, 'known board');
  assert.notEqual(known.water, res.water);
  assert.notEqual(known.keys.water, res.keys.water);
  // 只给 seen 时默认 visibility=known
  const seenOnly = UI.renderBoard({ edges: BASE.edges, bridgeHp: BASE.bridgeHp, seen: fog.seen, center: BASE.center, shape: BASE.shape });
  assert.equal(seenOnly.visibility, 'known');
  assert.equal(seenOnly.stats.shown, knownIds.length);
});

test('空输入 / 缺 center / 无河地图安全返回空图层', () => {
  for (const input of [{}, { center }, { center, edges: [] }, { center, edges: {}, waterLevel: 'high' }]) {
    const res = UI.renderBoard(input);
    assert.ok(res.svg.startsWith('<g class="psb-board'));
    validateSvg(res.svg, 'empty board');
    assert.equal(res.hotspotSvg, '');
    assert.equal(res.stats.shown, 0);
    assert.equal(res.hotspots.list.length, 0);
    assert.ok(UI.renderMinimap(input).svg.startsWith('<g class="psb-layer psb-mini'));
  }
  // 有边但没有 center：不抛错、不输出非法数值
  const res = UI.renderBoard({ edges: { '0,0|1,0': { type: 'wood' } } });
  validateSvg(res.svg, 'no center board');
  assert.equal(count(res.bridges, /psb-bridge /g), 0);
  assert.equal(res.states.length, 1);
});

test('渲染保持确定性，且与 edges 键顺序无关', () => {
  const a = UI.renderBoard(BASE);
  const reversed = {};
  for (const k of Object.keys(BASE.edges).reverse()) reversed[k] = BASE.edges[k];
  const hpRev = {};
  for (const k of Object.keys(BASE.bridgeHp).reverse()) hpRev[k] = BASE.bridgeHp[k];
  const b = UI.renderBoard(Object.assign({}, BASE, { edges: reversed, bridgeHp: hpRev }));
  assert.equal(a.svg, b.svg);
  assert.deepEqual(a.keys, b.keys);
  assert.deepEqual(a.stats, b.stats);
  // 重复调用逐字节一致
  assert.equal(UI.renderBoard(BASE).svg, a.svg);
  const h1 = UI.renderBoard(HIGH), h2 = UI.renderBoard(HIGH);
  assert.equal(h1.svg, h2.svg);
});

test('XSS / 非法边 ID：输出转义，不产生可执行属性', () => {
  const evil = {
    edges: [{
      id: '<img src=x onerror=alert(1)>', a: 'a"b', b: 'c<d', baseType: 'wood', hp: 2, maxHp: 2,
      p0: [0, 0], p1: [0, 30]
    }],
    center: () => null, shape: UI.DEFAULT_SHAPE
  };
  const res = UI.renderBoard(evil);
  assert.ok(!res.bridges.includes('<img'), 'raw <img leaked');
  assert.ok(res.bridges.includes('&lt;img src=x onerror=alert(1)&gt;'));
  validateSvg(res.svg, 'xss board');
  const hs = UI.buildHotspots(Object.assign({}, evil, { mode: 'inspect', scale: 1 }));
  assert.equal(hs.list.length, 1);
  assert.ok(!hs.svg.includes('<img'));
  validateSvg(hs.svg, 'xss hotspots');
  const sum = UI.bridgeSummary(res.states[0], { playerPos: 'a"b' });
  validateHtml(sum.html, 'xss tip');
  assert.ok(sum.html.includes('&lt;img'));
});

/* ================================================================== 5. 热点 */

section('桥梁热点（热区 / 命中 / 状态）');

const AIM = Object.assign({}, BASE, { mode: 'aim', scale: 0.8, selectedEdgeId: '0,0|1,0', preview: { edgeId: '0,0|1,0', hpAfter: 0 }, playerPos: '0,0' });

test('aim：只对完好/受损的已知桥生成（断桥/塌陷不可瞄准）', () => {
  const hs = UI.buildHotspots(AIM);
  assert.equal(hs.mode, 'aim');
  assert.deepEqual(hs.list.map(h => h.edgeId).sort(), ['-1,-2|0,-3', '-1,2|0,2', '0,-2|1,-2', '0,0|1,0'].sort());
  for (const id of ['0,-2|0,-3', '0,2|0,3']) assert.ok(!hs.byId[id], id + ' 断桥不应可瞄准');
  assert.equal(hs.list.length, 4);
  const sel = hs.byId['0,0|1,0'];
  assert.equal(sel.selected, true);
  assert.equal(sel.hpAfter, 0); assert.equal(sel.delta, -1);
  assert.equal(sel.hpText, '1 → 0');
  assert.ok(sel.hint.includes('预计耐久'));
  const untouched = hs.byId['0,-2|1,-2'];
  assert.equal(untouched.selected, false); assert.equal(untouched.hpAfter, null);
  assert.equal(untouched.hpText, '2 / 2');
  for (const h of hs.list) {
    assert.equal(h.mode, 'aim'); assert.equal(h.shape, 'circle');
    assert.ok(h.tone); assert.ok(h.aria.includes('点选为预判目标') || h.aria.includes('预计耐久'));
    assert.equal(h.x, h.cx - h.r); assert.equal(h.y, h.cy - h.r);
    assert.equal(h.w, h.r * 2); assert.equal(h.h, h.r * 2);
  }
});

test('热点尺寸：各屏幕缩放下 ≥ 48×44 CSS px（实际 56×56）', () => {
  const scales = [0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.6, 2, 3];
  let prevR = Infinity;
  for (const scale of scales) {
    const hs = UI.buildHotspots(Object.assign({}, BASE, { mode: 'aim', scale }));
    assert.ok(hs.list.length === 4);
    for (const h of hs.list) {
      assert.ok(h.w * h.scale >= 48 - 1e-9, `scale ${scale}: w*scale=${h.w * h.scale}`);
      assert.ok(h.h * h.scale >= 44 - 1e-9, `scale ${scale}: h*scale=${h.h * h.scale}`);
      assert.ok(h.pxDiameter >= 48 - 1e-9, 'pxDiameter ' + h.pxDiameter);
      approx(h.w * h.scale, h.pxDiameter, 1e-6);
      approx(h.h * h.scale, h.pxDiameter, 1e-6);
      assert.ok(h.r <= prevR + 1e-9, '缩放越大热区世界半径应越小');
    }
    prevR = hs.radius;
  }
  // 缺省 scale 也必须满足 48×44
  const dflt = UI.buildHotspots(Object.assign({}, BASE, { mode: 'aim', scale: undefined }));
  assert.equal(dflt.scale, UI.DEFAULT_SCALE);
  for (const h of dflt.list) { assert.ok(h.w * dflt.scale >= 48 && h.h * dflt.scale >= 44); }
});

test('热点 SVG：合法、带 data 属性、命中圈可点；外层不拦截普通点击', () => {
  const hs = UI.buildHotspots(AIM);
  validateSvg(hs.svg, 'hotspots aim');
  assert.ok(hs.svg.startsWith('<g class="psb-hotspots psb-hotspots-aim"'));
  assert.ok(hs.svg.includes('pointer-events="none"'), '外层应不拦截');
  assert.equal(count(hs.svg, /class="psb-hotspot /g), hs.list.length);
  assert.equal(count(hs.svg, /data-psb-edge="/g), 4);
  assert.equal(count(hs.svg, /data-psb-mode="aim"/g), hs.list.length + 1); // 4 个热点 + 外层组
  assert.ok(hs.svg.includes('data-psb-edge="0,0|1,0"') && hs.svg.includes('data-psb-state="damaged"'));
  assert.ok(hs.svg.includes('role="button"') && hs.svg.includes('aria-label='));
  assert.equal(count(hs.svg, /class="psb-hotspot-hit"/g), 4);
  assert.ok(hs.svg.includes('pointer-events="all"'), '命中圈必须接收事件');
  assert.ok(hs.svg.includes('psb-hotspot-ring') && hs.svg.includes('psb-hotspot-glow'));
  assert.ok(hs.svg.includes('psb-selected'));
  assert.ok(hs.svg.includes('<title>'));
  // renderBoard 在 aim 模式下把热点放进 hotspotSvg/overlay，而不是 mid
  const res = UI.renderBoard(AIM);
  assert.equal(res.hotspotSvg, hs.svg);
  assert.ok(res.mid.includes('psb-selected'));
  assert.ok(res.mid.includes('psb-preview'));
  assert.equal(res.overlay, res.mid + res.hotspotSvg);
  validateSvg(res.svg, 'aim board');
  assert.ok(count(res.svg, /class="psb-hotspot /g) >= 4);
});

test('mode=off：完全不出热点，不影响普通地块点击', () => {
  const res = UI.renderBoard(Object.assign({}, BASE, { mode: 'off' }));
  assert.equal(res.hotspots.mode, 'off');
  assert.equal(res.hotspots.list.length, 0);
  assert.equal(res.hotspotSvg, '');
  assert.ok(!res.svg.includes('psb-hotspot'));
  const off2 = UI.buildHotspots(Object.assign({}, AIM, { mode: '' }));
  assert.equal(off2.mode, 'off'); assert.equal(off2.list.length, 0); assert.equal(off2.svg, '');
  const bogus = UI.buildHotspots(Object.assign({}, AIM, { mode: 'nonsense' }));
  assert.equal(bogus.mode, 'off');
});

test('repair：仅与 playerPos 相邻、需修复且未塌的桥', () => {
  const p0 = UI.buildHotspots(Object.assign({}, BASE, { mode: 'repair', playerPos: '0,0', scale: 0.8 }));
  assert.deepEqual(p0.list.map(h => h.edgeId), ['0,0|1,0']);
  const h = p0.list[0];
  assert.equal(h.repairEligible, true); assert.equal(h.repairCost, 1); assert.equal(h.damaged, true);
  assert.ok(h.hint.includes('抢修'));

  const p1 = UI.buildHotspots(Object.assign({}, BASE, { mode: 'repair', playerPos: '1,0', scale: 0.8 }));
  assert.deepEqual(p1.list.map(h => h.edgeId), ['0,0|1,0']);

  const p2 = UI.buildHotspots(Object.assign({}, BASE, { mode: 'repair', playerPos: '0,2', scale: 0.8 }));
  assert.deepEqual(p2.list.map(h => h.edgeId).sort(), ['-1,2|0,2', '0,2|0,3'].sort());
  assert.equal(p2.byId['-1,2|0,2'].repairCost, 2);
  assert.equal(p2.byId['0,2|0,3'].broken, true);
  assert.equal(p2.byId['0,2|0,3'].repairEligible, true);

  // 无人 / 远处 → 空
  assert.equal(UI.buildHotspots(Object.assign({}, BASE, { mode: 'repair' })).list.length, 0);
  assert.equal(UI.buildHotspots(Object.assign({}, BASE, { mode: 'repair', playerPos: '3,3' })).list.length, 0);
  // 完好桥不出现
  assert.ok(!p2.list.some(h => h.edgeId === '-1,-2|0,-3'));
});

test('repair：端点塌陷的桥不可抢修；hotspotIds 白名单可交给 F.workTarget 决定', () => {
  const input = { edges: { '0,0|1,0': { type: 'wood' } }, bridgeHp: { '0,0|1,0': 0 }, lost: ['0,0'], center, mode: 'repair', playerPos: '0,0', scale: 0.8 };
  assert.equal(UI.buildHotspots(input).list.length, 0);
  assert.equal(UI.buildHotspots(Object.assign({}, input, { lost: [] })).list.length, 1);
  const list = UI.buildHotspots(Object.assign({}, BASE, { mode: 'repair', playerPos: '0,0', scale: 0.8, hotspotIds: ['-1,2|0,2', '0,2|0,3'] }));
  assert.deepEqual(list.list.map(h => h.edgeId).sort(), ['-1,2|0,2', '0,2|0,3'].sort(), '显式 hotspotIds 应绕过相邻推断');
  const aimIds = UI.buildHotspots(Object.assign({}, BASE, { mode: 'aim', scale: 0.8, hotspotIds: ['0,0|1,0', '0,2|0,3'] }));
  assert.deepEqual(aimIds.list.map(h => h.edgeId), ['0,0|1,0'], 'aim 即使白名单含断桥也要排除');
});

test('inspect：所有已知桥（含断桥/塌陷）；未知桥不泄漏', () => {
  const all = UI.buildHotspots(Object.assign({}, BASE, { mode: 'inspect', scale: 0.8 }));
  assert.equal(all.list.length, 6);
  assert.ok(all.byId['0,2|0,3'].broken && all.byId['0,-2|0,-3'].broken);
  assert.equal(all.byId['0,2|0,3'].stateName, 'broken');
  assert.equal(all.byId['0,2|0,3'].stateText, '已断');
  const collapsed = { edges: { '0,0|1,0': { type: 'wood' } }, bridgeHp: { '0,0|1,0': 2 }, lost: ['1,0'], center, mode: 'inspect', scale: 0.8 };
  const cs = UI.buildHotspots(collapsed);
  assert.equal(cs.list.length, 1);
  assert.equal(cs.list[0].stateName, 'collapsed');
  assert.equal(cs.list[0].stateText, '对岸已塌陷');
  assert.equal(cs.list[0].repairEligible, false);
  // 未知（seen 只含 0,0）→ 只剩 0,0|1,0
  const limited = UI.buildHotspots(Object.assign({}, BASE, { mode: 'inspect', scale: 0.8, vis: [], seen: ['0,0'] }));
  assert.deepEqual(limited.list.map(h => h.edgeId), ['0,0|1,0']);
  const limited2 = UI.buildHotspots(Object.assign({}, BASE, { mode: 'inspect', scale: 0.8, vis: [], seen: ['0,-2', '1,-2'] }));
  assert.deepEqual(limited2.list.map(h => h.edgeId).sort(), ['0,-2|0,-3', '0,-2|1,-2'].sort());
  // 白名单
  const wl = UI.buildHotspots(Object.assign({}, BASE, { mode: 'inspect', scale: 0.8, hotspotIds: ['0,2|0,3'] }));
  assert.deepEqual(wl.list.map(h => h.edgeId), ['0,2|0,3']);
  validateSvg(all.svg, 'inspect hotspots');
});

test('记忆桥的热点：耐久未知、记忆提示；可见性不破坏 aim', () => {
  const fogAim = Object.assign({}, BASE, { mode: 'aim', scale: 0.8, vis: ['0,0'], seen: ['0,0', '1,0', '-1,2', '0,2', '-1,-2', '0,-3'] });
  const hs = UI.buildHotspots(fogAim);
  assert.ok(hs.byId['0,0|1,0'], '可见桥应在');
  assert.equal(hs.byId['0,0|1,0'].hpKnown, true); assert.equal(hs.byId['0,0|1,0'].hpText, '1 / 2');
  const knownOnly = hs.byId['-1,2|0,2'];
  assert.ok(knownOnly, '已知但不可见的桥仍可预判瞄准');
  assert.equal(knownOnly.remembered, true); assert.equal(knownOnly.hpKnown, false);
  assert.equal(knownOnly.hpText, '耐久未知');
  assert.ok(knownOnly.aria.includes('记忆信息'));
  assert.ok(knownOnly.hint.includes('点选为预判目标'));
  // 不在 seen 内的桥绝不出热点
  const secret = UI.buildHotspots(Object.assign({}, BASE, { mode: 'aim', scale: 0.8, vis: [], seen: ['0,0'] }));
  assert.deepEqual(secret.list.map(h => h.edgeId), ['0,0|1,0']);
  // preview + 未知耐久 → 不泄漏实时值
  const pv = UI.buildHotspots(Object.assign({}, fogAim, { preview: { edgeId: '-1,2|0,2', hpAfter: 0 } }));
  assert.equal(pv.byId['-1,2|0,2'].hpText, '耐久未知');
  assert.ok(pv.byId['-1,2|0,2'].hint.includes('预计耐久'));
  validateSvg(hs.svg, 'fog aim hotspots');
});

test('hotspotsAt：命中 / 未命中 / 最近优先 / 多目标歧义', () => {
  const hs = UI.buildHotspots(AIM);
  const h = hs.byId['0,0|1,0'];
  assert.deepEqual(UI.hotspotsAt(hs, h.cx, h.cy).map(x => x.edgeId), ['0,0|1,0']);
  assert.equal(UI.hotspotAt(hs, { x: h.cx + h.r * 0.9, y: h.cy }).edgeId, '0,0|1,0');
  assert.equal(UI.hotspotAt(hs, [h.cx - h.r * 0.9, h.cy + 1]).edgeId, '0,0|1,0');
  assert.equal(UI.hotspotsAt(hs, h.cx + h.r + 3, h.cy).length, 0);
  assert.equal(UI.hotspotsAt(hs, NaN, 0).length, 0);
  assert.equal(UI.hotspotAt(hs, 99999, 99999), null);
  // 手工重叠列表 → 返回多个，由调用方做二次选择
  const fake = [
    { edgeId: 'x', cx: 0, cy: 0, r: 30, hpText: '1 / 2' },
    { edgeId: 'y', cx: 20, cy: 0, r: 30, hpText: '2 / 2' }
  ];
  const hits = UI.hotspotsAt(fake, 15, 0);
  assert.deepEqual(hits.map(hh => hh.edgeId), ['y', 'x']);
  assert.equal(UI.hotspotAt(fake, [4, 0]).edgeId, 'x');
  // 每个热点中心都能命中自己
  for (const item of hs.list) {
    const got = UI.hotspotsAt(hs, item.cx, item.cy).map(x => x.edgeId);
    assert.ok(got.includes(item.edgeId), item.edgeId + ' 中心未命中');
  }
});

/* ================================================================== 6. 路径 */

section('移动预览：渡河标识 / 费用 / 阻断');

const ROUTE_OK = { from: '-1,1', path: ['0,1', '1,0', '1,1', '0,2', '-1,2'] };

test('routeInfo：浅滩 +2 AP、石桥 +0 AP、合计正确', () => {
  const info = UI.routeInfo(Object.assign({}, BASE, { route: ROUTE_OK }));
  assert.ok(info);
  assert.deepEqual(info.crossings.map(c => c.edgeId), ['-1,1|0,1', '-1,2|0,2']);
  assert.deepEqual(info.labels, ['浅滩 +2 AP', '石桥 +0 AP']);
  assert.deepEqual(info.shortLabels, ['浅滩 +2', '石桥 +0']);
  assert.equal(info.extraCost, 2); assert.equal(info.totalExtraCost, 2);
  assert.equal(info.blocked, false); assert.equal(info.reason, '');
  assert.equal(info.summary, '渡河：浅滩 +2 AP · 石桥 +0 AP · 合计 +2 AP');
  assert.equal(info.text, info.summary);
  const shoal = info.crossings[0];
  assert.equal(shoal.kind, 'shoal'); assert.equal(shoal.cost, 2); assert.equal(shoal.extraCost, 2); assert.equal(shoal.tone, 'shoal');
  assert.equal(shoal.blocked, false); assert.equal(shoal.from, '-1,1'); assert.equal(shoal.to, '0,1');
  assert.ok(shoal.x === 0 && shoal.y === 59);
  const stone = info.crossings[1];
  assert.equal(stone.kind, 'stone'); assert.equal(stone.cost, 0); assert.equal(stone.tone, 'stone');
  assert.equal(stone.from, '0,2'); assert.equal(stone.to, '-1,2'); // 注意行进方向
});

test('routeInfo：涨水使常开浅滩 2 → 3（暴雨）/ 4（风暴）；桥梁保持 0', () => {
  const rain = UI.routeInfo(Object.assign({}, HIGH, { route: ROUTE_OK }));
  assert.equal(rain.extraCost, 3);
  assert.deepEqual(rain.labels, ['浅滩 +3 AP', '石桥 +0 AP']);
  assert.equal(rain.crossings[0].tone, 'high');
  assert.equal(rain.summary, '渡河：浅滩 +3 AP · 石桥 +0 AP · 合计 +3 AP');
  const storm = UI.routeInfo(Object.assign({}, STORM, { route: ROUTE_OK }));
  assert.equal(storm.extraCost, 4);
  assert.deepEqual(storm.labels, ['浅滩 +4 AP', '石桥 +0 AP']);
  // 普通水位下即使 weather 传 rain，也按 waterLevel=normal 结算 2
  const odd = UI.routeInfo(Object.assign({}, BASE, { weather: 'rain', route: ROUTE_OK }));
  assert.equal(odd.extraCost, 2);
});

test('routeInfo：可涨水浅滩在涨水时封闭（平水可涉）', () => {
  const route = { from: '0,-1', path: ['1,-2'] };
  const normal = UI.routeInfo(Object.assign({}, BASE, { route }));
  assert.equal(normal.blocked, false); assert.equal(normal.extraCost, 2);
  assert.equal(normal.crossings[0].tone, 'shoal');
  const high = UI.routeInfo(Object.assign({}, HIGH, { route }));
  assert.equal(high.blocked, true);
  assert.equal(high.reason, 'highwater');
  assert.equal(high.reasonText, '涨水封滩');
  assert.equal(high.extraCost, null);
  assert.equal(high.crossings[0].blocked, true);
  assert.equal(high.crossings[0].label, '涨水封滩');
  assert.equal(high.crossings[0].cost, null);
  assert.equal(high.summary, '无法通行 · 涨水封滩');
  assert.equal(high.crossings[0].reasonText, '涨水封滩');
});

test('routeInfo：断桥 / 主河 / 端点塌陷的阻断原因', () => {
  const broken = UI.routeInfo(Object.assign({}, BASE, { route: { from: '0,2', path: ['0,3'] } }));
  assert.equal(broken.blocked, true); assert.equal(broken.reason, 'broken');
  assert.equal(broken.reasonText, '断桥无法通行');
  assert.equal(broken.crossings[0].label, '断桥'); assert.equal(broken.crossings[0].tone, 'blocked');
  assert.equal(broken.summary, '无法通行 · 断桥无法通行');

  const river = UI.routeInfo(Object.assign({}, BASE, { route: { from: '0,1', path: ['0,0'] } }));
  assert.equal(river.blocked, true); assert.equal(river.reason, 'river');
  assert.equal(river.crossings[0].label, '主河'); assert.equal(river.reasonText, '主河阻断');
  assert.equal(river.summary, '无法通行 · 主河阻断');

  const collapsed = UI.routeInfo(Object.assign({}, BASE, { lost: ['0,0'], route: { from: '0,0', path: ['1,0'] } }));
  assert.equal(collapsed.blocked, true); assert.equal(collapsed.reason, 'collapsed');
  assert.equal(collapsed.crossings[0].label, '桥不可用');
  assert.equal(collapsed.reasonText, '对岸已塌陷');
  assert.equal(collapsed.summary, '无法通行 · 对岸已塌陷');
});

test('routeInfo：未经过边界 / 空 route / 缺 route', () => {
  const none = UI.routeInfo(Object.assign({}, BASE, { route: { from: '1,0', path: ['1,1'] } }));
  assert.equal(none.crossings.length, 0);
  assert.equal(none.extraCost, 0); assert.equal(none.blocked, false);
  assert.equal(none.summary, '未经过边界 · 不另收费');
  assert.equal(UI.routeInfo(BASE), null);
  assert.equal(UI.routeInfo({ route: null }), null);
  // 兼容 {cells} 与顶层 path 别名
  const c = UI.routeInfo({ edges: BASE.edges, bridgeHp: BASE.bridgeHp, center, route: { cells: ['4,4', '4,5', '4,6'] } });
  assert.ok(c);
  assert.equal(c.crossings.length >= 0, true);
});

test('routeInfo：crossedEdges（id 或 edgeRouteInfo 行）可覆盖推导顺序', () => {
  const input = Object.assign({}, BASE, {
    route: {
      from: '-1,1', path: ['0,1', '1,0'],
      crossedEdges: ['-1,2|0,2', { id: '-1,1|0,1', kind: 'shoal', cost: 2, from: '-1,1', to: '0,1' }]
    }
  });
  const info = UI.routeInfo(input);
  assert.deepEqual(info.crossings.map(c => c.edgeId), ['-1,2|0,2', '-1,1|0,1']);
  assert.equal(info.extraCost, 2);
  assert.equal(info.blocked, false);
  assert.equal(info.crossings[0].kind, 'stone');
  assert.equal(info.crossings[1].from, '-1,1');
  assert.equal(info.crossings[1].to, '0,1');
});

test('renderRouteOverlay：徽标让开桥面/踏石、互不重叠、文字与费用正确', () => {
  const input = Object.assign({}, BASE, { route: ROUTE_OK });
  const out = UI.renderRouteOverlay(input);
  assert.equal(out.markers.length, 2);
  assert.equal(out.info.blocked, false);
  validateSvg(out.svg, 'route markers');
  assert.ok(out.svg.includes('pointer-events="none"'));
  assert.equal(count(out.svg, /class="psb-route-marker /g), 2);
  assert.equal(count(out.svg, /class="psb-route-marker[^"]*psb-route-blocked/g), 0);
  const g1 = edgePoint('-1,1|0,1'), g2 = edgePoint('-1,2|0,2');
  for (const [i, g] of [g1, g2].entries()) {
    const m = out.markers[i];
    const d = Math.hypot(m.x - g.mx, m.y - g.my);
    assert.ok(d >= 30, `徽标 ${i} 应离开桥/浅滩中点（实际 ${d.toFixed(1)}）`);
    assert.equal(m.edgeId, out.info.crossings[i].edgeId);
    assert.equal(m.edgeX, g.mx); assert.equal(m.edgeY, g.my);
    assert.ok(m.x - m.w / 2 > -405 && m.x + m.w / 2 < 405, '徽标应在画布内');
  }
  // 徽标彼此不重叠
  const [a, b] = out.markers;
  const overlap = Math.abs(a.x - b.x) < (a.w + b.w) / 2 && Math.abs(a.y - b.y) < (a.h + b.h) / 2;
  assert.equal(overlap, false, '路径徽标互相重叠');
  // 默认短标签；routeLabels:full 使用完整标签
  assert.ok(out.svg.includes('>浅滩 +2<'));
  assert.ok(out.svg.includes('>石桥 +0<'));
  const full = UI.renderRouteOverlay(Object.assign({}, input, { routeLabels: 'full' }));
  assert.ok(full.svg.includes('>浅滩 +2 AP<'));
  assert.ok(full.svg.includes('>石桥 +0 AP<'));
  assert.notEqual(full.info, null);
  assert.ok(full.svg.length > out.svg.length);
  // 桥面本身没有被徽标盖住：徽标中心不是边中点
  assert.ok(Math.abs(out.markers[0].x - 0) + Math.abs(out.markers[0].y - 59) > 20);
});

test('renderRouteOverlay：阻断原因徽标（封滩 / 断桥 / 主河）', () => {
  const flood = UI.renderRouteOverlay(Object.assign({}, HIGH, { route: { from: '0,-1', path: ['1,-2'] } }));
  validateSvg(flood.svg, 'blocked route');
  assert.equal(flood.markers.length, 1);
  assert.equal(flood.markers[0].text, '涨水封滩');
  assert.equal(flood.markers[0].blocked, true);
  assert.equal(flood.markers[0].tone, 'blocked');
  assert.ok(flood.svg.includes('psb-route-blocked'));
  assert.ok(flood.svg.includes('data-psb-route-blocked="1"'));
  const broken = UI.renderRouteOverlay(Object.assign({}, BASE, { route: { from: '0,2', path: ['0,3'] } }));
  assert.equal(broken.markers[0].text, '断桥');
  assert.equal(broken.info.summary, '无法通行 · 断桥无法通行');
  const river = UI.renderRouteOverlay(Object.assign({}, BASE, { route: { from: '0,1', path: ['0,0'] } }));
  assert.equal(river.markers[0].text, '主河');
  // 无 crossing → 空串
  const none = UI.renderRouteOverlay(Object.assign({}, BASE, { route: { from: '1,0', path: ['1,1'] } }));
  assert.equal(none.svg, ''); assert.equal(none.markers.length, 0); assert.ok(none.info);
  // 无 route → info null
  assert.deepEqual(UI.renderRouteOverlay(BASE), { svg: '', markers: [], info: null });
});

test('reasonLabel / 水位标签', () => {
  assert.equal(UI.reasonLabel('river'), '主河阻断');
  assert.equal(UI.reasonLabel('broken'), '断桥无法通行');
  assert.equal(UI.reasonLabel('highwater'), '涨水封滩');
  assert.equal(UI.reasonLabel('collapsed'), '对岸已塌陷');
  assert.equal(UI.reasonLabel(''), '');
  assert.equal(UI.reasonLabel('wat'), '');
  assert.equal(UI.waterLabel({ waterLevel: 'normal' }), '正常水位');
  assert.equal(UI.waterLabel({ waterLevel: 'high', weather: 'rain' }), '涨水 · 暴雨');
  assert.equal(UI.waterLabel({ waterLevel: 'high', weather: 'storm' }), '涨水 · 灵能风暴');
  assert.equal(UI.waterLabel({ waterLevel: 'high' }), '涨水');
});

/* ================================================================== 7. 摘要 / 提示框 */

section('桥梁摘要 / 长按提示框');

const WOOD_DMG = { id: '0,0|1,0', a: '0,0', b: '1,0', kind: 'wood', baseType: 'wood', hp: 1, maxHp: 2, damaged: true, broken: false, passable: true, cost: 0, blocked: false, reason: '', flood: false, weather: '', waterLevel: 'normal', endpointLost: false };
const WOOD_FULL = Object.assign({}, WOOD_DMG, { hp: 2, damaged: false });
const WOOD_BROKEN = Object.assign({}, WOOD_DMG, { hp: 0, kind: 'broken', damaged: false, broken: true, passable: false, cost: Infinity, blocked: true, reason: 'broken' });
const STONE_DMG = Object.assign({}, WOOD_DMG, { kind: 'stone', baseType: 'stone', hp: 2, maxHp: 4, damaged: true });
const RIVER_RAW = { id: '0,0|1,-1', a: '0,0', b: '1,-1', kind: 'river', baseType: 'river', hp: 0, maxHp: 0, damaged: false, broken: false, passable: false, cost: Infinity, blocked: true, reason: 'river', flood: false, weather: '', waterLevel: 'normal', endpointLost: false };

test('bridgeSummary：受损木桥的耐久、抢修、预计变化与文字', () => {
  const sum = UI.bridgeSummary(WOOD_DMG, { playerPos: '0,0', preview: { edgeId: '0,0|1,0', hpAfter: 0 } });
  assert.ok(sum);
  assert.equal(sum.title, '木桥 · 受损');
  assert.equal(sum.stateText, '受损'); assert.equal(sum.stateName, 'damaged');
  assert.equal(sum.label, '木桥');
  assert.equal(sum.hp, 1); assert.equal(sum.maxHp, 2); assert.equal(sum.hpText, '1 / 2'); assert.equal(sum.hpLabel, '耐久 1 / 2');
  assert.equal(sum.hpKnown, true); assert.equal(sum.hpChange, '1 → 0');
  assert.ok(sum.preview); assert.equal(sum.preview.hpAfter, 0); assert.equal(sum.preview.delta, -1);
  assert.equal(sum.passable, true); assert.equal(sum.costText, '通过不另收 AP');
  assert.equal(sum.repair.needed, true); assert.equal(sum.repair.eligible, true); assert.equal(sum.repair.cost, 1); assert.equal(sum.repair.adjacent, true);
  assert.ok(sum.lines.some(l => l.includes('抢修：可用')));
  assert.ok(sum.text.includes('耐久 1 / 2'));
  assert.ok(sum.html.includes('预计耐久 1 → 0'));
  assert.ok(sum.aria.includes('可抢修'));
  validateHtml(sum.html, 'wood tip');
  assert.equal(count(sum.html, /class="psb-tip-pip on"/g), 1);
  assert.equal(count(sum.html, /class="psb-tip-pip"/g), 1);
  assert.equal(UI.bridgeTooltipHTML(WOOD_DMG, { playerPos: '0,0' }), UI.bridgeSummary(WOOD_DMG, { playerPos: '0,0' }).html);
  assert.equal(UI.edgeTooltipHTML(WOOD_DMG, { playerPos: '0,0' }), UI.bridgeTooltipHTML(WOOD_DMG, { playerPos: '0,0' }));
});

test('bridgeSummary：抢修资格（距离 / 满耐久 / 断桥 / 塌陷 / 外部否决）', () => {
  const far = UI.bridgeSummary(WOOD_DMG, { playerPos: '9,9' });
  assert.equal(far.repair.eligible, false); assert.equal(far.repair.reason, '需站在桥的任一端点');
  assert.ok(far.html.includes('需站在桥的任一端点'));
  const noPos = UI.bridgeSummary(WOOD_DMG, {});
  assert.equal(noPos.repair.eligible, false);
  const full = UI.bridgeSummary(WOOD_FULL, { playerPos: '0,0' });
  assert.equal(full.repair.needed, false); assert.equal(full.repair.eligible, false);
  assert.equal(full.repair.reason, '桥面完好，无需抢修');
  assert.equal(full.html.includes('无需抢修'), true);
  const broken = UI.bridgeSummary(WOOD_BROKEN, { playerPos: '1,0' });
  assert.equal(broken.title, '断桥 · 木桥');
  assert.equal(broken.stateText, '已断');
  assert.equal(broken.repair.eligible, true); assert.equal(broken.repair.needed, true);
  assert.equal(broken.passable, false); assert.equal(broken.reasonText, '断桥无法通行');
  assert.ok(broken.html.includes('断桥'));
  const stone = UI.bridgeSummary(STONE_DMG, { playerPos: '1,0' });
  assert.equal(stone.title, '石桥 · 受损'); assert.equal(stone.repair.cost, 2); assert.equal(stone.hpText, '2 / 4');
  // 塌陷
  const collapsedRaw = Object.assign({}, WOOD_FULL, { endpointLost: true, reason: 'collapsed', passable: false, cost: Infinity, blocked: true });
  const coll = UI.bridgeSummary(collapsedRaw, { playerPos: '0,0' });
  assert.equal(coll.title, '木桥 · 对岸已塌陷');
  assert.equal(coll.repair.eligible, false);
  assert.ok(coll.repair.reason.includes('塌陷'));
  assert.ok(coll.costText.includes('塌陷'));
  // 外部否决 / 强制
  const blocked = UI.bridgeSummary(WOOD_DMG, { playerPos: '0,0', repairBlocked: true, repairReason: '本轮将塌陷' });
  assert.equal(blocked.repair.eligible, false); assert.equal(blocked.repair.reason, '本轮将塌陷');
  const forced = UI.bridgeSummary(WOOD_DMG, { playerPos: '9,9', repairEligible: true });
  assert.equal(forced.repair.eligible, true);
  const denied = UI.bridgeSummary(WOOD_DMG, { playerPos: '0,0', repairEligible: false, repairReason: 'AP 不足' });
  assert.equal(denied.repair.eligible, false); assert.equal(denied.repair.reason, 'AP 不足');
  // 玩家对象也可
  assert.equal(UI.bridgeSummary(WOOD_DMG, { player: { pos: '0,0' } }).repair.eligible, true);
});

test('bridgeSummary：记忆桥隐藏实时耐久（耐久未知 + 记忆提示）', () => {
  const st = UI.normalizeEdges({ edges: { '0,0|1,0': { type: 'wood' } }, bridgeHp: { '0,0|1,0': 1 }, vis: ['0,1'], seen: ['0,0'] })[0];
  assert.equal(st.remembered, true); assert.equal(st.hpKnown, false);
  const sum = UI.bridgeSummary(st, { playerPos: '0,0' });
  assert.equal(sum.hpKnown, false);
  assert.equal(sum.hpText, '未知');
  assert.equal(sum.hpLabel, '耐久未知');
  assert.equal(sum.title, '木桥 · 受损');
  assert.ok(sum.html.includes('psb-tip-mem'));
  assert.ok(sum.html.includes('记忆中'));
  assert.ok(sum.html.includes('未知'));
  assert.equal(count(sum.html, /psb-tip-pip/g), 0, '记忆桥不应显示耐久点');
  assert.equal(sum.hpChange, '');
  // 记忆态 + preview 不泄漏旧数字
  const pv = UI.bridgeSummary(st, { preview: { edgeId: '0,0|1,0', hpAfter: 2 } });
  assert.equal(pv.hpText, '未知');
  assert.ok(pv.html.includes('预计耐久'));
  assert.ok(!pv.html.includes('1 / 2'));
  validateHtml(sum.html, 'remembered tip');
});

test('浅滩/主河的摘要与提示框（平水 / 涨水 / 封滩 / 风暴）', () => {
  const shoalRaw = { id: '0,0|0,1', a: '0,0', b: '0,1', kind: 'shoal', baseType: 'shoal', hp: 0, maxHp: 0, damaged: false, broken: false, passable: true, cost: 2, blocked: false, reason: '', flood: true, weather: '', waterLevel: 'normal', endpointLost: false };
  const normal = UI.boundarySummary(shoalRaw, { waterLevel: 'normal' });
  assert.equal(normal.title, '浅滩 · 可涉水');
  assert.equal(normal.costText, '涉水 +2 AP'); assert.equal(normal.cost, 2); assert.equal(normal.passable, true);
  assert.ok(normal.lines.some(l => l.includes('水声')));
  assert.equal(normal.repair, null);
  validateHtml(normal.html, 'shoal normal tip');
  assert.equal(UI.bridgeSummary(shoalRaw, { waterLevel: 'normal' }), null);
  assert.equal(UI.bridgeTooltipHTML(shoalRaw, { waterLevel: 'normal' }), '');
  assert.ok(UI.edgeTooltipHTML(shoalRaw, { waterLevel: 'normal' }).includes('psb-tip-shoal'));

  const closed = UI.boundarySummary(shoalRaw, { waterLevel: 'high', weather: 'rain' });
  assert.equal(closed.title, '浅滩 · 涨水封滩');
  assert.equal(closed.stateText, '涨水封滩');
  assert.equal(closed.costText, '不可通行 · 涨水封滩');
  assert.equal(closed.passable, false); assert.equal(closed.cost, null);
  assert.equal(closed.reason, 'highwater'); assert.equal(closed.reasonText, '涨水封滩');
  assert.ok(closed.html.includes('psb-tip-blocked'));
  assert.ok(closed.html.includes('涨水封滩'));
  validateHtml(closed.html, 'shoal closed tip');

  const openShoal = Object.assign({}, shoalRaw, { flood: false });
  delete openShoal.cost; // 静态/旧快照可能不带当前代价；由水位推导 3 / 4
  const openHigh = UI.boundarySummary(openShoal, { waterLevel: 'high', weather: 'rain' });
  assert.equal(openHigh.title, '浅滩 · 涨水可涉');
  assert.equal(openHigh.costText, '涉水 +3 AP'); assert.equal(openHigh.cost, 3);
  assert.ok(openHigh.html.includes('涨水'));
  const storm = UI.boundarySummary(openShoal, { waterLevel: 'high', weather: 'storm' });
  assert.equal(storm.costText, '涉水 +4 AP');

  const river = UI.boundarySummary(RIVER_RAW, {});
  assert.equal(river.title, '主河 · 不可通行');
  assert.equal(river.costText, '不可通行');
  assert.equal(river.reasonText, '主河阻断');
  validateHtml(river.html, 'river tip');
  assert.equal(UI.bridgeSummary(RIVER_RAW, {}), null);
});

test('提示框 HTML 安全：转义恶意 ID、标签配平、无脚本', () => {
  const evil = Object.assign({}, WOOD_DMG, { id: '<b>"x"&</b><script>alert(1)</script>' });
  const sum = UI.bridgeSummary(evil, { playerPos: '0,0' });
  assert.ok(sum.html.includes('&lt;b&gt;'));
  assert.ok(!sum.html.includes('<script'));
  assert.ok(!sum.html.includes('<b>"x"'));
  assert.ok(sum.html.includes('&quot;x&quot;'));
  validateHtml(sum.html, 'evil tip');
  const evil2 = UI.boundarySummary(Object.assign({}, RIVER_RAW, { id: '"><img src=x onerror=1>' }), {});
  validateHtml(evil2.html, 'evil river tip');
  assert.ok(!evil2.html.includes('<img'));
});

test('摘要函数不修改入参（含冻结对象）', () => {
  const raw = freezeDeep(clone(WOOD_DMG));
  const opts = freezeDeep({ playerPos: '0,0', preview: { edgeId: '0,0|1,0', hpAfter: 0 } });
  const before = snapshot(raw), obefore = snapshot(opts);
  const sum = UI.bridgeSummary(raw, opts);
  assert.ok(sum && sum.html);
  assert.equal(snapshot(raw), before);
  assert.equal(snapshot(opts), obefore);
  assert.equal(UI.bridgeSummary(null), null);
  assert.equal(UI.bridgeSummary({}), null);
});

/* ================================================================== 8. 小地图 */

section('小地图');

test('renderMinimap：合法 SVG、统计与桥/断桥/浅滩标记', () => {
  const m = UI.renderMinimap(BASE);
  validateSvg(m.svg, 'minimap');
  assert.ok(m.svg.startsWith('<g class="psb-layer psb-mini"'));
  assert.equal(m.svg.includes('data-psb-water-level="normal"'), true);
  assert.deepEqual(m.stats, { edges: 23, rivers: 14, shoals: 3, shoalsClosed: 0, wood: 3, stone: 3, broken: 2, collapsed: 0 });
  assert.equal(count(m.svg, /class="psb-mini-bridge /g), 6);
  assert.equal(count(m.svg, /psb-mini-broken/g), 2);
  assert.equal(count(m.svg, /class="psb-mini-shoal[ "]/g), 3);
  assert.equal(count(m.svg, /psb-mini-shoal-closed/g), 0);
  assert.ok(m.svg.includes('psb-mini-wood') && m.svg.includes('psb-mini-stone'));
  assert.ok(count(m.svg, /data-psb-mini-edge="/g) >= 9);
  const hi = UI.renderMinimap(HIGH);
  validateSvg(hi.svg, 'minimap high');
  assert.ok(hi.svg.includes('psb-high'));
  assert.equal(hi.stats.shoalsClosed, 1);
  assert.equal(count(hi.svg, /psb-mini-shoal-closed/g), 1);
  assert.ok(hi.svg.includes('psb-mini-shoal-high'));
  assert.notEqual(hi.svg, m.svg);
  assert.notEqual(hi.key, m.key);
});

test('renderMinimap：战争迷雾（默认 known；可显式 visible）', () => {
  const fog = Object.assign({}, BASE, { vis: ['0,0'], seen: ['0,0', '1,0', '0,1', '-1,1', '1,1', '0,2', '-1,2'] });
  const known = UI.renderMinimap(fog);
  const st = UI.normalizeEdges(fog);
  const knownStates = st.filter(s => s.known);
  assert.equal(known.stats.edges, knownStates.length);
  assert.equal(known.visibility, 'known');
  for (const id of ['-1,2|0,2', '0,2|0,3']) assert.ok(known.svg.includes('data-psb-mini-edge="' + id + '"'), id + ' 应出现在已知小地图');
  assert.ok(!known.svg.includes('data-psb-mini-edge="-1,-2|0,-3"'), '未知桥不应出现在小地图');
  const vis = UI.renderMinimap(Object.assign({}, fog, { visibility: 'visible' }));
  assert.equal(vis.stats.edges, 3);
  assert.ok(!vis.svg.includes('data-psb-mini-edge="-1,2|0,2"'));
  assert.equal(vis.stats.wood, 1);
  assert.ok(vis.svg.includes('data-psb-mini-edge="0,0|1,0"'));
  validateSvg(known.svg, 'minimap known fog');
  validateSvg(vis.svg, 'minimap visible fog');
  assert.notEqual(known.key, vis.key);
});

test('renderMinimap：缓存键与 layerKeys.mini 一致；hp 变化会更新断桥标记', () => {
  assert.equal(UI.renderMinimap(BASE).key, UI.layerKeys(BASE).mini);
  assert.equal(UI.renderMinimap(HIGH).key, UI.layerKeys(HIGH).mini);
  const changed = Object.assign({}, BASE, { bridgeHp: Object.assign({}, BASE.bridgeHp, { '0,0|1,0': 0 }) });
  const before = UI.renderMinimap(BASE), after = UI.renderMinimap(changed);
  assert.notEqual(before.key, after.key);
  assert.equal(after.stats.broken, 3);
  assert.ok(after.svg.includes('data-psb-mini-edge="0,0|1,0"'));
  assert.ok(after.svg.includes('psb-mini-broken'));
  assert.ok(UI.renderMinimap(changed).svg === after.svg);
});

/* ================================================================== 9. 缓存键 / 分层 */

section('缓存键 / 分层输出');

test('layerKeys 与 renderBoard.keys 一致；各键为非空稳定字符串', () => {
  const k1 = UI.layerKeys(BASE), k2 = UI.layerKeys(BASE);
  assert.deepEqual(k1, k2);
  for (const name of ['water', 'bridges', 'overlay', 'mini', 'all']) {
    assert.equal(typeof k1[name], 'string'); assert.ok(k1[name].length >= 3, name + ' key too short');
  }
  assert.equal(k1.all, UI.renderBoard(BASE).keys.all);
  assert.deepEqual(UI.renderBoard(BASE).keys, k1);
  assert.deepEqual(UI.renderBoard(HIGH).keys, UI.layerKeys(HIGH));
  assert.notEqual(k1.water, k1.bridges);
  assert.notEqual(k1.all, UI.renderBoard(HIGH).keys.all);
});

test('分段缓存：hp 变化只改 bridges/overlay/mini，不改 water', () => {
  const base = UI.layerKeys(BASE);
  const hp = UI.layerKeys(Object.assign({}, BASE, { bridgeHp: Object.assign({}, BASE.bridgeHp, { '0,0|1,0': 0 }) }));
  assert.equal(hp.water, base.water, '桥耐久变化不应迫使河道重画');
  assert.notEqual(hp.bridges, base.bridges);
  assert.notEqual(hp.overlay, base.overlay);
  assert.notEqual(hp.mini, base.mini);
  assert.notEqual(hp.all, base.all);
  // 水层 HTML 确实一致
  const a = UI.renderBoard(BASE), b = UI.renderBoard(Object.assign({}, BASE, { bridgeHp: Object.assign({}, BASE.bridgeHp, { '0,0|1,0': 0 }) }));
  assert.equal(a.water, b.water);
  assert.notEqual(a.bridges, b.bridges);
});

test('分段缓存：水位变化改 water/mini/overlay，不改 bridges', () => {
  const n = UI.layerKeys(BASE), h = UI.layerKeys(HIGH);
  assert.notEqual(n.water, h.water);
  assert.equal(n.bridges, h.bridges, '涨水不应迫使桥层重画');
  assert.notEqual(n.mini, h.mini);
  assert.notEqual(n.overlay, h.overlay);
  assert.equal(UI.renderBoard(BASE).bridges, UI.renderBoard(HIGH).bridges);
});

test('分段缓存：显示/记忆/视野变化影响对应键', () => {
  const fog = Object.assign({}, BASE, { vis: ['0,0'], seen: ['0,0', '1,0', '0,1', '-1,1', '1,1', '0,2', '-1,2'] });
  const kf = UI.layerKeys(fog), kk = UI.layerKeys(Object.assign({}, fog, { visibility: 'known' }));
  assert.notEqual(kf.water, UI.layerKeys(BASE).water);
  assert.notEqual(kf.bridges, UI.layerKeys(BASE).bridges);
  assert.notEqual(kf.mini, UI.layerKeys(BASE).mini);
  assert.notEqual(kk.water, kf.water);
  assert.notEqual(kk.bridges, kf.bridges);
  assert.equal(kk.mini, kf.mini, '小地图默认 known，与主图 visible/known 切换无关');
  assert.notEqual(kk.overlay, kf.overlay);
  // 同输入重复稳定
  assert.deepEqual(UI.layerKeys(fog), kf);
});

test('分段缓存：仅预览/热点/选中变化时只改 overlay', () => {
  const base = UI.layerKeys(BASE);
  const cases = [
    ['mode inspect', Object.assign({}, BASE, { mode: 'inspect', scale: 0.8 })],
    ['mode repair', Object.assign({}, BASE, { mode: 'repair', playerPos: '0,0', scale: 0.8 })],
    ['selected', Object.assign({}, BASE, { selectedEdgeId: '0,0|1,0' })],
    ['preview', Object.assign({}, BASE, { preview: { edgeId: '0,0|1,0', hpAfter: 0 } })],
    ['scale', Object.assign({}, BASE, { mode: 'inspect', scale: 1.2 })],
    ['route', Object.assign({}, BASE, { route: ROUTE_OK })],
    ['route full labels', Object.assign({}, BASE, { route: ROUTE_OK, routeLabels: 'full' })]
  ];
  for (const [name, input] of cases) {
    const k = UI.layerKeys(input);
    assert.equal(k.water, base.water, name + ' 不应改 water');
    assert.equal(k.bridges, base.bridges, name + ' 不应改 bridges');
    assert.notEqual(k.overlay, base.overlay, name + ' 应改 overlay');
    assert.equal(k.mini, base.mini, name + ' 不应改 mini');
  }
  // showHp 只改 bridges/overlay
  const nohp = UI.layerKeys(Object.assign({}, BASE, { showHp: false }));
  assert.equal(nohp.water, base.water); assert.notEqual(nohp.bridges, base.bridges); assert.notEqual(nohp.overlay, base.overlay);
});

test('分层函数 = renderBoard 对应字段（可独立缓存）', () => {
  const res = UI.renderBoard(AIM);
  assert.equal(UI.renderWaterLayer(AIM), res.water);
  assert.equal(UI.renderBridgeLayer(AIM), res.bridges);
  assert.equal(UI.renderOverlayLayer(AIM), res.overlay);
  assert.equal(res.under, '<g class="psb-under">' + res.water + res.bridges + '</g>');
  assert.equal(UI.renderWaterLayer(BASE), UI.renderBoard(BASE).water);
  assert.equal(UI.renderBridgeLayer(BASE), UI.renderBoard(BASE).bridges);
  // 单独调用 renderWaterLayer 不带热点/路径
  assert.ok(!UI.renderWaterLayer(AIM).includes('psb-hotspot'));
  assert.ok(UI.renderOverlayLayer(AIM).includes('psb-hotspot'));
});

test('缓存模拟：只重建变化层，拼出的画面与整组渲染一致', () => {
  const cache = { keys: null, water: '', bridges: '', overlay: '' };
  const rebuilt = { water: 0, bridges: 0 };
  function frame(input, renderOverlay) {
    const k = UI.layerKeys(input);
    if (!cache.keys || k.water !== cache.keys.water) { cache.water = UI.renderWaterLayer(input); rebuilt.water++; }
    if (!cache.keys || k.bridges !== cache.keys.bridges) { cache.bridges = UI.renderBridgeLayer(input); rebuilt.bridges++; }
    if (renderOverlay && (!cache.keys || k.overlay !== cache.keys.overlay)) cache.overlay = UI.renderOverlayLayer(input);
    if (!renderOverlay) cache.overlay = '';
    cache.keys = k;
    return '<g class="psb-under">' + cache.water + cache.bridges + '</g>' + cache.overlay;
  }
  const r1 = UI.renderBoard(BASE);
  const f1 = frame(BASE, false);
  assert.equal(f1, r1.under);
  assert.deepEqual(rebuilt, { water: 1, bridges: 1 });
  // 只改 hp：water 命中缓存，bridges 重建
  const hpChanged = Object.assign({}, BASE, { bridgeHp: Object.assign({}, BASE.bridgeHp, { '0,0|1,0': 0 }) });
  const f2 = frame(hpChanged, false);
  assert.equal(rebuilt.water, 1, 'water 应复用缓存');
  assert.equal(rebuilt.bridges, 2);
  assert.equal(cache.water, r1.water);
  assert.equal(cache.bridges, UI.renderBoard(hpChanged).bridges);
  assert.equal(f2, UI.renderBoard(hpChanged).under);
  // 再改水位（桥耐久保持 hpChanged）：water 重建，bridges 命中缓存
  const hpHigh = Object.assign({}, HIGH, { bridgeHp: hpChanged.bridgeHp });
  const f3 = frame(hpHigh, false);
  assert.equal(rebuilt.water, 2, '水位变化应重建 water');
  assert.equal(rebuilt.bridges, 2, 'bridges 应复用缓存');
  assert.equal(cache.bridges, UI.renderBoard(hpChanged).bridges);
  assert.equal(f3, UI.renderBoard(hpHigh).under);
  // 预览层独立
  const aim = Object.assign({}, BASE, { mode: 'aim', selectedEdgeId: '0,0|1,0', preview: { edgeId: '0,0|1,0', hpAfter: 0 }, route: ROUTE_OK, scale: 0.8 });
  const f4 = frame(aim, true);
  assert.equal(f4, UI.renderBoard(aim).under + UI.renderBoard(aim).overlay);
  const wBefore = rebuilt.water, bBefore = rebuilt.bridges;
  const aim2 = Object.assign({}, aim, { selectedEdgeId: '' });
  const f5 = frame(aim2, true);
  assert.equal(rebuilt.water, wBefore, '仅选中变化不应重建 water');
  assert.equal(rebuilt.bridges, bBefore, '仅选中变化不应重建 bridges');
  assert.equal(f5, UI.renderBoard(aim2).under + UI.renderBoard(aim2).overlay);
});

test('性能底线（宽松）：layerKeys 轻量、renderBoard 可接受', () => {
  const t0 = Date.now();
  for (let i = 0; i < 500; i++) UI.layerKeys(BASE);
  const tl = Date.now() - t0;
  const t1 = Date.now();
  for (let i = 0; i < 40; i++) UI.renderBoard(BASE);
  const tr = Date.now() - t1;
  assert.ok(tl < 2500, 'layerKeys 500 次过慢: ' + tl + 'ms');
  assert.ok(tr < 4000, 'renderBoard 40 次过慢: ' + tr + 'ms');
  // 记录在末尾输出，不作硬阈值（不同机器差异大）
  tests.timing = { layerKeys500: tl, renderBoard40: tr };
});

/* ================================================================== 10. 样张 / 演示 */

section('演示样张 / fixture');

test('demoBoard / demoSvg：合法、确定、包含全部状态', () => {
  const d = UI.demoBoard({ waterLevel: 'normal' });
  assert.ok(d.svg.startsWith('<g class="psb-demo-board">'));
  validateSvg(d.svg, 'demoBoard');
  assert.equal(d.viewBox.length, 4);
  assert.equal(d.input.waterLevel, 'normal');
  assert.equal(d.cells.length, 61);
  const doc = UI.demoSvg({ waterLevel: 'high', weather: 'rain' });
  validateSvg(doc, 'demoSvg', true);
  assert.ok(doc.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(doc.includes('role="img"'));
  assert.equal(UI.demoSvg({ waterLevel: 'high', weather: 'rain' }), doc, 'demoSvg 必须确定');
  // 两个水位都包含完整桥梁状态
  for (const wl of ['normal', 'high']) {
    const dd = UI.demoBoard({ waterLevel: wl });
    for (const frag of ['psb-broken', 'psb-damaged', 'psb-shoal', 'psb-hp-plate', 'psb-bridge']) assert.ok(dd.svg.includes(frag), wl + ' missing ' + frag);
  }
  // demoBoard 输入可直接再渲染
  const res = UI.renderBoard(d.input);
  assert.equal(res.stats.shown, 23);
  assert.equal(res.waterLevel, 'normal');
});

test('演示 fixture：写出 tests/boundary-ui82-demo.svg 并自检', () => {
  // 由下方 fixture 构建器生成（稍后定义）；本用例占位并在最后执行
  assert.equal(typeof buildFixture, 'function');
  const sheet = buildFixture();
  validateSvg(sheet, 'fixture sheet', true);
  assert.ok(sheet.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(sheet.includes('山河为界'));
  assert.ok(sheet.includes('psb-demo-board'));
  assert.ok(sheet.includes('psb-mini'));
  assert.ok(sheet.includes('psb-hotspot'));
  assert.ok(sheet.includes('psb-route-marker'));
  assert.ok(sheet.includes('psb-selected'));
  assert.ok(sheet.includes('psb-shoal-closed'));
  assert.ok(sheet.includes('psb-hp-plate'));
  assert.ok(sheet.includes('psb-gallery-item'));
  fs.writeFileSync(FIXTURE, sheet, 'utf8');
  const read = fs.readFileSync(FIXTURE, 'utf8');
  assert.equal(read, sheet);
  assert.ok(read.length > 20000, 'fixture 过小: ' + read.length);
  // 再生成一次应逐字节一致（确定性）
  assert.equal(buildFixture(), sheet);
  tests.fixture = { bytes: Buffer.byteLength(sheet, 'utf8'), path: path.relative(ROOT, FIXTURE) };
});

test('boundary-ui.css 存在且只含热点/高亮/提示样式（无动画/外部资源）', () => {
  assert.ok(fs.existsSync(CSS_PATH), 'boundary-ui.css missing');
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const cssCode = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(cssCode.includes('.psb-hotspot'));
  assert.ok(cssCode.includes('.psb-tip'));
  assert.ok(!/@keyframes/i.test(cssCode));
  assert.ok(!/@import/i.test(cssCode));
  assert.ok(!/url\s*\(/i.test(cssCode));
  assert.ok(!/\.fbig|\.fmini|\.fBubble\s*\{/.test(cssCode), '不应覆盖现有主样式');
  // 基本括号配平
  assert.equal(count(css, /\{/g), count(css, /\}/g));
});

/* ================================================================== 演示 fixture 组装 */

function escXml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function svgText(x, y, str, size, fill, extra) {
  return '<text x="' + x + '" y="' + y + '" font-size="' + size + '" fill="' + fill + '"' + (extra ? ' ' + extra : '') + '>' + escXml(str) + '</text>';
}

// 单格状态图鉴：用 renderWaterLayer + renderBridgeLayer 独立绘制，验证“分件”可用性。
function galleryItem(index, def) {
  const cellX = 34 + index * 138, cellY = 902;
  const centerG = k => (k === '0,0' ? [0, 0] : [87, 0]);
  const edge = { type: def.type };
  if (def.flood) edge.flood = true;
  const input = {
    edges: { '0,0|1,0': edge },
    bridgeHp: def.hp === undefined ? undefined : { '0,0|1,0': def.hp },
    waterLevel: def.wl || 'normal', weather: def.weather || '',
    lost: def.lost, center: centerG, shape: UI.DEFAULT_SHAPE
  };
  const water = UI.renderWaterLayer(input);
  const bridge = UI.renderBridgeLayer(input);
  let s = '<g class="psb-gallery-item" data-psb-gallery="' + def.id + '" transform="translate(' + cellX + ' ' + cellY + ')">';
  s += '<rect width="130" height="160" rx="11" fill="#0c1f30" stroke="#2f4a60" stroke-width="1.1"/>';
  s += '<svg x="9" y="4" width="112" height="120" viewBox="8 -40 71 76">';
  s += '<rect x="8" y="-40" width="71" height="76" fill="#0a1a29"/>' + water + bridge + '</svg>';
  s += svgText(65, 144, def.label, 12.2, '#e9f4fb', 'text-anchor="middle" font-weight="700"');
  s += svgText(65, 156, def.sub, 9.2, '#86a6b9', 'text-anchor="middle"');
  s += '</g>';
  return s;
}

function buildFixture() {
  const normal = UI.demoBoard({ waterLevel: 'normal' });
  const high = UI.demoBoard({ waterLevel: 'high', weather: 'rain' });
  const aim = UI.demoBoard({
    waterLevel: 'normal', mode: 'aim', selectedEdgeId: '0,0|1,0',
    preview: { edgeId: '0,0|1,0', hpAfter: 0 }, playerPos: '0,0', scale: 0.65,
    route: ROUTE_OK, routeLabels: 'full'
  });
  const miniN = UI.renderMinimap(normal.input);
  const miniH = UI.renderMinimap(high.input);

  const W = 1440, H = 1160;
  let s = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" font-family="Segoe UI, Microsoft YaHei, PingFang SC, Noto Sans SC, sans-serif" role="img" aria-label="Pulse Strike V8.2.0 山河为界 boundary-ui 视觉样张">';
  s += '<defs>';
  s += '<radialGradient id="psb-sheet-bg" cx=".5" cy=".18" r="1.1"><stop stop-color="#12283c"/><stop offset=".55" stop-color="#0a1827"/><stop offset="1" stop-color="#050d15"/></radialGradient>';
  s += '<radialGradient id="psb-bg" cx=".5" cy=".45" r=".78"><stop stop-color="#25435b"/><stop offset="1" stop-color="#081422"/></radialGradient>';
  s += '<linearGradient id="psb-title" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#ffe3ae"/><stop offset=".55" stop-color="#f3e7c9"/><stop offset="1" stop-color="#9fe6ee"/></linearGradient>';
  s += '</defs>';
  s += '<rect width="' + W + '" height="' + H + '" fill="url(#psb-sheet-bg)"/>';
  // 顶栏
  s += svgText(36, 42, 'PULSE STRIKE · V8.2.0 · 山河为界', 13, '#8fb4c8', 'letter-spacing="2.2" font-weight="700"');
  s += svgText(36, 86, '山河为界 · 边界视觉样张', 33, '#f3e8cf', 'font-weight="800" letter-spacing="1"');
  s += svgText(36, 112, 'boundary-ui.js 纯函数 SVG · 河岸 / 浅滩 / 木桥 / 石桥 / 受损 / 断桥 / 热点 / 小地图 / 渡河标识', 13.2, '#9db9ca');
  s += svgText(1404, 44, '自动生成 · tests/boundary-ui82.cjs', 12, '#7f9fb3', 'text-anchor="end"');
  s += svgText(1404, 66, '无 DOM · 无随机 · 无动画 · 缓存键 layerKeys()', 12, '#7f9fb3', 'text-anchor="end"');
  s += svgText(1404, 88, '热点 56×56 CSS px 等效 · 桥层在角色之下 · 热点在 hits 之后', 12, '#7f9fb3', 'text-anchor="end"');
  s += '<path d="M36 126H1404" stroke="#2b485e" stroke-width="1" opacity=".8"/>';

  // 三栏主图
  const panels = [
    [34, 'A · 平水', '正常水位', normal, '岸 → 浅 → 深三层叠色 · 踏石浅滩 · 完好 / 受损 / 断桥 · 上游汊流成洲'],
    [502, 'B · 涨水 · 暴雨', 'waterLevel=high · weather=rain', high, '河道加宽变深 · 白沫增多 · 常开浅滩 +3 AP · 可涨水浅滩显示「封滩」徽标'],
    [970, 'C · 预判瞄准 · 热点 / 选中 / 路径', 'mode=aim · scale=0.65', aim, '56px 等效热点 · 选中描边 · 「耐久 1 → 0」预告 · 渡河徽标让开桥面']
  ];
  for (const [px, label, sub, board, caption] of panels) {
    s += '<g class="psb-sheet-panel">';
    s += '<rect x="' + px + '" y="146" width="440" height="380" rx="16" fill="#0c1f30" fill-opacity=".88" stroke="#2f4a60" stroke-width="1.1"/>';
    s += svgText(px + 18, 173, label, 15.5, '#ffe1a3', 'font-weight="800"');
    s += svgText(px + 422, 173, sub, 10.8, '#7f9fb3', 'text-anchor="end"');
    s += '<svg x="' + (px + 8) + '" y="186" width="424" height="306" viewBox="-405 -292 810 584">';
    s += '<rect x="-405" y="-292" width="810" height="584" fill="url(#psb-bg)"/>' + board.svg + '</svg>';
    s += svgText(px + 18, 514, caption, 11.7, '#9dbacb');
    s += '</g>';
  }

  // 小地图 + 图例
  s += '<g class="psb-sheet-minis">';
  const minis = [
    [34, '小地图 · 平水', miniN, '河 / 桥 / 断桥 / 浅滩 · 默认 known 视野'],
    [380, '小地图 · 涨水 · 暴雨', miniH, '封滩琥珀 × · 断桥残段 + 红 × · 加粗河道']
  ];
  for (const [mx, title, mini, cap] of minis) {
    s += '<rect x="' + mx + '" y="548" width="330" height="290" rx="16" fill="#0c1f30" fill-opacity=".88" stroke="#2f4a60" stroke-width="1.1"/>';
    s += svgText(mx + 18, 574, title, 14.5, '#ffe1a3', 'font-weight="800"');
    s += '<svg x="' + (mx + 12) + '" y="588" width="306" height="221" viewBox="-405 -292 810 584">';
    s += '<rect x="-405" y="-292" width="810" height="584" fill="url(#psb-bg)"/>' + mini.svg + '</svg>';
    s += svgText(mx + 18, 828, cap, 11.2, '#8fadbf');
  }
  s += '</g>';

  s += '<g class="psb-sheet-legend">';
  s += '<rect x="726" y="548" width="684" height="290" rx="16" fill="#0c1f30" fill-opacity=".88" stroke="#2f4a60" stroke-width="1.1"/>';
  s += svgText(746, 574, '图例与交互 / 接入说明', 14.5, '#ffe1a3', 'font-weight="800"');
  const sw = [['岸线', '#c9b17d'], ['浅水', '#58c1cd'], ['深槽', '#1b6486'], ['涨水', '#3e92ba'], ['木桥', '#ffd08a'], ['石桥', '#f0e9d3'], ['封滩', '#ffd071'], ['断桥', '#ff9c8a']];
  sw.forEach((it, i) => {
    const sx = 746 + (i % 4) * 156, sy = 596 + Math.floor(i / 4) * 26;
    s += '<rect x="' + sx + '" y="' + (sy - 10) + '" width="21" height="12" rx="4" fill="' + it[1] + '" stroke="#0a1a26" stroke-width=".9"/>';
    s += svgText(sx + 28, sy, it[0], 12, '#d8e7f1');
  });
  s += '<path d="M746 646H1390" stroke="#2b485e" stroke-width="1" opacity=".7"/>';
  const notes = [
    '热点 · 仅 mode=aim / repair / inspect 生成；圆形热区 56 CSS px；scale 由调用方传 getScreenCTM().a。',
    '命中 · hotspotsAt(hs,x,y) 返回全部命中；>1 时做二次选择；hotspotAt 取最近；mode=off 不影响选格。',
    '接入 · b.under 放 land 之后；b.mid 放 actors 之前；b.hotspotSvg 放 hits 之后；小地图 m.svg 放 over 之后。',
    '缓存 · layerKeys() → {water,bridges,overlay,mini,all}；水位变只换 water，桥耐久变只换 bridges。',
    '移动 · routeInfo().summary 可直接进底部反馈：渡河：浅滩 +2 AP · 石桥 +0 AP · 合计 +2 AP。',
    '预告 · preview:{edgeId,hpAfter} 同时驱动热点文案与「耐久 2 → 1」小牌；记忆桥显示耐久未知。',
    '安全 · 无 DOM 查询、无游戏状态修改、无随机 / 时间；入参不被修改，动态文本与属性全部转义。',
    '遮挡 · 河 / 桥 / 路径徽标均在 actor 之前；热点环与选中牌仅在交互态出现，且位于 hits 之后。'
  ];
  notes.forEach((n, i) => { s += svgText(746, 668 + i * 20, n, 11.7, i >= 6 ? '#9dbacb' : '#c6d9e6'); });
  s += '</g>';

  // 状态图鉴
  s += svgText(34, 884, '桥梁与浅滩 · 状态图鉴', 17, '#ffe1a3', 'font-weight="800"');
  s += svgText(1406, 884, '每格由 renderWaterLayer + renderBridgeLayer 独立绘制 · 不依赖主棋盘', 11.4, '#7f9fb3', 'text-anchor="end"');
  s += '<path d="M34 894H1406" stroke="#2b485e" stroke-width="1" opacity=".65"/>';
  const gallery = [
    { id: 'wood-intact', type: 'wood', hp: 2, label: '木桥 · 完好', sub: '木板 / 横梁 / 绳索' },
    { id: 'wood-damaged', type: 'wood', hp: 1, label: '木桥 · 受损', sub: '裂纹 / 缺口；耐久 1→2' },
    { id: 'wood-broken', type: 'wood', hp: 0, label: '木桥 · 已断', sub: '残板 / 垂绳 / 浮木' },
    { id: 'stone-intact', type: 'stone', hp: 4, label: '石桥 · 完好', sub: '砌块 / 桥台 / 护栏' },
    { id: 'stone-damaged', type: 'stone', hp: 2, label: '石桥 · 受损', sub: '裂纹 / 缺口 / 碎石' },
    { id: 'stone-broken', type: 'stone', hp: 0, label: '石桥 · 已断', sub: '残桥台 / 碎石 / 涟漪' },
    { id: 'wood-collapsed', type: 'wood', hp: 2, lost: ['0,0'], label: '木桥 · 对岸塌陷', sub: 'endpointLost → 不可用' },
    { id: 'shoal-normal', type: 'shoal', label: '浅滩 · 可涉', sub: '踏石 / 浅水 +2 AP' },
    { id: 'shoal-high', type: 'shoal', wl: 'high', weather: 'rain', label: '浅滩 · 涨水可涉', sub: '没水踏石 / 白沫 +3 AP' },
    { id: 'shoal-closed', type: 'shoal', flood: true, wl: 'high', weather: 'rain', label: '浅滩 · 涨水封滩', sub: '琥珀 ×「封滩」徽标' }
  ];
  gallery.forEach((g, i) => { s += galleryItem(i, g); });

  s += '<path d="M34 1090H1406" stroke="#2b485e" stroke-width="1" opacity=".7"/>';
  s += svgText(34, 1114, 'Pulse Strike V8.2.0「山河为界」· boundary-ui.js 视觉样张（无时间戳，重复运行逐字节一致）', 11.2, '#7997aa');
  s += svgText(1406, 1114, '原创矢量 · 无外部依赖 · 无 DOM 查询 · 无游戏状态修改', 11.2, '#7997aa', 'text-anchor="end"');
  s += '</svg>';
  return s;
}

/* ================================================================== 运行 */

let passed = 0, failed = 0;
const t0 = Date.now();
for (const [name, arg] of tests) {
  if (name === null) { console.log('\n── ' + arg + ' ──'); continue; }
  try {
    arg();
    passed++;
    process.stdout.write('  ✓ ' + name + '\n');
  } catch (err) {
    failed++;
    console.error('  ✗ ' + name);
    console.error(err && err.stack ? err.stack : err);
  }
}
const ms = Date.now() - t0;
console.log('\n────────────────────────────────────────');
if (failed) {
  console.error('boundary-ui82 FAILED · ' + passed + ' passed, ' + failed + ' failed · ' + ms + 'ms');
  process.exitCode = 1;
} else {
  const fx = tests.fixture ? ' · fixture ' + tests.fixture.path + ' (' + tests.fixture.bytes + ' bytes)' : '';
  const tm = tests.timing ? ' · timing layerKeys×500=' + tests.timing.layerKeys500 + 'ms renderBoard×40=' + tests.timing.renderBoard40 + 'ms' : '';
  console.log('boundary-ui82 OK · ' + passed + ' checks · ' + ms + 'ms' + tm + fx);
}
