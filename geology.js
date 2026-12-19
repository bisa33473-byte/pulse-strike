/* Pulse Strike V8.2.0 「山河为界」 — geology.js
 * ============================================================================
 * Independent UMD geography generator for the hex-boundary (Frontier) rules.
 * Node: `require('./geology.js')`; Browser: `globalThis.PSGeology`.
 *
 * Public API (see V82_CONTRACT.md §3):
 *   GEO_TEMPLATES  [{id,name,...}]  plain / split / triple / citadel / marsh
 *   chooseGeo({players,radius,seed,requested}) -> template id string
 *   plan({radius,seed,geo,players,map,reserved,field})
 *        -> {geo,geoName,edges,spawns,map,meta}
 *   plus independent diagnostics/test helpers:
 *     edgeKey, edgeEnds, edgeBetween, neighbors, hexDist, cellKey,
 *     analyzePlan(plan), validatePlan(plan, opts), connectivityOf(map,edges,mode),
 *     entryCostMap(map,edges,from,opts), geoWeights, GEO_BY_ID, VERSION.
 *
 * Design notes
 * ------------
 * - Rivers live exclusively on cell boundaries. `edges` only stores non-normal
 *   boundaries keyed by the canonical undirected id `"q,r|q,r"` (lexicographic).
 * - Every template except `plain` partitions the hex map into regions and turns
 *   EVERY boundary edge between different regions into river / bridge / shoal.
 *   Removing all boundary edges therefore yields exactly the regions.
 * - Always-open shoals are chosen so that (a) every region is reachable with all
 *   bridges broken, even at high water, and (b) every radius-3 finale disc that
 *   the game can produce (center 0,0 plus the six centers at distance
 *   min(2,radius-3)) stays fully connected in that worst case.  For split /
 *   triple / marsh an always-open shoal is placed on the edge nearest the
 *   junction ("junction shoal"); for citadel the ring shoals are a covering set
 *   for the six offset discs.  This keeps the late-game collapse rules viable
 *   without ever deleting a river.
 * - Only base `plain` cells are repainted to theme terrain.  Existing special
 *   terrain (including stations, sun/fire/mirror/void/ridge/wood/rock and the
 *   center) is never overwritten.  Legacy occupied river/swell/bridge/broken
 *   cells are normalized to plain because V8.2 maps must not use occupied tiles.
 * - `plan()` is deterministic for identical inputs: a seeded PRNG drives layout
 *   rotation, crossing placement, spawn placement and theme painting.  Every
 *   produced plan is checked by `validatePlan` before it is returned; failed
 *   candidates are retried, and an unusable base shape falls back to `plain`
 *   (`meta.fallback === true`, `meta.requested` remembers the request).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PSGeology = factory();
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
  'use strict';

  var VERSION = '8.2.0';
  var TAU = Math.PI * 2;
  var DEG = Math.PI / 180;
  var SQRT3_2 = Math.sqrt(3) / 2;
  var DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  var HEX_DIRS = DIRS;

  var BLOCKED_TILES = { chasm: 1, peak: 1, cliff: 1, broken: 1 };
  var LEGACY_OCCUPIED = { river: 1, swell: 1, bridge: 1, broken: 1 };
  var OCCUPIED_OUTPUT = { river: 1, swell: 1, bridge: 1, broken: 1 };
  var EDGE_TYPES = { river: 1, wood: 1, stone: 1, shoal: 1 };
  var SHOAL_TYPES = { shoal: 1 };

  // High-value "resource" tiles: stations + center. `ridge` is also a valuable
  // positional tile but is not counted as a facility for region resources.
  var RESOURCE_TILES = { well: 1, inn: 1, star: 1, echo: 1, altar: 1, sun: 1, center: 1 };
  var HIGH_VALUE_TILES = { well: 1, inn: 1, star: 1, echo: 1, altar: 1, sun: 1, ridge: 1, center: 1 };
  // Region "resources" in the broad sense: special facilities, the center, and
  // the field's high-value theme terrains (forest / ruins / fire / mirror / void / ridge).
  var RICH_TILES = {
    well: 1, inn: 1, star: 1, echo: 1, altar: 1, sun: 1, center: 1,
    fire: 1, mirror: 1, void: 1, wood: 1, rock: 1, ridge: 1, tower: 1, abyss: 1
  };
  // Citadel inner-city "higher value terrain": facilities/ridge/center plus the
  // special field terrains (fire/mirror/void) when the base map already covers
  // the 7 inner cells with them (plan never overwrites non-plain base terrain).
  var INNER_VALUE_TILES = {
    well: 1, inn: 1, star: 1, echo: 1, altar: 1, sun: 1, ridge: 1, center: 1,
    fire: 1, mirror: 1, void: 1
  };
  var SPAWN_AVOID = {
    center: 1, well: 1, inn: 1, star: 1, echo: 1, altar: 1, sun: 1,
    tower: 1, abyss: 1, cliff: 1, peak: 1, chasm: 1, broken: 1,
    fort: 1, ruins: 1, smoke: 1, cinder: 1
  };

  var GEO_TEMPLATES = [
    {
      id: 'plain', name: '旷野无河', short: '无河 · 原野', tag: '大片草甸，没有河界阻隔',
      desc: '没有边界河流的开阔战场。保留原有随机地貌与主题地形，只做少量主题点缀，适合快速交战与熟悉规则。',
      rule: '无河界；保留原地貌，仅把少量草地改成主题地形。',
      suitablePlayers: [2, 3, 4, 5, 6], suitableRadii: [4, 5, 6, 7],
      minPlayers: 2, maxPlayers: 6, minRadius: 4, maxRadius: 7, accentColor: '#6eae73'
    },
    {
      id: 'split', name: '断流双岸', short: '一条主河 · 两岸对望', tag: '两座木桥、可涉水浅滩与两岸不同地貌',
      desc: '一条连续主河把战场分成两片岸。两座木桥相距较远，可正常涉水的浅滩与一处涨水即闭的浅滩分布在不同河段；一岸偏林地，另一岸偏废墟与高地。',
      rule: '1 条连续主河；2 座木桥；1 处常开浅滩 + 1 处涨水关闭浅滩；两岸地貌不同。',
      suitablePlayers: [2, 3, 4], suitableRadii: [4, 5, 6, 7],
      minPlayers: 2, maxPlayers: 4, minRadius: 4, maxRadius: 7, accentColor: '#4e9fbe'
    },
    {
      id: 'triple', name: '三河洲', short: '三河汇流 · 三洲鼎立', tag: '三条支流汇于腹地，三区各有桥与浅滩',
      desc: '三条支流在地图腹地汇合，形成三个大小均衡的洲。每区都拥有出生位置、资源与至少两条对外路线；每条边界臂至少有一座桥和一处常开浅滩，石桥少于木桥。',
      rule: '3 个区域；3 条支流汇合；每臂至少 1 桥 + 1 常开浅滩；石桥 < 木桥。',
      suitablePlayers: [3, 4, 5, 6], suitableRadii: [4, 5, 6, 7],
      minPlayers: 3, maxPlayers: 6, minRadius: 4, maxRadius: 7, accentColor: '#d3a25c'
    },
    {
      id: 'citadel', name: '孤城', short: '环河孤城 · 核心争夺', tag: '环河 7 格内城，3–4 桥与常开浅滩通往外界',
      desc: '地图中央约 7 格的内城被一圈环形河包围，内城布置井、断脊与观星塔等高价值地形。环形河上有 3–4 座桥与多处常开浅滩，外围是森林与废墟；只炸桥无法形成永久安全区。',
      rule: '1 圈环形河包围 7 格内城；3–4 座桥 + 多处常开浅滩；内城高价值地形，外围林/废墟。',
      suitablePlayers: [3, 4, 5, 6], suitableRadii: [4, 5, 6, 7],
      minPlayers: 3, maxPlayers: 6, minRadius: 4, maxRadius: 7, accentColor: '#c9905c'
    },
    {
      id: 'marsh', name: '千岛水乡', short: '四水交织 · 多路绕行', tag: '四条支流、四区水乡，桥梁浅滩更多',
      desc: '四条支流在中心交汇，把战场切成四片水乡。桥梁与浅滩数量最多，每个区域都有多个方向的绕行选择；优先出现在较大地图，但任何支持半径都可显式选择。',
      rule: '4 个区域；4 条主支流；每臂至少 1 桥 + 1 常开浅滩；桥与浅滩密度最高。',
      suitablePlayers: [3, 4, 5, 6], suitableRadii: [5, 6, 7],
      minPlayers: 3, maxPlayers: 6, minRadius: 4, maxRadius: 7, accentColor: '#58a89c'
    }
  ];
  var GEO_BY_ID = {};
  for (var gi0 = 0; gi0 < GEO_TEMPLATES.length; gi0++) GEO_BY_ID[GEO_TEMPLATES[gi0].id] = GEO_TEMPLATES[gi0];

  var GEO_IDS = GEO_TEMPLATES.map(function (t) { return t.id; });

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------
  function clamp(n, lo, hi) { return n < lo ? lo : n > hi ? hi : n; }
  function mod(a, n) { return ((a % n) + n) % n; }

  function parseCell(k) {
    if (typeof k !== 'string') return null;
    var m = /^(-?\d+),(-?\d+)$/.exec(k.trim());
    if (!m) return null;
    return [+m[1], +m[2]];
  }
  function cellKey(q, r) { return q + ',' + r; }
  function hexDist(a, b) {
    var A = parseCell(a), B = parseCell(b);
    if (!A || !B) return Infinity;
    var dq = A[0] - B[0], dr = A[1] - B[1];
    return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
  }
  function neighbors(k) {
    var p = parseCell(k);
    if (!p) return [];
    var out = [];
    for (var i = 0; i < 6; i++) out.push(cellKey(p[0] + DIRS[i][0], p[1] + DIRS[i][1]));
    return out;
  }
  function edgeKey(a, b) {
    if (a == null || b == null) return '';
    a = String(a); b = String(b);
    if (!parseCell(a) || !parseCell(b) || a === b) return '';
    return a < b ? a + '|' + b : b + '|' + a;
  }
  function edgeId(a, b) {
    var id = edgeKey(a, b);
    if (!id) return '';
    var p = id.split('|');
    return hexDist(p[0], p[1]) === 1 ? id : '';
  }
  function edgeEnds(id) {
    if (typeof id !== 'string') return null;
    var p = id.split('|');
    if (p.length !== 2) return null;
    if (!parseCell(p[0]) || !parseCell(p[1]) || p[0] === p[1]) return null;
    if (hexDist(p[0], p[1]) !== 1) return null;
    return [p[0], p[1]];
  }
  function edgeBetween(edges, a, b) {
    if (!edges) return null;
    var id = edgeKey(a, b);
    var rec = edges[id];
    if (!rec) return null;
    return { id: id, a: a < b ? a : b, b: a < b ? b : a, type: rec.type, flood: !!rec.flood };
  }

  function hashSeed(parts) {
    var s;
    if (Array.isArray(parts)) s = parts.join('|'); else s = String(parts);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
    h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
    h ^= h >>> 16;
    return h >>> 0;
  }
  function normalizeSeed(v) {
    if (typeof v === 'number' && isFinite(v)) return Math.floor(Math.abs(v)) >>> 0;
    if (typeof v === 'string' && v) return hashSeed(v);
    return 0x82a08200 >>> 0;
  }
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffleWith(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function toSet(v) {
    var s = new Set();
    if (!v) return s;
    if (typeof v.forEach === 'function' && typeof v.has === 'function') { v.forEach(function (x) { s.add(x); }); return s; }
    if (Array.isArray(v)) { for (var i = 0; i < v.length; i++) s.add(v[i]); return s; }
    if (typeof v === 'object') { for (var k in v) if (Object.prototype.hasOwnProperty.call(v, k)) s.add(k); }
    return s;
  }
  function geomOf(k) { var p = parseCell(k) || [0, 0]; return [p[0] + p[1] / 2, p[1] * SQRT3_2]; }
  function angDiff(a, b) { return Math.atan2(Math.sin(a - b), Math.cos(a - b)); }
  function round1(n) { return Math.round(n * 10) / 10; }
  function round3(n) { return Math.round(n * 1000) / 1000; }
  function sum(arr) { var s = 0; for (var i = 0; i < arr.length; i++) s += arr[i]; return s; }
  function minOf(arr) { var m = Infinity; for (var i = 0; i < arr.length; i++) if (arr[i] < m) m = arr[i]; return m; }
  function maxOf(arr) { var m = -Infinity; for (var i = 0; i < arr.length; i++) if (arr[i] > m) m = arr[i]; return m; }

  // ---------------------------------------------------------------------------
  // chooseGeo — deterministic weighted template choice
  // ---------------------------------------------------------------------------
  function geoWeights(players, radius) {
    var p = clamp(Math.round(Number(players) || 4), 2, 6);
    var r = clamp(Math.round(Number(radius) || 5), 4, 7);
    var w;
    if (p <= 2) w = { plain: 1.5, split: 2.6, triple: 0.55, citadel: 0.55, marsh: 0.4 };
    else if (p === 3) w = { plain: 1.1, split: 1.5, triple: 2.1, citadel: 1.05, marsh: 0.8 };
    else if (p === 4) w = { plain: 1.0, split: 1.7, triple: 1.35, citadel: 1.1, marsh: 0.85 };
    else w = { plain: 1.1, split: 0.45, triple: 1.25, citadel: 1.25, marsh: 1.35 };
    if (r <= 4) { w.marsh *= 0.3; w.split *= 1.12; w.plain *= 1.12; w.citadel *= 0.9; }
    else if (r >= 6) { w.marsh *= 1.55; w.citadel *= 1.08; w.plain *= 0.82; w.split *= 0.85; }
    else { w.marsh *= 1.1; }
    var out = {};
    for (var i = 0; i < GEO_IDS.length; i++) out[GEO_IDS[i]] = Math.max(0.05, w[GEO_IDS[i]] || 0.05);
    return out;
  }

  function chooseGeo(opts) {
    opts = opts || {};
    var reqRaw = opts.requested == null ? 'random' : String(opts.requested).trim();
    var req = reqRaw.toLowerCase();
    if (!req || req === 'random' || req === 'auto' || req === 'any') {
      // weighted random
    } else if (req === 'none' || req === 'plain' || req === '无河' || req === '旷野无河') {
      return 'plain';
    } else if (Object.prototype.hasOwnProperty.call(GEO_BY_ID, req)) {
      return req;
    } else {
      // Accept a display name for robustness; unknown strings mean random.
      for (var i = 0; i < GEO_TEMPLATES.length; i++) if (GEO_TEMPLATES[i].name === reqRaw) return GEO_TEMPLATES[i].id;
    }
    var p = clamp(Math.round(Number(opts.players) || 4), 2, 6);
    var r = clamp(Math.round(Number(opts.radius) || 5), 4, 7);
    var seedBase = opts.seed == null ? hashSeed(['ps-geology-choose', p, r]) : normalizeSeed(opts.seed);
    var rng = mulberry32((seedBase ^ hashSeed(['chooseGeo', p, r, 0x82])) >>> 0);
    var w = geoWeights(p, r);
    var total = 0;
    for (var j = 0; j < GEO_IDS.length; j++) total += w[GEO_IDS[j]];
    var roll = rng() * total;
    for (var k = 0; k < GEO_IDS.length; k++) {
      roll -= w[GEO_IDS[k]];
      if (roll <= 0) return GEO_IDS[k];
    }
    return GEO_IDS[GEO_IDS.length - 1];
  }

  // ---------------------------------------------------------------------------
  // Base map preparation
  // ---------------------------------------------------------------------------
  function normalizeTile(t) {
    if (typeof t !== 'string' || !t) return 'plain';
    return LEGACY_OCCUPIED[t] ? 'plain' : t;
  }

  function prepareBase(rawMap, reservedInput) {
    var reserved = toSet(reservedInput);
    var cells = Object.keys(rawMap || {}).filter(function (k) { return !!parseCell(k); }).sort();
    if (!cells.length) throw new Error('geology.plan: map has no hex cells');
    var set = new Set(cells);
    var adj = new Map();
    for (var i = 0; i < cells.length; i++) {
      var k = cells[i];
      var nb = [];
      for (var d = 0; d < 6; d++) {
        var j = cellKey(parseCell(k)[0] + DIRS[d][0], parseCell(k)[1] + DIRS[d][1]);
        if (set.has(j)) nb.push(j);
      }
      adj.set(k, nb);
    }

    var tiles = {};
    var legacy = [];
    var centerKey = '';
    if (rawMap['0,0'] === 'center') centerKey = '0,0';
    for (var c = 0; c < cells.length; c++) {
      var key = cells[c];
      var raw = rawMap[key];
      if (raw === 'center') {
        if (!centerKey) centerKey = key;
        else if (centerKey !== '0,0' && hexDist(key, '0,0') < hexDist(centerKey, '0,0')) centerKey = key;
      }
      if (LEGACY_OCCUPIED[raw]) legacy.push(key);
      tiles[key] = normalizeTile(raw);
    }
    if (!centerKey) centerKey = set.has('0,0') ? '0,0' : cells[0];
    var cg = parseCell(centerKey)[0], cr = parseCell(centerKey)[1];

    var passable = new Set();
    for (var t = 0; t < cells.length; t++) if (!BLOCKED_TILES[tiles[cells[t]]]) passable.add(cells[t]);
    if (!passable.size) throw new Error('geology.plan: base map has no passable cell');

    var base = {
      raw: rawMap,
      cells: cells, set: set, adj: adj, tiles: tiles, legacy: legacy,
      reserved: reserved, centerKey: centerKey, centerQ: cg, centerR: cr,
      passable: passable, repairs: [], originalTiles: {}
    };
    for (var o = 0; o < cells.length; o++) base.originalTiles[cells[o]] = rawMap[cells[o]];
    base.qs = new Array(cells.length); base.rs = new Array(cells.length);
    base.gx = new Array(cells.length); base.gy = new Array(cells.length);
    for (var gq = 0; gq < cells.length; gq++) {
      var gqp = parseCell(cells[gq]);
      base.qs[gq] = gqp[0]; base.rs[gq] = gqp[1];
      base.gx[gq] = gqp[0] + gqp[1] / 2; base.gy[gq] = gqp[1] * SQRT3_2;
    }

    // Safety net: generated base maps are connected, but if blocked terrain
    // splits the passable area, open the minimum number of non-reserved blocked
    // cells (documented in meta.repairs). Never touches reserved cells.
    var comps = componentsOf(passable, adj);
    if (comps.length > 1) {
      var guard = 0;
      while (comps.length > 1 && guard++ < 64) {
        var bestCell = '';
        var bestTouch = 0;
        for (var b = 0; b < cells.length; b++) {
          var cell = cells[b];
          if (passable.has(cell) || reserved.has(cell)) continue;
          var compIds = new Set();
          var nb2 = adj.get(cell);
          for (var n2 = 0; n2 < nb2.length; n2++) {
            if (!passable.has(nb2[n2])) continue;
            for (var ci = 0; ci < comps.length; ci++) if (comps[ci].has(nb2[n2])) { compIds.add(ci); break; }
          }
          if (compIds.size > bestTouch) { bestTouch = compIds.size; bestCell = cell; }
        }
        if (!bestCell || bestTouch < 2) break;
        tiles[bestCell] = 'plain';
        passable.add(bestCell);
        base.repairs.push(bestCell);
        comps = componentsOf(passable, adj);
      }
    }
    base.baseConnected = comps.length === 1;
    if (!base.baseConnected) {
      throw new Error('geology.plan: base map passable cells are disconnected (' + comps.length + ' components)');
    }
    return base;
  }

  function componentsOf(passable, adj) {
    // Deterministic order: iterate sorted cells, BFS using adjacency order.
    var list = [];
    passable.forEach(function (k) { list.push(k); });
    list.sort();
    var left = new Set(list);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var start = list[i];
      if (!left.has(start)) continue;
      left.delete(start);
      var q = [start];
      var comp = new Set([start]);
      for (var h = 0; h < q.length; h++) {
        var nb = adj.get(q[h]) || [];
        for (var n = 0; n < nb.length; n++) {
          if (left.has(nb[n])) { left.delete(nb[n]); comp.add(nb[n]); q.push(nb[n]); }
        }
      }
      out.push(comp);
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Layout builders: labels for each template
  // ---------------------------------------------------------------------------
  function sectorLabels(base, n, rotDeg, px, py) {
    var rot = rotDeg * DEG;
    var ox = base.centerQ + base.centerR / 2, oy = base.centerR * SQRT3_2;
    var out = new Array(base.cells.length);
    var qs = base.qs, rs = base.rs;
    for (var i = 0; i < base.cells.length; i++) {
      var x = qs[i] + rs[i] / 2 - ox - (px || 0);
      var y = rs[i] * SQRT3_2 - oy - (py || 0);
      var a = Math.atan2(y, x) - rot;
      a = mod(a, TAU);
      var idx = Math.floor(a / (TAU / n));
      if (idx >= n) idx = n - 1;
      if (idx < 0) idx = 0;
      out[i] = idx;
    }
    return out;
  }

  function splitLabels(base, rotDeg, px, py, curve) {
    var t = rotDeg * DEG;
    var ox = base.centerQ + base.centerR / 2, oy = base.centerR * SQRT3_2;
    var st = Math.sin(t), ct = Math.cos(t);
    var out = new Array(base.cells.length);
    var qs = base.qs, rs = base.rs;
    for (var i = 0; i < base.cells.length; i++) {
      var x = qs[i] + rs[i] / 2 - ox - (px || 0);
      var y = rs[i] * SQRT3_2 - oy - (py || 0);
      var u = -st * x + ct * y; // normal
      var v = ct * x + st * y;  // along the river
      out[i] = (u - (curve || 0) * v * v) >= 0 ? 0 : 1;
    }
    return out;
  }

  function citadelLabels(base) {
    var out = new Array(base.cells.length);
    for (var i = 0; i < base.cells.length; i++) out[i] = hexDist(base.cells[i], base.centerKey) <= 1 ? 0 : 1;
    return out;
  }

  // ---------------------------------------------------------------------------
  // Layout finalization: regions, boundary edges, vertex incidence, arm chains
  // ---------------------------------------------------------------------------
  function midDist(e, base) {
    return (hexDist(e.a, base.centerKey) + hexDist(e.b, base.centerKey)) / 2;
  }
  function midAngle(e, base) {
    var A = geomOf(e.a), B = geomOf(e.b);
    var ox = base.centerQ + base.centerR / 2, oy = base.centerR * SQRT3_2;
    return Math.atan2((A[1] + B[1]) / 2 - oy, (A[0] + B[0]) / 2 - ox);
  }

  function chainWalk(es, inc, base) {
    if (!es.length) return null;
    var leaves = [];
    inc.forEach(function (list, v) { if (list.length === 1) leaves.push(v); });
    if (!leaves.length) return null; // cycle (citadel ring)
    leaves.sort(function (x, y) {
      var dx = midDist(inc.get(x)[0], base), dy = midDist(inc.get(y)[0], base);
      if (dx !== dy) return dy - dx; // outer end first
      return x < y ? -1 : x > y ? 1 : 0;
    });
    var cur = leaves[0];
    var used = new Set();
    var out = [];
    var guard = 0;
    while (guard++ < es.length + 2) {
      var list = inc.get(cur) || [];
      var next = null;
      for (var i = 0; i < list.length; i++) if (!used.has(list[i].id)) { next = list[i]; break; }
      if (!next) break;
      used.add(next.id);
      out.push(next);
      cur = next.vkeys[0] === cur ? next.vkeys[1] : next.vkeys[0];
    }
    return out.length === es.length ? out : null;
  }

  function groupInfo(key, es, base) {
    var pairParts = key.split('-');
    var ra = +pairParts[0], rb = +pairParts[1];
    var inc = new Map();
    for (var i = 0; i < es.length; i++) {
      var e = es[i];
      for (var v = 0; v < e.vkeys.length; v++) {
        var vk = e.vkeys[v];
        if (!inc.has(vk)) inc.set(vk, []);
        inc.get(vk).push(e);
      }
    }
    // connected components inside the arm group
    var parent = new Map();
    for (var p = 0; p < es.length; p++) parent.set(es[p].id, es[p].id);
    function find(x) { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; }
    function union(x, y) { x = find(x); y = find(y); if (x !== y) parent.set(x, y); }
    inc.forEach(function (list) {
      for (var j = 1; j < list.length; j++) union(list[0].id, list[j].id);
    });
    var roots = new Set();
    for (var q = 0; q < es.length; q++) roots.add(find(es[q].id));
    var ordered = chainWalk(es, inc, base);
    if (!ordered) {
      ordered = es.slice();
      if (ra === 0 && rb === 0) ordered.sort(function (x, y) { return midAngle(x, base) - midAngle(y, base); });
      else ordered.sort(function (x, y) { return midDist(x, base) - midDist(y, base) || (x.id < y.id ? -1 : 1); });
    }
    return {
      key: key, pair: [ra, rb], length: es.length, edges: es.slice(),
      ordered: ordered, components: roots.size, closed: false
    };
  }

  function finalizeLayout(base, labelsArr, regionNames, kind) {
    var cells = base.cells;
    var n = regionNames.length;
    var labels = new Map();
    var regionCells = [];
    for (var r = 0; r < n; r++) regionCells.push([]);
    for (var i = 0; i < cells.length; i++) {
      labels.set(cells[i], labelsArr[i]);
      regionCells[labelsArr[i]].push(cells[i]);
    }
    var regionPass = regionCells.map(function (list) {
      return list.filter(function (k) { return base.passable.has(k); });
    });

    var edges = [];
    for (var c = 0; c < cells.length; c++) {
      var a = cells[c], ra = labelsArr[c];
      var nb = base.adj.get(a);
      for (var d = 0; d < nb.length; d++) {
        var b = nb[d];
        if (!(a < b)) continue;
        var rb = labels.get(b);
        if (ra === rb) continue;
        var id = a + '|' + b;
        var common = [];
        for (var x = 0; x < nb.length; x++) {
          if (nb[x] === b) continue;
          if (base.adj.get(b).indexOf(nb[x]) >= 0) common.push(nb[x]);
        }
        var vkeys = [];
        for (var cc = 0; cc < common.length && cc < 2; cc++) vkeys.push([a, b, common[cc]].sort().join('~'));
        while (vkeys.length < 2) vkeys.push('rim~' + id + '~' + vkeys.length);
        edges.push({ id: id, a: a, b: b, ra: ra, rb: rb, vkeys: vkeys, type: 'river' });
      }
    }
    edges.sort(function (x, y) { return x.id < y.id ? -1 : x.id > y.id ? 1 : 0; });
    var edgeById = new Map();
    for (var e = 0; e < edges.length; e++) edgeById.set(edges[e].id, edges[e]);

    var vertexEdges = new Map();
    for (var v = 0; v < edges.length; v++) {
      var ed = edges[v];
      for (var vv = 0; vv < ed.vkeys.length; vv++) {
        var key = ed.vkeys[vv];
        if (!vertexEdges.has(key)) vertexEdges.set(key, []);
        vertexEdges.get(key).push(ed);
      }
    }
    var vertexDegree = new Map();
    var leaves = 0, maxDegree = 0, closed = edges.length > 0;
    vertexEdges.forEach(function (list, key) {
      vertexDegree.set(key, list.length);
      if (list.length === 1) leaves++;
      if (list.length > maxDegree) maxDegree = list.length;
      if (list.length !== 2) closed = false;
    });

    // Boundary components across ALL boundary edges (shared vertices).
    var parent = new Map();
    for (var pe = 0; pe < edges.length; pe++) parent.set(edges[pe].id, edges[pe].id);
    function bfind(x) { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; }
    function bunion(x, y) { x = bfind(x); y = bfind(y); if (x !== y) parent.set(x, y); }
    vertexEdges.forEach(function (list) {
      for (var j = 1; j < list.length; j++) bunion(list[0].id, list[j].id);
    });
    var bRoots = new Set();
    for (var be = 0; be < edges.length; be++) bRoots.add(bfind(edges[be].id));

    var groupMap = new Map();
    for (var ge = 0; ge < edges.length; ge++) {
      var edge = edges[ge];
      var gkey = edge.ra < edge.rb ? edge.ra + '-' + edge.rb : edge.rb + '-' + edge.ra;
      if (!groupMap.has(gkey)) groupMap.set(gkey, []);
      groupMap.get(gkey).push(edge);
    }
    var groups = [];
    groupMap.forEach(function (es, key) { groups.push(groupInfo(key, es, base)); });
    groups.sort(function (x, y) { return x.key < y.key ? -1 : x.key > y.key ? 1 : 0; });

    return {
      kind: kind, n: n, labels: labels, regionCells: regionCells, regionPass: regionPass,
      regionNames: regionNames, edges: edges, edgeById: edgeById,
      vertexEdges: vertexEdges, vertexDegree: vertexDegree,
      groups: groups, arms: [], leaves: leaves, maxDegree: maxDegree, closed: closed,
      boundaryComponents: bRoots.size, base: base, centerKey: base.centerKey
    };
  }

  // ---------------------------------------------------------------------------
  // Layout self-checks (before any crossings / spawns / theme)
  // ---------------------------------------------------------------------------
  function checkLayout(lay) {
    var errs = [];
    var base = lay.base;
    var cells = base.cells, adj = base.adj, passable = base.passable;
    var total = cells.length;
    if (lay.kind === 'plain') {
      if (lay.edges.length) errs.push('plain: edges must be empty');
      if (lay.regionCells.length !== 1) errs.push('plain: one region expected');
      return errs;
    }
    for (var i = 0; i < lay.n; i++) {
      var cs = lay.regionCells[i];
      if (!cs.length) { errs.push('region ' + i + ' empty'); continue; }
      var seen = new Set([cs[0]]), q = [cs[0]];
      for (var h = 0; h < q.length; h++) {
        var nb = adj.get(q[h]);
        for (var n = 0; n < nb.length; n++) {
          if (lay.labels.get(nb[n]) === i && !seen.has(nb[n])) { seen.add(nb[n]); q.push(nb[n]); }
        }
      }
      if (seen.size !== cs.length) errs.push('region ' + i + ' cells disconnected');
      var ps = lay.regionPass[i];
      if (!ps.length) { errs.push('region ' + i + ' has no passable cell'); continue; }
      var s2 = new Set([ps[0]]), q2 = [ps[0]];
      for (var h2 = 0; h2 < q2.length; h2++) {
        var nb2 = adj.get(q2[h2]);
        for (var n2 = 0; n2 < nb2.length; n2++) {
          if (passable.has(nb2[n2]) && lay.labels.get(nb2[n2]) === i && !s2.has(nb2[n2])) { s2.add(nb2[n2]); q2.push(nb2[n2]); }
        }
      }
      if (s2.size !== ps.length) errs.push('region ' + i + ' passable cells disconnected');
    }
    if (!lay.edges.length) { errs.push('template needs boundary edges'); return errs; }
    if (lay.boundaryComponents !== 1) errs.push('boundary network disconnected: ' + lay.boundaryComponents);
    var sizes = lay.regionCells.map(function (c) { return c.length; });
    var degHist = {};
    lay.vertexDegree.forEach(function (d) { degHist[d] = (degHist[d] || 0) + 1; });

    if (lay.kind === 'split') {
      if (lay.n !== 2) errs.push('split regions ' + lay.n);
      if (lay.groups.length !== 1) errs.push('split arms ' + lay.groups.length);
      if (lay.groups.length === 1 && lay.groups[0].components !== 1) errs.push('split river broken');
      if (lay.maxDegree > 2) errs.push('split river branches (maxdeg ' + lay.maxDegree + ')');
      if (lay.leaves !== 2) errs.push('split river leaves ' + lay.leaves);
      if (lay.edges.length < 10) errs.push('split river too short');
      if (minOf(sizes) < total * 0.42) errs.push('split banks unbalanced ' + sizes.join('/'));
    } else if (lay.kind === 'triple') {
      if (lay.n !== 3) errs.push('triple regions ' + lay.n);
      if (lay.groups.length !== 3) errs.push('triple arms ' + lay.groups.length);
      for (var g = 0; g < lay.groups.length; g++) {
        if (lay.groups[g].components !== 1) errs.push('triple arm broken ' + lay.groups[g].key);
        if (lay.groups[g].length < 5) errs.push('triple arm too short ' + lay.groups[g].key);
      }
      if ((degHist[3] || 0) !== 1) errs.push('triple junctions ' + (degHist[3] || 0));
      if ((degHist[1] || 0) !== 3) errs.push('triple leaves ' + (degHist[1] || 0));
      for (var dg in degHist) if (dg !== '1' && dg !== '2' && dg !== '3') errs.push('triple vertex degree ' + dg);
      if (maxOf(sizes) - minOf(sizes) > 3) errs.push('triple region imbalance ' + sizes.join('/'));
      for (var r3 = 0; r3 < 3; r3++) {
        var cnt3 = lay.groups.filter(function (gr) { return gr.pair[0] === r3 || gr.pair[1] === r3; }).length;
        if (cnt3 !== 2) errs.push('triple region ' + r3 + ' arms ' + cnt3);
      }
      var pairs3 = [[0, 1], [0, 2], [1, 2]];
      for (var p3 = 0; p3 < pairs3.length; p3++) {
        var found3 = lay.groups.some(function (gr) {
          return (gr.pair[0] === pairs3[p3][0] && gr.pair[1] === pairs3[p3][1]) || (gr.pair[0] === pairs3[p3][1] && gr.pair[1] === pairs3[p3][0]);
        });
        if (!found3) errs.push('triple missing arm ' + pairs3[p3].join('-'));
      }
    } else if (lay.kind === 'marsh') {
      if (lay.n !== 4) errs.push('marsh regions ' + lay.n);
      var main = lay.groups.filter(function (gr) { return gr.length >= 3; });
      var mini = lay.groups.filter(function (gr) { return gr.length < 3; });
      if (main.length !== 4) errs.push('marsh main arms ' + main.length);
      for (var m = 0; m < main.length; m++) {
        if (main[m].components !== 1) errs.push('marsh arm broken ' + main[m].key);
        if (main[m].length < 5) errs.push('marsh arm too short ' + main[m].key);
      }
      for (var mi = 0; mi < mini.length; mi++) if (mini[mi].components !== 1) errs.push('marsh junction arm broken');
      if ((degHist[3] || 0) !== 2) errs.push('marsh junctions ' + (degHist[3] || 0));
      if ((degHist[1] || 0) !== 4) errs.push('marsh leaves ' + (degHist[1] || 0));
      for (var dm in degHist) if (dm !== '1' && dm !== '2' && dm !== '3') errs.push('marsh vertex degree ' + dm);
      if (maxOf(sizes) - minOf(sizes) > 4) errs.push('marsh region imbalance ' + sizes.join('/'));
      for (var r4 = 0; r4 < 4; r4++) {
        var cnt4 = main.filter(function (gr) { return gr.pair[0] === r4 || gr.pair[1] === r4; }).length;
        if (cnt4 !== 2) errs.push('marsh region ' + r4 + ' main arms ' + cnt4);
      }
    } else if (lay.kind === 'citadel') {
      if (lay.n !== 2) errs.push('citadel regions ' + lay.n);
      var ci = lay.labels.get(base.centerKey);
      var inner = lay.regionCells[ci] || [];
      var want = 0;
      for (var w = 0; w < cells.length; w++) if (hexDist(cells[w], base.centerKey) <= 1) want++;
      if (want !== 7 || inner.length !== 7) errs.push('citadel inner size ' + inner.length + '/' + want);
      for (var in2 = 0; in2 < inner.length; in2++) if (hexDist(inner[in2], base.centerKey) > 1) errs.push('citadel inner leaks outside ring');
      if (lay.groups.length !== 1) errs.push('citadel ring groups ' + lay.groups.length);
      if (lay.edges.length !== 18) errs.push('citadel ring edges ' + lay.edges.length);
      if (lay.maxDegree !== 2 || !lay.closed) errs.push('citadel ring not closed (maxdeg ' + lay.maxDegree + ')');
      if ((degHist[2] || 0) !== 18) errs.push('citadel ring vertices ' + JSON.stringify(degHist));
      if (lay.boundaryComponents !== 1) errs.push('citadel ring broken');
    }
    return errs;
  }

  // Estimate which split bank should be woodland and which ruins/highland so
  // that the final terrain contrast is as clear as possible.  Base wood/rock
  // provinces cannot be repainted, so shares below mirror the theme recipe.
  function splitBankPick(base, labels) {
    var cnt = [[0, 0, 0, 0], [0, 0, 0, 0]]; // wood, rock+ridge, plain, size
    for (var i = 0; i < base.cells.length; i++) {
      var t = base.tiles[base.cells[i]], c = labels[i];
      if (c !== 0 && c !== 1) continue;
      cnt[c][3]++;
      if (t === 'wood') cnt[c][0]++;
      else if (t === 'rock' || t === 'ridge') cnt[c][1]++;
      else if (t === 'plain') cnt[c][2]++;
    }
    function val(f, r) {
      if (!f[3] || !r[3]) return -9;
      var fW = (f[0] + 0.62 * f[2]) / f[3], rW = r[0] / r[3];
      var fRR = f[1] / f[3], rRR = (r[1] + 0.62 * r[2]) / r[3];
      return Math.min(fW - rW, rRR - fRR);
    }
    var s01 = val(cnt[0], cnt[1]), s10 = val(cnt[1], cnt[0]);
    return s01 >= s10 ? { score: s01, forest: 0 } : { score: s10, forest: 1 };
  }

  // Build a valid layout for the requested template. Returns null when the base
  // shape cannot host a structurally valid layout.
  function buildLayoutFor(cfg, base, rng) {
    var cells = base.cells;
    var R = cfg.radius;
    var geo = cfg.geo;

    function finish(labels, names, kind) {
      var lay = finalizeLayout(base, labels, names, kind);
      if (kind === 'split') {
        lay.arms = lay.groups.slice();
        if (lay.arms.length && lay.arms[0].ordered && lay.arms[0].ordered.length === lay.arms[0].edges.length) {
          // chain order from rim -> rim; use as-is
        }
      } else if (kind === 'triple') {
        lay.arms = lay.groups.slice();
        for (var i = 0; i < lay.arms.length; i++) lay.arms[i].ordered = lay.arms[i].ordered.slice().reverse(); // junction -> outer
      } else if (kind === 'marsh') {
        var main = lay.groups.filter(function (g) { return g.length >= 3; });
        var mini = lay.groups.filter(function (g) { return g.length < 3; });
        lay.arms = main;
        lay.miniArms = mini;
        for (var j = 0; j < lay.arms.length; j++) lay.arms[j].ordered = lay.arms[j].ordered.slice().reverse(); // junction -> outer
      } else if (kind === 'citadel') {
        lay.arms = lay.groups.slice();
        if (lay.arms.length) {
          lay.arms[0].ordered = lay.arms[0].edges.slice().sort(function (x, y) { return midAngle(x, base) - midAngle(y, base); });
          lay.arms[0].closed = true;
        }
      }
      lay.arms.sort(function (x, y) { return x.key < y.key ? -1 : x.key > y.key ? 1 : 0; });
      return lay;
    }

    if (geo === 'plain') {
      var plainNames = ['all'];
      var plainLabels = new Array(cells.length);
      for (var pi = 0; pi < cells.length; pi++) plainLabels[pi] = 0;
      var plain = finish(plainLabels, plainNames, 'plain');
      plain.arms = [];
      return checkLayout(plain).length ? null : plain;
    }

    if (geo === 'split') {
      // Pick the cut orientation from a deterministic grid so that the two banks
      // end up with clearly different terrain even when the base map already
      // carries field provinces: one bank can become woodland, the other ruins /
      // highland once plain cells are themed.  Base non-plain terrain is never
      // touched, so choosing a good orientation is the fair way to build contrast.
      var totalCells = cells.length;
      var OFFS = [[0, 0], [-0.45, 0], [0.45, 0], [0, -0.45], [0, 0.45], [-0.45, -0.45], [-0.45, 0.45], [0.45, -0.45], [0.45, 0.45]];
      var CURVES = [0, -0.02, 0.02];
      var ranked = [];
      for (var rotG = 8; rotG <= 52; rotG += 4) {
        for (var oi = 0; oi < OFFS.length; oi++) {
          for (var ci = 0; ci < CURVES.length; ci++) {
            var candLabels = splitLabels(base, rotG, OFFS[oi][0], OFFS[oi][1], CURVES[ci]);
            var sz0 = 0;
            for (var z0 = 0; z0 < candLabels.length; z0++) if (candLabels[z0] === 0) sz0++;
            var sz1 = totalCells - sz0;
            if (Math.min(sz0, sz1) < totalCells * 0.42) continue;
            var bp = splitBankPick(base, candLabels);
            var rank = bp.score - 0.02 * Math.abs(sz0 - sz1);
            ranked.push({ rot: rotG, px: OFFS[oi][0], py: OFFS[oi][1], curve: CURVES[ci], rank: rank, forest: bp.forest, labels: candLabels });
          }
        }
      }
      ranked.sort(function (x, y) { return y.rank - x.rank; });
      for (var ri = 0; ri < ranked.length && ri < 10; ri++) {
        var rc = ranked[ri];
        var sl = finish(rc.labels.slice(), ['A', 'B'], 'split');
        if (checkLayout(sl).length) continue;
        sl.forestIdx = rc.forest;
        return sl;
      }
      // deterministic straight fallbacks (should not be needed on a full hex map)
      var rots = [20, 14, 28, 38, 48, 8, 52, 33];
      for (var f = 0; f < rots.length; f++) {
        var fl = finish(splitLabels(base, rots[f], 0, 0, 0), ['A', 'B'], 'split');
        if (!checkLayout(fl).length) { fl.forestIdx = splitBankPick(base, splitLabels(base, rots[f], 0, 0, 0)).forest; return fl; }
      }
      return null;
    }

    if (geo === 'triple') {
      for (var t = 0; t < 10; t++) {
        var tr = rng() * 120;
        var tl = finish(sectorLabels(base, 3, tr, 0, 0), ['A', 'B', 'C'], 'triple');
        if (!checkLayout(tl).length) return tl;
      }
      var trots = [45, 15, 75, 105, 30, 60, 90, 5, 25];
      for (var ft = 0; ft < trots.length; ft++) {
        var ftl = finish(sectorLabels(base, 3, trots[ft], 0, 0), ['A', 'B', 'C'], 'triple');
        if (!checkLayout(ftl).length) return ftl;
      }
      return null;
    }

    if (geo === 'marsh') {
      for (var m = 0; m < 26; m++) {
        var mr = 34 + rng() * 26;
        var ml = finish(sectorLabels(base, 4, mr, 0, 0), ['A', 'B', 'C', 'D'], 'marsh');
        if (!checkLayout(ml).length) return ml;
      }
      var mrots = [45, 41, 49, 37, 53, 35, 57, 39, 43, 47, 51, 55, 33, 59, 42, 48, 50, 56, 38, 54, 34, 36, 40, 44, 46, 52, 58, 60];
      for (var fm = 0; fm < mrots.length; fm++) {
        var fml = finish(sectorLabels(base, 4, mrots[fm], 0, 0), ['A', 'B', 'C', 'D'], 'marsh');
        if (!checkLayout(fml).length) return fml;
      }
      return null;
    }

    if (geo === 'citadel') {
      var cl = finish(citadelLabels(base), ['inner', 'outer'], 'citadel');
      return checkLayout(cl).length ? null : cl;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Crossing placement (river / wood / stone / shoal)
  // ---------------------------------------------------------------------------
  function resetEdges(layout) {
    for (var i = 0; i < layout.edges.length; i++) {
      layout.edges[i].type = 'river';
      delete layout.edges[i].flood;
    }
  }
  function edgeUsable(e, passable) { return passable.has(e.a) && passable.has(e.b); }
  function centralCandidates(layout, arm) {
    var base = layout.base, out = [];
    for (var i = 0; i < arm.ordered.length; i++) {
      var e = arm.ordered[i];
      if (hexDist(e.a, base.centerKey) <= 1 && hexDist(e.b, base.centerKey) <= 1 && edgeUsable(e, base.passable)) out.push(i);
    }
    return out;
  }
  function pickFreeIndex(ordered, target, used, passable) {
    var L = ordered.length;
    target = clamp(target, 0, L - 1);
    for (var d = 0; d < L; d++) {
      var lo = target - d, hi = target + d;
      if (lo >= 0 && !used.has(lo) && edgeUsable(ordered[lo], passable)) return lo;
      if (d && hi < L && !used.has(hi) && edgeUsable(ordered[hi], passable)) return hi;
    }
    return -1;
  }
  function markCrossing(edge, type, flood, records, armKey) {
    if (!edge || edge.type !== 'river') return false;
    edge.type = type;
    if (type === 'shoal' && flood) edge.flood = true; else delete edge.flood;
    records.push({ id: edge.id, a: edge.a, b: edge.b, type: type, flood: !!(type === 'shoal' && flood), arm: armKey || '' });
    return true;
  }
  function placeArmPlan(layout, arm, centralIdx, specs, records) {
    var base = layout.base, ordered = arm.ordered;
    if (!ordered || !ordered.length) return false;
    if (centralIdx == null || centralIdx < 0 || centralIdx >= ordered.length) return false;
    var used = new Set([centralIdx]);
    if (!markCrossing(ordered[centralIdx], 'shoal', false, records, arm.key)) return false;
    for (var i = 0; i < specs.length; i++) {
      var sp = specs[i];
      var target = Math.round(clamp(sp.frac == null ? 0.5 : sp.frac, 0, 1) * (ordered.length - 1));
      var idx = pickFreeIndex(ordered, target, used, base.passable);
      if (idx < 0) return false;
      used.add(idx);
      if (!markCrossing(ordered[idx], sp.type, sp.flood, records, arm.key)) return false;
    }
    return true;
  }

  function planSplitCrossings(layout, cfg, rng) {
    var arm = layout.arms[0];
    if (!arm) return null;
    var cc = centralCandidates(layout, arm);
    if (!cc.length) return null;
    var tries = shuffleWith(cc, rng).slice(0, 4);
    for (var t = 0; t < tries.length; t++) {
      resetEdges(layout);
      var records = [];
      var specs = [
        { type: 'wood', frac: 0.24 + rng() * 0.08 },
        { type: 'wood', frac: 0.68 + rng() * 0.08 },
        { type: 'shoal', frac: 0.88, flood: false },
        { type: 'shoal', frac: 0.09 + rng() * 0.05, flood: true }
      ];
      if (!placeArmPlan(layout, arm, tries[t], specs, records)) continue;
      var tally = tallyCrossings(records);
      if (tally.wood !== 2 || tally.stone !== 0 || tally.open < 1 || tally.flood < 1) continue;
      return { records: records, tally: tally, angle: null };
    }
    return null;
  }

  function planTripleCrossings(layout, cfg, rng) {
    var arms = layout.arms;
    if (arms.length !== 3) return null;
    var R = cfg.radius;
    var off = Math.floor(rng() * 3);
    var extras;
    if (R <= 4) {
      extras = [
        { arm: off, type: 'stone', frac: 0.20 },
        { arm: (off + 1) % 3, type: 'wood', frac: 0.84 },
        { arm: (off + 2) % 3, type: 'shoal', frac: 0.84, flood: true }
      ];
    } else {
      extras = [
        { arm: off, type: 'stone', frac: 0.20 },
        { arm: (off + 1) % 3, type: 'stone', frac: 0.20 },
        { arm: (off + 2) % 3, type: 'wood', frac: 0.86 },
        { arm: off, type: 'shoal', frac: 0.86, flood: true }
      ];
    }
    var perArm = [[], [], []];
    for (var e = 0; e < extras.length; e++) perArm[extras[e].arm].push(extras[e]);
    for (var attempt = 0; attempt < 3; attempt++) {
      resetEdges(layout);
      var records = [];
      var ok = true;
      for (var i = 0; i < 3; i++) {
        var arm = arms[i];
        var cc = centralCandidates(layout, arm);
        if (!cc.length) { ok = false; break; }
        var specs = [{ type: 'wood', frac: 0.42 + rng() * 0.14 }];
        for (var x = 0; x < perArm[i].length; x++) specs.push({ type: perArm[i][x].type, frac: perArm[i][x].frac, flood: perArm[i][x].flood });
        if (!placeArmPlan(layout, arm, cc[0], specs, records)) { ok = false; break; }
      }
      if (!ok) continue;
      var tally = tallyCrossings(records);
      if (!crossingRequirements(layout, cfg, records, tally).length) return { records: records, tally: tally };
    }
    // deterministic retry with a different extra rotation
    resetEdges(layout);
    return null;
  }

  function planMarshCrossings(layout, cfg, rng) {
    var arms = layout.arms;
    if (arms.length !== 4) return null;
    var R = cfg.radius;
    var extras = R <= 4
      ? ['stone', 'wood', 'open', 'flood']
      : R === 5
        ? ['stone', 'wood', 'open', 'flood', 'stone', 'open']
        : ['stone', 'wood', 'open', 'flood', 'stone', 'open', 'wood', 'wood'];
    var FR = { stone: [0.24, 0.38, 0.56], wood: [0.86, 0.72, 0.58], open: [0.68, 0.40, 0.52], flood: [0.90, 0.76, 0.62] };
    for (var attempt = 0; attempt < 3; attempt++) {
      var off = Math.floor(rng() * 4);
      var perArm = [[], [], [], []];
      for (var e = 0; e < extras.length; e++) perArm[(off + e) % 4].push(extras[e]);
      resetEdges(layout);
      var records = [];
      var ok = true;
      for (var a = 0; a < 4; a++) {
        var arm = arms[a];
        var cc = centralCandidates(layout, arm);
        if (!cc.length) { ok = false; break; }
        var specs = [{ type: 'wood', frac: 0.44 + rng() * 0.14 }];
        var occ = { stone: 0, wood: 0, open: 0, flood: 0 };
        for (var s = 0; s < perArm[a].length; s++) {
          var t = perArm[a][s];
          var fi = FR[t][occ[t]++] || 0.5;
          specs.push({ type: t === 'open' ? 'shoal' : t === 'flood' ? 'shoal' : t, flood: t === 'flood', frac: fi });
        }
        if (!placeArmPlan(layout, arm, cc[0], specs, records)) { ok = false; break; }
      }
      if (!ok) continue;
      var tally = tallyCrossings(records);
      if (!crossingRequirements(layout, cfg, records, tally).length) return { records: records, tally: tally };
    }
    return null;
  }

  function planCitadelCrossings(layout, cfg, rng) {
    var arm = layout.arms[0];
    if (!arm || arm.ordered.length !== 18) return null;
    var ring = arm.ordered;
    var R = cfg.radius;
    // Position patterns are relative to the angle-sorted ring.  The open-shoal
    // positions cover the six offset finale discs (see header comment).
    var basePattern = R <= 4
      ? { 0: 'open', 3: 'wood', 6: 'wood', 9: 'stone', 12: 'flood', 15: 'open' }
      : { 0: 'open', 2: 'wood', 4: 'open', 6: 'wood', 8: 'open', 10: 'flood', 13: 'wood', 16: 'stone' };
    var start = Math.floor(rng() * 12);
    for (var a = 0; a < 12; a++) {
      var variant = (start + a) % 12;
      var shift = (variant % 6) * 3;
      var mirror = variant >= 6;
      var types = new Array(18);
      for (var p = 0; p < 18; p++) {
        if (basePattern[p] == null) continue;
        var idx = mirror ? mod(-p, 18) : p;
        idx = mod(idx + shift, 18);
        types[idx] = basePattern[p];
      }
      // all crossings need both endpoints passable
      var usable = true;
      for (var i = 0; i < 18; i++) {
        if (types[i] && !edgeUsable(ring[i], layout.base.passable)) { usable = false; break; }
      }
      if (!usable) continue;
      resetEdges(layout);
      var records = [];
      var ok = true;
      for (var j = 0; j < 18; j++) {
        if (!types[j]) continue;
        var ty = types[j] === 'open' ? 'shoal' : types[j] === 'flood' ? 'shoal' : types[j];
        if (!markCrossing(ring[j], ty, types[j] === 'flood', records, arm.key)) { ok = false; break; }
      }
      if (!ok) continue;
      var tally = tallyCrossings(records);
      var errs = crossingRequirements(layout, cfg, records, tally);
      if (errs.length) continue;
      return { records: records, tally: tally, ringVariant: variant };
    }
    return null;
  }

  function tallyCrossings(records) {
    var out = { wood: 0, stone: 0, open: 0, flood: 0 };
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      if (r.type === 'wood') out.wood++;
      else if (r.type === 'stone') out.stone++;
      else if (r.type === 'shoal') { if (r.flood) out.flood++; else out.open++; }
    }
    out.bridges = out.wood + out.stone;
    out.shoals = out.open + out.flood;
    out.crossings = out.bridges + out.shoals;
    return out;
  }

  function recordsForArm(records, arm) {
    var ids = new Set();
    for (var i = 0; i < arm.edges.length; i++) ids.add(arm.edges[i].id);
    var out = { wood: 0, stone: 0, open: 0, flood: 0 };
    for (var r = 0; r < records.length; r++) {
      var rec = records[r];
      if (rec.arm !== arm.key || !ids.has(rec.id)) continue;
      if (rec.type === 'wood') out.wood++;
      else if (rec.type === 'stone') out.stone++;
      else if (rec.type === 'shoal') { if (rec.flood) out.flood++; else out.open++; }
    }
    return out;
  }

  // Check template-level crossing requirements. Returns an array of errors.
  function crossingRequirements(layout, cfg, records, tally) {
    var errs = [];
    var geo = cfg.geo;
    if (tally.wood + tally.stone <= 0 || tally.open < 1) errs.push('need bridge and always-open shoal');
    if (geo === 'split') {
      if (tally.wood !== 2) errs.push('split needs exactly 2 wood bridges, got ' + tally.wood);
      if (tally.stone !== 0) errs.push('split must not use stone bridges');
      if (tally.open < 1) errs.push('split needs an always-open shoal');
      if (tally.flood < 1) errs.push('split needs a flooded shoal');
    } else if (geo === 'triple' || geo === 'marsh' || geo === 'citadel') {
      if (tally.stone >= tally.wood) errs.push(geo + ': stone bridges must be fewer than wood (' + tally.stone + '/' + tally.wood + ')');
    }
    if (geo === 'triple') {
      if (tally.bridges < 3) errs.push('triple needs >=3 bridges');
      if (tally.open < 3) errs.push('triple needs an always-open shoal per arm');
      for (var i = 0; i < layout.arms.length; i++) {
        var arm = layout.arms[i];
        var c = recordsForArm(records, arm);
        if (c.wood + c.stone < 1) errs.push('triple arm ' + arm.key + ' lacks a bridge');
        if (c.open < 1) errs.push('triple arm ' + arm.key + ' lacks an always-open shoal');
      }
    } else if (geo === 'marsh') {
      if (tally.bridges < 6) errs.push('marsh needs >=6 bridges');
      if (tally.shoals < 6) errs.push('marsh needs >=6 shoals');
      if (tally.open < 4) errs.push('marsh needs >=4 always-open shoals');
      for (var m = 0; m < layout.arms.length; m++) {
        var ma = layout.arms[m];
        var mc = recordsForArm(records, ma);
        if (mc.wood + mc.stone < 1) errs.push('marsh arm ' + ma.key + ' lacks a bridge');
        if (mc.open < 1) errs.push('marsh arm ' + ma.key + ' lacks an always-open shoal');
      }
    } else if (geo === 'citadel') {
      if (tally.bridges < 3 || tally.bridges > 4) errs.push('citadel needs 3-4 bridges, got ' + tally.bridges);
      if (tally.open < 1) errs.push('citadel needs an always-open shoal');
      // every offset finale disc must contain at least one open shoal on the ring
      var centers = finaleCenters(cfg.radius, layout.base.centerKey);
      for (var c = 1; c < centers.length; c++) {
        var covered = false;
        for (var r = 0; r < records.length; r++) {
          var rec = records[r];
          if (rec.type !== 'shoal' || rec.flood) continue;
          if (hexDist(rec.a, centers[c]) <= 3 && hexDist(rec.b, centers[c]) <= 3) { covered = true; break; }
        }
        if (!covered) { errs.push('citadel shoals miss finale disc ' + centers[c]); break; }
      }
    }
    return errs;
  }

  function planCrossings(layout, cfg, rng) {
    var res;
    if (cfg.geo === 'plain') {
      resetEdges(layout);
      res = { records: [], tally: tallyCrossings([]) };
    } else if (cfg.geo === 'split') {
      res = planSplitCrossings(layout, cfg, rng);
    } else if (cfg.geo === 'triple') {
      res = planTripleCrossings(layout, cfg, rng);
    } else if (cfg.geo === 'marsh') {
      res = planMarshCrossings(layout, cfg, rng);
    } else if (cfg.geo === 'citadel') {
      res = planCitadelCrossings(layout, cfg, rng);
    }
    if (!res) return null;
    res.tally = res.tally || tallyCrossings(res.records);
    var errs = cfg.geo === 'plain' ? [] : crossingRequirements(layout, cfg, res.records, res.tally);
    if (errs.length) return null;
    return res;
  }

  // ---------------------------------------------------------------------------
  // Connectivity & finale-disc analysis (independent of the in-game Frontier)
  // ---------------------------------------------------------------------------
  function edgeOpenInMode(e, mode) {
    if (!e) return true;
    if (mode === 'normal') return e.type !== 'river';
    if (mode === 'noBridgesNormal') return e.type === 'shoal';
    if (mode === 'worst') return e.type === 'shoal' && !e.flood;
    if (mode === 'highWater') return e.type !== 'river' && !(e.type === 'shoal' && e.flood);
    return false;
  }
  function reachWithEdges(start, allowed, adj, edgeById, mode) {
    var seen = new Set([start]), q = [start];
    for (var h = 0; h < q.length; h++) {
      var u = q[h], nb = adj.get(u) || [];
      for (var n = 0; n < nb.length; n++) {
        var v = nb[n];
        if (!allowed.has(v) || seen.has(v)) continue;
        var id = u < v ? u + '|' + v : v + '|' + u;
        var rec = edgeById.get(id);
        if (rec && !edgeOpenInMode(rec, mode)) continue;
        seen.add(v); q.push(v);
      }
    }
    return seen;
  }
  function connectivityFor(cells, adj, passable, edgeById, mode) {
    var first = '';
    for (var i = 0; i < cells.length; i++) if (passable.has(cells[i])) { first = cells[i]; break; }
    if (!first) return { ok: false, reach: 0, total: 0 };
    var seen = reachWithEdges(first, passable, adj, edgeById, mode);
    return { ok: seen.size === passable.size, reach: seen.size, total: passable.size };
  }
  function finaleCenters(radius, centerKey) {
    var R = Number(radius) || 5;
    var n = Math.min(2, Math.max(1, R - 3));
    var c = parseCell(centerKey) || [0, 0];
    var out = [centerKey];
    for (var i = 0; i < 6; i++) out.push(cellKey(c[0] + DIRS[i][0] * n, c[1] + DIRS[i][1] * n));
    return out;
  }
  function finaleConnectivity(cells, adj, passable, edgeById, radius, centerKey) {
    var centers = finaleCenters(radius, centerKey);
    var rows = [];
    for (var i = 0; i < centers.length; i++) {
      var c = centers[i];
      var disc = [], dp = [];
      for (var j = 0; j < cells.length; j++) {
        if (hexDist(cells[j], c) <= 3) { disc.push(cells[j]); if (passable.has(cells[j])) dp.push(cells[j]); }
      }
      var seen = dp.length ? reachWithEdges(dp[0], new Set(dp), adj, edgeById, 'worst') : new Set();
      rows.push({
        center: c, cells: disc.length, passable: dp.length,
        reach: seen.size, ok: dp.length >= 14 && seen.size === dp.length
      });
    }
    var allOk = rows.length > 0;
    var minReach = Infinity;
    for (var k = 0; k < rows.length; k++) {
      if (!rows[k].ok) allOk = false;
      if (rows[k].reach < minReach) minReach = rows[k].reach;
    }
    return { centers: rows, allOk: allOk, minReach: minReach === Infinity ? 0 : minReach, count: rows.length };
  }
  function viabilityOf(layout, cfg) {
    var base = layout.base;
    var cells = base.cells, adj = base.adj, passable = base.passable;
    var edgeById = new Map();
    for (var i = 0; i < layout.edges.length; i++) edgeById.set(layout.edges[i].id, layout.edges[i]);
    var modes = ['normal', 'noBridgesNormal', 'worst', 'highWater'];
    var out = {};
    var ok = true;
    for (var m = 0; m < modes.length; m++) {
      var rep = connectivityFor(cells, adj, passable, edgeById, modes[m]);
      out[modes[m]] = rep;
      if (!rep.ok) ok = false;
    }
    var fin = finaleConnectivity(cells, adj, passable, edgeById, cfg.radius, base.centerKey);
    if (cfg.requireFinale && !fin.allOk) ok = false;
    return {
      ok: ok, modes: out, finale: fin,
      passable: passable.size,
      durable: out.worst.reach
    };
  }

  // ---------------------------------------------------------------------------
  // Spawn selection
  // ---------------------------------------------------------------------------
  function cellAngle(k, base) {
    var g = geomOf(k);
    var ox = base.centerQ + base.centerR / 2, oy = base.centerR * SQRT3_2;
    return Math.atan2(g[1] - oy, g[0] - ox);
  }
  function regionAngleInfo(layout, r, base) {
    var cells = layout.regionCells[r];
    var sx = 0, sy = 0;
    var ox = base.centerQ + base.centerR / 2, oy = base.centerR * SQRT3_2;
    var angs = [];
    for (var i = 0; i < cells.length; i++) {
      var g = geomOf(cells[i]);
      var x = g[0] - ox, y = g[1] - oy;
      sx += x; sy += y;
      angs.push(Math.atan2(y, x));
    }
    var mag = Math.sqrt(sx * sx + sy * sy) / Math.max(1, cells.length);
    if (mag < 0.18) {
      // region wraps the whole ring (citadel outer / plain): spread over 360 degrees
      return { mean: 0, lo: -Math.PI, hi: Math.PI, full: true };
    }
    var mean = Math.atan2(sy, sx);
    var lo = Infinity, hi = -Infinity;
    for (var j = 0; j < angs.length; j++) {
      var rel = angDiff(angs[j], mean);
      if (rel < lo) lo = rel;
      if (rel > hi) hi = rel;
    }
    return { mean: mean, lo: lo, hi: hi, full: false };
  }
  function spawnQuotas(layout, cfg, rng) {
    var n = layout.n, P = cfg.players;
    var q = new Array(n);
    for (var z = 0; z < n; z++) q[z] = 0;
    if (layout.kind === 'citadel') {
      var ci = layout.labels.get(layout.base.centerKey);
      for (var i = 0; i < n; i++) if (i !== ci) q[i] = P;
      return q;
    }
    if (n === 1) { q[0] = P; return q; }
    var base = Math.floor(P / n), rem = P % n;
    for (var j = 0; j < n; j++) q[j] = base;
    var start = Math.floor(rng() * n);
    for (var e = 0; e < rem; e++) q[(start + e) % n]++;
    return q;
  }

  function spawnPools(layout, crossRes) {
    var base = layout.base, passable = base.passable;
    var crossEnds = new Set();
    for (var i = 0; i < crossRes.records.length; i++) {
      crossEnds.add(crossRes.records[i].a);
      crossEnds.add(crossRes.records[i].b);
    }
    // hop distance to nearest crossing endpoint (unweighted, over the map)
    var cd = new Map();
    var queue = [];
    crossEnds.forEach(function (k) { if (base.set.has(k)) { cd.set(k, 0); queue.push(k); } });
    for (var qi = 0; qi < queue.length; qi++) {
      var u = queue[qi], nb = base.adj.get(u);
      for (var j = 0; j < nb.length; j++) if (!cd.has(nb[j])) { cd.set(nb[j], cd.get(u) + 1); queue.push(nb[j]); }
    }
    // Base-terrain path costs (before theme painting): cost to the center and to
    // the nearest bridge/shoal endpoint. Used only to keep spawn economies fair.
    var edgeObj = {};
    for (var xe = 0; xe < layout.edges.length; xe++) {
      var le = layout.edges[xe];
      if (le.type !== 'river') edgeObj[le.id] = { type: le.type, flood: !!le.flood };
    }
    var costToCenter = multiSourceCost(base.tiles, edgeObj, [base.centerKey], {});
    var costToCross = multiSourceCost(base.tiles, edgeObj, Array.from(crossEnds), {});
    var pools = [];
    for (var r = 0; r < layout.n; r++) {
      var list = [];
      for (var c = 0; c < layout.regionCells[r].length; c++) {
        var k = layout.regionCells[r][c];
        if (!passable.has(k)) continue;
        if (k === base.centerKey) continue;
        var t = base.tiles[k];
        // Strict candidates stay off stations / special tiles / bridgeheads and
        // on plain ground. A relaxed tier (used only when strict placement cannot
        // satisfy the >=3 gap) may use any passable non-center cell in the region.
        var strict = !SPAWN_AVOID[t] && !crossEnds.has(k);
        var same = 0, nb2 = base.adj.get(k);
        for (var s = 0; s < nb2.length; s++) if (passable.has(nb2[s]) && layout.labels.get(nb2[s]) === r) same++;
        if (same < 1) continue;
        list.push({
          cell: k, region: r, plain: t === 'plain', same: same, strict: strict,
          ang: cellAngle(k, base), distC: hexDist(k, base.centerKey),
          cross: cd.has(k) ? cd.get(k) : 99,
          costC: costToCenter.has(k) ? costToCenter.get(k) : 99,
          costX: costToCross.has(k) ? costToCross.get(k) : 99
        });
      }
      pools.push(list);
    }
    return { pools: pools, crossEnds: crossEnds };
  }

  function pickSpawns(layout, cfg, crossRes, crossRng) {
    var base = layout.base;
    var P = cfg.players;
    var quotaRng = mulberry32(hashSeed(['spawn-quota', cfg.seed, cfg.attemptIndex || 0, 0x51]) >>> 0);
    var quotas = spawnQuotas(layout, cfg, quotaRng);
    var sp = spawnPools(layout, crossRes);
    var pools = sp.pools;
    var angleInfo = [];
    for (var r = 0; r < layout.n; r++) angleInfo.push(regionAngleInfo(layout, r, base));
    var prefR = Math.max(2, cfg.radius - 1);
    var prefCross = Math.max(1, cfg.radius - 2);
    var meanCostC = 0, meanCostX = 0, costN = 0;
    for (var mc = 0; mc < pools.length; mc++) {
      for (var mci = 0; mci < pools[mc].length; mci++) { meanCostC += pools[mc][mci].costC; meanCostX += pools[mc][mci].costX; costN++; }
    }
    meanCostC = costN ? meanCostC / costN : 0;
    meanCostX = costN ? meanCostX / costN : 0;

    // sanity: enough candidates per region
    for (var s = 0; s < layout.n; s++) {
      if (pools[s].length < quotas[s]) return null;
    }

    var gaps = [3, 2, 1];
    for (var gidx = 0; gidx < gaps.length; gidx++) {
      var gap = gaps[gidx];
      var attempts = gap === 3 ? 24 : 6;
      var best = null;
      for (var a = 0; a < attempts; a++) {
        var rng = mulberry32(hashSeed(['spawn', cfg.seed, cfg.attemptIndex || 0, gap, a, 0x5a]) >>> 0);
        // Prefer strict candidates; turn to the relaxed tier only after the
        // strict half of the attempts failed to satisfy the gap.
        var relax = a >= (gap === 3 ? 16 : 4) ? 1 : 0;
        if (relax) rng = mulberry32(hashSeed(['spawn', cfg.seed, cfg.attemptIndex || 0, gap, a, 0x5b]) >>> 0);
        var minSame = 2;
        var enough = true;
        for (var rr = 0; rr < layout.n; rr++) {
          var cnt2 = 0;
          for (var pp = 0; pp < pools[rr].length; pp++) if (pools[rr][pp].same >= 2 && (relax || pools[rr][pp].strict)) cnt2++;
          if (cnt2 < quotas[rr]) { enough = false; break; }
        }
        if (!enough) minSame = 1;
        // slot targets per region
        var targets = [];
        for (var rt = 0; rt < layout.n; rt++) {
          targets.push([]);
          if (!quotas[rt]) continue;
          var info = angleInfo[rt];
          for (var j = 0; j < quotas[rt]; j++) {
            targets[rt].push(info.mean + info.lo + ((j + 0.5) / quotas[rt]) * (info.hi - info.lo));
          }
        }
        // round-robin slot order across regions; rotate region order by rng
        var rOrder = [];
        var startR = Math.floor(rng() * layout.n);
        for (var o = 0; o < layout.n; o++) rOrder.push((startR + o) % layout.n);
        var maxQ = 0; for (var mq = 0; mq < layout.n; mq++) if (quotas[mq] > maxQ) maxQ = quotas[mq];
        var chosen = [];
        var used = new Set();
        var fail = false;
        for (var sj = 0; sj < maxQ && !fail; sj++) {
          for (var ri = 0; ri < layout.n && !fail; ri++) {
            var rg = rOrder[ri];
            if (sj >= quotas[rg]) continue;
            var targetAng = targets[rg][sj];
            var cands = pools[rg];
            var bestC = null, bestScore = -Infinity;
            for (var ci = 0; ci < cands.length; ci++) {
              var c = cands[ci];
              if (used.has(c.cell)) continue;
              if (!relax && !c.strict) continue;
              if (c.same < minSame) continue;
              var dmin = Infinity, dsum = 0;
              for (var ch = 0; ch < chosen.length; ch++) {
                var dd = hexDist(c.cell, chosen[ch]);
                if (dd < dmin) dmin = dd;
                dsum += dd;
              }
              if (chosen.length && dmin < gap) continue;
              var aScore = 1 - Math.min(1, Math.abs(angDiff(c.ang, targetAng)) / (Math.PI * 0.9));
              var cScore = -Math.abs(c.distC - prefR);
              var xScore = -Math.abs(c.cross - prefCross);
              var sep = chosen.length ? Math.min(dmin, 6) * 0.6 : 0;
              var costScore = -Math.abs(c.costC - meanCostC) * 0.55 - Math.abs(c.costX - meanCostX) * 0.5;
              var score = aScore * 3.0 + cScore * 0.55 + xScore * 0.2 + costScore
                + (c.plain ? 1.15 : 0) + (c.same >= 2 ? 0.9 : 0) + sep + rng() * 0.35;
              if (score > bestScore || (score === bestScore && bestC && c.cell < bestC.cell)) {
                bestScore = score; bestC = c;
              }
            }
            if (!bestC) { fail = true; break; }
            chosen.push(bestC.cell);
            used.add(bestC.cell);
          }
        }
        if (fail || chosen.length !== P) continue;
        // stats
        var pairDists = [], centerD = [], crossD = [], nbrCounts = [], costCD = [], costXD = [];
        var minPair = Infinity;
        for (var x = 0; x < chosen.length; x++) {
          var ck = chosen[x];
          var cand = null;
          for (var rp = 0; rp < pools.length && !cand; rp++) for (var qp = 0; qp < pools[rp].length; qp++) if (pools[rp][qp].cell === ck) { cand = pools[rp][qp]; break; }
          centerD.push(hexDist(ck, base.centerKey));
          crossD.push(cand ? cand.cross : 99);
          nbrCounts.push(cand ? cand.same : 0);
          costCD.push(cand ? cand.costC : 99);
          costXD.push(cand ? cand.costX : 99);
          for (var y = x + 1; y < chosen.length; y++) {
            var pd = hexDist(ck, chosen[y]);
            pairDists.push(pd);
            if (pd < minPair) minPair = pd;
          }
        }
        if (minPair < gap) continue;
        var centerSpread = maxOf(centerD) - minOf(centerD);
        var crossSpread = maxOf(crossD) - minOf(crossD);
        var costCSpread = maxOf(costCD) - minOf(costCD);
        var costXSpread = maxOf(costXD) - minOf(costXD);
        var neighborMin = minOf(nbrCounts);
        var regionCounts = new Array(layout.n);
        for (var qz = 0; qz < layout.n; qz++) regionCounts[qz] = 0;
        for (var s2 = 0; s2 < chosen.length; s2++) regionCounts[layout.labels.get(chosen[s2])]++;
        var fscore = centerSpread * 0.8 + crossSpread * 0.4 + costCSpread * 0.45 + costXSpread * 0.4
          + (neighborMin >= 2 ? 0 : 4) + (minPair < 3 ? 2 : 0) + (relax ? 1.5 : 0) + a * 0.001;
        if (!best || fscore < best.fscore) {
          best = {
            spawns: chosen.slice(), quota: quotas, regionCounts: regionCounts,
            minPairDist: minPair === Infinity ? 0 : minPair, pairwise: pairDists,
            centerDistances: centerD, crossingDistances: crossD, neighborCounts: nbrCounts,
            centerSpread: centerSpread, crossingSpread: crossSpread, neighborMin: neighborMin,
            requiredGap: gap, fscore: fscore
          };
        }
        if (centerSpread <= 1 && crossSpread <= 2 && costCSpread <= 2 && costXSpread <= 2 && neighborMin >= 2) break;
      }
      if (best) return best;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // Theme painting & resource placement
  // ---------------------------------------------------------------------------
  var FIELD_ACCENTS = {
    0: ['fire', 'mirror', 'void'],
    1: ['fire', 'mirror'],
    2: ['fire', 'void', 'mirror'],
    3: ['mirror', 'void']
  };
  function pickAccent(field, rng) {
    var f = Number.isFinite(+field) ? Math.round(+field) : 0;
    var list = FIELD_ACCENTS[f] || FIELD_ACCENTS[0];
    return list[Math.floor(rng() * list.length)];
  }

  function paintPatches(outMap, pool, terrain, target, rng) {
    var painted = 0, guard = 0;
    while (painted < target && pool.size > 0 && guard++ < 400) {
      var arr = [];
      pool.forEach(function (k) { arr.push(k); });
      var anchor = arr[Math.floor(rng() * arr.length)];
      var want = Math.min(target - painted, pool.size, 2 + Math.floor(rng() * 4));
      var patch = [anchor];
      var inPatch = new Set([anchor]);
      var frontier = [anchor];
      while (patch.length < want && frontier.length) {
        var fi = Math.floor(rng() * frontier.length);
        var cur = frontier[fi]; frontier.splice(fi, 1);
        var nb = shuffleWith(neighbors(cur), rng);
        for (var i = 0; i < nb.length && patch.length < want; i++) {
          var j = nb[i];
          if (!pool.has(j) || inPatch.has(j)) continue;
          inPatch.add(j); patch.push(j); frontier.push(j);
        }
      }
      for (var p = 0; p < patch.length; p++) { outMap[patch[p]] = terrain; pool.delete(patch[p]); painted++; }
    }
    return painted;
  }

  function themePlan(kind, field) {
    // shares are fractions of a region's eligible plain cells
    if (kind === 'split') {
      var forest = { wood: 0.62, accent: 0.05 };
      var ruins = { rock: 0.34, ridge: 0.28, accent: 0.05 };
      return { forest: forest, ruins: ruins };
    }
    if (kind === 'triple') return { common: { wood: 0.22, rock: 0.13, ridge: 0.11, accent: 0.04 } };
    if (kind === 'marsh') return { common: { wood: 0.18, rock: 0.09, ridge: 0.06, accent: 0.05 } };
    if (kind === 'citadel') return { outer: { wood: 0.28, rock: 0.20, ridge: 0.07, accent: 0.05 } };
    return { common: { wood: 0.09, rock: 0.045, ridge: 0.025, accent: 0.03 } };
  }

  function buildMapAndTheme(cfg, base, layout, crossRes, spawnPick, rng) {
    var outMap = {};
    for (var i = 0; i < base.cells.length; i++) outMap[base.cells[i]] = base.tiles[base.cells[i]];
    var protectedSet = new Set();
    base.reserved.forEach(function (k) { protectedSet.add(k); });
    protectedSet.add(base.centerKey);
    for (var s = 0; s < spawnPick.spawns.length; s++) protectedSet.add(spawnPick.spawns[s]);
    for (var r = 0; r < crossRes.records.length; r++) {
      protectedSet.add(crossRes.records[r].a);
      protectedSet.add(crossRes.records[r].b);
    }
    // Resources may sit on bridgeheads (they are still plain base cells); only
    // reserved cells, the center and player spawns are off-limits for planting.
    var resourceBlocked = new Set();
    base.reserved.forEach(function (k) { resourceBlocked.add(k); });
    resourceBlocked.add(base.centerKey);
    for (var sb = 0; sb < spawnPick.spawns.length; sb++) resourceBlocked.add(spawnPick.spawns[sb]);

    var planted = [];
    var innerHighValue = 0;

    // --- Guaranteed resources ------------------------------------------------
    if (cfg.geo === 'triple' || cfg.geo === 'marsh') {
      var plantType = cfg.geo === 'marsh' ? 'echo' : 'well';
      for (var rg = 0; rg < layout.n; rg++) {
        var rcells = layout.regionCells[rg];
        var existing = 0;
        for (var x = 0; x < rcells.length; x++) if (RICH_TILES[outMap[rcells[x]]]) existing++;
        if (existing > 0) continue;
        var cand = [];
        for (var c = 0; c < rcells.length; c++) {
          var k = rcells[c];
          if (outMap[k] !== 'plain' || resourceBlocked.has(k)) continue;
          var same = 0, nb = base.adj.get(k);
          for (var q = 0; q < nb.length; q++) if (base.passable.has(nb[q]) && layout.labels.get(nb[q]) === rg) same++;
          if (same < 1) continue;
          cand.push(k);
        }
        if (!cand.length) return null;
        var preferred = cand.filter(function (k) {
          var same2 = 0, nb2 = base.adj.get(k);
          for (var q2 = 0; q2 < nb2.length; q2++) if (base.passable.has(nb2[q2]) && layout.labels.get(nb2[q2]) === rg) same2++;
          return same2 >= 2;
        });
        if (preferred.length) cand = preferred;
        var chosen = cand[Math.floor(rng() * cand.length)];
        outMap[chosen] = plantType;
        planted.push({ cell: chosen, type: plantType, region: rg });
      }
    } else if (cfg.geo === 'citadel') {
      var innerIdx = layout.labels.get(base.centerKey);
      var innerCells = layout.regionCells[innerIdx];
      var hi = 0;
      for (var h = 0; h < innerCells.length; h++) if (HIGH_VALUE_TILES[outMap[innerCells[h]]]) hi++;
      var plantTypes = ['well', 'ridge', 'star'];
      for (var pt = 0; pt < plantTypes.length && hi < 4; pt++) {
        var ty = plantTypes[pt];
        if (innerCells.some(function (kk) { return outMap[kk] === ty; })) continue;
        var icand = [];
        for (var ii = 0; ii < innerCells.length; ii++) {
          var ik = innerCells[ii];
          if (resourceBlocked.has(ik) || outMap[ik] !== 'plain') continue;
          icand.push(ik);
        }
        if (!icand.length) continue;
        var pick = icand[Math.floor(rng() * icand.length)];
        outMap[pick] = ty;
        planted.push({ cell: pick, type: ty, region: innerIdx });
        hi++;
      }
      innerHighValue = hi;
    }
    var innerValue = 0;
    if (cfg.geo === 'citadel') {
      var ivi = layout.labels.get(base.centerKey);
      var ivCells = layout.regionCells[ivi] || [];
      for (var iv = 0; iv < ivCells.length; iv++) if (INNER_VALUE_TILES[outMap[ivCells[iv]]]) innerValue++;
    }

    // --- Theme painting ------------------------------------------------------
    var accent = pickAccent(cfg.field, rng);
    var plan = themePlan(cfg.geo, cfg.field);
    var themeRegions = [];
    var totalPainted = { wood: 0, rock: 0, ridge: 0, accent: 0 };
    var totalEligible = 0;

    function paintRegion(regionIdx, shares, sideTag) {
      var cells = layout.regionCells[regionIdx];
      var pool = new Set();
      for (var c = 0; c < cells.length; c++) {
        var k = cells[c];
        if (outMap[k] === 'plain' && !protectedSet.has(k)) pool.add(k);
      }
      var eligible = pool.size;
      var painted = { wood: 0, rock: 0, ridge: 0, accent: 0 };
      var order = ['wood', 'rock', 'ridge', 'accent'];
      for (var o = 0; o < order.length; o++) {
        var share = shares[order[o]] || 0;
        if (!share) continue;
        var target = Math.round(eligible * share);
        if (target <= 0) continue;
        var terrain = order[o] === 'accent' ? accent : order[o];
        painted[order[o]] = paintPatches(outMap, pool, terrain, target, rng);
      }
      totalPainted.wood += painted.wood;
      totalPainted.rock += painted.rock;
      totalPainted.ridge += painted.ridge;
      totalPainted.accent += painted.accent;
      totalEligible += eligible;
      var region = {
        id: layout.regionNames[regionIdx], side: sideTag || '', eligible: eligible,
        painted: painted, plain: pool.size, accentType: accent,
        shares: {
          wood: eligible ? round3(painted.wood / eligible) : 0,
          rock: eligible ? round3(painted.rock / eligible) : 0,
          ridge: eligible ? round3(painted.ridge / eligible) : 0,
          accent: eligible ? round3(painted.accent / eligible) : 0
        }
      };
      themeRegions.push(region);
    }

    var forestIdx = -1, ruinsIdx = -1;
    if (cfg.geo === 'split') {
      // Final bank assignment uses the ACTUAL eligible plain cells left after
      // spawns / bridgeheads / reserved cells were protected, so the contrast
      // between woodland and ruins/highland is as strong as the base allows.
      var bankInfo = [];
      for (var bi = 0; bi < 2; bi++) {
        var bCells = layout.regionCells[bi];
        var bWood = 0, bRR = 0, bElig = 0;
        for (var bj = 0; bj < bCells.length; bj++) {
          var bt = outMap[bCells[bj]];
          if (bt === 'wood') bWood++;
          else if (bt === 'rock' || bt === 'ridge') bRR++;
          else if (bt === 'plain' && !protectedSet.has(bCells[bj])) bElig++;
        }
        bankInfo.push({ size: bCells.length, wood: bWood, rr: bRR, elig: bElig });
      }
      function bankVal(F, Ru) {
        var fW = (F.wood + Math.round(F.elig * 0.62)) / F.size;
        var rW = Ru.wood / Ru.size;
        var fRR = F.rr / F.size;
        var rRR = (Ru.rr + Math.round(Ru.elig * 0.62)) / Ru.size;
        return Math.min(fW - rW, rRR - fRR);
      }
      forestIdx = bankVal(bankInfo[0], bankInfo[1]) >= bankVal(bankInfo[1], bankInfo[0]) ? 0 : 1;
      ruinsIdx = 1 - forestIdx;
      // If the base provinces make the contrast marginal, theme the plain cells
      // more aggressively on the deficient side so the banks still read clearly.
      var fB = bankInfo[forestIdx], rB = bankInfo[ruinsIdx];
      var estWoodDiff = (fB.wood + Math.round(fB.elig * 0.62)) / fB.size - rB.wood / rB.size;
      var estRRDiff = (rB.rr + Math.round(rB.elig * 0.62)) / rB.size - fB.rr / fB.size;
      var sharesF = plan.forest, sharesR = plan.ruins;
      if (estWoodDiff < 0.17) sharesF = { wood: 0.92, accent: 0.03 };
      if (estRRDiff < 0.17) sharesR = { rock: 0.52, ridge: 0.42, accent: 0.02 };
      for (var sr = 0; sr < 2; sr++) {
        if (sr === forestIdx) paintRegion(sr, sharesF, 'forest');
        else paintRegion(sr, sharesR, 'ruins');
      }
    } else if (cfg.geo === 'triple' || cfg.geo === 'marsh') {
      for (var tr = 0; tr < layout.n; tr++) paintRegion(tr, plan.common, '');
    } else if (cfg.geo === 'citadel') {
      var ci2 = layout.labels.get(base.centerKey);
      for (var cr = 0; cr < layout.n; cr++) {
        if (cr === ci2) {
          themeRegions.push({ id: layout.regionNames[cr], side: 'inner', eligible: 0, painted: { wood: 0, rock: 0, ridge: 0, accent: 0 }, plain: 0, accentType: accent, shares: { wood: 0, rock: 0, ridge: 0, accent: 0 } });
        } else paintRegion(cr, plan.outer, 'outer');
      }
      themeRegions.sort(function (a, b) {
        var ia = layout.regionNames.indexOf(a.id), ib = layout.regionNames.indexOf(b.id);
        return ia - ib;
      });
    } else {
      paintRegion(0, plan.common, '');
    }

    // Final tile statistics (theme counts are aggregate only; no cell lists).
    var tileCounts = {};
    for (var tc = 0; tc < base.cells.length; tc++) {
      var tt = outMap[base.cells[tc]];
      tileCounts[tt] = (tileCounts[tt] || 0) + 1;
    }

    return {
      map: outMap,
      theme: {
        accentType: accent,
        forestSide: forestIdx >= 0 ? layout.regionNames[forestIdx] : '',
        ruinsSide: ruinsIdx >= 0 ? layout.regionNames[ruinsIdx] : '',
        eligible: totalEligible,
        painted: totalPainted,
        changed: totalPainted.wood + totalPainted.rock + totalPainted.ridge + totalPainted.accent,
        shares: {
          wood: totalEligible ? round3(totalPainted.wood / totalEligible) : 0,
          rock: totalEligible ? round3(totalPainted.rock / totalEligible) : 0,
          ridge: totalEligible ? round3(totalPainted.ridge / totalEligible) : 0,
          accent: totalEligible ? round3(totalPainted.accent / totalEligible) : 0
        },
        regions: themeRegions,
        tileCounts: tileCounts
      },
      planted: planted,
      innerHighValue: innerHighValue,
      innerValue: innerValue
    };
  }

  // ---------------------------------------------------------------------------
  // analyzePlan — re-derive regions / arms / connectivity from the output alone
  // ---------------------------------------------------------------------------
  function analyzePlan(plan) {
    var map = (plan && plan.map) || {};
    var edges = (plan && plan.edges) || {};
    var spawns = plan && Array.isArray(plan.spawns) ? plan.spawns.slice() : [];
    var cells = Object.keys(map).filter(function (k) { return !!parseCell(k); }).sort();
    var set = new Set(cells);
    var adj = new Map();
    for (var i = 0; i < cells.length; i++) {
      var k = cells[i], nb = [];
      for (var d = 0; d < 6; d++) {
        var j = cellKey(parseCell(k)[0] + DIRS[d][0], parseCell(k)[1] + DIRS[d][1]);
        if (set.has(j)) nb.push(j);
      }
      adj.set(k, nb);
    }
    var centerKey = '';
    for (var c = 0; c < cells.length; c++) if (map[cells[c]] === 'center') { centerKey = cells[c]; break; }
    if (!centerKey) centerKey = set.has('0,0') ? '0,0' : (cells[0] || '0,0');
    var cp = parseCell(centerKey) || [0, 0];
    var ctx = { centerKey: centerKey, centerQ: cp[0], centerR: cp[1] };

    var edgeList = [];
    var invalidEdges = [];
    var edgeIds = Object.keys(edges);
    for (var e = 0; e < edgeIds.length; e++) {
      var id = edgeIds[e], ends = edgeEnds(id);
      if (!ends || !set.has(ends[0]) || !set.has(ends[1])) { invalidEdges.push(id); continue; }
      var rec = edges[id] || {};
      edgeList.push({ id: id, a: ends[0], b: ends[1], type: rec.type, flood: !!rec.flood });
    }
    edgeList.sort(function (x, y) { return x.id < y.id ? -1 : x.id > y.id ? 1 : 0; });
    var edgeById = new Map();
    for (var el = 0; el < edgeList.length; el++) edgeById.set(edgeList[el].id, edgeList[el]);
    for (var ev = 0; ev < edgeList.length; ev++) {
      var ee = edgeList[ev];
      var common = [];
      var na = adj.get(ee.a) || [], nbb = adj.get(ee.b) || [];
      for (var ca = 0; ca < na.length; ca++) if (na[ca] !== ee.b && nbb.indexOf(na[ca]) >= 0) common.push(na[ca]);
      var vks = [];
      for (var cv = 0; cv < common.length && cv < 2; cv++) vks.push([ee.a, ee.b, common[cv]].sort().join('~'));
      while (vks.length < 2) vks.push('rim~' + ee.id + '~' + vks.length);
      ee.vkeys = vks;
    }

    // Regions: flood fill with every boundary edge treated as closed.
    var regionOf = new Map();
    var regions = [];
    for (var rc = 0; rc < cells.length; rc++) {
      if (regionOf.has(cells[rc])) continue;
      var idx = regions.length;
      var q = [cells[rc]];
      regionOf.set(cells[rc], idx);
      var list = [];
      for (var h = 0; h < q.length; h++) {
        var u = q[h]; list.push(u);
        var un = adj.get(u) || [];
        for (var un2 = 0; un2 < un.length; un2++) {
          var v = un[un2];
          if (regionOf.has(v)) continue;
          var eid = u < v ? u + '|' + v : v + '|' + u;
          if (edgeById.has(eid)) continue;
          regionOf.set(v, idx); q.push(v);
        }
      }
      list.sort();
      regions.push(list);
    }
    // sort regions by first cell for determinism
    var regionOrder = regions.map(function (list, ii) { return { i: ii, first: list[0] }; })
      .sort(function (a, b) { return a.first < b.first ? -1 : a.first > b.first ? 1 : 0; });
    var remap = new Map();
    for (var ro = 0; ro < regionOrder.length; ro++) remap.set(regionOrder[ro].i, ro);
    regionOf.forEach(function (v, key) { regionOf.set(key, remap.get(v)); });
    var regions2 = new Array(regions.length);
    for (var rr2 = 0; rr2 < regionOrder.length; rr2++) regions2[rr2] = regions[regionOrder[rr2].i];

    var passable = new Set();
    for (var pc = 0; pc < cells.length; pc++) if (!BLOCKED_TILES[map[cells[pc]]]) passable.add(cells[pc]);

    // Vertex incidence / boundary comps / degree histogram
    var vertexEdges = new Map();
    for (var ve = 0; ve < edgeList.length; ve++) {
      var ed = edgeList[ve];
      for (var vx = 0; vx < ed.vkeys.length; vx++) {
        var vk = ed.vkeys[vx];
        if (!vertexEdges.has(vk)) vertexEdges.set(vk, []);
        vertexEdges.get(vk).push(ed.id);
      }
    }
    var parent = new Map();
    for (var pe = 0; pe < edgeList.length; pe++) parent.set(edgeList[pe].id, edgeList[pe].id);
    function pf(x) { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; }
    function pu(x, y) { x = pf(x); y = pf(y); if (x !== y) parent.set(x, y); }
    vertexEdges.forEach(function (list) { for (var q2 = 1; q2 < list.length; q2++) pu(list[0], list[q2]); });
    var bRoots = new Set();
    for (var be = 0; be < edgeList.length; be++) bRoots.add(pf(edgeList[be].id));
    var degHist = {};
    var leaves = 0, maxDegree = 0, closed = edgeList.length > 0;
    vertexEdges.forEach(function (list) {
      var d2 = list.length; degHist[d2] = (degHist[d2] || 0) + 1;
      if (d2 === 1) leaves++;
      if (d2 > maxDegree) maxDegree = d2;
      if (d2 !== 2) closed = false;
    });

    // Arms: boundary edges grouped by the pair of regions they separate
    var groupMap = new Map();
    for (var ge2 = 0; ge2 < edgeList.length; ge2++) {
      var ged = edgeList[ge2];
      var ra = regionOf.get(ged.a), rb = regionOf.get(ged.b);
      if (ra == null || rb == null || ra === rb) continue;
      var gk = ra < rb ? ra + '-' + rb : rb + '-' + ra;
      if (!groupMap.has(gk)) groupMap.set(gk, []);
      groupMap.get(gk).push(ged);
    }
    var arms = [];
    groupMap.forEach(function (es, key) {
      var gi = groupInfo(key, es, { centerKey: centerKey, centerQ: ctx.centerQ, centerR: ctx.centerR });
      arms.push({ key: key, pair: gi.pair, length: gi.length, components: gi.components, edges: es.map(function (x) { return x.id; }) });
    });
    arms.sort(function (x, y) { return x.key < y.key ? -1 : x.key > y.key ? 1 : 0; });

    // Connectivity modes
    var connectivity = {};
    var modes = ['normal', 'noBridgesNormal', 'worst', 'highWater'];
    for (var mi = 0; mi < modes.length; mi++) connectivity[modes[mi]] = connectivityFor(cells, adj, passable, edgeById, modes[mi]);
    var durable = connectivity.worst.reach;
    var radius = (plan && plan.meta && plan.meta.radius) || 5;
    var finale = finaleConnectivity(cells, adj, passable, edgeById, radius, centerKey);

    // Spawns
    var spawnStats = {
      count: spawns.length, unique: new Set(spawns).size,
      minPairDist: spawns.length > 1 ? Infinity : 0, pairDists: [],
      centerDistances: [], crossingDistances: [], neighborCounts: [],
      centerSpread: 0, crossingSpread: 0, neighborMin: 0,
      regionCounts: [], invalid: []
    };
    var crossEnds = [];
    for (var ce = 0; ce < edgeList.length; ce++) if (edgeList[ce].type !== 'river') { crossEnds.push(edgeList[ce].a); crossEnds.push(edgeList[ce].b); }
    for (var si = 0; si < spawns.length; si++) {
      var sk = spawns[si];
      if (!set.has(sk) || !passable.has(sk)) { spawnStats.invalid.push(sk); continue; }
      spawnStats.centerDistances.push(hexDist(sk, centerKey));
      var cmin = 99;
      for (var cx = 0; cx < crossEnds.length; cx++) { var cxD = hexDist(sk, crossEnds[cx]); if (cxD < cmin) cmin = cxD; }
      spawnStats.crossingDistances.push(cmin);
      var sr = regionOf.get(sk);
      var sameN = 0, snb = adj.get(sk);
      for (var sn = 0; sn < snb.length; sn++) if (passable.has(snb[sn]) && regionOf.get(snb[sn]) === sr) sameN++;
      spawnStats.neighborCounts.push(sameN);
      for (var sj2 = si + 1; sj2 < spawns.length; sj2++) {
        var pd2 = hexDist(sk, spawns[sj2]);
        spawnStats.pairDists.push(pd2);
        if (pd2 < spawnStats.minPairDist) spawnStats.minPairDist = pd2;
      }
    }
    if (spawnStats.minPairDist === Infinity) spawnStats.minPairDist = 0;
    if (spawnStats.centerDistances.length) {
      spawnStats.centerSpread = maxOf(spawnStats.centerDistances) - minOf(spawnStats.centerDistances);
      spawnStats.crossingSpread = maxOf(spawnStats.crossingDistances) - minOf(spawnStats.crossingDistances);
      spawnStats.neighborMin = minOf(spawnStats.neighborCounts);
    }
    spawnStats.regionCounts = new Array(regions2.length);
    for (var sc = 0; sc < regions2.length; sc++) spawnStats.regionCounts[sc] = 0;
    for (var ss = 0; ss < spawns.length; ss++) {
      var sr2 = regionOf.get(spawns[ss]);
      if (sr2 != null && spawnStats.regionCounts[sr2] != null) spawnStats.regionCounts[sr2]++;
    }

    // Theme / resources summary derived from the final map
    var tileCounts = {};
    for (var tcx = 0; tcx < cells.length; tcx++) {
      var tile = map[cells[tcx]];
      tileCounts[tile] = (tileCounts[tile] || 0) + 1;
    }
    var regionDetails = [];
    for (var rd = 0; rd < regions2.length; rd++) {
      var rcells = regions2[rd];
      var rdObj = {
        index: rd, size: rcells.length, passable: 0, spawns: spawnStats.regionCounts[rd] || 0,
        resources: 0, facilities: 0, highValue: 0, innerValue: 0, wood: 0, rock: 0, ridge: 0, plain: 0, accent: 0,
        bridgeCells: 0
      };
      for (var rci = 0; rci < rcells.length; rci++) {
        var rk = rcells[rci], rt = map[rk];
        if (passable.has(rk)) rdObj.passable++;
        if (RESOURCE_TILES[rt]) rdObj.facilities++;
        if (RICH_TILES[rt]) rdObj.resources++;
        if (HIGH_VALUE_TILES[rt]) rdObj.highValue++;
        if (INNER_VALUE_TILES[rt]) rdObj.innerValue++;
        if (rt === 'wood') rdObj.wood++;
        else if (rt === 'rock') rdObj.rock++;
        else if (rt === 'ridge') rdObj.ridge++;
        else if (rt === 'plain') rdObj.plain++;
        else if (!RESOURCE_TILES[rt] && rt !== 'center' && rt !== 'ridge' && rt !== 'wood' && rt !== 'rock' && rt !== 'plain') rdObj.accent++;
        if (spawns.indexOf(rk) >= 0) { /* counted above */ }
      }
      regionDetails.push(rdObj);
    }

    // inner analysis for citadel
    var innerIndex = -1;
    for (var ri2 = 0; ri2 < regions2.length; ri2++) if (regions2[ri2].indexOf(centerKey) >= 0) innerIndex = ri2;

    return {
      cells: cells, cellCount: cells.length, passableCount: passable.size,
      centerKey: centerKey, radius: radius, geo: plan && plan.geo,
      edgeCount: edgeList.length, edges: edgeList, edgeById: edgeById, invalidEdges: invalidEdges,
      regions: regions2, regionOf: regionOf, regionDetails: regionDetails, innerRegion: innerIndex,
      arms: arms, boundaryComponents: bRoots.size, leaves: leaves, maxDegree: maxDegree,
      closed: closed, degreeHist: degHist,
      connectivity: connectivity, durable: durable, finale: finale,
      spawnStats: spawnStats,
      tileCounts: tileCounts,
      initialConnected: connectivity.normal.ok,
      smallestRegion: minOf(regions2.map(function (x) { return x.length; })),
      largestRegion: maxOf(regions2.map(function (x) { return x.length; }))
    };
  }

  // ---------------------------------------------------------------------------
  // validatePlan — independent self-check used by the generator and tests
  // ---------------------------------------------------------------------------
  function validatePlan(plan, opts) {
    opts = opts || {};
    var errors = [];
    function bad(m) { if (errors.length < 100) errors.push(m); }
    var an = null;
    try {
      if (!plan || typeof plan !== 'object') { return { ok: false, errors: ['plan is not an object'], stats: null }; }
      if (!GEO_BY_ID[plan.geo]) bad('unknown geo: ' + plan.geo);
      if (!plan.geoName) bad('missing geoName');
      else if (GEO_BY_ID[plan.geo] && plan.geoName !== GEO_BY_ID[plan.geo].name) bad('geoName mismatch: ' + plan.geoName);
      if (!plan.map || typeof plan.map !== 'object' || Array.isArray(plan.map)) { bad('missing map'); return { ok: false, errors: errors, stats: null }; }
      if (!plan.edges || typeof plan.edges !== 'object' || Array.isArray(plan.edges)) bad('missing edges table');
      if (!Array.isArray(plan.spawns)) bad('missing spawns array');
      var meta = plan.meta || {};
      if (!meta.pattern) bad('meta.pattern missing');
      var cells = Object.keys(plan.map).filter(function (k) { return !!parseCell(k); });
      var set = new Set(cells);

      // --- edge legality -----------------------------------------------------
      var edges = plan.edges || {};
      var ids = Object.keys(edges);
      for (var i = 0; i < ids.length; i++) {
        var id = ids[i], rec = edges[id], ends = edgeEnds(id);
        if (!ends) { bad('illegal edge id ' + id); continue; }
        if (edgeKey(ends[0], ends[1]) !== id) bad('non-canonical edge key ' + id);
        if (!set.has(ends[0]) || !set.has(ends[1])) bad('edge endpoint missing for ' + id);
        if (!rec || typeof rec !== 'object') { bad('edge record missing ' + id); continue; }
        if (!EDGE_TYPES[rec.type]) bad('bad edge type ' + rec.type + ' at ' + id);
        if (rec.type === 'broken' || rec.broken) bad('dynamic broken state stored in static edges: ' + id);
        if (rec.flood !== undefined && rec.type !== 'shoal') bad('flood flag on non-shoal ' + id);
        if (rec.type === 'shoal' && rec.flood !== undefined && typeof rec.flood !== 'boolean') bad('non-boolean flood at ' + id);
      }
      // --- map tiles -----------------------------------------------------------
      for (var mc = 0; mc < cells.length; mc++) {
        var k = cells[mc], tile = plan.map[k];
        if (typeof tile !== 'string' || !tile) bad('bad terrain at ' + k);
        if (OCCUPIED_OUTPUT[tile] || tile === 'broken') bad('new map uses occupied legacy terrain ' + tile + ' at ' + k);
      }

      // --- preservation against the base map ----------------------------------
      var reservedSet = opts.reservedSet || (opts.reserved ? toSet(opts.reserved) : null);
      if (opts.map && typeof opts.map === 'object') {
        var inCells = Object.keys(opts.map).filter(function (x) { return !!parseCell(x); });
        var inSet = new Set(inCells);
        if (inCells.length !== cells.length) bad('map cell count changed ' + cells.length + ' vs ' + inCells.length);
        for (var ic = 0; ic < inCells.length; ic++) {
          var ik = inCells[ic];
          if (!set.has(ik)) { bad('map lost cell ' + ik); continue; }
          var rawT = opts.map[ik];
          var normT = normalizeTile(rawT);
          if (plan.map[ik] === normT) continue;
          var isPlainLike = rawT === 'plain' || !!LEGACY_OCCUPIED[rawT];
          var reservedHit = reservedSet ? reservedSet.has(ik) : false;
          if (reservedHit) { bad('reserved cell overwritten: ' + ik); continue; }
          if (!isPlainLike) {
            if (!(opts.allowRepairs && opts.allowRepairs.indexOf && opts.allowRepairs.indexOf(ik) >= 0)) bad('non-plain terrain overwritten at ' + ik + ' (' + rawT + ' -> ' + plan.map[ik] + ')');
          }
        }
        for (var ex = 0; ex < cells.length; ex++) if (!inSet.has(cells[ex])) bad('map gained cell ' + cells[ex]);
      }

      an = analyzePlan(plan);

      // --- basic connectivity --------------------------------------------------
      if (an.passableCount < 14) bad('passable cells ' + an.passableCount + ' < 14');
      ['normal', 'noBridgesNormal', 'worst', 'highWater'].forEach(function (m) {
        var r = an.connectivity[m];
        if (!r || !r.ok) bad('connectivity ' + m + ': ' + (r ? r.reach + '/' + r.total : 'n/a'));
      });
      if (an.durable < 14) bad('durable cells ' + an.durable + ' < 14');

      // --- template structure ---------------------------------------------------
      var geo = plan.geo;
      var actual = { wood: 0, stone: 0, open: 0, flood: 0 };
      for (var g = 0; g < an.edges.length; g++) {
        var ed = an.edges[g];
        if (ed.type === 'wood') actual.wood++;
        else if (ed.type === 'stone') actual.stone++;
        else if (ed.type === 'shoal') { if (ed.flood) actual.flood++; else actual.open++; }
      }
      actual.bridges = actual.wood + actual.stone;
      actual.shoals = actual.open + actual.flood;
      actual.crossings = actual.bridges + actual.shoals;
      var armOf = function (armKey) {
        var out = { wood: 0, stone: 0, open: 0, flood: 0 };
        for (var a = 0; a < an.arms.length; a++) {
          if (an.arms[a].key !== armKey) continue;
          var idSet = new Set(an.arms[a].edges);
          for (var e2 = 0; e2 < an.edges.length; e2++) {
            var rec2 = an.edges[e2];
            if (!idSet.has(rec2.id)) continue;
            if (rec2.type === 'wood') out.wood++;
            else if (rec2.type === 'stone') out.stone++;
            else if (rec2.type === 'shoal') { if (rec2.flood) out.flood++; else out.open++; }
          }
        }
        return out;
      };
      var regions = an.regions;
      var regionOf = an.regionOf;
      var spawns = Array.isArray(plan.spawns) ? plan.spawns : [];
      var players = opts.players != null ? opts.players : (meta.players != null ? meta.players : spawns.length);

      if (geo === 'plain') {
        if (an.edgeCount !== 0) bad('plain must not have boundary edges (' + an.edgeCount + ')');
        if (regions.length !== 1) bad('plain should have one geometric region, got ' + regions.length);
      } else if (geo === 'split') {
        if (regions.length !== 2) bad('split regions ' + regions.length);
        if (an.arms.length !== 1) bad('split arms ' + an.arms.length);
        if (an.arms[0] && an.arms[0].components !== 1) bad('split river is not one chain');
        if (an.leaves !== 2) bad('split leaves ' + an.leaves);
        if (an.maxDegree > 2) bad('split branches at degree ' + an.maxDegree);
        if (an.edgeCount < 10) bad('split river too short (' + an.edgeCount + ')');
        if (an.boundaryComponents !== 1) bad('split boundary disconnected');
        if (actual.wood !== 2) bad('split needs 2 wood bridges, got ' + actual.wood);
        if (actual.stone !== 0) bad('split uses stone bridges');
        if (actual.open < 1) bad('split lacks always-open shoal');
        if (actual.flood < 1) bad('split lacks flooded shoal');
        if (regions.length === 2 && spawns.length >= 2) {
          var s0 = an.spawnStats.regionCounts[0] || 0, s1 = an.spawnStats.regionCounts[1] || 0;
          if (Math.abs(s0 - s1) > 1) bad('split spawns uneven across banks ' + s0 + '/' + s1);
        }
      } else if (geo === 'triple') {
        if (regions.length !== 3) bad('triple regions ' + regions.length);
        if (an.arms.length !== 3) bad('triple arms ' + an.arms.length);
        if (an.boundaryComponents !== 1) bad('triple boundary disconnected');
        if (an.degreeHist[3] !== 1) bad('triple junction count ' + (an.degreeHist[3] || 0));
        if (an.leaves !== 3) bad('triple leaves ' + an.leaves);
        if (an.maxDegree > 3) bad('triple vertex degree ' + an.maxDegree);
        for (var t3 = 0; t3 < an.arms.length; t3++) {
          var a3 = an.arms[t3];
          if (a3.components !== 1) bad('triple arm disconnected ' + a3.key);
          if (a3.length < 4) bad('triple arm too short ' + a3.key);
          var c3 = armOf(a3.key);
          if (c3.wood + c3.stone < 1) bad('triple arm ' + a3.key + ' lacks bridge');
          if (c3.open < 1) bad('triple arm ' + a3.key + ' lacks always-open shoal');
        }
        if (actual.stone >= actual.wood) bad('triple stone must be fewer than wood (' + actual.stone + '/' + actual.wood + ')');
        if (actual.bridges < 3) bad('triple bridges ' + actual.bridges + ' < 3');
        if (actual.open < 3) bad('triple open shoals ' + actual.open + ' < 3');
        for (var rr3 = 0; rr3 < 3; rr3++) {
          var inc3 = 0;
          for (var ia = 0; ia < an.arms.length; ia++) if (an.arms[ia].pair[0] === rr3 || an.arms[ia].pair[1] === rr3) inc3++;
          if (inc3 !== 2) bad('triple region ' + rr3 + ' touches ' + inc3 + ' arms');
          if ((an.spawnStats.regionCounts[rr3] || 0) < 1 && players >= 3) bad('triple region ' + rr3 + ' has no spawn');
          if (an.regionDetails[rr3] && an.regionDetails[rr3].resources < 1) bad('triple region ' + rr3 + ' lacks a resource');
        }
        if (players >= 3) {
          var mn3 = minOf(an.spawnStats.regionCounts), mx3 = maxOf(an.spawnStats.regionCounts);
          if (mx3 - mn3 > 1) bad('triple spawns unbalanced ' + an.spawnStats.regionCounts.join('/'));
        }
      } else if (geo === 'marsh') {
        if (regions.length !== 4) bad('marsh regions ' + regions.length);
        if (an.boundaryComponents !== 1) bad('marsh boundary disconnected');
        if (an.degreeHist[3] !== 2) bad('marsh junction count ' + (an.degreeHist[3] || 0));
        if (an.leaves !== 4) bad('marsh leaves ' + an.leaves);
        if (an.maxDegree > 3) bad('marsh vertex degree ' + an.maxDegree);
        var mainArms = an.arms.filter(function (a) { return a.length >= 3; });
        var miniArms = an.arms.filter(function (a) { return a.length < 3; });
        if (mainArms.length !== 4) bad('marsh main arms ' + mainArms.length);
        for (var m4 = 0; m4 < miniArms.length; m4++) if (miniArms[m4].components !== 1) bad('marsh junction arm broken');
        for (var mm = 0; mm < mainArms.length; mm++) {
          var ma = mainArms[mm];
          if (ma.components !== 1) bad('marsh arm disconnected ' + ma.key);
          if (ma.length < 5) bad('marsh arm too short ' + ma.key);
          var cm = armOf(ma.key);
          if (cm.wood + cm.stone < 1) bad('marsh arm ' + ma.key + ' lacks bridge');
          if (cm.open < 1) bad('marsh arm ' + ma.key + ' lacks always-open shoal');
        }
        if (actual.stone >= actual.wood) bad('marsh stone must be fewer than wood (' + actual.stone + '/' + actual.wood + ')');
        if (actual.bridges < 6) bad('marsh bridges ' + actual.bridges + ' < 6');
        if (actual.shoals < 6) bad('marsh shoals ' + actual.shoals + ' < 6');
        if (actual.open < 4) bad('marsh open shoals ' + actual.open + ' < 4');
        for (var rr4 = 0; rr4 < 4; rr4++) {
          var inc4 = 0;
          for (var ia2 = 0; ia2 < mainArms.length; ia2++) if (mainArms[ia2].pair[0] === rr4 || mainArms[ia2].pair[1] === rr4) inc4++;
          if (inc4 !== 2) bad('marsh region ' + rr4 + ' touches ' + inc4 + ' main arms');
          if (an.regionDetails[rr4] && an.regionDetails[rr4].resources < 1) bad('marsh region ' + rr4 + ' lacks a resource');
        }
      } else if (geo === 'citadel') {
        if (regions.length !== 2) bad('citadel regions ' + regions.length);
        var ci = an.innerRegion;
        var centerKey = an.centerKey;
        var inner = ci >= 0 ? regions[ci] : [];
        var wantInner = 0;
        for (var wc = 0; wc < cells.length; wc++) if (hexDist(cells[wc], centerKey) <= 1) wantInner++;
        if (inner.length !== 7 || wantInner !== 7) bad('citadel inner size ' + inner.length + '/' + wantInner);
        for (var ii2 = 0; ii2 < inner.length; ii2++) if (hexDist(inner[ii2], centerKey) > 1) bad('citadel inner cell outside ring ' + inner[ii2]);
        if (an.arms.length !== 1) bad('citadel ring arms ' + an.arms.length);
        if (an.arms[0] && an.arms[0].components !== 1) bad('citadel ring broken');
        if (an.edgeCount !== 18) bad('citadel ring edges ' + an.edgeCount);
        if (an.maxDegree !== 2 || an.leaves !== 0) bad('citadel ring not closed (maxdeg ' + an.maxDegree + ', leaves ' + an.leaves + ')');
        if (actual.bridges < 3 || actual.bridges > 4) bad('citadel bridges ' + actual.bridges + ' not 3..4');
        if (actual.open < 1) bad('citadel lacks always-open shoal');
        if (actual.stone >= actual.wood) bad('citadel stone must be fewer than wood (' + actual.stone + '/' + actual.wood + ')');
        if (ci >= 0) {
          var hiCount = 0;
          for (var hc = 0; hc < inner.length; hc++) if (INNER_VALUE_TILES[plan.map[inner[hc]]]) hiCount++;
          if (hiCount < 2) bad('citadel inner high-value tiles ' + hiCount + ' < 2');
          if (plan.map[an.centerKey] !== 'center') bad('citadel center tile changed');
          if ((an.spawnStats.regionCounts[ci] || 0) > 0) bad('citadel spawns must stay outside the inner city');
        }
      }

      // --- finale discs (radius 3 around 0,0 and the six offset centers) ------
      var baseAllPassable = an.passableCount === an.cellCount;
      var requireFinale = opts.requireFinale === true || (opts.requireFinale !== false && baseAllPassable);
      if (requireFinale && !an.finale.allOk) {
        var badDiscs = an.finale.centers.filter(function (d) { return !d.ok; }).map(function (d) { return d.center + ' ' + d.reach + '/' + d.passable; });
        bad('finale discs not worst-connected: ' + badDiscs.join(', '));
      }

      // --- spawns ---------------------------------------------------------------
      if (spawns.length !== players) bad('spawn count ' + spawns.length + ' != players ' + players);
      if (new Set(spawns).size !== spawns.length) bad('duplicate spawns');
      var passableSet = new Set();
      for (var px2 = 0; px2 < cells.length; px2++) if (!BLOCKED_TILES[plan.map[cells[px2]]]) passableSet.add(cells[px2]);
      for (var sp2 = 0; sp2 < spawns.length; sp2++) {
        var sk2 = spawns[sp2];
        if (!set.has(sk2)) bad('spawn not in map: ' + sk2);
        else if (!passableSet.has(sk2)) bad('spawn blocked: ' + sk2 + ' (' + plan.map[sk2] + ')');
        else if (sk2 === an.centerKey) bad('spawn on center: ' + sk2);
      }
      var minGap = opts.minSpawnGap == null ? 3 : opts.minSpawnGap;
      if (an.spawnStats.minPairDist < minGap) bad('spawn min pairwise distance ' + an.spawnStats.minPairDist + ' < ' + minGap);
      if (an.spawnStats.neighborMin < 1) bad('a spawn has no same-region passable neighbour');
      if (spawns.length === players && an.spawnStats.regionCounts.length) {
        if (geo === 'plain') {
          if (an.spawnStats.regionCounts[0] !== players) bad('plain spawns not in single region');
        } else if (geo !== 'citadel') {
          var mn = minOf(an.spawnStats.regionCounts), mx = maxOf(an.spawnStats.regionCounts);
          if (mx - mn > 1) bad('spawns unbalanced across regions ' + an.spawnStats.regionCounts.join('/'));
        }
      }

      // --- meta cross-check ------------------------------------------------------
      if (meta.bridgeWood != null && meta.bridgeWood !== actual.wood) bad('meta.bridgeWood ' + meta.bridgeWood + ' != ' + actual.wood);
      if (meta.bridgeStone != null && meta.bridgeStone !== actual.stone) bad('meta.bridgeStone ' + meta.bridgeStone + ' != ' + actual.stone);
      if (meta.shoals != null && meta.shoals !== actual.shoals) bad('meta.shoals ' + meta.shoals + ' != ' + actual.shoals);
      if (meta.floodedShoals != null && meta.floodedShoals !== actual.flood) bad('meta.floodedShoals ' + meta.floodedShoals + ' != ' + actual.flood);
      if (meta.regionCount != null && meta.regionCount !== regions.length) bad('meta.regionCount mismatch');
      if (Array.isArray(meta.regions) && meta.regions.length !== regions.length) bad('meta.regions length mismatch');
      if (meta.players != null && opts.players != null && meta.players !== opts.players) bad('meta.players mismatch');
    } catch (e) {
      bad('validate threw: ' + (e && e.message || e));
    }
    return { ok: errors.length === 0, errors: errors, stats: an };
  }

  // ---------------------------------------------------------------------------
  // Public helpers: movement-cost maps & standalone connectivity
  // ---------------------------------------------------------------------------
  var BASE_ENTRY_COST = {
    plain: 1, wood: 2, rock: 2, ridge: 1, center: 1, sun: 1, fire: 1, mirror: 1, void: 1,
    well: 1, inn: 1, star: 1, echo: 1, altar: 1, ruins: 1, fort: 1, tower: 1, abyss: 1, cinder: 1
  };
  // Dijkstra over a map + edge table, with terrain entry costs + boundary extras.
  // opts: {water:'normal'|'high', storm:false, bridges:'open'|'broken', maxCost}
  // This intentionally mirrors the documented V8.2 base costs without skill/gift
  // discounts; it is a diagnostics helper, not the in-game movement authority.
  function multiSourceCost(map, edges, sources, opts) {
    opts = opts || {};
    var cells = Object.keys(map).filter(function (k) { return !!parseCell(k); });
    var set = new Set(cells);
    var edgeMap = edges || {};
    var water = opts.water === 'high' ? 'high' : 'normal';
    var bridgesBroken = opts.bridges === 'broken';
    var shoalExtra = water === 'high' ? (opts.storm ? 4 : 3) : 2;
    var dist = new Map();
    var srcList = Array.isArray(sources) ? sources : [sources];
    for (var si0 = 0; si0 < srcList.length; si0++) if (set.has(srcList[si0])) dist.set(srcList[si0], 0);
    if (!dist.size) return dist;
    var done = new Set();
    var guard = 0;
    while (guard++ < cells.length * 2 + 5) {
      var cur = '', best = Infinity;
      dist.forEach(function (v, k) { if (!done.has(k) && v < best) { best = v; cur = k; } });
      if (!cur) break;
      done.add(cur);
      if (opts.maxCost != null && best > opts.maxCost) continue;
      var nb = neighbors(cur);
      for (var i = 0; i < nb.length; i++) {
        var j = nb[i];
        if (!set.has(j) || done.has(j)) continue;
        var jt = map[j];
        if (BLOCKED_TILES[jt]) continue;
        var base = BASE_ENTRY_COST[jt] != null ? BASE_ENTRY_COST[jt] : 1;
        var extra = 0;
        var eid = cur < j ? cur + '|' + j : j + '|' + cur;
        var rec = edgeMap[eid];
        if (rec) {
          if (rec.type === 'river') continue;
          if (rec.type === 'wood' || rec.type === 'stone') { if (bridgesBroken) continue; }
          else if (rec.type === 'shoal') {
            if (water === 'high' && rec.flood) continue;
            extra = shoalExtra;
          } else continue;
        }
        var nc = best + base + extra;
        if (dist.get(j) == null || nc < dist.get(j)) dist.set(j, nc);
      }
    }
    return dist;
  }
  function entryCostMap(map, edges, from, opts) {
    return multiSourceCost(map, edges, [from], opts);
  }

  function connectivityOf(map, edges, mode) {
    mode = mode || 'normal';
    var cells = Object.keys(map).filter(function (k) { return !!parseCell(k); });
    var set = new Set(cells);
    var adj = new Map();
    for (var i = 0; i < cells.length; i++) {
      var k = cells[i], nb = [];
      for (var d = 0; d < 6; d++) {
        var j = cellKey(parseCell(k)[0] + DIRS[d][0], parseCell(k)[1] + DIRS[d][1]);
        if (set.has(j)) nb.push(j);
      }
      adj.set(k, nb);
    }
    var passable = new Set();
    for (var c = 0; c < cells.length; c++) if (!BLOCKED_TILES[map[cells[c]]]) passable.add(cells[c]);
    var edgeById = new Map();
    var keys = Object.keys(edges || {});
    for (var e = 0; e < keys.length; e++) {
      var ends = edgeEnds(keys[e]); if (!ends) continue;
      edgeById.set(keys[e], { id: keys[e], a: ends[0], b: ends[1], type: edges[keys[e]].type, flood: !!edges[keys[e]].flood });
    }
    return connectivityFor(cells, adj, passable, edgeById, mode);
  }

  // ---------------------------------------------------------------------------
  // plan() — main entry point
  // ---------------------------------------------------------------------------
  var PLAN_ATTEMPTS = 10;
  var TEMPLATE_PATTERN = { plain: 'open', split: 'two-banks', triple: 'three-way', citadel: 'ring-citadel', marsh: 'four-way' };

  function normalizePlanConfig(input) {
    if (!input || typeof input !== 'object') throw new Error('geology.plan: input object required');
    var rawMap = input.map;
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) throw new Error('geology.plan: input.map object required');
    var radius = Number(input.radius);
    if (!isFinite(radius) || radius <= 0) {
      radius = 0;
      var ks = Object.keys(rawMap);
      for (var i = 0; i < ks.length; i++) { var pp = parseCell(ks[i]); if (pp) radius = Math.max(radius, Math.max(Math.abs(pp[0]), Math.abs(pp[1]), Math.abs(pp[0] + pp[1]))); }
    }
    radius = Math.max(2, Math.round(radius));
    var players = Number(input.players);
    players = clamp(Math.round(isFinite(players) ? players : 4), 2, 6);
    var field = Number(input.field);
    field = isFinite(field) ? Math.round(field) : 0;
    var seed = input.seed == null ? hashSeed(['ps-geology', radius, players, field, JSON.stringify(Object.keys(rawMap).sort())]) : normalizeSeed(input.seed);
    var geo = input.geo == null ? '' : String(input.geo).trim().toLowerCase();
    var requestedGeo = geo;
    if (!GEO_BY_ID[geo]) {
      if (geo === 'none') { geo = 'plain'; requestedGeo = 'plain'; }
      else if (geo === 'random' || geo === 'auto' || !geo) {
        requestedGeo = 'random';
        geo = chooseGeo({ players: players, radius: radius, seed: seed, requested: 'random' });
      } else { requestedGeo = 'random'; geo = 'random'; } // unknown -> treat as random below
    }
    if (geo === 'random') geo = chooseGeo({ players: players, radius: radius, seed: seed, requested: 'random' });
    return {
      radius: radius, players: players, field: field, seed: seed,
      geo: geo, requestedGeo: requestedGeo,
      rawMap: rawMap, reservedRaw: input.reserved, attemptIndex: 0
    };
  }

  function makeMeta(cfg, base, layout, crossRes, spawnPick, built, via, extra) {
    var tally = crossRes.tally;
    var regionNames = layout.regionNames;
    var spawnsByRegion = spawnPick.regionCounts || [];
    var themeRegions = built.theme.regions || [];
    var regions = [];
    for (var i = 0; i < layout.n; i++) {
      var rid = regionNames[i];
      var themeR = null;
      for (var tr = 0; tr < themeRegions.length; tr++) if (themeRegions[tr].id === rid) { themeR = themeRegions[tr]; break; }
      regions.push({
        id: rid, label: rid,
        side: themeR && themeR.side ? themeR.side : '',
        size: layout.regionCells[i].length,
        passable: layout.regionPass[i].length,
        spawns: spawnsByRegion[i] || 0,
        resources: 0,
        theme: themeR ? { eligible: themeR.eligible, wood: themeR.shares.wood, rock: themeR.shares.rock, ridge: themeR.shares.ridge, accent: themeR.shares.accent, plain: themeR.plain } : null
      });
    }
    // resources per region (aggregate only)
    for (var r = 0; r < layout.n; r++) {
      var resCount = 0;
      for (var c = 0; c < layout.regionCells[r].length; c++) if (RICH_TILES[built.map[layout.regionCells[r][c]]]) resCount++;
      regions[r].resources = resCount;
    }
    // arms summary
    var armMeta = [];
    for (var a = 0; a < layout.arms.length; a++) {
      var arm = layout.arms[a];
      var ac = recordsForArm(crossRes.records, arm);
      armMeta.push({
        id: (layout.kind === 'citadel' ? 'ring' : regionNames[arm.pair[0]] + '-' + regionNames[arm.pair[1]]),
        regions: [regionNames[arm.pair[0]], regionNames[arm.pair[1]]],
        edges: arm.length,
        bridges: { wood: ac.wood, stone: ac.stone },
        shoals: { open: ac.open, flood: ac.flood },
        closed: layout.kind === 'citadel' ? true : false
      });
    }
    var vis = extra && extra.visibility ? extra.visibility : null;
    var meta = {
      geo: cfg.geo, geoName: GEO_BY_ID[cfg.geo].name,
      pattern: TEMPLATE_PATTERN[cfg.geo] || 'custom',
      radius: cfg.radius, players: cfg.players, field: cfg.field, seed: cfg.seed,
      requested: cfg.requestedGeo === 'random' ? (extra && extra.chosenByRandom ? 'random' : cfg.requestedGeo) : cfg.requestedGeo,
      bridgeWood: tally.wood, bridgeStone: tally.stone, bridges: tally.bridges,
      shoals: tally.shoals, floodedShoals: tally.flood, openShoals: tally.open,
      riverEdges: layout.edges.length - tally.crossings,
      boundaryEdges: layout.edges.length, crossingCount: tally.crossings,
      regionCount: layout.n, regions: regions,
      arms: armMeta,
      spawnStats: {
        minPairDist: spawnPick.minPairDist,
        centerDistances: spawnPick.centerDistances,
        crossingDistances: spawnPick.crossingDistances,
        neighborCounts: spawnPick.neighborCounts,
        centerSpread: spawnPick.centerSpread,
        crossingSpread: spawnPick.crossingSpread,
        neighborMin: spawnPick.neighborMin,
        requiredGap: spawnPick.requiredGap
      },
      theme: built.theme,
      resources: {
        total: regions.reduce(function (n, rg) { return n + rg.resources; }, 0),
        planted: built.planted.length,
        plantedTypes: built.planted.map(function (p) { return p.type; }),
        byRegion: regions.reduce(function (o, rg) { o[rg.id] = rg.resources; return o; }, {})
      },
      connectivity: {
        initial: vis ? vis.modes.normal.ok : true,
        noBridgesNormal: vis ? vis.modes.noBridgesNormal.ok : true,
        noBridgesHigh: vis ? vis.modes.worst.ok : true,
        highWater: vis ? vis.modes.highWater.ok : true,
        passable: vis ? vis.passable : 0,
        durable: vis ? vis.durable : 0
      },
      finale: vis ? {
        centers: vis.finale.centers.length,
        allWorstConnected: vis.finale.allOk,
        minWorstReach: vis.finale.minReach,
        discRadius: 3,
        discCells: vis.finale.centers.length ? vis.finale.centers[0].cells : 0
      } : null,
      fallback: !!extra && !!extra.fallback,
      fallbackReason: extra && extra.fallbackReason ? String(extra.fallbackReason) : '',
      repairs: base.repairs.slice(),
      attempts: 1
    };
    if (cfg.geo === 'citadel') {
      meta.citadel = {
        innerCells: 7,
        innerHighValue: built.innerHighValue,
        innerValue: built.innerValue,
        ringEdges: layout.edges.length,
        alwaysOpenShoals: tally.open
      };
    }
    return meta;
  }

  function attemptTemplate(cfg, base, geo) {
    var attemptIndex = cfg.attemptIndex || 0;
    var rng = mulberry32(hashSeed(['geology-plan', cfg.seed, cfg.geo, attemptIndex, 0x82a0]) >>> 0);
    var layout = buildLayoutFor(cfg, base, rng);
    if (!layout) return null;
    var crossRes = planCrossings(layout, cfg, rng);
    if (!crossRes) return null;
    var vis = viabilityOf(layout, cfg);
    if (!vis.ok) return null;
    var spawnPick = pickSpawns(layout, cfg, crossRes, rng);
    if (!spawnPick) return null;
    var built = buildMapAndTheme(cfg, base, layout, crossRes, spawnPick, rng);
    if (!built) return null;
    var edges = {};
    for (var i = 0; i < layout.edges.length; i++) {
      var e = layout.edges[i];
      var rec = { type: e.type };
      if (e.type === 'shoal' && e.flood) rec.flood = true;
      edges[e.id] = rec;
    }
    var plan = {
      geo: cfg.geo, geoName: GEO_BY_ID[cfg.geo].name,
      edges: edges, spawns: spawnPick.spawns.slice(), map: built.map, meta: null
    };
    plan.meta = makeMeta(cfg, base, layout, crossRes, spawnPick, built, geo, { visibility: vis });
    return plan;
  }

  function attemptPlainFallback(cfg, base, reason) {
    var pcfg = { radius: cfg.radius, players: cfg.players, field: cfg.field, seed: cfg.seed, geo: 'plain', requestedGeo: cfg.requestedGeo, attemptIndex: 0 };
    var plainRng = mulberry32(hashSeed(['geology-fallback', cfg.seed, 0x9a1]) >>> 0);
    // retry a few seeded variants of spawn/theme; plain has no crossings
    for (var a = 0; a < 4; a++) {
      var rng = mulberry32(hashSeed(['geology-fallback', cfg.seed, a]) >>> 0);
      var labels = new Array(base.cells.length);
      for (var i = 0; i < labels.length; i++) labels[i] = 0;
      var layout = finalizeLayout(base, labels, ['all'], 'plain');
      layout.arms = [];
      if (checkLayout(layout).length) continue;
      var crossRes = { records: [], tally: tallyCrossings([]) };
      var vis = viabilityOf(layout, pcfg);
      if (!vis.ok) continue;
      var spawnPick = pickSpawns(layout, pcfg, crossRes, rng);
      if (!spawnPick) continue;
      var built = buildMapAndTheme(pcfg, base, layout, crossRes, spawnPick, rng);
      if (!built) continue;
      var plan = {
        geo: 'plain', geoName: GEO_BY_ID.plain.name, edges: {},
        spawns: spawnPick.spawns.slice(), map: built.map, meta: null
      };
      plan.meta = makeMeta(pcfg, base, layout, crossRes, spawnPick, built, { chosen: 'plain' }, { visibility: vis, fallback: true, fallbackReason: reason });
      var rep = validatePlan(plan, {
        map: cfg.rawMap, reservedSet: base.reserved, players: cfg.players, radius: cfg.radius,
        minSpawnGap: spawnPick.requiredGap, allowRepairs: base.repairs,
        requireFinale: cfg.requireFinale === true
      });
      if (rep.ok) return plan;
    }
    return null;
  }

  function plan(input) {
    var cfg = normalizePlanConfig(input);
    var base = prepareBase(cfg.rawMap, cfg.reservedRaw);
    cfg.reservedSet = base.reserved;
    cfg.requireFinale = base.passable.size === base.cells.length;
    var errors = [];
    var chosenByRandom = cfg.requestedGeo === 'random';

    if (cfg.geo !== 'plain') {
      var lastRelaxed = null;
      for (var a = 0; a < PLAN_ATTEMPTS; a++) {
        cfg.attemptIndex = a;
        var candidate = null;
        try { candidate = attemptTemplate(cfg, base, cfg.geo); } catch (e) { errors.push(String(e && e.message || e)); continue; }
        if (!candidate) continue;
        // Prefer a layout that still satisfies the full >=3 spawn gap. If this
        // attempt could only place spawns with a smaller gap, keep it as a last
        // resort and let the next layout / seed rotation try again first.
        if (candidate.meta.spawnStats.requiredGap < 3) { lastRelaxed = candidate; continue; }
        var rep = validatePlan(candidate, {
          map: cfg.rawMap, reservedSet: base.reserved, players: cfg.players, radius: cfg.radius,
          minSpawnGap: 3, allowRepairs: base.repairs,
          requireFinale: cfg.requireFinale
        });
        if (rep.ok) {
          candidate.meta.attempts = a + 1;
          candidate.meta.requested = chosenByRandom ? 'random' : cfg.requestedGeo;
          candidate.meta.chosenByRandom = chosenByRandom;
          return candidate;
        }
        if (errors.length < 12) errors.push(rep.errors.slice(0, 3).join('; '));
      }
      if (lastRelaxed) {
        var rrep = validatePlan(lastRelaxed, {
          map: cfg.rawMap, reservedSet: base.reserved, players: cfg.players, radius: cfg.radius,
          minSpawnGap: lastRelaxed.meta.spawnStats.requiredGap, allowRepairs: base.repairs,
          requireFinale: cfg.requireFinale
        });
        if (rrep.ok) {
          lastRelaxed.meta.attempts = PLAN_ATTEMPTS;
          lastRelaxed.meta.requested = chosenByRandom ? 'random' : cfg.requestedGeo;
          lastRelaxed.meta.chosenByRandom = chosenByRandom;
          lastRelaxed.meta.gapRelaxed = true;
          return lastRelaxed;
        }
      }
    }

    // plain path (explicit or fallback)
    var plainOk = null;
    if (cfg.geo === 'plain' || cfg.geo === 'none') {
      cfg.geo = 'plain';
      var tries = 6;
      for (var t = 0; t < tries; t++) {
        cfg.attemptIndex = t;
        var pc = null;
        try { pc = attemptTemplate(cfg, base, 'plain'); } catch (e) { errors.push(String(e && e.message || e)); continue; }
        if (!pc) continue;
        var prep = validatePlan(pc, {
          map: cfg.rawMap, reservedSet: base.reserved, players: cfg.players, radius: cfg.radius,
          minSpawnGap: pc.meta.spawnStats.requiredGap, allowRepairs: base.repairs,
          requireFinale: cfg.requireFinale
        });
        if (prep.ok) {
          pc.meta.attempts = t + 1;
          pc.meta.requested = chosenByRandom ? 'random' : cfg.requestedGeo;
          pc.meta.chosenByRandom = chosenByRandom;
          return pc;
        }
        if (errors.length < 12) errors.push(prep.errors.slice(0, 3).join('; '));
      }
      plainOk = attemptPlainFallback(cfg, base, 'plain template failed');
      if (plainOk) {
        plainOk.meta.attempts = 1;
        plainOk.meta.requested = chosenByRandom ? 'random' : cfg.requestedGeo;
        plainOk.meta.chosenByRandom = chosenByRandom;
        return plainOk;
      }
    } else {
      plainOk = attemptPlainFallback(cfg, base, 'template ' + cfg.geo + ' failed: ' + errors.slice(0, 3).join(' | '));
      if (plainOk) {
        plainOk.meta.attempts = PLAN_ATTEMPTS;
        plainOk.meta.requested = chosenByRandom ? 'random' : cfg.requestedGeo;
        plainOk.meta.chosenByRandom = chosenByRandom;
        plainOk.meta.requestedTemplate = cfg.geo;
        return plainOk;
      }
    }
    throw new Error('geology.plan: could not build a valid map (' + errors.slice(0, 4).join(' | ') + ')');
  }

  // ---------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------
  return {
    VERSION: VERSION,
    GEO_TEMPLATES: GEO_TEMPLATES,
    GEO_BY_ID: GEO_BY_ID,
    GEO_IDS: GEO_IDS,
    chooseGeo: chooseGeo,
    geoWeights: geoWeights,
    geoName: function (id) { return GEO_BY_ID[id] ? GEO_BY_ID[id].name : ''; },
    geoInfo: function (id) { return GEO_BY_ID[id] || null; },
    plan: plan,
    // geometry helpers
    HEX_DIRS: HEX_DIRS, DIRS: DIRS,
    cellKey: cellKey, parseCell: parseCell, hexDist: hexDist, neighbors: neighbors,
    edgeKey: edgeKey, edgeId: edgeId, edgeEnds: edgeEnds, edgeBetween: edgeBetween,
    // diagnostics / test helpers
    analyzePlan: analyzePlan, validatePlan: validatePlan,
    connectivityOf: connectivityOf, entryCostMap: entryCostMap, multiSourceCost: multiSourceCost,
    finaleCenters: finaleCenters,
    BLOCKED_TILES: BLOCKED_TILES, RESOURCE_TILES: RESOURCE_TILES, HIGH_VALUE_TILES: HIGH_VALUE_TILES,
    RICH_TILES: RICH_TILES, INNER_VALUE_TILES: INNER_VALUE_TILES,
    normalizeTile: normalizeTile,
    // Test/debug only: not part of the game integration contract.
    _internals: {
      buildLayoutFor: buildLayoutFor, checkLayout: checkLayout, planCrossings: planCrossings,
      pickSpawns: pickSpawns, buildMapAndTheme: buildMapAndTheme, viabilityOf: viabilityOf,
      prepareBase: prepareBase, normalizePlanConfig: normalizePlanConfig, attemptTemplate: attemptTemplate
    }
  };
});
