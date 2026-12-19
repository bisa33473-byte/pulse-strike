/* Pulse Strike V8.2.0 · 山河为界 · boundary-ui.js
 *
 * 纯函数 UMD 边界视觉模块。浏览器：globalThis.PSBoundaryUI；Node：module.exports。
 * 不查询 DOM、不改游戏状态、无外部依赖、无随机数/时间，输入相同则输出逐字节相同。
 *
 * 数据来源（由 script.js 的 Frontier / view 提供）：
 *   - view.edges      静态边界表 { [edgeId]: {type:'river'|'shoal'|'wood'|'stone', flood?} }
 *   - view.bridgeHp   { [edgeId]: hp }
 *   - waterLevel      'normal' | 'high'；weather 'rain' | 'storm'（可选）
 *   - vis / seen      当前可见格 / 已知格（数组、Set 或键值对象）
 *   - lost            已塌陷格（数组 / g.lost 对象）
 *   - center(key)     -> [x, y]（棋盘世界坐标，和现有 center(k) 完全一致）
 *   - shape           {hx:43.5, hy:39.5, my:19.7}（缺省即现有 hex 顶点；也可传 {radius}）
 *
 * 推荐接入（script.js 的 tileMap）：
 *   const b = PSBoundaryUI.renderBoard({ edges, bridgeHp, waterLevel, weather, vis, seen, lost,
 *       center, mode, playerPos, scale, selectedEdgeId, preview, route });
 *   //  · b.under     插在 land 之后、over 之前（河/岸/桥，位于角色与伤害数字之下）
 *   //  · b.mid       插在 actors 之前（路径徽标 / 选中描边 / 耐久预告；pointer-events:none）
 *   //  · b.hotspotSvg 插在 hits 之后（命中区 56×56 CSS px 等效、仅 aim/repair/inspect 模式生成）
 *   //  · b.svg        = under + mid + hotspotSvg 的独立片段（演示/测试用）
 *   //  · 小地图用 PSBoundaryUI.renderMinimap({...})，插在 mini 的 over 之后、actors 之前。
 *
 * 低功耗：`layerKeys(input)` 给出 water / bridges / overlay / mini 缓存键。
 *   水层只在边界集合、可见性、水位/天气变化时重建；桥层另加 hp/broken/collapsed 变化；
 *   路径/高亮/热点只在预览、瞄准、抢修、长按等短暂状态重建；不引入任何动画或帧循环。
 *
 * 主要导出（详见文件尾部 API 对象）：
 *   renderBoard(input) -> {svg,under,mid,hotspotSvg,overlay,hotspots,markers,states,stats,keys,...}
 *   renderWaterLayer / renderBridgeLayer / renderOverlayLayer / layerKeys / renderMinimap
 *   buildHotspots(input) -> {mode,list,byId,svg,scale,radius}; hotspotsAt(result,x,y); hotspotAt(...)
 *   routeInfo(input) -> {crossings,labels,extraCost,blocked,reason,reasonText,summary}
 *   renderRouteOverlay(input) -> {svg,markers,info}
 *   boundarySummary(edgeInfo,opts) / bridgeSummary / edgeTooltipHTML / bridgeTooltipHTML
 *   demoBoard(opts) / demoSvg(opts)（预览与测试 fixture 用，线上可不调用）
 *
 * 详细 API 见文件尾部导出对象与交付说明；测试见 tests/boundary-ui82.cjs。
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.PSBoundaryUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
  'use strict';

  /* ======================================================================
   * 0. 常量 / 工具
   * ==================================================================== */

  var VERSION = '8.2.0';
  var ART_VERSION = 'psb-ui-82.1';
  var SVG_NS = 'http://www.w3.org/2000/svg';

  // 现有 script.js 的 hex 顶点：0,-39.5 43.5,-19.7 43.5,19.7 0,39.5 -43.5,19.7 -43.5,-19.7
  // hx = 半宽，hy = 半高，my = 侧边中点 y 偏移（原值 19.7，与 19.75 的细微差别保留以精确对齐旧棋盘）。
  var DEFAULT_SHAPE = Object.freeze({ hx: 43.5, hy: 39.5, my: 19.7 });
  var DEFAULT_SCALE = 0.75;          // 未传屏幕缩放时的保守缺省（手机典型 0.65–0.85）
  var HOTSPOT_MIN_PX = 56;           // 热区直径（CSS px）≥ 48×44；默认 56 留余量
  var BOW_AMP = 2.6;                 // 河道弯曲幅度（世界坐标）
  var MINI_BOW = 3.2;
  var BRIDGE_MAX = { wood: 2, stone: 4 };

  var WATER_TYPES = { river: 1, shoal: 1, wood: 1, stone: 1 };
  var BRIDGE_TYPES = { wood: 1, stone: 1 };
  var BASE_TYPES = { river: 1, shoal: 1, wood: 1, stone: 1 };

  var KIND_LABELS = { normal: '普通边界', river: '主河', shoal: '浅滩', wood: '木桥', stone: '石桥', broken: '断桥' };
  var REASON_LABELS = {
    river: '主河阻断', broken: '断桥无法通行', highwater: '涨水封滩', collapsed: '对岸已塌陷', invalid: '边界不可用'
  };
  var WATER_LABELS = { normal: '正常水位', high: '涨水' };
  var WEATHER_LABELS = { rain: '暴雨', storm: '灵能风暴' };
  var MODE_LABELS = { aim: '预判瞄准', repair: '抢修选桥', inspect: '桥梁详情' };

  var VALID_REASONS = { river: 1, broken: 1, highwater: 1, collapsed: 1, invalid: 1 };

  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(v) { return !!v && typeof v === 'object'; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function clamp01(v) { return clamp(v, 0, 1); }
  function finiteNum(v) { return typeof v === 'number' && isFinite(v); }
  function numOr(v, dflt) { return finiteNum(v) ? v : dflt; }

  // 安全输出：所有动态字符串（边 ID、数值）进入 SVG/HTML 前必须转义。
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) { return ESC_MAP[ch]; });
  }
  // 用于 class / data 属性值的白名单式净化（仅允许字母数字和 _ - | , . :）。
  function safeToken(v) {
    return String(v == null ? '' : v).replace(/[^A-Za-z0-9_\-|,.:]/g, '-').slice(0, 96);
  }

  // 数字格式：最多两位小数，去掉 -0，永不输出指数形式。
  function f(v) {
    var x = Number(v);
    if (!isFinite(x)) return '0';
    x = Math.round(x * 100) / 100;
    if (Object.is(x, -0)) x = 0;
    var s = String(x);
    if (s.indexOf('e') >= 0 || s.indexOf('E') >= 0) s = x.toFixed(2);
    return s;
  }

  // 粗略估算 SVG 文本宽度（不依赖 DOM 测量）：CJK 约 1em，数字/字母约 .58em。
  function textPx(s, fs) {
    s = String(s == null ? '' : s);
    var w = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c >= 0x2e80) w += fs * 0.98;
      else if (c === 32) w += fs * 0.34;
      else if (c === 43 || c === 45 || c === 215) w += fs * 0.62;
      else if (c === 46 || c === 47) w += fs * 0.3;
      else w += fs * 0.58;
    }
    return w;
  }

  function seedNum(str) {
    var s = String(str == null ? '' : str), h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  function hashString(str) { return seedNum(str).toString(36); }
  function rnd(id, salt) { return seedNum(String(id) + '|' + salt) / 4294967296; }
  function bowFor(id, amp) { return (rnd(id, 'bow') * 2 - 1) * amp; }

  function attrs(a) {
    var out = '';
    if (!a) return out;
    for (var k in a) {
      if (!own(a, k)) continue;
      var v = a[k];
      if (v === undefined || v === null || v === false) continue;
      out += ' ' + k + '="' + esc(v) + '"';
    }
    return out;
  }
  function rectEl(x, y, w, h, rx, fill, a) {
    var base = { x: f(x), y: f(y), width: f(w), height: f(h), rx: f(rx || 0), fill: fill || 'none' };
    return '<rect' + attrs(Object.assign(base, a || {})) + '/>';
  }
  function circleEl(cx, cy, r, fill, a) {
    var base = { cx: f(cx), cy: f(cy), r: f(r), fill: fill || 'none' };
    return '<circle' + attrs(Object.assign(base, a || {})) + '/>';
  }
  function ellipseEl(cx, cy, rx, ry, fill, a) {
    var base = { cx: f(cx), cy: f(cy), rx: f(rx), ry: f(ry), fill: fill || 'none' };
    return '<ellipse' + attrs(Object.assign(base, a || {})) + '/>';
  }
  function strokeEl(d, cls, color, width, extra) {
    return '<path class="' + cls + '" d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + f(width) +
      '" stroke-linecap="round" stroke-linejoin="round"' + (extra ? ' ' + extra : '') + '/>';
  }

  /* ======================================================================
   * 1. 几何：边、共享顶点、方向
   * ==================================================================== */

  function shapeOf(shape) {
    if (shape && isObj(shape.shape)) shape = shape.shape;
    if (shape && finiteNum(shape.hx) && finiteNum(shape.hy) && shape.hx > 0 && shape.hy > 0) {
      return {
        hx: clamp(shape.hx, 4, 400),
        hy: clamp(shape.hy, 4, 400),
        my: finiteNum(shape.my) ? clamp(shape.my, 0.5, shape.hy) : shape.hy * (DEFAULT_SHAPE.my / DEFAULT_SHAPE.hy)
      };
    }
    if (shape && finiteNum(shape.radius) && shape.radius > 0) {
      var r = clamp(shape.radius, 4, 400);
      return { hx: r * (DEFAULT_SHAPE.hx / DEFAULT_SHAPE.hy), hy: r, my: r * (DEFAULT_SHAPE.my / DEFAULT_SHAPE.hy) };
    }
    return { hx: DEFAULT_SHAPE.hx, hy: DEFAULT_SHAPE.hy, my: DEFAULT_SHAPE.my };
  }

  function hexVerticesAt(cx, cy, shape) {
    var s = shapeOf(shape);
    return [
      [cx, cy - s.hy],
      [cx + s.hx, cy - s.my],
      [cx + s.hx, cy + s.my],
      [cx, cy + s.hy],
      [cx - s.hx, cy + s.my],
      [cx - s.hx, cy - s.my]
    ];
  }
  function hexVertices(cx, cy, shape) { return hexVerticesAt(numOr(cx, 0), numOr(cy, 0), shape); }

  // 规范无向 ID：字符串字典序。非法输入返回 ''。只做纯字符串处理，不依赖 DOM。
  function edgeId(a, b) {
    if (typeof a === 'string' && b === undefined) {
      var parts = a.split('|');
      if (parts.length === 2) return edgeId(parts[0], parts[1]);
      return '';
    }
    if (typeof a !== 'string' || typeof b !== 'string') return '';
    if (!a.length || !b.length || a === b) return '';
    return a < b ? a + '|' + b : b + '|' + a;
  }
  var edgeKey = edgeId;

  function normPoint(p) {
    if (Array.isArray(p) && p.length >= 2) {
      var x0 = Number(p[0]), y0 = Number(p[1]);
      return isFinite(x0) && isFinite(y0) ? { x: x0, y: y0 } : null;
    }
    if (p && typeof p === 'object') {
      var x1 = Number(p.x), y1 = Number(p.y);
      return isFinite(x1) && isFinite(y1) ? { x: x1, y: y1 } : null;
    }
    return null;
  }

  function makeGeoContext(src) {
    var ctx = { center: null, shape: shapeOf(src) };
    if (typeof src === 'function') { ctx.center = src; return ctx; }
    if (!src || typeof src !== 'object') return ctx;
    if (src.shape && !(finiteNum(src.hx) && finiteNum(src.hy))) ctx.shape = shapeOf(src.shape);
    var c = src.center !== undefined ? src.center : (src.centers !== undefined ? src.centers : src.cellCenter);
    if (typeof c === 'function') ctx.center = c;
    else if (c instanceof Map) ctx.center = function (k) { return c.get(k); };
    else if (c && typeof c === 'object') ctx.center = function (k) { return own(c, k) ? c[k] : null; };
    return ctx;
  }

  function centerOf(geo, k) {
    if (!geo || typeof geo.center !== 'function') return null;
    try { return normPoint(geo.center(k)); } catch (err) { return null; }
  }

  // 中心偏移方向：0=E,1=SE,2=SW,3=W,4=NW,5=NE（与 script.js 的 directions 顺序一致）。
  var DIR_PAIRS = [[1, 2], [2, 3], [3, 4], [4, 5], [5, 0], [0, 1]];
  function neighborOffsets(shape) {
    var s = shapeOf(shape);
    var rowH = s.hy + s.my;
    return [[2 * s.hx, 0], [s.hx, rowH], [-s.hx, rowH], [-2 * s.hx, 0], [-s.hx, -rowH], [s.hx, -rowH]];
  }
  function directionOf(dx, dy, shape) {
    var offs = neighborOffsets(shape);
    var ang = Math.atan2(dy, dx), best = -1, bd = 0.34; // ~19.5°，足以覆盖旧棋盘 59 vs 59.2 的舍入
    for (var i = 0; i < 6; i++) {
      var d = Math.abs(Math.atan2(offs[i][1], offs[i][0]) - ang);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }
  // 相邻性校验：方向一致且中心距与对应邻居向量长度相符（容差 12% + 1.5px）。
  function isAdjacentOffset(dx, dy, dir, shape) {
    if (dir < 0) return false;
    var off = neighborOffsets(shape)[dir];
    var want = Math.hypot(off[0], off[1]);
    var got = Math.hypot(dx, dy);
    return Math.abs(got - want) <= Math.max(1.5, want * 0.12);
  }

  function finishGeom(a, b, ca, cb, p0, p1, dir) {
    var len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (!(len > 0.01) || !isFinite(len)) return null;
    var tx = (p1.x - p0.x) / len, ty = (p1.y - p0.y) / len;
    var ex, ey, span, angle;
    if (ca && cb) {
      var dx = cb.x - ca.x, dy = cb.y - ca.y;
      span = Math.hypot(dx, dy);
      if (span > 0.01) { ex = dx / span; ey = dy / span; }
    }
    if (ex === undefined) { // 没有中心时以边法线作为跨河方向
      ex = ty; ey = -tx;
      span = len * 1.7; // 近似间距（只用于热点尺寸参考）
    }
    angle = Math.atan2(ey, ex) * 180 / Math.PI;
    return {
      a: a, b: b, dir: dir,
      ca: ca || null, cb: cb || null,
      p0: p0, p1: p1,
      mx: (p0.x + p1.x) / 2, my: (p0.y + p1.y) / 2,
      len: len, tx: tx, ty: ty, nx: -ty, ny: tx,
      ex: ex, ey: ey, span: span, angle: angle
    };
  }

  // edgeGeometry(a, b, geo) 或 edgeGeometry(edgeRecord, geo)。
  // 共享边端点取 a 格的顶点（与旧 hex 顶点严格一致）；支持传入显式 p0/p1。
  function edgeGeometry(aIn, bIn, geoArg) {
    var edge = null;
    if (aIn && typeof aIn === 'object' && !Array.isArray(aIn)) {
      edge = aIn;
      if (bIn !== undefined && geoArg === undefined) geoArg = bIn;
    }
    var a = edge ? edge.a : aIn;
    var b = edge ? edge.b : bIn;
    if (edge && (edge.p0 !== undefined || edge.p1 !== undefined)) {
      var ep0 = normPoint(edge.p0), ep1 = normPoint(edge.p1);
      if (ep0 && ep1) {
        var eg = makeGeoContext(geoArg);
        var eca = centerOf(eg, a), ecb = centerOf(eg, b);
        var edir = finiteNum(edge.dir) ? edge.dir : (eca && ecb ? directionOf(ecb.x - eca.x, ecb.y - eca.y, eg.shape) : -1);
        return finishGeom(a, b, eca, ecb, ep0, ep1, edir);
      }
    }
    if (typeof a !== 'string' || typeof b !== 'string' || !a || !b || a === b) return null;
    var geo = makeGeoContext(geoArg);
    var ca = centerOf(geo, a), cb = centerOf(geo, b);
    if (!ca || !cb) return null;
    // 用字典序较小的一格作为共享边顶点基准：a→b 与 b→a 的端点/中点完全一致，
    // 也避免旧棋盘 59 vs 59.2 行距造成的 0.2px 端点漂移。桥仍沿 a→b 中心连线旋转。
    var firstIsA = a < b;
    var c1 = firstIsA ? ca : cb, c2 = firstIsA ? cb : ca;
    var dir = directionOf(c2.x - c1.x, c2.y - c1.y, geo.shape);
    if (dir < 0 || !isAdjacentOffset(c2.x - c1.x, c2.y - c1.y, dir, geo.shape)) return null;
    var verts = hexVerticesAt(c1.x, c1.y, geo.shape);
    var pair = DIR_PAIRS[dir];
    var p0 = { x: verts[pair[0]][0], y: verts[pair[0]][1] };
    var p1 = { x: verts[pair[1]][0], y: verts[pair[1]][1] };
    return finishGeom(a, b, ca, cb, p0, p1, dir);
  }

  function geomForState(st, geo) {
    if (!st) return null;
    if (st.p0 !== undefined && st.p1 !== undefined) return edgeGeometry(st, geo);
    return edgeGeometry(st.a, st.b, geo);
  }

  /* ======================================================================
   * 2. 视图输入 / 水位 / 边界状态归一化
   * ==================================================================== */

  function readView(input) {
    input = input && typeof input === 'object' ? input : {};
    var base = null;
    if (input.view && typeof input.view === 'object') base = input.view;
    else if (input.g && typeof input.g === 'object') base = input.g;
    if (!base) return input;
    var out = Object.assign({}, base);
    for (var k in input) if (own(input, k) && input[k] !== undefined) out[k] = input[k];
    return out;
  }

  function firstDefined(o, keys) {
    for (var i = 0; i < keys.length; i++) if (o[keys[i]] !== undefined && o[keys[i]] !== null) return o[keys[i]];
    return undefined;
  }

  // 键集合：数组 / Set / 对象映射。allKeys=true 时对象取所有键（g.lost 的值为轮次）。
  function keySet(v, allKeys) {
    if (v == null) return null;
    if (v instanceof Set) return v;
    if (Array.isArray(v)) {
      var sa = new Set();
      for (var i = 0; i < v.length; i++) if (typeof v[i] === 'string') sa.add(v[i]);
      return sa;
    }
    if (typeof v === 'object') {
      var so = new Set(), ks = Object.keys(v);
      for (var j = 0; j < ks.length; j++) {
        if (allKeys || v[ks[j]]) so.add(ks[j]);
      }
      return so;
    }
    return null;
  }

  function normWeather(w) {
    var s = String(w == null ? '' : w).trim().toLowerCase();
    if (s === 'rain' || s === '暴雨') return 'rain';
    if (s === 'storm' || s === '灵能风暴') return 'storm';
    return '';
  }

  function waterStateOf(v) {
    v = v || {};
    var weather = normWeather(firstDefined(v, ['weather', 'nextWeather']));
    var lvlRaw = v.waterLevel != null ? String(v.waterLevel).trim().toLowerCase() : '';
    var high;
    if (lvlRaw === 'high' || lvlRaw === 'storm' || lvlRaw === 'flood' || lvlRaw === 'true' || lvlRaw === '1') high = true;
    else if (lvlRaw === 'normal' || lvlRaw === 'low' || lvlRaw === 'calm' || lvlRaw === 'false' || lvlRaw === '0') high = false;
    else if (typeof v.water === 'boolean') high = v.water;
    else if (typeof v.waterLevel === 'boolean') high = v.waterLevel;
    else if (typeof v.highWater === 'boolean') high = v.highWater;
    else high = weather === 'rain' || weather === 'storm';
    if (!weather && high && v.storm === true) weather = 'storm';
    return { level: high ? 'high' : 'normal', high: high, weather: weather };
  }

  function waterLabel(input) {
    var w = waterStateOf(input && typeof input === 'object' ? input : { waterLevel: input });
    var base = WATER_LABELS[w.level] || WATER_LABELS.normal;
    return w.high && w.weather ? base + ' · ' + WEATHER_LABELS[w.weather] : base;
  }

  function reasonLabel(reason) {
    return REASON_LABELS[String(reason || '')] || '';
  }

  function resolveVisibility(v) {
    var m = String(v.visibility || '').trim().toLowerCase();
    if (m === 'all' || m === 'known' || m === 'visible') return m;
    var vis = keySet(firstDefined(v, ['vis', 'visibleCells', 'visible']));
    var seen = keySet(firstDefined(v, ['seen', 'known', 'knownCells', 'explored']));
    if (vis) return 'visible';
    if (seen) return 'known';
    return 'all';
  }

  function isShown(st, vis) {
    if (vis === 'all') return true;
    if (vis === 'known') return !!st.known;
    return !!st.visible;
  }

  function normMode(m) {
    var s = String(m == null ? '' : m).trim().toLowerCase();
    if (s === 'aim' || s === 'target' || s === 'shoot' || s === 'predict') return 'aim';
    if (s === 'repair' || s === 'fix' || s === 'stone') return 'repair';
    if (s === 'inspect' || s === 'info' || s === 'detail' || s === 'longpress' || s === 'hold') return 'inspect';
    return 'off';
  }

  function selectedIdOf(v) {
    var s = v.selectedEdgeId !== undefined ? v.selectedEdgeId : (v.selected !== undefined ? v.selected : v.targetEdgeId);
    if (s && typeof s === 'object') s = s.edgeId || s.id || '';
    return typeof s === 'string' ? s : '';
  }

  function scaleOf(v) {
    var s = v.scale !== undefined ? v.scale : (v.pxPerUnit !== undefined ? v.pxPerUnit : (v.transform && isObj(v.transform) ? v.transform.scale : undefined));
    s = Number(s);
    if (!isFinite(s) || s <= 0) s = DEFAULT_SCALE;
    return clamp(s, 0.25, 5);
  }

  // preview：{ [edgeId]: {hpAfter, delta} } 或 {edgeId, hpAfter, delta}
  function previewOf(v) {
    var p = v.preview;
    if (!p || typeof p !== 'object') return {};
    var out = {};
    if (Array.isArray(p)) {
      for (var i = 0; i < p.length; i++) {
        var e = p[i];
        if (!e || typeof e !== 'object') continue;
        var eid = typeof e.edgeId === 'string' ? e.edgeId : (typeof e.id === 'string' ? e.id : '');
        if (!eid) continue;
        out[eid] = normPreviewEntry(e);
      }
      return out;
    }
    if (typeof p.edgeId === 'string' || typeof p.id === 'string') {
      var id = typeof p.edgeId === 'string' ? p.edgeId : p.id;
      out[id] = normPreviewEntry(p);
      return out;
    }
    var ks = Object.keys(p);
    for (var j = 0; j < ks.length; j++) {
      var val = p[ks[j]];
      if (val === null || val === undefined) continue;
      if (typeof val === 'number') out[ks[j]] = { hpAfter: val, delta: null };
      else if (typeof val === 'object') out[ks[j]] = normPreviewEntry(val);
    }
    return out;
  }
  function normPreviewEntry(e) {
    var hpAfter = Number(e.hpAfter);
    if (!isFinite(hpAfter)) hpAfter = null;
    var delta = Number(e.delta);
    if (!isFinite(delta)) delta = null;
    return { hpAfter: hpAfter, delta: delta };
  }

  function geoOf(v) {
    var src = { center: undefined, centers: undefined, cellCenter: undefined, shape: v.shape };
    if (v.center !== undefined) src.center = v.center;
    if (v.centers !== undefined) src.centers = v.centers;
    if (v.cellCenter !== undefined) src.cellCenter = v.cellCenter;
    if (src.center === undefined && src.centers === undefined && src.cellCenter === undefined) {
      // 允许直接把 geometry 结构当作输入：{center, shape} 混在同一对象
      if (typeof v.shape === 'function') src.center = v.shape;
      else if (v.hexShape) src.shape = v.hexShape;
    }
    return makeGeoContext(src);
  }

  function rawEdgesOf(v) {
    return firstDefined(v, ['edges', 'edgeStates', 'edgeInfos', 'edgeInfo']);
  }

  // 归一化边界状态。支持三种输入：
  //   1) 静态表 {id:{type,flood?}} + bridgeHp
  //   2) edgeInfo 数组（含 kind/baseType/hp/maxHp/...）
  //   3) 二者混合的 Map
  // 输出按 id 字典序排列，重复 id 后者覆盖；绝不修改入参。
  function normalizeEdges(input) {
    var v = readView(input);
    var water = waterStateOf(v);
    var visSet = keySet(firstDefined(v, ['vis', 'visibleCells', 'visible']));
    var knownSet = keySet(firstDefined(v, ['seen', 'known', 'knownCells', 'explored']));
    var lostSet = keySet(firstDefined(v, ['lost', 'collapsedCells']), true) || new Set();
    var hpMap = isObj(v.bridgeHp) ? v.bridgeHp : {};
    var raw = rawEdgesOf(v);
    var byId = new Map();
    if (!raw) return [];

    function ingest(idHint, rec) {
      if (!rec || typeof rec !== 'object') return;
      var baseRaw = String(rec.baseType || rec.type || '').trim().toLowerCase();
      var kindRaw = String(rec.kind || '').trim().toLowerCase();
      var a = typeof rec.a === 'string' && rec.a ? rec.a : '';
      var b = typeof rec.b === 'string' && rec.b ? rec.b : '';
      var id = typeof rec.id === 'string' && rec.id ? rec.id : (typeof idHint === 'string' ? idHint : '');
      if ((!a || !b) && id.indexOf('|') >= 0) {
        var pp = id.split('|');
        if (pp.length === 2) { if (!a) a = pp[0]; if (!b) b = pp[1]; }
      }
      if (!id && a && b) id = edgeId(a, b);
      if (!id || !a || !b || a === b) return;
      if (a > b) { var tmpAB = a; a = b; b = tmpAB; }

      // 旧地图的普通边界 / normal 状态不参与渲染
      if (baseRaw === 'normal' || (kindRaw === 'normal' && !baseRaw)) return;

      var baseType = '';
      if (BASE_TYPES[baseRaw]) baseType = baseRaw;
      else if (kindRaw === 'broken') baseType = Number(rec.maxHp) === 4 ? 'stone' : 'wood';
      else if (BASE_TYPES[kindRaw]) baseType = kindRaw;
      if (!baseType) return;

      var isBridge = !!BRIDGE_TYPES[baseType];
      var isShoal = baseType === 'shoal';
      var isRiver = baseType === 'river';
      var maxHp = 0, hp = 0;
      if (isBridge) {
        maxHp = finiteNum(+rec.maxHp) && +rec.maxHp > 0 ? Math.round(+rec.maxHp) : BRIDGE_MAX[baseType];
        maxHp = clamp(maxHp, 1, 9);
        var hpRaw = rec.hp;
        if (hpRaw === undefined || hpRaw === null) {
          if (hpMap[id] !== undefined && hpMap[id] !== null) hpRaw = hpMap[id];
          else if (rec.bridgeHp !== undefined && rec.bridgeHp !== null) hpRaw = rec.bridgeHp;
        }
        if (hpRaw === undefined || hpRaw === null) hpRaw = (rec.broken === true || kindRaw === 'broken') ? 0 : maxHp;
        var hpn = Number(hpRaw);
        if (!isFinite(hpn)) hpn = maxHp;
        hp = clamp(Math.round(hpn), 0, maxHp);
      }

      var endpointLost = lostSet.has(a) || lostSet.has(b) || rec.endpointLost === true || rec.reason === 'collapsed' || rec.collapsed === true;
      var broken = isBridge && (hp <= 0 || rec.broken === true || kindRaw === 'broken');
      if (broken) hp = 0;
      var damaged = isBridge && hp > 0 && hp < maxHp;
      var flood = isShoal && (rec.flood === true || rec.flood === 1 || rec.flood === 'true');
      var closedByFlood = isShoal && (
        (flood && water.high) || rec.closed === true || rec.reason === 'highwater' ||
        (rec.blocked === true && rec.passable !== true && rec.reason !== 'collapsed' && rec.reason !== 'river')
      );
      var closed = isShoal && (closedByFlood || endpointLost);
      var collapsed = !!endpointLost;

      var passable;
      var reason = '';
      if (isBridge) {
        passable = !broken && !collapsed;
        reason = collapsed ? 'collapsed' : broken ? 'broken' : '';
      } else if (isShoal) {
        passable = !closed;
        reason = collapsed ? 'collapsed' : closedByFlood ? 'highwater' : '';
      } else {
        passable = false;
        reason = collapsed ? 'collapsed' : 'river';
      }
      // 信任 edgeInfo 的显式 passable/reason（只用于补全，不会把已判定不可用的边界翻成可用）
      if (passable === false && typeof rec.reason === 'string' && VALID_REASONS[rec.reason]) reason = rec.reason;
      if (typeof rec.passable === 'boolean' && rec.passable === false) passable = false;
      if (rec.reason === 'collapsed') { collapsed = true; passable = false; reason = 'collapsed'; }
      if (isBridge && rec.broken === true) { broken = true; passable = false; reason = collapsed ? 'collapsed' : 'broken'; }

      var cost;
      if (isBridge) cost = passable ? 0 : Infinity;
      else if (isShoal) {
        if (!passable) cost = Infinity;
        else cost = water.high ? (water.weather === 'storm' ? 4 : 3) : 2;
        if (passable && finiteNum(rec.cost)) cost = Math.max(0, rec.cost);
      } else cost = Infinity;

      var visible, known;
      if (typeof rec.visible === 'boolean') visible = rec.visible;
      else if (visSet) visible = visSet.has(a) || visSet.has(b);
      else if (knownSet) visible = knownSet.has(a) || knownSet.has(b);
      else visible = true;
      if (typeof rec.known === 'boolean') known = rec.known;
      else if (knownSet) known = knownSet.has(a) || knownSet.has(b);
      else known = visible;
      if (visible) known = true;

      var hpKnown;
      if (isBridge) hpKnown = rec.hpKnown !== undefined ? !!rec.hpKnown : !!visible;
      else hpKnown = false;

      var kind = isBridge ? (broken ? 'broken' : baseType) : baseType;

      var st = {
        id: id, a: a, b: b,
        baseType: baseType, kind: kind,
        hp: hp, maxHp: maxHp,
        damaged: damaged, broken: broken,
        flood: flood, highWater: water.high, closed: closed,
        endpointLost: collapsed, collapsed: collapsed,
        passable: passable, blocked: !passable, cost: cost, reason: reason,
        waterLevel: water.level, weather: water.weather,
        visible: !!visible, known: !!known, remembered: !!known && !visible,
        hpKnown: hpKnown,
        p0: undefined, p1: undefined
      };
      if (rec.p0 !== undefined && rec.p1 !== undefined) {
        var rp0 = normPoint(rec.p0), rp1 = normPoint(rec.p1);
        if (rp0 && rp1) { st.p0 = rp0; st.p1 = rp1; }
      }
      Object.defineProperty(st, '__psb', { value: true, enumerable: false });
      byId.set(id, st);
    }

    if (Array.isArray(raw)) {
      for (var i = 0; i < raw.length; i++) {
        var e = raw[i];
        if (!e || typeof e !== 'object') continue;
        ingest(e.id, e);
      }
    } else if (raw instanceof Map) {
      raw.forEach(function (rec, key) { ingest(typeof key === 'string' ? key : undefined, rec); });
    } else if (typeof raw === 'object') {
      var keys = Object.keys(raw);
      for (var k = 0; k < keys.length; k++) ingest(keys[k], raw[keys[k]]);
    }

    var list = Array.from(byId.values());
    list.sort(function (x, y) { return x.id < y.id ? -1 : x.id > y.id ? 1 : 0; });
    return list;
  }

  function toState(edge, opts) {
    if (!edge || typeof edge !== 'object') return null;
    if (edge.__psb) return edge;
    opts = opts || {};
    var inp = {
      edges: [edge],
      waterLevel: opts.waterLevel !== undefined ? opts.waterLevel : edge.waterLevel,
      weather: opts.weather !== undefined ? opts.weather : edge.weather,
      lost: opts.lost, vis: opts.vis, seen: opts.seen
    };
    var arr = normalizeEdges(inp);
    return arr[0] || null;
  }

  /* ======================================================================
   * 3. 河道链：把共享顶点的边串成连续曲线，汇合处圆角衔接
   * ==================================================================== */

  // items: [{state, geom}]，按 state.id 排序后确定性建链。
  // 返回 [{d, ids, closed, segCount}]。
  function buildChains(items, bowAmp) {
    if (!items || !items.length) return [];
    var segs = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i], g = it.geom;
      if (!g || !(g.len > 0.01)) continue;
      segs.push({ id: it.state.id, p0: g.p0, p1: g.p1, bow: bowFor(it.state.id, bowAmp) });
    }
    if (!segs.length) return [];

    var nodes = [];
    function nodeAt(pt) {
      for (var n = 0; n < nodes.length; n++) {
        if (Math.abs(nodes[n].x - pt.x) < 1.15 && Math.abs(nodes[n].y - pt.y) < 1.15) return nodes[n];
      }
      var nd = { x: pt.x, y: pt.y, inc: [] };
      nodes.push(nd);
      return nd;
    }
    for (var s = 0; s < segs.length; s++) {
      var sg = segs[s];
      sg.n0 = nodeAt(sg.p0);
      sg.n1 = nodeAt(sg.p1);
      if (sg.n0 === sg.n1) { sg.n0.inc.push({ i: s, end: 0 }); continue; }
      sg.n0.inc.push({ i: s, end: 0 });
      sg.n1.inc.push({ i: s, end: 1 });
    }

    var used = new Array(segs.length);
    function walk(startNode, firstInc) {
      var inc = firstInc, seq = [], endNode = null, closed = false, guard = 0;
      while (inc && guard++ <= segs.length + 2) {
        var seg = segs[inc.i];
        if (!seg || used[inc.i]) break;
        used[inc.i] = true;
        var forward = inc.end === 0;
        seq.push({ i: inc.i, forward: forward });
        var nextNode = forward ? seg.n1 : seg.n0;
        if (seq.length > 1 && nextNode === startNode) { closed = true; endNode = nextNode; break; }
        if (nextNode.inc.length !== 2) { endNode = nextNode; break; }
        var nxt = null;
        for (var q = 0; q < nextNode.inc.length; q++) {
          var cand = nextNode.inc[q];
          if (cand.i !== inc.i && !used[cand.i]) { nxt = cand; break; }
        }
        if (!nxt) { endNode = nextNode; break; }
        inc = nxt;
      }
      return { seq: seq, closed: closed, start: startNode, end: endNode };
    }

    function chainD(c) {
      if (!c.seq.length) return null;
      var first = segs[c.seq[0].i];
      var start = c.seq[0].forward ? first.p0 : first.p1;
      var d = 'M' + f(start.x) + ' ' + f(start.y);
      for (var j = 0; j < c.seq.length; j++) {
        var step = c.seq[j], sg = segs[step.i];
        var a = step.forward ? sg.p0 : sg.p1;
        var b = step.forward ? sg.p1 : sg.p0;
        var dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
        var nx = -dy / l, ny = dx / l;
        var bow = (step.forward ? 1 : -1) * sg.bow; // 保证同一物理侧的弯曲与单边绘制一致
        var bx = b.x, by = b.y;
        if (c.closed && j === c.seq.length - 1) { bx = start.x; by = start.y; }
        var cx = (a.x + bx) / 2 + nx * bow * 2;
        var cy = (a.y + by) / 2 + ny * bow * 2;
        d += 'Q' + f(cx) + ' ' + f(cy) + ' ' + f(bx) + ' ' + f(by);
      }
      if (c.closed) d += 'Z';
      return {
        d: d, closed: !!c.closed, segCount: c.seq.length,
        ids: c.seq.map(function (x) { return segs[x.i].id; })
      };
    }

    var chains = [];
    function addChain(c) { var out = chainD(c); if (out) chains.push(out); }

    for (var n = 0; n < nodes.length; n++) {
      var nd = nodes[n];
      if (nd.inc.length === 2) continue;
      for (var ii = 0; ii < nd.inc.length; ii++) {
        if (!used[nd.inc[ii].i]) addChain(walk(nd, nd.inc[ii]));
      }
    }
    for (var k = 0; k < segs.length; k++) {
      if (!used[k]) addChain(walk(segs[k].n0, { i: k, end: 0 }));
    }
    return chains;
  }

  // 单条边按与链一致的方式取弯曲曲线（用于浅滩浅水、沙底等局部叠加）。
  function edgeCurveD(g, bow) {
    var dx = g.p1.x - g.p0.x, dy = g.p1.y - g.p0.y;
    var l = Math.hypot(dx, dy) || 1;
    var nx = -dy / l, ny = dx / l;
    var cx = (g.p0.x + g.p1.x) / 2 + nx * bow * 2;
    var cy = (g.p0.y + g.p1.y) / 2 + ny * bow * 2;
    return 'M' + f(g.p0.x) + ' ' + f(g.p0.y) + 'Q' + f(cx) + ' ' + f(cy) + ' ' + f(g.p1.x) + ' ' + f(g.p1.y);
  }

  /* ======================================================================
   * 4. 色彩与水位样式
   * ==================================================================== */

  var WATER_NORMAL = {
    shadow: '#03121c', shadowOp: 0.52,
    bank: '#c9b17d', grass: '#b7cf9b', pebble: '#f0e2ba', pebbleDark: '#9d906e',
    wet: '#799581', shallow: '#58c1cd', mid: '#2f93b1', deep: '#1b6486',
    ripple: '#c8f6f6', foam: '#eafdff', current: '#8adfe5', wash: '#79cde0'
  };
  var WATER_HIGH = {
    shadow: '#02101a', shadowOp: 0.58,
    bank: '#b3a079', grass: '#90a98c', pebble: '#d9cba8', pebbleDark: '#858373',
    wet: '#5d8490', shallow: '#3e92ba', mid: '#276f99', deep: '#173f67',
    ripple: '#d6f6ff', foam: '#f2feff', current: '#b6ecf6', wash: '#7bd0e8'
  };
  var MINI_PALETTE = {
    normal: { shadow: '#03121c', bank: '#d7c08b', shallow: '#56c4d2', mid: '#2e93b1', deep: '#1a5f80', glint: '#a8eff2' },
    high: { shadow: '#02101a', bank: '#c6b186', shallow: '#50b2d6', mid: '#2c80ab', deep: '#1a4874', glint: '#d4f6ff' }
  };

  function waterMetrics(high) {
    var ww = high ? 25.6 : 22;
    return {
      ww: ww,
      shadow: ww + 9.4,
      bank: ww + 7.6,
      wash: ww + 4.0,
      wet: ww + 3.8,
      shallow: ww,
      mid: ww - 5.4,
      deep: high ? 11.6 : 8.6
    };
  }

  /* ======================================================================
   * 5. 水层细节：涟漪、岸草、浅滩踏石
   * ==================================================================== */

  function rippleSvg(x, y, rot, color, opacity, s) {
    s = s || 1;
    return '<g class="psb-ripple" transform="translate(' + f(x) + ' ' + f(y) + ') rotate(' + f(rot) + ') scale(' + f(s) + ')" opacity="' + f(opacity) + '">' +
      '<path d="M-5.2 0q2.6-2.5 5.2 0t5.2 0" fill="none" stroke="' + color + '" stroke-width="1.45" stroke-linecap="round"/>' +
      '<path d="M-3.1 2.5q1.55-1.5 3.1 0t3.1 0" fill="none" stroke="' + color + '" stroke-width="1.05" stroke-linecap="round" opacity=".55"/>' +
      '</g>';
  }
  function foamSvg(x, y, rot, color, opacity, s) {
    s = s || 1;
    return '<g class="psb-foam" transform="translate(' + f(x) + ' ' + f(y) + ') rotate(' + f(rot) + ') scale(' + f(s) + ')" opacity="' + f(opacity) + '">' +
      '<path d="M-6.4 0q3.2-4 6.4 0t6.4 0" fill="none" stroke="' + color + '" stroke-width="1.9" stroke-linecap="round"/>' +
      '<circle cx="8.6" cy="-2.2" r="1.15" fill="' + color + '"/><circle cx="-8.9" cy="-1.6" r=".85" fill="' + color + '"/>' +
      '</g>';
  }
  function tuftSvg(x, y, rot, color, opacity) {
    return '<g transform="translate(' + f(x) + ' ' + f(y) + ') rotate(' + f(rot) + ')" opacity="' + f(opacity) + '" fill="none" stroke="' + color + '" stroke-width="1.45" stroke-linecap="round">' +
      '<path d="M0 0q-1.7-4.6-4.6-6.2M.2 0q-.2-5.2 1.3-8.2M.4 0q2.8-3.8 5.6-4.7"/>' +
      '</g>';
  }
  function pebbleSvg(x, y, rot, pal, opacity) {
    return '<g transform="translate(' + f(x) + ' ' + f(y) + ') rotate(' + f(rot) + ')" opacity="' + f(opacity) + '">' +
      '<ellipse cx="0" cy="0" rx="2.5" ry="1.65" fill="' + pal.pebble + '" stroke="' + pal.pebbleDark + '" stroke-width=".65"/>' +
      '<ellipse cx="4.4" cy="1.4" rx="1.5" ry="1.05" fill="' + pal.pebble + '" stroke="' + pal.pebbleDark + '" stroke-width=".55" opacity=".85"/>' +
      '<ellipse cx="-3.9" cy="2.1" rx="1.15" ry=".8" fill="' + pal.pebbleDark + '" opacity=".7"/>' +
      '</g>';
  }

  function waterDecor(it, wm, pal, high) {
    var st = it.state, g = it.geom, id = st.id;
    var rot = Math.atan2(g.ty, g.tx) * 180 / Math.PI;
    var s = '';
    // 水面反光波纹
    var nR = high ? 2 : 1;
    for (var k = 0; k < nR; k++) {
      var along = (rnd(id, 'ra' + k) - 0.5) * g.len * 0.56;
      var across = (rnd(id, 'rb' + k) - 0.5) * wm.ww * 0.30;
      s += rippleSvg(g.mx + g.tx * along + g.nx * across, g.my + g.ty * along + g.ny * across, rot + (rnd(id, 'rr' + k) - 0.5) * 18, pal.ripple, high ? 0.82 : 0.62, high ? 1.05 : 0.95);
    }
    if (high) {
      var fx = (rnd(id, 'fa') - 0.5) * g.len * 0.5, fy = (rnd(id, 'fb') - 0.5) * wm.ww * 0.34;
      s += foamSvg(g.mx + g.tx * fx + g.nx * fy, g.my + g.ty * fx + g.ny * fy, rot + (rnd(id, 'fr') - 0.5) * 14, pal.foam, 0.86, 1);
    }
    // 岸线小物：非浅滩边放得更勤，浅滩保持干净
    var side = rnd(id, 'side') < 0.5 ? 1 : -1;
    var ta = (rnd(id, 'ta') - 0.5) * g.len * 0.44;
    var bankOff = wm.ww / 2 + (high ? 6.6 : 5.2);
    var bx = g.mx + g.tx * ta + g.nx * bankOff * side;
    var by = g.my + g.ty * ta + g.ny * bankOff * side;
    if (rnd(id, 'kind') < 0.58) s += tuftSvg(bx, by, (rnd(id, 'tr') - 0.5) * 40, pal.grass, high ? 0.62 : 0.86);
    else s += pebbleSvg(bx, by, (rnd(id, 'pr') - 0.5) * 50, pal, high ? 0.6 : 0.85);
    return s;
  }

  // 浅滩局部：浅水盆、沙底、踏石；涨水时石头半没/被淹，封滩加琥珀色封闭徽标。
  function shoalDetail(st, g, wm, pal, high) {
    var id = st.id, closed = st.closed;
    var d = edgeCurveD(g, bowFor(id, BOW_AMP));
    var rot = Math.atan2(g.ty, g.tx) * 180 / Math.PI;
    var s = '<g class="psb-shoal' + (closed ? ' psb-shoal-closed' : '') + (high ? ' psb-shoal-high' : '') + '" data-psb-edge="' + esc(id) + '" data-psb-state="' + (closed ? 'closed' : high ? 'high' : 'shallow') + '">';
    // 浅水盆底（略亮，和深水主河区分）
    s += strokeEl(d, 'psb-shoal-wash', closed ? '#7aa9bc' : '#b5f0e8', wm.ww - 4.0, 'stroke-opacity="' + (closed ? '.3' : '.36') + '"');
    s += strokeEl(d, 'psb-shoal-sand', '#f2e3b0', 2.0, 'stroke-opacity=".5" stroke-dasharray="1.6 8"');

    // 踏石：沿跨河方向（中心 a→b）排开 4 块
    var ex = g.ex, ey = g.ey;
    var body = closed ? '#829aa5' : high ? '#b3c1ba' : '#c8b58c';
    var top = closed ? '#a7bcc5' : high ? '#dde8df' : '#f1e3bd';
    var dark = closed ? '#495c64' : '#6c6652';
    for (var i = 0; i < 4; i++) {
      var off = (i - 1.5) * wm.ww * 0.245;
      var lat = (rnd(id, 'sl' + i) - 0.5) * 3.4;
      var sx = g.mx + ex * off + g.tx * lat;
      var sy = g.my + ey * off + g.ty * lat;
      var sr = 0.86 + rnd(id, 'sr' + i) * 0.3;
      var rx = (closed ? 3.4 : 4.35) * sr, ry = (closed ? 2.6 : 3.25) * sr;
      var srot = g.angle + (rnd(id, 'srot' + i) - 0.5) * 38;
      s += '<g class="psb-stepping-stone" transform="translate(' + f(sx) + ' ' + f(sy) + ') rotate(' + f(srot) + ')"' + (closed ? ' opacity=".66"' : high ? ' opacity=".9"' : '') + '>';
      s += '<ellipse cx=".9" cy="1.8" rx="' + f(rx + 1.0) + '" ry="' + f(ry + 0.6) + '" fill="#041b29" opacity=".5"/>';
      if (closed) s += '<ellipse cx="0" cy="1.3" rx="' + f(rx + 2.2) + '" ry="' + f(ry + 1.6) + '" fill="none" stroke="' + pal.foam + '" stroke-width="1.2" opacity=".55"/>';
      s += '<ellipse rx="' + f(rx) + '" ry="' + f(ry) + '" fill="' + body + '" stroke="' + dark + '" stroke-width="1.05"/>';
      s += '<ellipse cx="-.55" cy="-.75" rx="' + f(rx * 0.58) + '" ry="' + f(ry * 0.5) + '" fill="' + top + '" opacity=".88"/>';
      s += '<path d="M' + f(-rx * 0.45) + ' ' + f(ry * 0.18) + 'q' + f(rx * 0.5) + ' ' + f(ry * 0.32) + ' ' + f(rx * 0.95) + ' ' + f(-ry * 0.05) + '" fill="none" stroke="' + dark + '" stroke-width=".7" opacity=".55"/>';
      if (high && !closed) {
        s += '<path d="M' + f(-rx - 1.5) + ' ' + f(ry + 1.4) + 'q' + f(rx * 0.5) + ' 2.2 ' + f(rx + 1.5) + ' 0t' + f(rx + 1.6) + ' 0" fill="none" stroke="' + pal.foam + '" stroke-width="1.35" stroke-linecap="round" opacity=".82"/>';
      }
      s += '</g>';
    }
    if (high && !closed) {
      var fa = g.mx + g.tx * (g.len * 0.2), fb = g.mx - g.tx * (g.len * 0.2);
      s += foamSvg(fa, g.my + g.ty * (g.len * 0.2), rot, pal.foam, 0.75, 0.9);
      s += foamSvg(fb, g.my - g.ty * (g.len * 0.2), rot + 6, pal.foam, 0.6, 0.8);
    }

    if (closed) {
      // 涨水封闭徽标：琥珀圆环 + ×，任何水位下都能一眼识别
      s += '<g class="psb-shoal-lock" transform="translate(' + f(g.mx) + ' ' + f(g.my) + ')">' +
        '<circle r="10.9" fill="none" stroke="#ffd071" stroke-width="1.25" stroke-dasharray="3 3.3" opacity=".92"/>' +
        '<circle r="7.3" fill="#2b1b0c" fill-opacity=".93" stroke="#ffd071" stroke-width="1.8"/>' +
        '<path d="M-3.15 -3.15L3.15 3.15M3.15 -3.15L-3.15 3.15" fill="none" stroke="#ffe7ad" stroke-width="2.25" stroke-linecap="round"/>' +
        '</g>';
    }
    s += '</g>';
    return s;
  }

  /* ======================================================================
   * 6. 水层
   * ==================================================================== */

  function waterItemsOf(model) {
    var out = [];
    for (var i = 0; i < model.states.length; i++) {
      var st = model.states[i];
      if (!WATER_TYPES[st.baseType]) continue;
      if (!isShown(st, model.visibility)) continue;
      var g = model.geoms.get(st.id);
      if (g) out.push({ state: st, geom: g });
    }
    return out;
  }

  function waterLayerSvg(model) {
    var v = model.v, water = model.water, high = water.high;
    var wm = waterMetrics(high), pal = high ? WATER_HIGH : WATER_NORMAL;
    var items = waterItemsOf(model);
    var chains = buildChains(items, BOW_AMP);
    var deepChains = buildChains(items.filter(function (it) { return it.state.baseType !== 'shoal'; }), BOW_AMP);
    var out = '<g class="psb-layer psb-water' + (high ? ' psb-high' : '') + '" data-psb-water-level="' + water.level + '" data-psb-weather="' + esc(water.weather) + '" aria-hidden="true">';

    out += '<g class="psb-water-bank">';
    for (var s1 = 0; s1 < chains.length; s1++) out += strokeEl(chains[s1].d, 'psb-stroke psb-shadow', pal.shadow, wm.shadow, 'stroke-opacity="' + pal.shadowOp + '" transform="translate(0 2.4)"');
    for (var b1 = 0; b1 < chains.length; b1++) out += strokeEl(chains[b1].d, 'psb-stroke psb-bank', pal.bank, wm.bank);
    if (high) {
      for (var w1 = 0; w1 < chains.length; w1++) out += strokeEl(chains[w1].d, 'psb-stroke psb-flood-wash', pal.wash, wm.bank - 1.5, 'stroke-opacity=".34"');
    }
    for (var w2 = 0; w2 < chains.length; w2++) out += strokeEl(chains[w2].d, 'psb-stroke psb-wet', pal.wet, wm.wet);
    out += '</g>';

    out += '<g class="psb-water-body">';
    for (var s2 = 0; s2 < chains.length; s2++) out += strokeEl(chains[s2].d, 'psb-stroke psb-shallow', pal.shallow, wm.shallow);
    for (var m1 = 0; m1 < chains.length; m1++) out += strokeEl(chains[m1].d, 'psb-stroke psb-mid', pal.mid, wm.mid);
    for (var d1 = 0; d1 < deepChains.length; d1++) out += strokeEl(deepChains[d1].d, 'psb-stroke psb-deep', pal.deep, wm.deep, 'stroke-opacity=".94"');
    if (high) {
      for (var c1 = 0; c1 < deepChains.length; c1++) out += strokeEl(deepChains[c1].d, 'psb-stroke psb-current', pal.current, 1.7, 'stroke-opacity=".5" stroke-dasharray="11 22"');
    } else {
      for (var c2 = 0; c2 < deepChains.length; c2++) out += strokeEl(deepChains[c2].d, 'psb-stroke psb-current', pal.current, 1.25, 'stroke-opacity=".3" stroke-dasharray="8 26"');
    }
    out += '</g>';

    out += '<g class="psb-water-detail">';
    for (var it = 0; it < items.length; it++) {
      var item = items[it];
      if (item.state.baseType === 'shoal') continue;
      out += waterDecor(item, wm, pal, high);
    }
    for (var sj = 0; sj < items.length; sj++) {
      var sitem = items[sj];
      if (sitem.state.baseType !== 'shoal') continue;
      out += shoalDetail(sitem.state, sitem.geom, wm, pal, high);
    }
    out += '</g>';
    out += '</g>';
    return out;
  }

  /* ======================================================================
   * 7. 桥梁美术：木桥（木板/横梁/绳索）、石桥（砌块/护栏）、受损、断桥
   * ==================================================================== */

  function bridgeDims(st) {
    return st.baseType === 'stone'
      ? { L: 44, W: 23, halfL: 22, halfW: 11.5, rope: 7.5, hitHH: 18 }
      : { L: 42, W: 19, halfL: 21, halfW: 9.5, rope: 12.5, hitHH: 21 };
  }

  function hpPlate(st) {
    var n = st.maxHp || (st.baseType === 'stone' ? 4 : 2);
    var pw = n <= 2 ? 19 : 25, ph = 10.4;
    var gap = n <= 2 ? 5.8 : 4.9;
    var onColor = st.baseType === 'stone' ? '#f4efdd' : '#ffe0a5';
    var s = '<g class="psb-hp-plate">';
    s += rectEl(-pw / 2, -ph / 2, pw, ph, ph / 2, '#06141d', { 'fill-opacity': '.9', stroke: st.baseType === 'stone' ? '#b9b6a8' : '#c9a56e', 'stroke-width': '.9', 'stroke-opacity': '.7' });
    for (var i = 0; i < n; i++) {
      var cx = (i - (n - 1) / 2) * gap;
      s += circleEl(cx, 0, n <= 2 ? 2.35 : 1.95, i < st.hp ? onColor : '#3b4a54', { class: 'psb-hp-pip' + (i < st.hp ? ' psb-on' : ' psb-off'), stroke: '#04121a', 'stroke-width': '.55' });
    }
    s += '</g>';
    return s;
  }

  function woodBridgeArt(st) {
    var m = bridgeDims(st), L = m.L, W = m.W, hw = m.halfL, hh = m.halfW, id = st.id;
    var s = '';
    s += '<g class="psb-bridge-shadow">' + rectEl(-hw - 2.4, -hh + 2.8, L + 4.8, W, 6.4, '#03111b', { 'fill-opacity': '.55' }) + '</g>';

    // 绳索扶手（在桥面之下先画暗描边再画亮绳）
    s += '<g class="psb-ropes" fill="none" stroke-linecap="round">';
    for (var side = -1; side <= 1; side += 2) {
      var yEnd = side * (hh + 3.4), yMid = side * (hh + 12.6);
      var d = 'M' + f(-hw + 2.0) + ' ' + f(yEnd) + 'Q0 ' + f(yMid) + ' ' + f(hw - 2.0) + ' ' + f(yEnd);
      s += '<path d="' + d + '" stroke="#2b1f16" stroke-width="4.2" opacity=".86"/>';
      s += '<path d="' + d + '" stroke="#f5d59c" stroke-width="2.15"/>';
      for (var t = 0; t < 3; t++) {
        var tx = -11 + t * 11;
        // 近似二次曲线的 y：两端 yEnd，中点 yMid
        var u = (tx + hw) / (2 * hw);
        var ty = yEnd * (1 - u) + yMid * (2 * u * (1 - u)) + yEnd * u * u * 0.5 + yEnd * u * u * 0.5;
        s += '<path d="M' + f(tx - 1.4) + ' ' + f(ty - 1.3) + ' l2.8 2.6" stroke="#b78f5c" stroke-width="1.6"/>';
      }
    }
    s += '</g>';

    // 两端横梁底块
    s += rectEl(-hw - 1.8, -hh + 1.3, 4.2, W - 2.6, 1.7, '#6a4426', { stroke: '#291b10', 'stroke-width': '1.2' });
    s += rectEl(hw - 2.4, -hh + 1.3, 4.2, W - 2.6, 1.7, '#6a4426', { stroke: '#291b10', 'stroke-width': '1.2' });

    // 木板：7 块，逐块微差与木纹
    var colors = ['#c18a53', '#b57d47', '#cf9b62', '#a9703e', '#c6945b', '#ba834c'];
    var n = 7, inset = 2.4, gap = 1.25;
    var pw = (L - inset * 2 - gap * (n - 1)) / n;
    for (var i = 0; i < n; i++) {
      var px = -hw + inset + i * (pw + gap);
      var jy = (rnd(id, 'py' + i) - 0.5) * 0.9;
      var py = -hh + 1.55 + jy;
      var ph = W - 3.1 - Math.abs(jy) * 0.4;
      var col = colors[(i + Math.floor(rnd(id, 'pc') * colors.length)) % colors.length];
      s += rectEl(px, py, pw, ph, 1.7, col, { stroke: '#2c1d11', 'stroke-width': '1.2' });
      s += '<path d="M' + f(px + 1.05) + ' ' + f(py + 2.2) + 'H' + f(px + pw - 1.05) + '" stroke="#ffe4b4" stroke-width="1.05" opacity=".36" stroke-linecap="round"/>';
      s += '<path d="M' + f(px + 1.5) + ' ' + f(py + ph * 0.62) + 'q' + f(pw * 0.32) + ' -1.1 ' + f(pw - 3.0) + ' .1" fill="none" stroke="#714b2a" stroke-width=".85" opacity=".55"/>';
      s += circleEl(px + pw / 2, py + 3.0, 1.0, '#35261a', { opacity: '.9' });
      s += circleEl(px + pw / 2, py + ph - 2.8, 1.0, '#35261a', { opacity: '.9' });
    }

    // 顺桥长向的横梁（压住板端）
    for (var sy = -1; sy <= 1; sy += 2) {
      var by = sy < 0 ? -hh + 1.0 : hh - 4.9;
      s += rectEl(-hw, by, L, 3.9, 1.85, '#7c512c', { stroke: '#281a10', 'stroke-width': '1.15' });
      s += '<path d="M' + f(-hw + 2.2) + ' ' + f(by + 1.35) + 'H' + f(hw - 2.2) + '" stroke="#e7bd85" stroke-width=".95" opacity=".55" stroke-linecap="round"/>';
    }

    // 四角桩与绳结
    for (var sx = -1; sx <= 1; sx += 2) {
      for (var sy2 = -1; sy2 <= 1; sy2 += 2) {
        var cxp = sx * (hw - 2.4), cyp = sy2 * (hh + 2.4);
        s += circleEl(cxp, cyp, 3.35, '#2b1c11', { stroke: '#f4d39a', 'stroke-width': '1.3' });
        s += circleEl(cxp, cyp, 1.55, '#8b5f36');
        s += circleEl(cxp - 0.55, cyp - 0.55, 0.55, '#f7dfb4', { opacity: '.75' });
      }
    }
    return s;
  }

  function woodDamageArt(st) {
    var L = 42, W = 19, hw = 21, hh = 9.5, id = st.id;
    var sev = clamp01(1 - st.hp / (st.maxHp || 2));
    var s = '<g class="psb-damage">';
    var cracks = Math.max(1, Math.min(3, Math.ceil(sev * 3.0)));
    for (var c = 0; c < cracks; c++) {
      var x = (rnd(id, 'c' + c) - 0.5) * L * 0.55, y = -hh + 2.2;
      var d = 'M' + f(x) + ' ' + f(y);
      for (var k = 1; k <= 4; k++) {
        var nx = x + (rnd(id, 'cx' + c + '_' + k) - 0.5) * 5.2 + (k % 2 ? 1.5 : -1.3);
        var ny = -hh + 2.2 + (W - 4.6) * k / 4;
        d += 'L' + f(nx) + ' ' + f(ny);
        x = nx; y = ny;
      }
      s += '<path d="' + d + '" fill="none" stroke="#1c120b" stroke-width="' + f(1.65 + sev * 0.75) + '" stroke-linecap="round" stroke-linejoin="round" opacity=".94"/>';
      s += '<path d="' + d + '" fill="none" stroke="#f2cd9a" stroke-width=".7" stroke-linecap="round" stroke-linejoin="round" opacity=".34" transform="translate(.85 .75)"/>';
    }
    var mx0 = -hw + 5.0 + rnd(id, 'notch') * L * 0.46;
    var nw = 3.5 + sev * 3.6, nh = W * (0.34 + sev * 0.2);
    var notch = 'M' + f(mx0) + ' ' + f(-hh + 1.5) + ' l' + f(nw) + ' 0 l' + f(nw * 0.55) + ' ' + f(nh * 0.42) + ' l' + f(-nw * 0.28) + ' ' + f(nh * 0.38) + ' l' + f(-nw * 0.52) + ' ' + f(-nh * 0.2) + ' l' + f(-nw * 0.75) + ' ' + f(nh * 0.62) + ' l' + f(-nw * 0.18) + ' ' + f(-nh * 0.7) + ' Z';
    s += '<path d="' + notch + '" fill="#061b27" stroke="#2b1c11" stroke-width="1.1" stroke-linejoin="round"/>';
    s += '<path d="M' + f(mx0 + nw) + ' ' + f(-hh + 2.1) + ' l3.5 -1.9 l-1.0 2.6 l2.4 .5 l-3.9 1.6 Z" fill="#d9b17d" stroke="#3b2918" stroke-width=".8"/>';
    s += '<path d="M' + f(mx0 + 0.9) + ' ' + f(-hh + 1.7) + ' l-2.9 -1.2 l1.1 2.3 l-2.5 .8 l3.6 .9 Z" fill="#b58a56" stroke="#3b2918" stroke-width=".8"/>';
    s += '</g>';
    return s;
  }

  function stoneBridgeArt(st) {
    var m = bridgeDims(st), L = m.L, W = m.W, hw = m.halfL, hh = m.halfW, id = st.id;
    var s = '';
    s += '<g class="psb-bridge-shadow">' + rectEl(-hw - 2.6, -hh + 2.8, L + 5.2, W, 7, '#03111b', { 'fill-opacity': '.55' }) + '</g>';

    // 两端桥台
    for (var side = -1; side <= 1; side += 2) {
      var ax = side < 0 ? -hw - 1.4 : hw - 6.4;
      s += rectEl(ax, -hh - 2.6, 7.8, W + 5.2, 2.2, side < 0 ? '#a19d8b' : '#959180', { stroke: '#2f373a', 'stroke-width': '1.45' });
      s += rectEl(ax + 1.15, -hh - 1.85, 5.5, 2.1, 1.0, '#d2ccb8', { opacity: '.7' });
      s += '<path d="M' + f(ax + 2.5) + ' ' + f(-hh + 1.6) + 'v' + f(W - 3.2) + 'M' + f(ax + 0.8) + ' ' + f(0.6) + 'h6.4" stroke="#4c5454" stroke-width="1" opacity=".55"/>';
    }

    // 桥面基座 + 石板（5 块）
    s += rectEl(-hw + 3.1, -hh + 2.1, L - 6.2, W - 4.2, 2.2, '#8d8a7b', { stroke: '#2c3538', 'stroke-width': '1.5' });
    var slabs = ['#c7c1ad', '#b6b09c', '#d1cab5', '#aba693', '#bfb9a5'];
    var n = 5, inset = 5.2, gap = 1.1;
    var sw = (L - inset * 2 - gap * (n - 1)) / n;
    for (var i = 0; i < n; i++) {
      var x = -hw + inset + i * (sw + gap);
      var col = slabs[(i + Math.floor(rnd(id, 'sc') * slabs.length)) % slabs.length];
      var syy = -hh + 3.5, shh = W - 7.0;
      s += rectEl(x, syy, sw, shh, 1.25, col, { stroke: '#474f50', 'stroke-width': '.95' });
      s += '<path d="M' + f(x + 1.1) + ' ' + f(syy + 1.7) + 'H' + f(x + sw - 1.1) + '" stroke="#fff8e6" stroke-width="1.0" opacity=".4" stroke-linecap="round"/>';
      s += '<path d="M' + f(x + 0.9) + ' ' + f(syy + shh - 1.7) + 'H' + f(x + sw - 0.9) + '" stroke="#4e5859" stroke-width=".8" opacity=".42" stroke-linecap="round"/>';
      if (rnd(id, 'sg' + i) < 0.5) s += '<path d="M' + f(x + sw * 0.45) + ' ' + f(syy + 2.6) + 'l' + f(-1.2) + ' ' + f(shh * 0.22) + 'l1.6 1.2" fill="none" stroke="#6d7169" stroke-width=".7" opacity=".5"/>';
    }
    // 中央磨旧亮带
    s += '<path d="M' + f(-hw + 9) + ' ' + f(0.4) + 'H' + f(hw - 9) + '" stroke="#fff6dd" stroke-width="2.4" opacity=".14" stroke-linecap="round"/>';

    // 两侧护栏（栏板 + 垛口）
    for (var ps = -1; ps <= 1; ps += 2) {
      var py = ps < 0 ? -hh - 2.9 : hh - 1.9;
      s += rectEl(-hw + 0.8, py, L - 1.6, 4.8, 2.0, '#d6d0bc', { stroke: '#2f383b', 'stroke-width': '1.5' });
      s += '<path d="M' + f(-hw + 2.6) + ' ' + f(py + 1.25) + 'H' + f(hw - 2.6) + '" stroke="#fff9e8" stroke-width="1.05" opacity=".58" stroke-linecap="round"/>';
      for (var jx = -hw + 5.4; jx <= hw - 7.6; jx += 8.4) {
        s += rectEl(jx, ps < 0 ? py - 1.1 : py + 4.8 - 1.7, 4.8, 2.7, 0.95, '#efeada', { stroke: '#343d40', 'stroke-width': '1.0' });
        s += '<path d="M' + f(jx + 1.0) + ' ' + f(py + (ps < 0 ? -0.2 : 3.1)) + 'h2.8" stroke="#fffdf1" stroke-width=".8" opacity=".55"/>';
      }
      for (var kx = -hw + 9; kx <= hw - 9; kx += 7.2) {
        s += '<path d="M' + f(kx) + ' ' + f(py + 0.8) + 'v3.2" stroke="#59605e" stroke-width="1.05" opacity=".55"/>';
      }
    }

    // 四角石柱
    for (var px = -1; px <= 1; px += 2) {
      for (var pyl = -1; pyl <= 1; pyl += 2) {
        var cxp = px * (hw - 4.2), cyp = pyl * (hh + 0.9);
        s += rectEl(cxp - 3.9, cyp - 3.9, 7.8, 7.8, 2.3, '#ece7d5', { stroke: '#2d3639', 'stroke-width': '1.45' });
        s += '<path d="M' + f(cxp - 2.6) + ' ' + f(cyp - 2.0) + 'h5.2" stroke="#fffdf2" stroke-width="1.1" opacity=".75" stroke-linecap="round"/>';
        s += circleEl(cxp, cyp + 0.9, 1.7, '#b7b19d', { stroke: '#5a625f', 'stroke-width': '.7' });
      }
    }
    return s;
  }

  function stoneDamageArt(st) {
    var L = 44, W = 23, hw = 22, hh = 11.5, id = st.id;
    var sev = clamp01(1 - st.hp / (st.maxHp || 4));
    var s = '<g class="psb-damage">';
    var cracks = Math.max(1, Math.min(3, Math.ceil(sev * 3.3)));
    for (var c = 0; c < cracks; c++) {
      var x = (rnd(id, 'c' + c) - 0.5) * L * 0.52, y = -hh + 2.6;
      var d = 'M' + f(x) + ' ' + f(y);
      for (var k = 1; k <= 4; k++) {
        var nx = x + (rnd(id, 'cx' + c + '_' + k) - 0.5) * 6.2 + (k % 2 ? 1.8 : -1.6);
        var ny = -hh + 2.6 + (W - 5.4) * k / 4;
        d += 'L' + f(nx) + ' ' + f(ny);
        x = nx; y = ny;
      }
      s += '<path d="' + d + '" fill="none" stroke="#252d30" stroke-width="' + f(1.5 + sev * 0.65) + '" stroke-linecap="round" stroke-linejoin="round" opacity=".95"/>';
      s += '<path d="' + d + '" fill="none" stroke="#f5efdc" stroke-width=".65" stroke-linecap="round" stroke-linejoin="round" opacity=".35" transform="translate(.9 .8)"/>';
    }
    // 护栏/桥面缺口
    var mx0 = -hw + 7.4 + rnd(id, 'notch') * L * 0.4;
    var nw = 5.0 + sev * 4.4, nh = 5.6 + sev * 4.2;
    s += '<path d="M' + f(mx0) + ' ' + f(-hh - 2.9) + ' l' + f(nw) + ' 0 l' + f(nw * 0.5) + ' ' + f(nh * 0.5) + ' l' + f(-nw * 0.35) + ' ' + f(nh * 0.36) + ' l' + f(-nw * 0.62) + ' ' + f(-nh * 0.14) + ' l' + f(-nw * 0.2) + ' ' + f(nh * 0.58) + ' l' + f(-nw * 0.5) + ' ' + f(-nh * 0.5) + ' Z" fill="#061b27" stroke="#333b3d" stroke-width="1.15" stroke-linejoin="round"/>';
    s += '<path d="M' + f(mx0 + nw * 0.9) + ' ' + f(-hh - 2.4) + ' l4.1 -1.4 l-1.0 2.8 l2.6 .9 l-4.4 1.6 Z" fill="#d3ccb6" stroke="#343c3f" stroke-width=".85"/>';
    // 碎石
    s += '<path d="M' + f(mx0 + 6.4) + ' ' + f(2.2) + ' l3.3 -2.6 l3.8 1.4 l-1.1 3.1 l-3.6 .7 Z" fill="#c2bca8" stroke="#343c3f" stroke-width=".9"/>';
    s += '<circle cx="' + f(mx0 - 2.6) + '" cy="4.4" r="1.5" fill="#b9b39f" stroke="#343c3f" stroke-width=".7"/>';
    s += '</g>';
    return s;
  }

  // 断桥/端点塌陷：两端残骸（木：残板/断梁/垂绳；石：桥台/碎石）+ 中央碎屑与涟漪
  function brokenBridgeArt(st) {
    var wood = st.baseType === 'wood';
    var m = bridgeDims(st), L = m.L, W = m.W, hw = m.halfL, hh = m.halfW, id = st.id;
    var s = '<g class="psb-stubs">';
    // 残骸阴影
    for (var sh = -1; sh <= 1; sh += 2) {
      var shx = sh < 0 ? -hw - 2.2 : hw + 2.2 - 12.5;
      s += rectEl(shx, -hh + 2.8, 12.5, W, 5, '#03111b', { 'fill-opacity': '.42' });
    }
    if (wood) {
      var colors = ['#c18a53', '#b57d47', '#cf9b62', '#a9703e'];
      for (var side = -1; side <= 1; side += 2) {
        s += '<g class="psb-stub psb-stub-wood"' + (side > 0 ? ' transform="scale(-1 1)"' : '') + '>';
        s += rectEl(-hw - 1.2, -hh + 1.3, 8.6, W - 2.6, 1.7, '#6b4728', { stroke: '#291b10', 'stroke-width': '1.2' });
        // 两块不同长度的残板（锯齿断口）
        var lens = [8.9, 6.4], pxs = [-hw + 0.2, -hw + 4.75];
        for (var j = 0; j < 2; j++) {
          s += rectEl(pxs[j], -hh + 1.6, lens[j], W - 3.2, 1.65, colors[(j + side + 2) % colors.length], { stroke: '#2b1d12', 'stroke-width': '1.2' });
          s += '<path d="M' + f(pxs[j] + 1.0) + ' ' + f(-hh + 3.7) + 'H' + f(pxs[j] + lens[j] - 1.0) + '" stroke="#ffe4b4" stroke-width="1.0" opacity=".36" stroke-linecap="round"/>';
        }
        // 断口木刺
        s += '<path d="M' + f(pxs[0] + lens[0]) + ' ' + f(-hh + 2.0) + ' l4.0 -.7 l-1.6 2.3 l3.1 .8 l-4.2 2.0 l1.2 2.5 l-4.3 1.1 Z" fill="#c99c66" stroke="#35251a" stroke-width=".9"/>';
        s += '<path d="M' + f(pxs[1] + lens[1]) + ' ' + f(-hh + 3.2) + ' l3.1 .4 l-1.2 1.8 l2.2 .9 l-3.1 1.2 Z" fill="#a97a49" stroke="#35251a" stroke-width=".85"/>';
        // 垂落绳索与残桩
        s += '<path d="M' + f(-hw + 1.4) + ' ' + f(-hh - 1.2) + ' Q' + f(-hw + 8.4) + ' ' + f(-hh - 2.2) + ' ' + f(-hw + 10.6) + ' ' + f(-hh + 1.7) + '" fill="none" stroke="#2b1f16" stroke-width="4.2" stroke-linecap="round" opacity=".8"/>';
        s += '<path d="M' + f(-hw + 1.4) + ' ' + f(-hh - 1.2) + ' Q' + f(-hw + 8.4) + ' ' + f(-hh - 2.2) + ' ' + f(-hw + 10.6) + ' ' + f(-hh + 1.7) + '" fill="none" stroke="#f2d29a" stroke-width="2.05" stroke-linecap="round"/>';
        s += circleEl(-hw + 0.7, -hh + 1.1, 3.1, '#2b1c11', { stroke: '#f4d39a', 'stroke-width': '1.2' });
        s += circleEl(-hw + 0.7, -hh + 1.1, 1.4, '#8b5f36');
        s += '</g>';
      }
      // 中央漂浮残板 / 木刺 / 水纹
      s += '<g class="psb-debris">';
      s += '<ellipse cx="-4.2" cy="3.0" rx="9.2" ry="3.0" fill="none" stroke="#c9f2f4" stroke-width="1.25" opacity=".5"/>';
      s += '<ellipse cx="4.8" cy="-1.6" rx="6.2" ry="2.3" fill="none" stroke="#c9f2f4" stroke-width="1.1" opacity=".36"/>';
      s += '<g transform="rotate(-13 -4 0)">' + rectEl(-9.0, -2.0, 9.6, 3.9, 1.5, '#c1915b', { stroke: '#362518', 'stroke-width': '1.0' }) + '<path d="M-8.0 -1.1h7.3" stroke="#ffe4b4" stroke-width=".8" opacity=".35"/></g>';
      s += '<g transform="rotate(10 4 1)">' + rectEl(1.9, -0.1, 6.8, 3.2, 1.25, '#9b6e43', { stroke: '#362518', 'stroke-width': '1.0' }) + '</g>';
      s += '<path d="M-7.2 -3.2l2.7 1.7M2.6 -4.0l1.9 1.1M8.0 3.0l2.2-1.0M-2.6 5.6l2.0-1.2" stroke="#d8ad76" stroke-width="1.35" stroke-linecap="round"/>';
      s += '</g>';
    } else {
      for (var side2 = -1; side2 <= 1; side2 += 2) {
        s += '<g class="psb-stub psb-stub-stone"' + (side2 > 0 ? ' transform="scale(-1 1)"' : '') + '>';
        // 残桥台（右侧锯齿断口）
        var pts = [
          [-hw - 1.6, -hh - 2.6], [-hw + 8.0, -hh - 2.6], [-hw + 10.3, -hh + 0.1], [-hw + 8.6, -hh + 2.2],
          [-hw + 10.7, -hh + 4.4], [-hw + 8.9, -hh + 6.0], [-hw + 10.1, -hh + 8.4], [-hw + 8.1, hh + 2.6], [-hw - 1.6, hh + 2.6]
        ];
        var d = 'M' + f(pts[0][0]) + ' ' + f(pts[0][1]);
        for (var p = 1; p < pts.length; p++) d += 'L' + f(pts[p][0]) + ' ' + f(pts[p][1]);
        d += 'Z';
        s += '<path d="' + d + '" fill="#a8a392" stroke="#333c3f" stroke-width="1.5" stroke-linejoin="round"/>';
        s += '<path d="M' + f(-hw + 0.4) + ' ' + f(-hh - 1.8) + 'H' + f(-hw + 7.2) + '" stroke="#f2ecda" stroke-width="1.2" opacity=".6" stroke-linecap="round"/>';
        s += '<path d="M' + f(-hw + 2.0) + ' ' + f(-hh + 2.0) + 'l4.4 2.4m-3.8 2.0l5.2 1.6m-6.0 2.4l4.0 1.8" stroke="#4c5554" stroke-width="1.0" opacity=".55" fill="none"/>';
        // 残护栏与残柱
        s += rectEl(-hw + 0.4, -hh - 4.2, 6.6, 4.4, 1.7, '#d6d0bc', { stroke: '#2f383b', 'stroke-width': '1.35' });
        s += rectEl(-hw + 1.2, -hh - 5.2, 3.4, 2.4, .8, '#efeada', { stroke: '#343d40', 'stroke-width': '.9' });
        s += rectEl(-hw + 0.9, hh + 0.5, 5.6, 4.6, 1.7, '#c2bca8', { stroke: '#2f383b', 'stroke-width': '1.2' });
        s += rectEl(-hw + 5.4, -hh - 0.4, 7.2, 7.6, 2.1, '#e6e0cd', { stroke: '#2d3639', 'stroke-width': '1.35' });
        s += circleEl(-hw + 9.0, -hh + 3.4, 1.5, '#b7b19d', { stroke: '#5a625f', 'stroke-width': '.65' });
        s += '</g>';
      }
      // 水中碎石与涟漪
      s += '<g class="psb-debris">';
      s += '<ellipse cx="-2.8" cy="3.2" rx="10.5" ry="3.3" fill="none" stroke="#c9f2f4" stroke-width="1.3" opacity=".52"/>';
      s += '<ellipse cx="5.2" cy="-2.4" rx="5.4" ry="2.1" fill="none" stroke="#c9f2f4" stroke-width="1.1" opacity=".38"/>';
      s += '<g transform="rotate(-16 -3 0)"><path d="M-8.2 -1.8 l4.0 -2.9 l4.5 1.3 l-1.2 3.9 l-4.5 .8Z" fill="#c0baa6" stroke="#343c3f" stroke-width="1.05"/></g>';
      s += '<g transform="rotate(12 4 2)"><path d="M.6 1.0 l3.0 -2.4 l3.4 1.2 l-1.0 3.1 l-3.6 .4Z" fill="#a9a594" stroke="#343c3f" stroke-width="1.0"/></g>';
      s += '<circle cx="8.0" cy="-3.8" r="1.7" fill="#bab4a0" stroke="#343c3f" stroke-width=".8"/>';
      s += '<circle cx="-8.4" cy="4.5" r="1.25" fill="#a7a291" stroke="#343c3f" stroke-width=".7"/>';
      s += '</g>';
    }
    s += '</g>';
    return s;
  }

  function bridgeArt(st, geom, opts) {
    opts = opts || {};
    var broken = st.broken || st.collapsed;
    var stateName = st.collapsed ? 'collapsed' : st.broken ? 'broken' : st.damaged ? 'damaged' : 'intact';
    var cls = 'psb-bridge psb-' + st.baseType + (broken ? ' psb-broken' : '') + (st.damaged ? ' psb-damaged' : '') +
      (st.collapsed ? ' psb-collapsed' : '') + (st.remembered ? ' psb-remembered' : '');
    var s = '<g class="' + cls + '" data-psb-edge="' + esc(st.id) + '" data-psb-kind="' + st.baseType + '" data-psb-state="' + stateName + '"' +
      (st.remembered ? ' opacity=".72"' : '') + ' transform="translate(' + f(geom.mx) + ' ' + f(geom.my) + ') rotate(' + f(geom.angle) + ')">';
    if (broken) {
      s += brokenBridgeArt(st);
    } else if (st.baseType === 'wood') {
      s += woodBridgeArt(st);
      if (st.damaged) s += woodDamageArt(st);
    } else {
      s += stoneBridgeArt(st);
      if (st.damaged) s += stoneDamageArt(st);
    }
    if (!broken && opts.showHp !== false && st.visible && st.hpKnown !== false && st.hp != null) s += hpPlate(st);
    s += '</g>';
    return s;
  }

  function bridgeItemsOf(model) {
    var out = [];
    for (var i = 0; i < model.states.length; i++) {
      var st = model.states[i];
      if (!BRIDGE_TYPES[st.baseType]) continue;
      if (!isShown(st, model.visibility)) continue;
      var g = model.geoms.get(st.id);
      if (g) out.push({ state: st, geom: g });
    }
    return out;
  }

  function bridgeLayerSvg(model, opts) {
    var items = bridgeItemsOf(model);
    var out = '<g class="psb-layer psb-bridges" aria-hidden="true">';
    for (var i = 0; i < items.length; i++) out += bridgeArt(items[i].state, items[i].geom, opts || model.v);
    out += '</g>';
    return out;
  }

  /* ======================================================================
   * 8. 高亮 / 耐久预告 / 桥梁信息 / 提示框
   * ==================================================================== */

  var TONE_COLORS = { aim: '#ffd47d', repair: '#9ff2c8', inspect: '#bfe9ff', selected: '#fff0bd' };
  var ROUTE_TONES = { wood: '#ffd08a', stone: '#f0e9d3', shoal: '#8fe8ee', high: '#c2f4ff', blocked: '#ff9f8d' };

  function toneForMode(mode) { return TONE_COLORS[mode] || TONE_COLORS.inspect; }

  function previewFor(previews, st) {
    if (!previews || !st || !BRIDGE_TYPES[st.baseType]) return null;
    var pe = previews[st.id];
    if (!pe) return null;
    var hpAfter = null, delta = null;
    if (finiteNum(pe.hpAfter)) { hpAfter = clamp(Math.round(pe.hpAfter), 0, st.maxHp); delta = hpAfter - st.hp; }
    else if (finiteNum(pe.delta)) { delta = Math.round(pe.delta); hpAfter = clamp(st.hp + delta, 0, st.maxHp); }
    if (hpAfter === null) return null;
    return { hpAfter: hpAfter, delta: delta };
  }

  // 选中桥的描边：沿桥跨向旋转，包住桥面与绳索。
  function highlightSvg(st, geom, tone) {
    var m = bridgeDims(st);
    var L = m.L + 15, W = m.W + (st.baseType === 'wood' ? 30 : 20);
    var bx = L / 2 + 2.5, by = W / 2 + 2.5;
    var s = '<g class="psb-selected" data-psb-selected="' + esc(st.id) + '" transform="translate(' + f(geom.mx) + ' ' + f(geom.my) + ') rotate(' + f(geom.angle) + ')">';
    s += rectEl(-L / 2, -W / 2, L, W, 13, tone, { 'fill-opacity': '.09' });
    s += '<rect class="psb-selected-outline" x="' + f(-L / 2) + '" y="' + f(-W / 2) + '" width="' + f(L) + '" height="' + f(W) + '" rx="13" fill="none" stroke="' + tone + '" stroke-width="2.3" stroke-dasharray="7.5 5.2" stroke-linecap="round"/>';
    for (var sx = -1; sx <= 1; sx += 2) {
      for (var sy = -1; sy <= 1; sy += 2) {
        s += '<path d="M' + f(sx * bx) + ' ' + f(sy * (by - 8.5)) + 'L' + f(sx * bx) + ' ' + f(sy * by) + 'L' + f(sx * (bx - 8.5)) + ' ' + f(sy * by) + '" fill="none" stroke="' + tone + '" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>';
      }
    }
    s += '</g>';
    return s;
  }

  // 耐久预告小牌：“耐久 2 → 1”，放在桥的侧上方（远离角色中心）。
  function previewBadgeSvg(st, geom, pv, tone) {
    if (!pv) return '';
    var m = bridgeDims(st);
    var text;
    if (st.hpKnown !== false && st.hp != null) text = '耐久 ' + st.hp + ' → ' + pv.hpAfter;
    else text = '预计耐久 ' + (pv.delta != null ? (pv.delta > 0 ? '+' : '') + pv.delta : '变化');
    var fs = 12.3, h = 23, padX = 8;
    var w = Math.ceil(textPx(text, fs) + padX * 2);
    var rad = geom.angle * Math.PI / 180;
    var lx = 0, ly = -(m.halfW + (st.baseType === 'wood' ? 25 : 19));
    var x = geom.mx + Math.cos(rad) * lx - Math.sin(rad) * ly;
    var y = geom.my + Math.sin(rad) * lx + Math.cos(rad) * ly;
    var s = '<g class="psb-preview" data-psb-edge="' + esc(st.id) + '" data-psb-hp-after="' + pv.hpAfter + '" transform="translate(' + f(x) + ' ' + f(y) + ')" pointer-events="none">';
    s += '<rect x="' + f(-w / 2) + '" y="' + f(-h / 2) + '" width="' + f(w) + '" height="' + f(h) + '" rx="' + f(h / 2) + '" fill="#06141f" fill-opacity=".93" stroke="' + tone + '" stroke-width="1.25"/>';
    s += '<text x="0" y="' + f(fs * 0.36) + '" text-anchor="middle" font-size="' + f(fs) + '" font-weight="700" fill="#f6fbff">' + esc(text) + '</text>';
    s += '</g>';
    return s;
  }

  function repairInfo(st, playerPos, opts) {
    opts = opts || {};
    if (!BRIDGE_TYPES[st.baseType]) return null;
    var cost = st.baseType === 'wood' ? 1 : 2;
    var needed = st.broken || st.hp < st.maxHp;
    var adjacent = !!playerPos && (playerPos === st.a || playerPos === st.b);
    var eligible = needed && !st.collapsed && adjacent;
    var reason = '';
    if (st.collapsed) reason = '对岸已塌陷，无法抢修';
    else if (!needed) reason = '桥面完好，无需抢修';
    else if (!adjacent) reason = '需站在桥的任一端点';
    if (opts.repairBlocked === true || opts.canRepair === false) {
      eligible = false;
      reason = typeof opts.repairBlocked === 'string' ? opts.repairBlocked : (opts.repairReason || '当前无法抢修');
    }
    if (opts.repairEligible === true) { eligible = needed && !st.collapsed; if (eligible) reason = ''; }
    if (opts.repairEligible === false && eligible) { eligible = false; reason = opts.repairReason || '当前无法抢修'; }
    return { needed: needed, eligible: eligible, cost: cost, adjacent: adjacent, reason: reason };
  }

  function bridgeStateText(st) {
    if (st.collapsed) return '对岸已塌陷';
    if (st.broken) return '已断';
    if (st.damaged) return '受损';
    return '完好';
  }

  function bridgeNameOf(st) {
    if (st.broken) return '断桥';
    return st.baseType === 'stone' ? '石桥' : '木桥';
  }

  // 通用边界摘要：供长按详情、热点二次选择、提示框使用。纯数据 + 安全 HTML。
  function boundarySummary(edge, opts) {
    opts = opts || {};
    var st = toState(edge, opts);
    if (!st) return null;
    var isBridge = !!BRIDGE_TYPES[st.baseType];
    var isShoal = st.baseType === 'shoal';
    var pvMap = previewOf(opts);
    var pv = previewFor(pvMap, st);
    var playerPos = typeof opts.playerPos === 'string' ? opts.playerPos : '';
    if (!playerPos && opts.player && typeof opts.player.pos === 'string') playerPos = opts.player.pos;
    var repair = isBridge ? repairInfo(st, playerPos, opts) : null;
    var wl = waterStateOf({ waterLevel: st.waterLevel, weather: st.weather });
    var hpKnown = st.hpKnown !== false && st.hp != null;
    var hpText, hpLabel, hpChange = '';
    if (isBridge) {
      if (!hpKnown) { hpText = '未知'; hpLabel = '耐久未知'; }
      else { hpText = st.hp + ' / ' + st.maxHp; hpLabel = '耐久 ' + hpText; }
      if (pv) {
        hpChange = hpKnown ? (st.hp + ' → ' + pv.hpAfter) : ('变化 ' + (pv.delta != null ? (pv.delta > 0 ? '+' : '') + pv.delta : ''));
      }
    } else { hpText = ''; hpLabel = ''; }

    var stateText, title, label, costText, lines, tone;
    if (isBridge) {
      label = bridgeNameOf(st);
      stateText = bridgeStateText(st);
      title = st.broken ? ('断桥 · ' + (st.baseType === 'wood' ? '木桥' : '石桥')) : (label + ' · ' + stateText);
      costText = st.passable ? '通过不另收 AP' : ('不可通行 · ' + (reasonLabel(st.reason) || '不可用'));
      tone = st.collapsed || st.broken ? 'broken' : st.damaged ? 'damaged' : st.baseType;
      lines = [title];
      lines.push(hpLabel + (pv && hpKnown ? ' · 预计耐久 ' + hpChange : ''));
      if (st.collapsed) lines.push('不可通行：对岸已塌陷，无法使用或抢修');
      else if (st.broken) lines.push('不可通行：桥面已断。抢修后下轮恢复为完好桥梁');
      else lines.push('可通行：过桥不另收 AP' + (st.damaged ? '；当前受损' : ''));
      if (repair) {
        if (st.collapsed) lines.push('抢修：不可用（对岸已塌陷）');
        else if (!repair.needed) lines.push('抢修：无需抢修 · 桥面完好');
        else if (repair.eligible) lines.push('抢修：可用 · ' + (st.baseType === 'wood' ? '木桥 1 AP' : '石桥 2 AP') + ' · 抢修后下轮恢复');
        else lines.push('抢修条件：' + (repair.reason || '站到桥的任一端点') + (repair.cost ? ' · ' + repair.cost + ' AP' : ''));
      }
      if (st.remembered) lines.push('记忆信息 · 耐久非实时，显示为未知');
      if (wl.high) lines.push('涨水期间桥梁仍可通行，不受水位影响');
      if (st.flood !== undefined && !isShoal) { /* noop */ }
    } else if (isShoal) {
      label = '浅滩';
      stateText = st.collapsed ? '对岸已塌陷' : st.closed ? '涨水封滩' : wl.high ? '涨水可涉' : '可涉水';
      title = '浅滩 · ' + stateText;
      costText = st.passable ? ('涉水 +' + st.cost + ' AP') : ('不可通行 · ' + (reasonLabel(st.reason) || '不可用'));
      tone = st.passable ? (wl.high ? 'high' : 'shoal') : 'blocked';
      lines = [title];
      if (st.collapsed) lines.push('不可通行：对岸已塌陷');
      else if (st.closed) lines.push('不可通行：涨水封滩；水位恢复后重新开放');
      else lines.push('可涉水：附加 +' + st.cost + ' AP' + (wl.high ? '（' + (wl.weather === 'storm' ? '灵能风暴' : '暴雨') + '涨水）' : ''));
      lines.push('潜行、疾行与普通移动可过；滑铲不能通过浅滩');
      lines.push('经过浅滩会产生水声（潜行也不能完全无声）');
      if (wl.high && !st.closed) lines.push('当前为' + waterLabel(wl) + '：基础附加费 2 → ' + st.cost + ' AP');
      lines.push('近身地刺不可隔着浅滩发动；普通射击不受阻挡');
    } else {
      label = '主河';
      stateText = st.collapsed ? '对岸已塌陷' : '不可通行';
      title = label + ' · ' + stateText;
      costText = '不可通行';
      tone = 'blocked';
      lines = [title, '不可通行：主河阻断'];
      lines.push('普通射击、预判、投石与侦察不受主河阻挡');
      lines.push('沿河岸移动不算过河，不另收费');
    }
    var text = lines.join('\n');
    var short = isBridge ? (label === '断桥' ? '断桥' : label + (st.damaged ? ' 受损' : '')) : (label + (st.closed ? ' 封滩' : ''));
    var aria = title + (hpLabel ? ' · ' + hpLabel : '') + (pv ? ' · 预计耐久 ' + hpChange : '') + (isBridge ? ' · ' + (repair && repair.eligible ? '可抢修' : stateText) : '');
    return {
      id: st.id, a: st.a, b: st.b, kind: st.kind, baseType: st.baseType,
      label: label, title: title, stateText: stateText, stateName: isBridge ? (st.collapsed ? 'collapsed' : st.broken ? 'broken' : st.damaged ? 'damaged' : 'intact') : (st.closed ? 'closed' : 'open'),
      hp: isBridge ? st.hp : null, maxHp: isBridge ? st.maxHp : 0, hpKnown: isBridge ? hpKnown : false,
      hpText: hpText, hpLabel: hpLabel, hpChange: hpChange,
      damaged: st.damaged, broken: st.broken, collapsed: st.collapsed,
      passable: st.passable, blocked: st.blocked, reason: st.reason, reasonText: reasonLabel(st.reason),
      cost: finiteNum(st.cost) ? st.cost : null, costText: costText,
      waterLevel: wl.level, weather: wl.weather, waterLabel: waterLabel(wl),
      remembered: st.remembered, visible: st.visible,
      preview: pv, repair: repair,
      short: short, aria: aria, lines: lines, text: text, html: ''
    };
  }

  // 提示框 HTML：不含 <style>/<script>，全部动态内容转义；样式在 boundary-ui.css 的 .psb-tip 段。
  function tipHtml(summary) {
    if (!summary) return '';
    var s = summary;
    var h = '<div class="psb-tip psb-tip-' + safeToken(s.baseType) + (s.blocked ? ' psb-tip-blocked' : '') + '" data-psb-tip-edge="' + esc(s.id) + '" data-psb-tip-kind="' + safeToken(s.baseType) + '">';
    h += '<div class="psb-tip-head"><span class="psb-tip-name">' + esc(s.title) + '</span>';
    if (BRIDGE_TYPES[s.baseType] && s.hpKnown) {
      h += '<span class="psb-tip-pips" aria-hidden="true">';
      for (var i = 0; i < s.maxHp; i++) h += '<i class="psb-tip-pip' + (i < s.hp ? ' on' : '') + '"></i>';
      h += '</span>';
    }
    h += '</div>';
    if (s.remembered) h += '<div class="psb-tip-mem">记忆中 · 非实时信息</div>';
    if (BRIDGE_TYPES[s.baseType]) {
      h += '<div class="psb-tip-row"><span>耐久</span><b>' + esc(s.hpKnown ? s.hpText : '未知') + '</b></div>';
      if (s.preview) h += '<div class="psb-tip-preview">预计耐久 ' + esc(s.hpKnown ? s.hpChange : (s.preview.delta != null ? (s.preview.delta > 0 ? '+' : '') + s.preview.delta : '变化')) + '</div>';
      h += '<div class="psb-tip-row"><span>通行</span><b>' + esc(s.costText) + '</b></div>';
      if (s.repair) {
        var rt = s.collapsed ? '不可用（对岸已塌陷）' : !s.repair.needed ? '无需抢修' : s.repair.eligible ? '可抢修 · ' + s.repair.cost + ' AP' : (s.repair.reason || '需站在桥端');
        h += '<div class="psb-tip-row"><span>抢修</span><b>' + esc(rt) + '</b></div>';
      }
      if (s.waterLevel === 'high') h += '<div class="psb-tip-note">涨水期间桥梁仍可通行</div>';
    } else if (s.baseType === 'shoal') {
      h += '<div class="psb-tip-row"><span>涉水</span><b>' + esc(s.costText) + '</b></div>';
      h += '<div class="psb-tip-row"><span>水位</span><b>' + esc(s.waterLabel) + '</b></div>';
      h += '<div class="psb-tip-note">' + esc(s.collapsed ? '对岸已塌陷，无法通行或涉水。' : s.closed ? '涨水封滩；水位恢复后开放。可改走桥梁或绕行。' : '潜行/疾行可过，滑铲不可过；经过会产生水声。') + '</div>';
    } else {
      h += '<div class="psb-tip-row"><span>通行</span><b>' + esc(s.costText) + '</b></div>';
      h += '<div class="psb-tip-note">沿河岸移动不算过河；普通射击不受阻挡。</div>';
    }
    h += '</div>';
    return h;
  }

  function boundarySummaryHtml(edge, opts) {
    var sum = boundarySummary(edge, opts);
    if (!sum) return '';
    sum.html = tipHtml(sum);
    return sum.html;
  }

  // 对外的边界摘要：把 html 一并算好（boundarySummary 本身不递归）。
  function fullBoundarySummary(edge, opts) {
    var sum = boundarySummary(edge, opts);
    if (sum) sum.html = tipHtml(sum);
    return sum;
  }
  function bridgeSummary(edge, opts) {
    var st = toState(edge, opts || {});
    if (!st || !BRIDGE_TYPES[st.baseType]) return null;
    return fullBoundarySummary(st, opts || {});
  }
  function bridgeTooltipHTML(edge, opts) {
    var sum = bridgeSummary(edge, opts || {});
    return sum ? sum.html : '';
  }
  function edgeTooltipHTML(edge, opts) {
    var sum = fullBoundarySummary(edge, opts || {});
    return sum ? sum.html : '';
  }

  /* ======================================================================
   * 9. 桥梁热点（触控热区 + 命中检测）
   * ==================================================================== */

  function hotspotSvg(h) {
    var r = h.r, tone = h.tone, mode = h.mode;
    var s = '<g class="psb-hotspot psb-hotspot-' + mode + (h.selected ? ' psb-selected' : '') + '" data-psb-edge="' + esc(h.edgeId) +
      '" data-psb-mode="' + mode + '" data-psb-action="' + mode + '" data-psb-kind="' + h.baseType + '" data-psb-state="' + h.stateName +
      '" data-psb-hp="' + (h.hpKnown ? h.hp : '') + '" data-psb-max="' + h.maxHp + '" role="button" tabindex="0" aria-label="' + esc(h.aria) + '" pointer-events="all">';
    s += '<title>' + esc(h.aria) + '</title>';
    s += '<circle class="psb-hotspot-glow" cx="' + f(h.cx) + '" cy="' + f(h.cy) + '" r="' + f(r + 1.5) + '" fill="none" stroke="' + tone + '" stroke-width="5.5" stroke-opacity=".2"/>';
    if (h.selected) s += '<circle class="psb-hotspot-active" cx="' + f(h.cx) + '" cy="' + f(h.cy) + '" r="' + f(r) + '" fill="' + tone + '" fill-opacity=".09"/>';
    var dash = mode === 'aim' ? ' stroke-dasharray="7 5.5"' : mode === 'repair' ? ' stroke-dasharray="3.2 4.6"' : '';
    s += '<circle class="psb-hotspot-ring" cx="' + f(h.cx) + '" cy="' + f(h.cy) + '" r="' + f(r) + '" fill="none" stroke="' + tone + '" stroke-width="' + (h.selected ? '2.9' : '2.15') + '"' + dash + ' stroke-linecap="round" stroke-opacity="' + (h.selected ? '.98' : '.82') + '"/>';
    if (mode === 'aim') {
      for (var k = 0; k < 4; k++) {
        var a = k * Math.PI / 2 + Math.PI / 4;
        var c = Math.cos(a), sn = Math.sin(a);
        s += '<path class="psb-hotspot-tick" d="M' + f(h.cx + c * (r - 5.5)) + ' ' + f(h.cy + sn * (r - 5.5)) + 'L' + f(h.cx + c * (r + 4.5)) + ' ' + f(h.cy + sn * (r + 4.5)) + '" stroke="' + tone + '" stroke-width="1.8" stroke-linecap="round" opacity=".75"/>';
      }
    }
    s += '<circle class="psb-hotspot-hit" cx="' + f(h.cx) + '" cy="' + f(h.cy) + '" r="' + f(r) + '" fill="#ffffff" fill-opacity="0" stroke="none" pointer-events="all"/>';
    s += '</g>';
    return s;
  }

  function hotspotModel(model, v) {
    var mode = normMode(v.mode !== undefined ? v.mode : v.hotspotMode);
    var scale = scaleOf(v);
    var empty = { mode: 'off', list: [], byId: {}, svg: '', scale: scale, radius: 0, diameterPx: 0 };
    if (mode === 'off') return empty;
    var rWorld = Math.ceil((HOTSPOT_MIN_PX / 2) / scale * 100) / 100;
    var playerPos = typeof v.playerPos === 'string' ? v.playerPos : '';
    if (!playerPos && v.player && typeof v.player.pos === 'string') playerPos = v.player.pos;
    var allow = Array.isArray(v.hotspotIds) ? new Set(v.hotspotIds.filter(function (x) { return typeof x === 'string'; })) : null;
    var previews = previewOf(v);
    var sel = selectedIdOf(v);
    var tone = toneForMode(mode);
    var list = [], byId = {}, svg = '';
    for (var i = 0; i < model.states.length; i++) {
      var st = model.states[i];
      if (!BRIDGE_TYPES[st.baseType]) continue;
      if (!st.known) continue; // 只对已知或可见的桥生成热点，绝不泄漏迷雾中的桥
      var g = model.geoms.get(st.id);
      if (!g) continue;
      var ok = false;
      if (mode === 'aim') ok = !st.broken && !st.collapsed && (allow ? allow.has(st.id) : true);
      else if (mode === 'repair') ok = !st.collapsed && (st.broken || st.hp < st.maxHp) && (allow ? allow.has(st.id) : (!!playerPos && (st.a === playerPos || st.b === playerPos)));
      else if (mode === 'inspect') ok = allow ? allow.has(st.id) : true;
      if (!ok) continue;
      var pv = previewFor(previews, st);
      var rep = repairInfo(st, playerPos, v);
      var stateName = st.collapsed ? 'collapsed' : st.broken ? 'broken' : st.damaged ? 'damaged' : 'intact';
      var hpKnown = st.hpKnown !== false && st.hp != null;
      var label = bridgeNameOf(st);
      var stateText = bridgeStateText(st);
      var hpText;
      if (!hpKnown) hpText = '耐久未知';
      else if (pv) hpText = st.hp + ' → ' + pv.hpAfter;
      else hpText = st.hp + ' / ' + st.maxHp;
      var hint = mode === 'aim' ? (pv ? '设为预判目标 · 预计耐久 ' + (hpKnown ? st.hp + ' → ' + pv.hpAfter : (pv.delta > 0 ? '+' : '') + pv.delta) : '点选为预判目标')
        : mode === 'repair' ? '点选抢修 · ' + rep.cost + ' AP'
        : '查看状态、耐久与抢修条件';
      var aria = label + ' · ' + stateText + ' · ' + hpText + (st.remembered ? ' · 记忆信息' : '') + ' · ' + hint;
      var hs = {
        edgeId: st.id, a: st.a, b: st.b,
        cx: g.mx, cy: g.my, r: rWorld,
        x: g.mx - rWorld, y: g.my - rWorld, w: rWorld * 2, h: rWorld * 2,
        shape: 'circle', scale: scale, pxDiameter: rWorld * 2 * scale,
        mode: mode, action: mode,
        label: label, stateText: stateText, stateName: stateName,
        baseType: st.baseType, kind: st.kind,
        hp: st.hp, maxHp: st.maxHp, hpKnown: hpKnown, damaged: st.damaged, broken: st.broken, collapsed: st.collapsed,
        remembered: st.remembered, visible: st.visible, known: st.known,
        hpText: hpText, hpLabel: '耐久 ' + hpText,
        hpAfter: pv ? pv.hpAfter : null, delta: pv ? pv.delta : null, preview: pv,
        repairCost: rep.cost, repairEligible: rep.eligible, repairNeeded: rep.needed, repairReason: rep.reason,
        hint: hint, tone: tone, aria: aria, selected: st.id === sel,
        short: label + ' ' + (hpKnown ? (pv ? st.hp + '→' + pv.hpAfter : st.hp + '/' + st.maxHp) : '?')
      };
      list.push(hs);
      byId[st.id] = hs;
    }
    for (var j = 0; j < list.length; j++) svg += hotspotSvg(list[j]);
    svg = svg ? '<g class="psb-hotspots psb-hotspots-' + mode + '" data-psb-mode="' + mode + '" pointer-events="none">' + svg + '</g>' : '';
    return {
      mode: mode, list: list, byId: byId, svg: svg, scale: scale,
      radius: rWorld, diameterPx: rWorld * 2 * scale,
      minPx: { w: HOTSPOT_MIN_PX, h: HOTSPOT_MIN_PX }
    };
  }

  function buildHotspots(input) {
    var v = readView(input);
    return hotspotModel(buildModel(v), v);
  }

  // 命中检测：返回所有命中的热点（距离由近到远）。>1 个时由调用方弹出二次选择。
  function hotspotsAt(target, x, y) {
    var list = [];
    if (Array.isArray(target)) list = target;
    else if (target && Array.isArray(target.list)) list = target.list;
    if (Array.isArray(x)) { y = x[1]; x = x[0]; }
    else if (x && typeof x === 'object') { y = x.y; x = x.x; }
    var px = Number(x), py = Number(y);
    if (!isFinite(px) || !isFinite(py)) return [];
    var hits = [];
    for (var i = 0; i < list.length; i++) {
      var h = list[i], dx = px - h.cx, dy = py - h.cy;
      var dd = dx * dx + dy * dy;
      if (dd <= h.r * h.r + 1e-6) hits.push({ h: h, d: Math.sqrt(dd) });
    }
    hits.sort(function (a, b) { return a.d - b.d || (a.h.edgeId < b.h.edgeId ? -1 : a.h.edgeId > b.h.edgeId ? 1 : 0); });
    return hits.map(function (o) { return o.h; });
  }
  function hotspotAt(target, x, y) {
    var hits = hotspotsAt(target, x, y);
    return hits.length ? hits[0] : null;
  }

  /* ======================================================================
   * 10. 移动预览：渡河路径标识 / 费用 / 阻挡原因
   * ==================================================================== */

  function routeOf(v) {
    var r = v.route !== undefined ? v.route : null;
    if (r === null && Array.isArray(v.path)) r = { path: v.path, from: v.from, crossedEdges: v.crossedEdges };
    if (!r) return null;
    if (Array.isArray(r)) r = { path: r, from: v.from || v.routeFrom };
    if (typeof r !== 'object') return null;
    var fromRaw = r.from != null ? r.from : (r.start != null ? r.start : (r.origin != null ? r.origin : (v.routeFrom != null ? v.routeFrom : v.from)));
    var from = fromRaw != null ? String(fromRaw) : '';
    var cells;
    if (Array.isArray(r.cells)) cells = r.cells.filter(function (x) { return typeof x === 'string'; });
    else {
      var p = Array.isArray(r.path) ? r.path.filter(function (x) { return typeof x === 'string'; }) : [];
      cells = from && p[0] !== from ? [from].concat(p) : p.slice();
    }
    if (!cells.length) return null;
    var ce = Array.isArray(r.crossedEdges) ? r.crossedEdges : (Array.isArray(r.edges) ? r.edges : null);
    return {
      from: from || cells[0], to: cells[cells.length - 1], cells: cells,
      crossedEdges: ce, unknown: !!(r.unknown || v.routeUnknown)
    };
  }

  function routeSteps(route, byId) {
    var derived = [];
    for (var i = 0; i + 1 < route.cells.length; i++) {
      var id = edgeId(route.cells[i], route.cells[i + 1]);
      if (id && byId.has(id)) derived.push({ id: id, from: route.cells[i], to: route.cells[i + 1] });
    }
    if (!route.crossedEdges || !route.crossedEdges.length) {
      return derived.map(function (d) { var st = byId.get(d.id); return { id: d.id, from: d.from, to: d.to, st: st }; });
    }
    var out = [], taken = [];
    for (var j = 0; j < route.crossedEdges.length; j++) {
      var row = route.crossedEdges[j];
      var rid = typeof row === 'string' ? row : (row && typeof row.id === 'string' ? row.id : (row && row.from && row.to ? edgeId(row.from, row.to) : ''));
      if (!rid) continue;
      if (!taken.some(function (x) { return x.id === rid; })) taken.push({ id: rid });
    }
    // 使用 crossedEdges 的顺序；from/to 优先取行内字段，其次按 cell 序列配对，最后退回边端点。
    var usedDerived = [];
    for (var k = 0; k < taken.length; k++) {
      var tid = taken[k].id, st = byId.get(tid);
      if (!st) continue;
      var row2 = null;
      for (var m = 0; m < route.crossedEdges.length; m++) {
        var x = route.crossedEdges[m];
        var xid = typeof x === 'string' ? x : (x && typeof x.id === 'string' ? x.id : '');
        if (xid === tid) { row2 = x; break; }
      }
      var from = null, to = null;
      if (row2 && typeof row2 === 'object' && typeof row2.from === 'string' && typeof row2.to === 'string') { from = row2.from; to = row2.to; }
      if (!from || !to) {
        for (var q = 0; q < derived.length; q++) {
          if (derived[q].id === tid && usedDerived.indexOf(q) < 0) { usedDerived.push(q); from = derived[q].from; to = derived[q].to; break; }
        }
      }
      if (!from || !to) { from = st.a; to = st.b; }
      out.push({ id: tid, from: from, to: to, st: st });
    }
    return out;
  }

  function crossingFromStep(step, model) {
    var st = step.st, g = model.geoms.get(st.id) || null;
    var blocked = !st.passable;
    var tone, label, short, cost = st.cost, reason = st.reason;
    if (st.baseType === 'wood' || st.baseType === 'stone') {
      if (!blocked) { tone = st.baseType === 'stone' ? 'stone' : 'wood'; label = (st.baseType === 'stone' ? '石桥' : '木桥') + ' +0 AP'; short = (st.baseType === 'stone' ? '石桥' : '木桥') + ' +0'; cost = 0; }
      else { tone = 'blocked'; label = st.broken ? '断桥' : '桥不可用'; short = label; reason = st.collapsed ? 'collapsed' : 'broken'; cost = Infinity; }
    } else if (st.baseType === 'shoal') {
      if (!blocked) {
        cost = finiteNum(st.cost) ? st.cost : (st.highWater ? 3 : 2);
        tone = st.highWater ? 'high' : 'shoal';
        short = '浅滩 +' + cost;
        label = short + ' AP';
      } else { tone = 'blocked'; label = st.collapsed ? '封滩' : '涨水封滩'; short = label; reason = st.collapsed ? 'collapsed' : 'highwater'; cost = Infinity; }
    } else {
      tone = 'blocked'; label = '主河'; short = '主河'; reason = st.reason || 'river'; cost = Infinity;
    }
    var c = {
      edgeId: st.id, a: st.a, b: st.b, from: step.from, to: step.to,
      kind: st.kind, baseType: st.baseType, tone: tone,
      label: label, short: short, blocked: blocked,
      reason: reason || '', reasonText: reasonLabel(reason || ''),
      cost: finiteNum(cost) ? cost : null, extraCost: finiteNum(cost) ? cost : 0,
      hp: st.hp, maxHp: st.maxHp, hpKnown: st.hpKnown, remembered: st.remembered,
      x: g ? g.mx : null, y: g ? g.my : null, angle: g ? g.angle : 0,
      dirx: null, diry: null, gx: g ? g.tx : null, gy: g ? g.ty : null
    };
    var fa = centerOf(model.geo, step.from), fb = centerOf(model.geo, step.to);
    if (fa && fb) {
      var dx = fb.x - fa.x, dy = fb.y - fa.y, l = Math.hypot(dx, dy);
      if (l > 0.01) { c.dirx = dx / l; c.diry = dy / l; }
    }
    if (c.dirx === null && g) { c.dirx = g.ex; c.diry = g.ey; }
    return c;
  }

  function routeInfoFromModel(model, v) {
    var route = routeOf(v);
    if (!route) return null;
    var byId = new Map();
    for (var i = 0; i < model.states.length; i++) byId.set(model.states[i].id, model.states[i]);
    var steps = routeSteps(route, byId);
    var crossings = [];
    for (var j = 0; j < steps.length; j++) crossings.push(crossingFromStep(steps[j], model));
    var blocked = false, firstReason = '', total = 0;
    for (var k = 0; k < crossings.length; k++) {
      var c = crossings[k];
      if (c.blocked) { blocked = true; if (!firstReason) firstReason = c.reason || 'invalid'; }
      else if (finiteNum(c.cost)) total += c.cost;
    }
    var labels = crossings.map(function (x) { return x.label; });
    var shortLabels = crossings.map(function (x) { return x.short; });
    var summary;
    if (!crossings.length) summary = '未经过边界 · 不另收费';
    else if (blocked) summary = '无法通行 · ' + (reasonLabel(firstReason) || '边界不可用');
    else summary = '渡河：' + labels.join(' · ') + ' · 合计 +' + total + ' AP';
    return {
      from: route.from, to: route.to, cells: route.cells,
      crossings: crossings, labels: labels, shortLabels: shortLabels,
      extraCost: blocked ? null : total, totalExtraCost: total,
      blocked: blocked, reason: firstReason, reasonText: firstReason ? reasonLabel(firstReason) : '',
      summary: summary, text: summary, unknown: !!route.unknown
    };
  }

  function routeInfo(input) {
    var v = readView(input);
    return routeInfoFromModel(buildModel(v), v);
  }

  function routeIconSvg(c) {
    var col = ROUTE_TONES[c.tone] || '#fff';
    if (c.blocked || c.kind === 'river') {
      return '<circle r="5.1" fill="none" stroke="' + col + '" stroke-width="1.7"/><path d="M-3.45 -3.45L3.45 3.45" fill="none" stroke="' + col + '" stroke-width="1.85" stroke-linecap="round"/>';
    }
    if (c.kind === 'shoal') {
      return '<path d="M-5.6 -1.7q1.85-2 3.7 0t3.7 0t3.7 0M-5.6 2.1q1.85-2 3.7 0t3.7 0t3.7 0" fill="none" stroke="' + col + '" stroke-width="1.7" stroke-linecap="round"/>';
    }
    return '<path d="M-6 3.4h12M-5.4 3.4q5.4-7.2 10.8 0M-5.4 3.4v-1.7M5.4 3.4v-1.7" fill="none" stroke="' + col + '" stroke-width="1.7" stroke-linecap="round"/>';
  }

  function routeMarkersSvg(model, info, v) {
    var crossings = info.crossings;
    var full = v.routeLabels === 'full';
    var fs = 12.4, h = 25, padX = 8, iconW = 13, gap = 5.2;
    var placed = [], markers = [], inner = '';
    for (var i = 0; i < crossings.length; i++) {
      var c = crossings[i];
      if (c.x === null || c.x === undefined) continue;
      var text = full ? c.label : c.short;
      var tw = textPx(text, fs);
      var w = Math.round((padX * 2 + iconW + gap + tw) * 10) / 10;
      // 默认沿边切线（即桥跨方向的垂直方向）让开桥面/踏石，避免徽标盖住河桥主体。
      var px, py;
      if (c.gx !== null && c.gx !== undefined && (c.gx !== 0 || c.gy !== 0)) { px = c.gx; py = c.gy; }
      else {
        var ddx = c.dirx === null ? 0 : c.dirx, ddy = c.diry === null ? 0 : c.diry;
        px = -ddy; py = ddx;
      }
      var step = h / 2 + 22 + 9;
      var offsets = [step, -step, step * 1.85, -step * 1.85, 0];
      var cx = c.x, cy = c.y, rect = null;
      for (var o = 0; o < offsets.length; o++) {
        var nx = c.x + px * offsets[o], ny = c.y + py * offsets[o];
        var rr = { x: nx - w / 2, y: ny - h / 2, w: w, h: h };
        var hit = false;
        for (var q = 0; q < placed.length; q++) {
          var p = placed[q];
          if (rr.x < p.x + p.w + 4 && rr.x + rr.w > p.x - 4 && rr.y < p.y + p.h + 4 && rr.y + rr.h > p.y - 4) { hit = true; break; }
        }
        if (!hit) { cx = nx; cy = ny; rect = rr; break; }
        if (o === offsets.length - 1) { cx = nx; cy = ny; rect = rr; }
      }
      placed.push(rect);
      var tone = ROUTE_TONES[c.tone] || '#fff';
      var textFill = c.blocked ? '#ffe3dc' : '#f5faff';
      var mk = {
        edgeId: c.edgeId, kind: c.kind, tone: c.tone, blocked: c.blocked, reason: c.reason,
        label: c.label, short: c.short, text: text, w: w, h: h, x: cx, y: cy,
        edgeX: c.x, edgeY: c.y
      };
      markers.push(mk);
      inner += '<g class="psb-route-marker psb-route-' + c.tone + (c.blocked ? ' psb-route-blocked' : '') + '" data-psb-route-edge="' + esc(c.edgeId) + '" data-psb-route-kind="' + c.baseType + '" data-psb-route-blocked="' + (c.blocked ? '1' : '0') + '" transform="translate(' + f(cx) + ' ' + f(cy) + ')">';
      inner += '<rect x="' + f(-w / 2) + '" y="' + f(-h / 2) + '" width="' + f(w) + '" height="' + f(h) + '" rx="' + f(h / 2) + '" fill="#06141f" fill-opacity=".92" stroke="' + tone + '" stroke-width="1.35"/>';
      inner += '<g transform="translate(' + f(-w / 2 + padX + iconW / 2) + ' 0)">' + routeIconSvg(c) + '</g>';
      inner += '<text x="' + f(-w / 2 + padX + iconW + gap) + '" y="' + f(fs * 0.36) + '" font-size="' + f(fs) + '" font-weight="700" fill="' + textFill + '">' + esc(text) + '</text>';
      inner += '</g>';
    }
    return {
      svg: inner ? '<g class="psb-route-markers" pointer-events="none">' + inner + '</g>' : '',
      markers: markers
    };
  }

  function renderRouteOverlay(input) {
    var v = readView(input);
    var model = buildModel(v);
    var info = routeInfoFromModel(model, v);
    if (!info) return { svg: '', markers: [], info: null };
    var mk = routeMarkersSvg(model, info, v);
    return { svg: mk.svg, markers: mk.markers, info: info };
  }

  /* ======================================================================
   * 11. 小地图：加粗河道、桥/断桥/封滩标记
   * ==================================================================== */

  function miniBridgeSvg(st, g, high) {
    var broken = st.broken || st.collapsed;
    var wood = st.baseType === 'wood';
    var tone = broken ? '#ff9c8a' : wood ? '#ffd28c' : '#f4eedb';
    var L = 46, W = wood ? 15 : 17;
    var s = '<g class="psb-mini-bridge psb-mini-' + (broken ? 'broken' : st.baseType) + '" data-psb-mini-edge="' + esc(st.id) + '" data-psb-mini-kind="' + (broken ? 'broken' : st.baseType) + '" transform="translate(' + f(g.mx) + ' ' + f(g.my) + ') rotate(' + f(g.angle) + ')">';
    s += '<rect x="' + f(-L / 2 - 2) + '" y="' + f(-W / 2 - 3.6) + '" width="' + f(L + 4) + '" height="' + f(W + 7.2) + '" rx="' + f((W + 7.2) / 2) + '" fill="#04141f" fill-opacity=".88"/>';
    if (!broken) {
      s += '<rect x="' + f(-L / 2) + '" y="' + f(-W / 2 - 1.3) + '" width="' + f(L) + '" height="' + f(W + 2.6) + '" rx="' + f((W + 2.6) / 2) + '" fill="' + tone + '" fill-opacity=".26"/>';
      s += '<rect x="' + f(-L / 2) + '" y="' + f(-W / 2) + '" width="' + f(L) + '" height="' + f(W) + '" rx="' + f(W / 2) + '" fill="' + tone + '" stroke="#17212b" stroke-width="1.6"/>';
      if (wood) {
        for (var x = -11; x <= 11; x += 5.5) s += '<path d="M' + f(x) + ' ' + f(-W / 2 + 3.4) + 'v' + f(W - 6.8) + '" stroke="#70492a" stroke-width="1.2" opacity=".55"/>';
        s += '<circle cx="' + f(-L / 2 + 4.2) + '" cy="' + f(-W / 2 + 4) + '" r="1.7" fill="#4c2f1b"/><circle cx="' + f(L / 2 - 4.2) + '" cy="' + f(W / 2 - 4) + '" r="1.7" fill="#4c2f1b"/>';
      } else {
        s += '<path d="M' + f(-L / 2 + 7) + ' ' + f(-W / 2 + 3) + 'v' + f(W - 6) + 'M' + f(L / 2 - 8) + ' ' + f(-W / 2 + 3) + 'v' + f(W - 6) + '" stroke="#7a7668" stroke-width="1.3" opacity=".65"/>';
        s += '<path d="M' + f(-L / 2 + 4) + ' 0H' + f(L / 2 - 4) + '" stroke="#fff8e6" stroke-width="1.5" opacity=".55"/>';
      }
    } else {
      s += '<rect x="' + f(-L / 2) + '" y="' + f(-W / 2) + '" width="14.5" height="' + f(W) + '" rx="' + f(W / 2) + '" fill="' + tone + '" stroke="#17212b" stroke-width="1.6"/>';
      s += '<rect x="' + f(L / 2 - 14.5) + '" y="' + f(-W / 2) + '" width="14.5" height="' + f(W) + '" rx="' + f(W / 2) + '" fill="' + tone + '" stroke="#17212b" stroke-width="1.6"/>';
      s += '<path d="M-9 0H9" stroke="#ffc2b3" stroke-width="2.2" stroke-dasharray="3 4" stroke-linecap="round" opacity=".95"/>';
      s += '<path d="M-5.2 -5.2L5.2 5.2M5.2 -5.2L-5.2 5.2" stroke="#ffe4dc" stroke-width="3" stroke-linecap="round"/>';
    }
    s += '</g>';
    return s;
  }

  function miniShoalSvg(st, g, high) {
    var closed = st.closed;
    var s = '<g class="psb-mini-shoal' + (closed ? ' psb-mini-shoal-closed' : '') + (high ? ' psb-mini-shoal-high' : '') + '" data-psb-mini-edge="' + esc(st.id) + '" data-psb-mini-kind="shoal">';
    var dots = closed ? 3 : 3;
    for (var i = 0; i < dots; i++) {
      var off = (i - (dots - 1) / 2) * (high ? 13.5 : 12);
      var x = g.mx + g.ex * off, y = g.my + g.ey * off;
      s += '<circle cx="' + f(x) + '" cy="' + f(y) + '" r="' + f(closed ? 4.6 : 5.0) + '" fill="' + (closed ? '#7e8e8b' : high ? '#ecfdff' : '#f5e8c0') + '" stroke="#12323d" stroke-width="1.7"/>';
      if (!closed && high) s += '<circle cx="' + f(x) + '" cy="' + f(y) + '" r="7.6" fill="none" stroke="#e8fbff" stroke-width="1.2" opacity=".55"/>';
    }
    if (closed) {
      s += '<circle cx="' + f(g.mx) + '" cy="' + f(g.my) + '" r="11.4" fill="#2b1b0c" fill-opacity=".93" stroke="#ffd071" stroke-width="1.8"/>';
      s += '<path d="M' + f(g.mx - 4.8) + ' ' + f(g.my - 4.8) + 'L' + f(g.mx + 4.8) + ' ' + f(g.my + 4.8) + 'M' + f(g.mx + 4.8) + ' ' + f(g.my - 4.8) + 'L' + f(g.mx - 4.8) + ' ' + f(g.my + 4.8) + '" stroke="#ffe7ad" stroke-width="3" stroke-linecap="round"/>';
    }
    s += '</g>';
    return s;
  }

  function miniModelOf(v) {
    var mv = Object.assign({}, v);
    mv.visibility = v.visibility || 'known';
    return buildModel(mv);
  }

  function minimapSvg(model, v) {
    var water = model.water, high = water.high;
    var pal = high ? MINI_PALETTE.high : MINI_PALETTE.normal;
    var ww = high ? 36 : 31;
    var items = [];
    for (var i = 0; i < model.states.length; i++) {
      var st = model.states[i];
      if (!WATER_TYPES[st.baseType]) continue;
      if (!isShown(st, model.visibility)) continue;
      var g = model.geoms.get(st.id);
      if (g) items.push({ state: st, geom: g });
    }
    var chains = buildChains(items, MINI_BOW);
    var out = '<g class="psb-layer psb-mini' + (high ? ' psb-high' : '') + '" data-psb-water-level="' + water.level + '" data-psb-weather="' + esc(water.weather) + '" aria-hidden="true">';
    out += '<g class="psb-mini-water">';
    for (var s1 = 0; s1 < chains.length; s1++) out += strokeEl(chains[s1].d, 'psb-mini-stroke psb-mini-shadow', pal.shadow, ww + 11, 'stroke-opacity=".85" transform="translate(0 1.8)"');
    for (var b1 = 0; b1 < chains.length; b1++) out += strokeEl(chains[b1].d, 'psb-mini-stroke psb-mini-bank', pal.bank, ww + 9);
    for (var s2 = 0; s2 < chains.length; s2++) out += strokeEl(chains[s2].d, 'psb-mini-stroke psb-mini-shallow', pal.shallow, ww);
    for (var m1 = 0; m1 < chains.length; m1++) out += strokeEl(chains[m1].d, 'psb-mini-stroke psb-mini-mid', pal.mid, ww - 7);
    for (var d1 = 0; d1 < chains.length; d1++) out += strokeEl(chains[d1].d, 'psb-mini-stroke psb-mini-deep', pal.deep, high ? 14 : 11.5);
    for (var c1 = 0; c1 < chains.length; c1++) out += strokeEl(chains[c1].d, 'psb-mini-stroke psb-mini-glint', pal.glint, high ? 3.2 : 2.0, 'stroke-opacity="' + (high ? '.78' : '.42') + '" stroke-dasharray="' + (high ? '10 18' : '8 24') + '"');
    out += '</g>';

    out += '<g class="psb-mini-bridges">';
    for (var bi = 0; bi < model.states.length; bi++) {
      var bst = model.states[bi];
      if (!BRIDGE_TYPES[bst.baseType] || !isShown(bst, model.visibility)) continue;
      var bg = model.geoms.get(bst.id);
      if (bg) out += miniBridgeSvg(bst, bg, high);
    }
    out += '</g>';
    out += '<g class="psb-mini-shoals">';
    for (var si = 0; si < model.states.length; si++) {
      var sst = model.states[si];
      if (sst.baseType !== 'shoal' || !isShown(sst, model.visibility)) continue;
      var sg = model.geoms.get(sst.id);
      if (sg) out += miniShoalSvg(sst, sg, high);
    }
    out += '</g>';
    out += '</g>';
    return out;
  }

  function renderMinimap(input) {
    var v = readView(input);
    var model = miniModelOf(v);
    var svg = minimapSvg(model, v);
    var keys = computeKeys(model, model.v);
    var stats = { edges: 0, rivers: 0, shoals: 0, shoalsClosed: 0, wood: 0, stone: 0, broken: 0, collapsed: 0 };
    for (var i = 0; i < model.states.length; i++) {
      var st = model.states[i];
      if (!isShown(st, model.visibility)) continue;
      stats.edges++;
      if (st.baseType === 'river') stats.rivers++;
      if (st.baseType === 'shoal') { stats.shoals++; if (st.closed) stats.shoalsClosed++; }
      if (st.baseType === 'wood') stats.wood++;
      if (st.baseType === 'stone') stats.stone++;
      if (st.broken) stats.broken++;
      if (st.collapsed && BRIDGE_TYPES[st.baseType]) stats.collapsed++;
    }
    return {
      version: VERSION, svg: svg, waterLevel: model.water.level, weather: model.water.weather,
      visibility: model.visibility, key: keys.mini, keys: keys, stats: stats,
      states: model.states
    };
  }

  /* ======================================================================
   * 12. 缓存键
   * ==================================================================== */

  function overlaySignature(v) {
    var parts = [];
    parts.push('mode=' + normMode(v.mode !== undefined ? v.mode : v.hotspotMode));
    parts.push('sel=' + selectedIdOf(v));
    parts.push('scale=' + scaleOf(v));
    parts.push('rl=' + (v.routeLabels === 'full' ? 'full' : 'short'));
    var pv = previewOf(v);
    parts.push('pv=' + Object.keys(pv).sort().map(function (k) { return k + ':' + pv[k].hpAfter + ':' + pv[k].delta; }).join(','));
    var route = routeOf(v);
    if (route) {
      parts.push('rc=' + route.cells.join('>'));
      parts.push('re=' + (route.crossedEdges ? route.crossedEdges.map(function (x) {
        return typeof x === 'string' ? x : (x && typeof x.id === 'string' ? x.id : (x && x.from && x.to ? edgeId(x.from, x.to) : ''));
      }).join(',') : ''));
    }
    if (Array.isArray(v.hotspotIds)) parts.push('hi=' + v.hotspotIds.join(','));
    var pp = typeof v.playerPos === 'string' ? v.playerPos : (v.player && typeof v.player.pos === 'string' ? v.player.pos : '');
    parts.push('pp=' + pp);
    return parts.join('|');
  }

  function computeKeys(model, v) {
    var water = model.water, vis = model.visibility;
    var miniVis = v.visibility || 'known';
    var sh = model.geo.shape;
    var shapeSig = f(sh.hx) + ',' + f(sh.hy) + ',' + f(sh.my);
    var showHp = v.showHp === false ? '0' : '1';
    var gw = [], gb = [], go = [], gm = [];
    for (var i = 0; i < model.states.length; i++) {
      var st = model.states[i];
      var g = model.geoms.get(st.id);
      var gs = g ? f(g.mx) + ',' + f(g.my) + ',' + f(g.len) : '';
      go.push([st.id, st.baseType, st.kind, st.hp, st.maxHp, st.flood ? 1 : 0, st.closed ? 1 : 0, st.collapsed ? 1 : 0,
        st.visible ? 1 : 0, st.known ? 1 : 0, st.hpKnown ? 1 : 0, gs].join('~'));
      if (isShown(st, vis)) {
        if (WATER_TYPES[st.baseType]) {
          gw.push([st.id, st.baseType, st.flood ? 1 : 0, st.closed ? 1 : 0, st.visible ? 1 : 0, st.known ? 1 : 0, gs].join('~'));
        }
        if (BRIDGE_TYPES[st.baseType]) {
          gb.push([st.id, st.baseType, st.hp, st.maxHp, st.damaged ? 1 : 0, st.broken ? 1 : 0, st.collapsed ? 1 : 0,
            st.visible ? 1 : 0, st.known ? 1 : 0, st.hpKnown ? 1 : 0, gs].join('~'));
        }
      }
      if (WATER_TYPES[st.baseType] && isShown(st, miniVis)) {
        gm.push([st.id, st.baseType, st.flood ? 1 : 0, st.closed ? 1 : 0, st.visible ? 1 : 0, st.known ? 1 : 0,
          st.hp, st.maxHp, st.collapsed ? 1 : 0, st.broken ? 1 : 0, gs].join('~'));
      }
    }
    var kw = hashString([ART_VERSION, 'w', water.level, water.weather, vis, shapeSig, gw.join(';')].join('|'));
    var kb = hashString([ART_VERSION, 'b', vis, showHp, shapeSig, gb.join(';')].join('|'));
    var ko = hashString([ART_VERSION, 'o', water.level, water.weather, vis, showHp, shapeSig, go.join(';'), overlaySignature(v)].join('|'));
    var km = hashString([ART_VERSION, 'm', miniVis, water.level, water.weather, shapeSig, gm.join(';')].join('|'));
    return {
      water: kw, bridges: kb, overlay: ko, mini: km,
      all: hashString([kw, kb, ko, km].join('|')),
      artVersion: ART_VERSION
    };
  }

  function layerKeys(input) {
    var v = readView(input);
    return computeKeys(buildModel(v), v);
  }

  // 河道曲线路径：按共享顶点把可见水边串成连续二次贝塞尔链（闭环带 Z，分汊处按节点拆链）。
  // 返回 [{d, closed, ids, segCount}]；供调用方自定义描边或调试，不依赖 DOM。
  function riverChainPaths(input) {
    var model = buildModel(input);
    var chains = buildChains(waterItemsOf(model), BOW_AMP);
    return chains.map(function (c) { return { d: c.d, closed: c.closed, ids: c.ids.slice(), segCount: c.segCount }; });
  }

  /* ======================================================================
   * 13. 叠加层（路径标记 + 选中描边 + 耐久预告 + 热点）
   * ==================================================================== */

  function overlayParts(model, v) {
    var mode = normMode(v.mode !== undefined ? v.mode : v.hotspotMode);
    var hs = hotspotModel(model, v);
    var route = routeInfoFromModel(model, v);
    var mk = route ? routeMarkersSvg(model, route, v) : { svg: '', markers: [] };
    var selId = selectedIdOf(v);
    var selState = null, i;
    for (i = 0; i < model.states.length; i++) {
      if (model.states[i].id === selId && BRIDGE_TYPES[model.states[i].baseType]) { selState = model.states[i]; break; }
    }
    var tone = mode === 'off' ? '#ffe1a3' : toneForMode(mode);
    var previews = previewOf(v);
    var targetState = selState || null;
    var targetPv = targetState ? previewFor(previews, targetState) : null;
    if (!targetPv) { // 选中桥没有预告时，若别的桥带 preview 仍显示小牌
      for (i = 0; i < model.states.length; i++) {
        var st = model.states[i];
        if (!BRIDGE_TYPES[st.baseType]) continue;
        var pvx = previewFor(previews, st);
        if (pvx) { targetState = st; targetPv = pvx; break; }
      }
    }
    var highlight = '', previewSvg = '';
    if (selState) {
      var hg = model.geoms.get(selState.id);
      if (hg) highlight = highlightSvg(selState, hg, tone);
    }
    if (targetState && targetPv) {
      var tg = model.geoms.get(targetState.id);
      if (tg) previewSvg = previewBadgeSvg(targetState, tg, targetPv, tone);
    }
    var midInner = mk.svg + highlight + previewSvg;
    var mid = midInner ? '<g class="psb-layer psb-overlay" pointer-events="none">' + midInner + '</g>' : '';
    return {
      mode: mode,
      hotspots: hs,
      hotspotSvg: hs.svg,
      markers: mk.markers,
      markersSvg: mk.svg,
      highlight: highlight,
      previewSvg: previewSvg,
      mid: mid,
      overlay: mid + hs.svg
    };
  }

  function renderOverlayLayer(input) {
    var v = readView(input);
    return overlayParts(buildModel(v), v).overlay;
  }

  /* ======================================================================
   * 14. 主渲染入口
   * ==================================================================== */

  function renderBoard(input) {
    var v = readView(input);
    var model = buildModel(v);
    var keys = computeKeys(model, v);
    var water = waterLayerSvg(model);
    var bridges = bridgeLayerSvg(model, v);
    var under = '<g class="psb-under">' + water + bridges + '</g>';
    var parts = overlayParts(model, v);
    var svg = '<g class="psb-board' + (model.water.high ? ' psb-high' : '') + '" data-psb-water-level="' + model.water.level +
      '" data-psb-weather="' + esc(model.water.weather) + '" data-psb-art="' + ART_VERSION + '">' + under + parts.overlay + '</g>';
    var stats = {
      edges: model.states.length, shown: 0, rivers: 0, shoals: 0, shoalsClosed: 0,
      wood: 0, stone: 0, damaged: 0, broken: 0, collapsed: 0, hotspots: parts.hotspots.list.length
    };
    var byId = {};
    for (var i = 0; i < model.states.length; i++) {
      var st = model.states[i];
      byId[st.id] = st;
      if (!isShown(st, model.visibility)) continue;
      stats.shown++;
      if (st.baseType === 'river') stats.rivers++;
      else if (st.baseType === 'shoal') { stats.shoals++; if (st.closed) stats.shoalsClosed++; }
      else if (st.baseType === 'wood') stats.wood++;
      else if (st.baseType === 'stone') stats.stone++;
      if (st.damaged) stats.damaged++;
      if (st.broken) stats.broken++;
      if (st.collapsed && BRIDGE_TYPES[st.baseType]) stats.collapsed++;
    }
    return {
      version: VERSION, artVersion: ART_VERSION,
      svg: svg, under: under, water: water, bridges: bridges,
      mid: parts.mid, overlay: parts.overlay, hotspotSvg: parts.hotspotSvg,
      markersSvg: parts.markersSvg, markers: parts.markers,
      highlight: parts.highlight, previewSvg: parts.previewSvg,
      hotspots: parts.hotspots,
      states: model.states, byId: byId,
      waterLevel: model.water.level, weather: model.water.weather, visibility: model.visibility,
      keys: keys, stats: stats
    };
  }

  /* ======================================================================
   * 15. 演示棋盘 / 状态样张（供测试、验收截图和 lead 预览使用）
   * ==================================================================== */

  // 演示棋盘：半径 4，一条 19 边主河 + 4 边环洲支流，含全部桥/浅滩状态。
  function demoConfig() {
    var radius = 4, cells = [], i, r, q, k;
    for (r = -radius; r <= radius; r++) {
      for (q = -radius; q <= radius; q++) {
        if (Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) <= radius) cells.push(q + ',' + r);
      }
    }
    var cellSet = new Set(cells);
    var cutQ = { '-4': -1, '-3': -1, '-2': 0, '-1': 0, '0': 0, '1': -1, '2': -1, '3': 0, '4': 0 };
    function inS(qq, rr) { return qq <= cutQ[rr]; }
    var edges = {};
    for (i = 0; i < cells.length; i++) {
      var xy = cells[i].split(','), qq = +xy[0], rr = +xy[1];
      var dirs = [[1, 0], [0, 1], [-1, 1]];
      for (var d = 0; d < dirs.length; d++) {
        var nk = (qq + dirs[d][0]) + ',' + (rr + dirs[d][1]);
        if (cellSet.has(nk) && inS(qq, rr) !== inS(qq + dirs[d][0], rr + dirs[d][1])) edges[edgeId(cells[i], nk)] = { type: 'river' };
      }
    }
    var branch = ['1,-2|1,-3', '1,-2|2,-3', '1,-2|2,-2', '1,-1|1,-2'];
    for (i = 0; i < branch.length; i++) edges[branch[i]] = { type: 'river' };
    var bridgeHp = {}, lost = {};
    var specials = {
      '-1,-2|0,-3': ['stone', 4],   // 石桥 · 完好（上游）
      '0,-2|0,-3': ['stone', 0],    // 石桥 · 已断（上游）
      '0,-2|1,-2': ['wood', 2],     // 木桥 · 完好（分汊口）
      '0,-1|1,-2': ['shoal', null, true], // 涨水封闭浅滩
      '0,0|1,0': ['wood', 1],       // 中央木桥 · 受损
      '-1,1|0,1': ['shoal', null],  // 常开浅滩
      '-1,2|0,2': ['stone', 2],     // 石桥 · 受损（下游）
      '0,2|0,3': ['wood', 0],       // 木桥 · 已断（下游）
      '0,3|1,3': ['shoal', null]    // 常开浅滩（下游）
    };
    Object.keys(specials).forEach(function (id) {
      var sp = specials[id];
      if (!edges[id]) return;
      edges[id] = { type: sp[0] };
      if (sp[2]) edges[id].flood = true;
      if (sp[0] === 'wood' || sp[0] === 'stone') bridgeHp[id] = sp[1];
    });
    return { radius: radius, cells: cells, edges: edges, bridgeHp: bridgeHp, lost: lost };
  }

  var DEMO_TERRAIN = { plain: '#5f9e76', wood: '#357e6e', rock: '#8d8878', ridge: '#b9875a', center: '#cfa45f' };

  // 返回 board 片段（不含 <svg> 外壳）：{svg, viewBox, width, height, input}。
  function demoBoard(opts) {
    opts = opts || {};
    var cfg = demoConfig();
    var centerFn = function (key) {
      var pp = key.split(','), qq = +pp[0], rr = +pp[1];
      return [87 * (qq + rr / 2), 59 * rr];
    };
    var high = opts.waterLevel === 'high';
    var weather = opts.weather !== undefined ? opts.weather : (high ? 'rain' : '');
    var input = {
      edges: cfg.edges, bridgeHp: cfg.bridgeHp, waterLevel: opts.waterLevel || 'normal', weather: weather,
      center: centerFn, shape: DEFAULT_SHAPE,
      seen: cfg.cells.slice(), vis: cfg.cells.slice(),
      mode: opts.mode || 'off', selectedEdgeId: opts.selectedEdgeId || '', preview: opts.preview,
      playerPos: opts.playerPos || '', scale: opts.scale || 0.8, route: opts.route,
      hotspotIds: opts.hotspotIds, routeLabels: opts.routeLabels
    };
    if (opts.visibility) input.visibility = opts.visibility;
    var b = renderBoard(input);

    // 背景地块（示意，不是 boundary-ui 的职责，只为验收样张提供真实棋盘观感）
    var tiles = '';
    for (var i = 0; i < cfg.cells.length; i++) {
      var key = cfg.cells[i], c = centerFn(key);
      var t = 'plain';
      if (key === '0,0') t = 'center';
      else if (seedNum(key + '|t') % 5 === 0) t = 'wood';
      else if (seedNum(key + '|t') % 11 === 0) t = 'rock';
      else if (seedNum(key + '|t') % 13 === 0) t = 'ridge';
      var col = DEMO_TERRAIN[t] || DEMO_TERRAIN.plain;
      tiles += '<g transform="translate(' + c[0] + ' ' + c[1] + ')">' +
        '<polygon points="0,-39.5 43.5,-19.7 43.5,19.7 0,39.5 -43.5,19.7 -43.5,-19.7" fill="#0c1b27" transform="translate(0 7)"/>' +
        '<polygon points="0,-39.5 43.5,-19.7 43.5,19.7 0,39.5 -43.5,19.7 -43.5,-19.7" fill="' + col + '" stroke="#142d3b" stroke-width="1.7"/>' +
        '<polygon points="0,-30 33,-15.5 33,15.5 0,30 -33,15.5 -33,-15.5" fill="#ffffff" opacity=".045"/>' +
        '</g>';
    }
    var actors = '';
    if (opts.actors !== false) {
      var figs = [['-2,-2', '#73f7dd', 1], ['3,-1', '#ffb958', 4], ['2,1', '#ff8b74', 2], ['-3,1', '#bc9bff', 3]];
      for (var f = 0; f < figs.length; f++) {
        var cc = centerFn(figs[f][0]);
        actors += '<g transform="translate(' + cc[0] + ' ' + cc[1] + ')"><circle r="22" fill="#081a2c" stroke="' + figs[f][1] + '" stroke-width="4"/>' +
          '<circle r="15" fill="' + figs[f][1] + '" fill-opacity=".22"/><text y="6" text-anchor="middle" font-size="16" font-weight="700" fill="' + figs[f][1] + '">P' + figs[f][2] + '</text></g>';
      }
    }
    var vb = [-405, -292, 810, 584];
    var svg = '<g class="psb-demo-board">' + tiles + b.under + actors + b.overlay + '</g>';
    return {
      svg: svg, viewBox: vb, width: 810, height: 584,
      input: input, board: b, cells: cfg.cells
    };
  }

  // 独立可打开的演示 SVG 文档（含标题/说明文字，方便验收截图）。
  function demoSvg(opts) {
    opts = opts || {};
    var d = demoBoard(opts);
    var high = opts.waterLevel === 'high';
    var title = opts.title || (high ? '涨水 · 暴雨' : '平水');
    return '<svg xmlns="' + SVG_NS + '" viewBox="' + d.viewBox.join(' ') + '" width="' + d.width + '" height="' + d.height + '" role="img" aria-label="Pulse Strike V8.2.0 山河为界边界视觉样例 · ' + esc(title) + '">' +
      '<defs><radialGradient id="psb-demo-bg" cx=".5" cy=".45" r=".78"><stop stop-color="#25435b"/><stop offset="1" stop-color="#081422"/></radialGradient></defs>' +
      '<rect x="-405" y="-292" width="810" height="584" fill="url(#psb-demo-bg)"/>' +
      d.svg + '</svg>';
  }

  /* ==== END OF ART / INTERACTION PIECES ==== */

  function buildModel(input) {
    var v = readView(input);
    var water = waterStateOf(v);
    var visibility = resolveVisibility(v);
    var states = normalizeEdges(v);
    var geo = geoOf(v);
    var geoms = new Map();
    for (var i = 0; i < states.length; i++) {
      var g = geomForState(states[i], geo);
      if (g) geoms.set(states[i].id, g);
    }
    return { v: v, water: water, visibility: visibility, states: states, geo: geo, geoms: geoms };
  }

  var API = {
    // 版本 / 常量
    VERSION: VERSION,
    ART_VERSION: ART_VERSION,
    DEFAULT_SHAPE: DEFAULT_SHAPE,
    DEFAULT_SCALE: DEFAULT_SCALE,
    HOTSPOT_MIN_PX: HOTSPOT_MIN_PX,
    KIND_LABELS: KIND_LABELS,
    REASON_LABELS: REASON_LABELS,
    WATER_LABELS: WATER_LABELS,
    WEATHER_LABELS: WEATHER_LABELS,

    // 几何
    shapeOf: shapeOf,
    hexVertices: hexVertices,
    hexVerticesAt: hexVerticesAt,
    edgeId: edgeId,
    edgeKey: edgeKey,
    edgeGeometry: edgeGeometry,

    // 视图 / 状态归一化
    normalizeEdges: normalizeEdges,
    waterStateOf: waterStateOf,
    waterLabel: waterLabel,
    reasonLabel: reasonLabel,

    // 主渲染（详见文件头注释）
    renderBoard: renderBoard,
    renderWaterLayer: function (input) { return waterLayerSvg(buildModel(input)); },
    renderBridgeLayer: function (input) { return bridgeLayerSvg(buildModel(input), readView(input)); },
    renderOverlayLayer: renderOverlayLayer,
    renderMinimap: renderMinimap,
    renderRouteOverlay: renderRouteOverlay,

    // 热点 / 路径 / 提示
    buildHotspots: buildHotspots,
    hotspotsAt: hotspotsAt,
    hotspotAt: hotspotAt,
    routeInfo: routeInfo,
    boundarySummary: fullBoundarySummary,
    bridgeSummary: bridgeSummary,
    edgeTooltipHTML: edgeTooltipHTML,
    bridgeTooltipHTML: bridgeTooltipHTML,

    // 缓存
    layerKeys: layerKeys,
    riverChainPaths: riverChainPaths,
    hashString: hashString,

    // 演示 / 验收
    demoBoard: demoBoard,
    demoSvg: demoSvg
  };

  return API;
});
