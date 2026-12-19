'use strict';
// Pulse Strike V8.2.0 「山河为界」 — geology.js stress & invariant test.
// Run: node tests/geology82.cjs
//
// Covers >=1000 generated maps:
//   - 2/3/4/6 players, quick & hunt radius policy, radius 4..7, fields 1..3
//   - all five templates (plain/split/triple/citadel/marsh) + seeded 'random'
//   - all-plain base maps and game-like base maps with field provinces/specials
//   - legacy occupied river/bridge cells, reserved cells, explicit requests for
//     "unsuitable" player counts, determinism
// Every map is audited by an INDEPENDENT checker (own graph/BFS/vertex code; it
// does not rely on geology.js validatePlan for the hard invariants) and by
// geology.js validatePlan as a second opinion.
//
// Invariants checked per map:
//   * only plain base cells may change; reserved / non-plain / center preserved
//   * edges are canonical undirected adjacent non-normal records, no duplicates,
//     no broken state, flood only on shoals
//   * region topology: split=1 chain/2 banks, triple=3 arms/3 regions/1 junction,
//     citadel=closed 18-edge ring around the 7-cell inner city, marsh=4 main
//     arms/4 regions/2 junctions, plain=no edges
//   * initial, all-bridges-broken (normal water), all-bridges-broken + high
//     water (flood shoals closed), and high water with bridges intact all keep
//     the whole passable map connected
//   * durable (worst-case) reachable cells >= 14
//   * all seven radius-3 finale discs (0,0 + six centers at dist min(2,R-3))
//     are fully connected in the worst case (>=14 passable, 37 on clean maps)
//   * bridge/shoal counts per template, every arm has bridge + always-open shoal,
//     stone bridges fewer than wood; citadel 3-4 bridges + open shoals;
//     marsh has the most crossings
//   * spawns: count=players, unique, passable, not center, pairwise >=3,
//     >=2 same-region moves, region quotas balanced (diff<=1), not in citadel,
//     fair distances to center / crossings / main bridges (path costs)
//   * split banks: one side woodland-dominant, other ruins/highland-dominant
//   * triple/marsh regions each have a resource; citadel inner city high value
//   * meta statistics agree with independently derived geometry
// Performance: total plan() time for the >=1000 map matrix must stay < 10 s.

const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const G = require(path.join(ROOT, 'geology.js'));

const T0 = process.hrtime.bigint();
const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const BLOCKED = new Set(['chasm', 'peak', 'cliff', 'broken']);
const OCCUPIED_LEGACY = new Set(['river', 'swell', 'bridge', 'broken']);
const EDGE_TYPES = new Set(['river', 'wood', 'stone', 'shoal']);
const HIGH_VALUE = new Set(['well', 'inn', 'star', 'echo', 'altar', 'sun', 'ridge', 'center']);
const INNER_VALUE = new Set(['well', 'inn', 'star', 'echo', 'altar', 'sun', 'ridge', 'center', 'fire', 'mirror', 'void']);
const RICH = new Set(['well', 'inn', 'star', 'echo', 'altar', 'sun', 'center', 'fire', 'mirror', 'void', 'wood', 'rock', 'ridge', 'tower', 'abyss']);
const GEO_IDS = ['plain', 'split', 'triple', 'citadel', 'marsh'];
const PLAYERS = [2, 3, 4, 6];
const RADII = [4, 5, 6, 7];

// ---------------------------------------------------------------------------
// Tiny deterministic helpers
// ---------------------------------------------------------------------------
function fnv(parts) {
  const s = parts.join('|');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}
function makeLcg(seed) {
  let s = (seed >>> 0) || 1;
  return function () { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
function hrtimeMs(start) { return Number(process.hrtime.bigint() - start) / 1e6; }
function key(q, r) { return q + ',' + r; }
function parse(k) { const p = k.split(','); return [Number(p[0]), Number(p[1])]; }
function hdist(a, b) {
  const A = parse(a), B = parse(b);
  const dq = A[0] - B[0], dr = A[1] - B[1];
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}
function nbrs(k) { const [q, r] = parse(k); return DIRS.map(d => key(q + d[0], r + d[1])); }
function ekey(a, b) { return a < b ? a + '|' + b : b + '|' + a; }
function sum(a) { return a.reduce((x, y) => x + y, 0); }
function minOf(a) { return Math.min.apply(null, a); }
function maxOf(a) { return Math.max.apply(null, a); }

function hexCells(R) {
  const out = [];
  for (let r = -R; r <= R; r++) for (let q = -R; q <= R; q++) if (hdist(key(q, r), '0,0') <= R) out.push(key(q, r));
  return out;
}
function plainBase(R) {
  const map = {};
  for (const k of hexCells(R)) map[k] = k === '0,0' ? 'center' : 'plain';
  return map;
}
// Mirrors the structure of the game's base `generate()`: four compact field
// provinces + a few holy/special tiles, never touching the center.
function gameBase(R, seed, field) {
  const rnd = makeLcg(seed);
  const pick = a => a[Math.floor(rnd() * a.length)];
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const cs = hexCells(R), set = new Set(cs), map = {};
  for (const k of cs) map[k] = k === '0,0' ? 'center' : 'plain';
  const provinces = {
    1: ['wood', 'fire', 'mirror', 'rock'],
    2: ['wood', 'fire', 'void', 'mirror'],
    3: ['wood', 'rock', 'mirror', 'void']
  }[field] || ['wood', 'fire', 'mirror', 'rock'];
  const free = cs.filter(k => map[k] === 'plain');
  for (let attempt = 0; attempt < 80; attempt++) {
    const remaining = new Set(free), zones = [];
    for (const tile of shuffle(provinces)) {
      const options = free.filter(k => hdist(k, '0,0') < R && hdist(k, '0,0') >= 2 && zones.every(z => hdist(k, z.cells[0]) >= 3));
      if (!options.length) break;
      const root = pick(options); remaining.delete(root);
      zones.push({ tile, cells: [root], size: Math.floor(R * R * 0.34) + 1 + Math.floor(rnd() * 3) });
    }
    if (zones.length !== 4) continue;
    for (let step = 1; step <= Math.floor(R * R * 0.34) + 3; step++) {
      for (const z of shuffle(zones)) {
        if (step >= z.size) continue;
        let best, score = -Infinity;
        for (const k of new Set(z.cells.flatMap(nbrs))) {
          if (!remaining.has(k)) continue;
          const w = nbrs(k).filter(x => z.cells.includes(x)).length * 2 - hdist(k, z.cells[0]) + rnd() * 2.5;
          if (w > score) { score = w; best = k; }
        }
        if (best) { z.cells.push(best); remaining.delete(best); }
      }
    }
    if (zones.some(z => z.cells.length < 6)) continue;
    for (const z of zones) for (const k of z.cells) map[k] = z.tile;
    break;
  }
  const holy = shuffle(['sun', 'mirror', 'fire', 'void']);
  ['-2,-2', '-3,3', '2,2', '2,-3'].forEach((loc, i) => {
    if (!set.has(loc)) return;
    for (const k of [loc].concat(nbrs(loc))) if (set.has(k) && map[k] === 'plain') { map[k] = holy[i]; break; }
  });
  return map;
}

// ---------------------------------------------------------------------------
// Independent graph audit
// ---------------------------------------------------------------------------
function auditPlan(plan, ctx) {
  const errors = [];
  const tag = ctx.tag || (plan && plan.geo) || 'map';
  const err = m => { if (errors.length < 50) errors.push(tag + ': ' + m); };
  const metrics = {};
  try {
    if (!plan || typeof plan !== 'object') { err('plan is not an object'); return { errors, metrics }; }
    const geo = plan.geo;
    if (!GEO_IDS.includes(geo)) err('unknown geo ' + geo);
    if (!plan.geoName || plan.geoName !== G.GEO_BY_ID[geo].name) err('geoName mismatch: ' + plan.geoName);
    if (!plan.map || typeof plan.map !== 'object' || Array.isArray(plan.map)) { err('missing map'); return { errors, metrics }; }
    if (!plan.edges || typeof plan.edges !== 'object' || Array.isArray(plan.edges)) { err('missing edges'); return { errors, metrics }; }
    if (!Array.isArray(plan.spawns)) { err('missing spawns'); return { errors, metrics }; }
    const meta = plan.meta || {};
    const map = plan.map, edges = plan.edges, spawns = plan.spawns;
    const cells = Object.keys(map).sort();
    const set = new Set(cells);
    const radius = ctx.radius, players = ctx.players;

    // --- base preservation ---------------------------------------------------
    if (ctx.base) {
      const inKeys = Object.keys(ctx.base);
      if (inKeys.length !== cells.length) err(`cell count changed ${cells.length} vs ${inKeys.length}`);
      for (const k of inKeys) {
        if (!set.has(k)) { err('lost cell ' + k); continue; }
        const raw = ctx.base[k];
        const norm = OCCUPIED_LEGACY.has(raw) ? 'plain' : raw;
        if (raw === 'plain' || OCCUPIED_LEGACY.has(raw)) {
          if (ctx.reserved && ctx.reserved.has(k) && map[k] !== norm) err(`reserved cell ${k} overwritten (${raw}->${map[k]})`);
          if (ctx.baseKind === 'plain' && k !== '0,0' && map[k] === 'center') err('added a second center at ' + k);
        } else if (map[k] !== raw) err(`non-plain base cell ${k} overwritten (${raw}->${map[k]})`);
        if (OCCUPIED_OUTPUT_TILE(map[k])) err(`output uses occupied legacy tile ${map[k]} at ${k}`);
        if (typeof map[k] !== 'string' || !map[k]) err('bad terrain at ' + k);
      }
      for (const k of cells) if (!Object.prototype.hasOwnProperty.call(ctx.base, k)) err('gained cell ' + k);
    }
    function OCCUPIED_OUTPUT_TILE(t) { return t === 'river' || t === 'swell' || t === 'bridge' || t === 'broken'; }

    // --- edge legality -------------------------------------------------------
    const edgeMap = new Map();
    for (const id of Object.keys(edges)) {
      const rec = edges[id];
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) { err('edge record invalid ' + id); continue; }
      const p = id.split('|');
      if (p.length !== 2) { err('edge id malformed ' + id); continue; }
      const a = p[0], b = p[1];
      if (!set.has(a) || !set.has(b)) { err('edge endpoint not in map ' + id); continue; }
      if (!(a < b)) err('non-canonical edge key ' + id);
      if (hdist(a, b) !== 1) err('edge endpoints not adjacent ' + id);
      if (!EDGE_TYPES.has(rec.type)) err('bad edge type ' + rec.type + ' at ' + id);
      if (rec.type === 'broken' || rec.broken) err('broken stored in static edges ' + id);
      if (rec.flood !== undefined && rec.type !== 'shoal') err('flood on non-shoal ' + id);
      if (rec.flood !== undefined && typeof rec.flood !== 'boolean') err('non-boolean flood ' + id);
      for (const k of Object.keys(rec)) if (k !== 'type' && k !== 'flood') err('unexpected edge field ' + k + ' at ' + id);
      if (rec.type === 'river' && rec.flood) err('flood on river ' + id);
      edgeMap.set(ekey(a, b), { a, b, type: rec.type, flood: !!rec.flood });
      if (ekey(a, b) !== id) err('edge stored non-canonically ' + id);
    }

    // graph basics
    const adj = new Map(cells.map(k => [k, nbrs(k).filter(j => set.has(j))]));
    const passable = new Set(cells.filter(k => !BLOCKED.has(map[k])));
    const centerKey = cells.find(k => map[k] === 'center') || (set.has('0,0') ? '0,0' : cells[0]);
    if (!passable.has(centerKey)) err('center not passable');

    function allowed(rec, mode) {
      if (!rec) return true;
      if (mode === 'initial') return rec.type !== 'river';
      if (mode === 'noBridgesNormal') return rec.type === 'shoal';
      if (mode === 'worst') return rec.type === 'shoal' && !rec.flood;
      if (mode === 'highWater') return rec.type !== 'river' && !(rec.type === 'shoal' && rec.flood);
      return false;
    }
    function reach(start, subset, mode) {
      const seen = new Set([start]), q = [start];
      for (let i = 0; i < q.length; i++) {
        const u = q[i];
        for (const v of adj.get(u)) {
          if (!subset.has(v) || seen.has(v)) continue;
          const rec = edgeMap.get(ekey(u, v));
          if (rec && !allowed(rec, mode)) continue;
          seen.add(v); q.push(v);
        }
      }
      return seen;
    }

    // --- regions (remove every boundary edge) --------------------------------
    const regionOf = new Map(), regions = [];
    for (const s of cells) {
      if (regionOf.has(s)) continue;
      const idx = regions.length, q = [s], list = [];
      regionOf.set(s, idx);
      for (let i = 0; i < q.length; i++) {
        const u = q[i]; list.push(u);
        for (const v of adj.get(u)) {
          if (regionOf.has(v)) continue;
          if (edgeMap.has(ekey(u, v))) continue;
          regionOf.set(v, idx); q.push(v);
        }
      }
      list.sort(); regions.push(list);
    }
    const expectedRegions = { plain: 1, split: 2, triple: 3, citadel: 2, marsh: 4 }[geo];
    if (regions.length !== expectedRegions) err(`regions ${regions.length} != ${expectedRegions}`);

    // no edge may sit inside a region, and every cross-region adjacency must be
    // represented by an edge (all region boundaries are rivers/bridges/shoals).
    for (const [id, e] of edgeMap) {
      const ra = regionOf.get(e.a), rb = regionOf.get(e.b);
      if (ra === rb) err('edge inside one region ' + id);
    }
    for (const u of cells) for (const v of adj.get(u)) {
      if (!(u < v)) continue;
      if (regionOf.get(u) !== regionOf.get(v) && !edgeMap.has(ekey(u, v))) err('missing boundary edge ' + ekey(u, v));
    }

    // region passable connectivity
    for (let ri = 0; ri < regions.length; ri++) {
      const rp = regions[ri].filter(k => passable.has(k));
      if (!rp.length) { err('region ' + ri + ' has no passable cell'); continue; }
      const rs = new Set(rp), rr = reach(rp[0], rs, 'initial');
      // edges inside a region do not exist (checked above), so initial works
      if (rr.size !== rs.size) err(`region ${ri} passable disconnected (${rr.size}/${rs.size})`);
    }

    // --- boundary vertex topology / arm groups -------------------------------
    function vkeysOf(a, b) {
      const common = nbrs(a).filter(c => c !== b && set.has(c) && nbrs(b).includes(c));
      const v = common.slice(0, 2).map(c => [a, b, c].sort().join('~'));
      while (v.length < 2) v.push('rim~' + ekey(a, b) + '~' + v.length);
      return v;
    }
    const vertexEdges = new Map();
    const edgeVK = new Map();
    for (const [id, e] of edgeMap) {
      const vk = vkeysOf(e.a, e.b);
      edgeVK.set(id, vk);
      for (const v of vk) { if (!vertexEdges.has(v)) vertexEdges.set(v, []); vertexEdges.get(v).push(id); }
    }
    const degHist = {}, deg = new Map();
    let leaves = 0, maxDegree = 0, closed = edgeMap.size > 0;
    for (const [v, list] of vertexEdges) {
      deg.set(v, list.length); degHist[list.length] = (degHist[list.length] || 0) + 1;
      if (list.length === 1) leaves++;
      if (list.length > maxDegree) maxDegree = list.length;
      if (list.length !== 2) closed = false;
    }
    function boundaryComponents(ids) {
      const p = new Map(ids.map(id => [id, id]));
      const find = x => { while (p.get(x) !== x) { p.set(x, p.get(p.get(x))); x = p.get(x); } return x; };
      const uni = (x, y) => { x = find(x); y = find(y); if (x !== y) p.set(x, y); };
      const local = new Map();
      for (const id of ids) for (const v of edgeVK.get(id) || []) { if (!local.has(v)) local.set(v, []); local.get(v).push(id); }
      for (const list of local.values()) for (let i = 1; i < list.length; i++) uni(list[0], list[i]);
      return { count: new Set(ids.map(find)).size, find };
    }
    const allBoundaryIds = Array.from(edgeMap.keys());
    const bCompAll = allBoundaryIds.length ? boundaryComponents(allBoundaryIds).count : 0;
    const groupMap = new Map();
    for (const [id, e] of edgeMap) {
      const ra = regionOf.get(e.a), rb = regionOf.get(e.b);
      const gk = ra < rb ? ra + '-' + rb : rb + '-' + ra;
      if (!groupMap.has(gk)) groupMap.set(gk, []);
      groupMap.get(gk).push(id);
    }
    const arms = [];
    for (const [gk, ids] of groupMap) {
      const [ra, rb] = gk.split('-').map(Number);
      arms.push({ key: gk, pair: [ra, rb], ids, length: ids.length, components: boundaryComponents(ids).count });
    }
    arms.sort((x, y) => x.key < y.key ? -1 : 1);
    const mainArms = arms.filter(a => a.length >= 3);
    const miniArms = arms.filter(a => a.length < 3);

    // --- crossing tallies ------------------------------------------------------
    const tally = { wood: 0, stone: 0, open: 0, flood: 0 };
    for (const e of edgeMap.values()) {
      if (e.type === 'wood') tally.wood++;
      else if (e.type === 'stone') tally.stone++;
      else if (e.type === 'shoal') { if (e.flood) tally.flood++; else tally.open++; }
    }
    tally.bridges = tally.wood + tally.stone;
    tally.shoals = tally.open + tally.flood;
    tally.crossings = tally.bridges + tally.shoals;
    const armTally = arm => {
      const out = { wood: 0, stone: 0, open: 0, flood: 0 };
      for (const id of arm.ids) {
        const e = edgeMap.get(id);
        if (e.type === 'wood') out.wood++; else if (e.type === 'stone') out.stone++;
        else if (e.type === 'shoal') { if (e.flood) out.flood++; else out.open++; }
      }
      return out;
    };

    function checkArmBasics(armList, label) {
      for (const a of armList) {
        if (a.components !== 1) err(`${label} arm ${a.key} is not a continuous chain (${a.components} components)`);
        const t = armTally(a);
        if (t.wood + t.stone < 1) err(`${label} arm ${a.key} has no bridge`);
        if (t.open < 1) err(`${label} arm ${a.key} has no always-open shoal`);
      }
    }

    if (geo === 'plain') {
      if (edgeMap.size !== 0) err('plain has edges: ' + edgeMap.size);
      if (regions.length !== 1) err('plain regions ' + regions.length);
    } else {
      if (bCompAll !== 1) err(`boundary network disconnected (${bCompAll} components)`);
      if (tally.shoals < 1 || tally.open < 1) err('no always-open shoal');
      if (tally.bridges < 1) err('no bridges');
      if (tally.stone >= tally.wood) err(`stone bridges (${tally.stone}) must be fewer than wood (${tally.wood})`);
      if (geo === 'split') {
        if (arms.length !== 1) err('split arms ' + arms.length);
        if (leaves !== 2) err('split boundary leaves ' + leaves + ' (expected a simple chain)');
        if (maxDegree > 2) err('split boundary branches (maxDegree ' + maxDegree + ')');
        if (edgeMap.size < 12) err('split river too short: ' + edgeMap.size);
        if (tally.wood !== 2) err('split wood bridges ' + tally.wood + ' != 2');
        if (tally.stone !== 0) err('split stone bridges ' + tally.stone + ' != 0');
        if (tally.open < 1) err('split always-open shoals ' + tally.open);
        if (tally.flood < 1) err('split flooded shoals ' + tally.flood);
        if (regions.length === 2) {
          const sz = regions.map(r => r.length);
          if (Math.min(...sz) < cells.length * 0.40) err('split banks too unbalanced ' + sz.join('/'));
        }
      } else if (geo === 'triple') {
        if (arms.length !== 3) err('triple arms ' + arms.length);
        if (leaves !== 3) err('triple boundary leaves ' + leaves + ' != 3');
        if ((degHist[3] || 0) !== 1) err('triple junctions ' + (degHist[3] || 0) + ' != 1');
        if (maxDegree > 3) err('triple vertex degree ' + maxDegree);
        for (const a of arms) if (a.length < 4) err('triple arm too short ' + a.key + ' ' + a.length);
        checkArmBasics(arms, 'triple');
        if (tally.bridges < 3) err('triple bridges ' + tally.bridges + ' < 3');
        if (tally.stone < 1) err('triple has no stone bridge');
        for (let r = 0; r < 3; r++) {
          const cnt = arms.filter(a => a.pair[0] === r || a.pair[1] === r).length;
          if (cnt !== 2) err(`triple region ${r} touches ${cnt} arms`);
        }
        if (new Set(arms.map(a => a.key)).size !== 3) err('triple arms do not cover all three region pairs');
      } else if (geo === 'citadel') {
        const innerIdx = regionOf.get(centerKey);
        const inner = regions[innerIdx];
        const want = cells.filter(k => hdist(k, centerKey) <= 1);
        if (!inner || inner.length !== 7 || want.length !== 7) err(`citadel inner city size ${inner && inner.length}/${want.length}`);
        if (inner) for (const k of inner) if (hdist(k, centerKey) > 1) err('citadel inner cell outside dist 1: ' + k);
        for (const k of want) if (regionOf.get(k) !== innerIdx) err('citadel inner cell missing: ' + k);
        if (edgeMap.size !== 18) err('citadel ring edges ' + edgeMap.size + ' != 18');
        if (maxDegree !== 2 || leaves !== 0 || !closed) err(`citadel ring not a closed loop (maxdeg ${maxDegree}, leaves ${leaves})`);
        if ((degHist[2] || 0) !== 18) err('citadel ring vertices ' + JSON.stringify(degHist));
        if (arms.length !== 1) err('citadel ring groups ' + arms.length);
        if (tally.bridges < 3 || tally.bridges > 4) err('citadel bridges ' + tally.bridges + ' not 3..4');
        if (tally.open < 2) err('citadel always-open shoals ' + tally.open + ' < 2');
        if (tally.flood < 1) err('citadel has no flooded shoal for weather variety');
        if ((degHist[4] || 0) > 0) err('citadel ring has a branch');
      } else if (geo === 'marsh') {
        if (mainArms.length !== 4) err('marsh main arms ' + mainArms.length + ' != 4');
        if (leaves !== 4) err('marsh boundary leaves ' + leaves + ' != 4');
        if ((degHist[3] || 0) !== 2) err('marsh junctions ' + (degHist[3] || 0) + ' != 2');
        if (maxDegree > 3) err('marsh vertex degree ' + maxDegree);
        for (const a of mainArms) if (a.length < 5) err('marsh arm too short ' + a.key + ' ' + a.length);
        for (const a of miniArms) if (a.components !== 1) err('marsh junction arm broken');
        checkArmBasics(mainArms, 'marsh');
        for (let r = 0; r < 4; r++) {
          const cnt = mainArms.filter(a => a.pair[0] === r || a.pair[1] === r).length;
          if (cnt !== 2) err(`marsh region ${r} touches ${cnt} main arms`);
        }
        if (tally.bridges < 6) err('marsh bridges ' + tally.bridges + ' < 6');
        if (tally.shoals < 6) err('marsh shoals ' + tally.shoals + ' < 6');
        if (tally.open < 4) err('marsh always-open shoals ' + tally.open + ' < 4');
      }
    }
    if (tally.bridges + tally.shoals >= edgeMap.size && geo !== 'plain') err('no river edges left in boundary network');
    if (tally.open < 1 && geo !== 'plain') err('no always-open shoals at all');

    // --- connectivity in all water / bridge states -----------------------------
    let firstPass = null;
    for (const k of cells) if (passable.has(k)) { firstPass = k; break; }
    const conn = {};
    for (const mode of ['initial', 'noBridgesNormal', 'worst', 'highWater']) {
      const r = reach(firstPass, passable, mode);
      conn[mode] = r.size;
      if (r.size !== passable.size) err(`connectivity ${mode}: ${r.size}/${passable.size}`);
    }
    if (passable.size < 14) err('passable cells ' + passable.size + ' < 14');
    if (conn.worst < 14) err('durable reach ' + conn.worst + ' < 14');
    if (conn.initial !== passable.size) err('initial map not fully connected');

    // --- finale discs (independent) --------------------------------------------
    const nOff = Math.min(2, Math.max(1, radius - 3));
    const cp = parse(centerKey);
    const centers = [centerKey].concat(DIRS.map(d => key(cp[0] + d[0] * nOff, cp[1] + d[1] * nOff)));
    const allPassableBase = passable.size === cells.length;
    let finalMin = 99, finalBad = 0;
    for (const c of centers) {
      const disc = cells.filter(k => hdist(k, c) <= 3);
      const dp = disc.filter(k => passable.has(k));
      const dpSet = new Set(dp);
      if (!dp.length) { err('finale disc ' + c + ' has no passable cells'); finalBad++; continue; }
      const rw = reach(dp[0], dpSet, 'worst');
      const rh = reach(dp[0], dpSet, 'highWater');
      if (rw.size !== dp.length) { err(`finale disc ${c}: worst reach ${rw.size}/${dp.length}`); finalBad++; }
      if (rh.size !== dp.length) { err(`finale disc ${c}: high-water reach ${rh.size}/${dp.length}`); finalBad++; }
      if (dp.length < 14) { err(`finale disc ${c}: only ${dp.length} passable (<14)`); finalBad++; }
      if (allPassableBase && dp.length !== 37) { err(`finale disc ${c}: passable ${dp.length} != 37 on clean map`); finalBad++; }
      finalMin = Math.min(finalMin, rw.size);
    }
    metrics.finaleMin = finalMin; metrics.finaleBad = finalBad;

    // --- spawns ------------------------------------------------------------------
    if (spawns.length !== players) err(`spawns ${spawns.length} != players ${players}`);
    if (new Set(spawns).size !== spawns.length) err('duplicate spawns');
    for (const sp of spawns) {
      if (!set.has(sp)) { err('spawn outside map ' + sp); continue; }
      if (!passable.has(sp)) err(`spawn blocked ${sp} (${map[sp]})`);
      if (sp === centerKey) err('spawn on center ' + sp);
      if (map[sp] === 'bridge' || map[sp] === 'broken') err('spawn on legacy bridge tile');
    }
    const centerD = [], crossD = [], nbrCount = [], regionCounts = new Array(regions.length).fill(0);
    const crossEnds = [];
    for (const e of edgeMap.values()) if (e.type !== 'river') { crossEnds.push(e.a, e.b); }
    let minPair = Infinity;
    for (let i = 0; i < spawns.length; i++) {
      const sp = spawns[i];
      if (!set.has(sp)) continue;
      centerD.push(hdist(sp, centerKey));
      let cm = 99;
      for (const ce of crossEnds) cm = Math.min(cm, hdist(sp, ce));
      crossD.push(cm);
      const rg = regionOf.get(sp);
      if (rg != null) regionCounts[rg]++;
      let same = 0;
      for (const v of adj.get(sp)) if (passable.has(v) && regionOf.get(v) === rg) same++;
      nbrCount.push(same);
      for (let j = i + 1; j < spawns.length; j++) {
        if (!set.has(spawns[j])) continue;
        minPair = Math.min(minPair, hdist(sp, spawns[j]));
      }
    }
    if (spawns.length > 1 && minPair < 3) err('spawn min pairwise distance ' + minPair + ' < 3');
    if (nbrCount.some(n => n < 2)) err('spawn with <2 same-region passable neighbours: ' + JSON.stringify(nbrCount));
    const centerSpread = centerD.length ? maxOf(centerD) - minOf(centerD) : 0;
    const crossSpread = crossD.length ? maxOf(crossD) - minOf(crossD) : 0;
    if (centerSpread > 3) err('spawn centerDistance spread ' + centerSpread + ' > 3');
    if (crossSpread > 5) err('spawn crossingDistance spread ' + crossSpread + ' > 5');
    metrics.minPair = minPair === Infinity ? 0 : minPair;
    metrics.neighborMin = nbrCount.length ? minOf(nbrCount) : 0;
    metrics.centerSpread = centerSpread;
    metrics.crossSpread = crossSpread;

    if (geo === 'plain') {
      if (regionCounts[0] !== players) err('plain spawns not all in the single region');
    } else if (geo === 'citadel') {
      const innerIdx = regionOf.get(centerKey);
      if (regionCounts[innerIdx] !== 0) err('citadel has spawn(s) inside the inner city');
      const outerIdx = 1 - innerIdx;
      if (regionCounts[outerIdx] !== players) err('citadel spawns outside outer region?');
    } else {
      if (maxOf(regionCounts) - minOf(regionCounts) > 1) err('spawn quotas unbalanced ' + JSON.stringify(regionCounts));
      if (players >= regions.length && minOf(regionCounts) < 1) err('some region has no spawn with ' + players + ' players');
      if (geo === 'split' && (regionCounts[0] < 1 || regionCounts[1] < 1)) err('spawns do not span both banks');
    }

    // --- meta.spawnStats consistency --------------------------------------------
    if (meta.spawnStats) {
      const ss = meta.spawnStats;
      if (ss.minPairDist !== metrics.minPair) err(`meta.spawnStats.minPairDist ${ss.minPairDist} != ${metrics.minPair}`);
      if (ss.centerSpread !== centerSpread) err('meta.spawnStats.centerSpread mismatch');
      if (ss.crossingSpread !== crossSpread) err('meta.spawnStats.crossingSpread mismatch');
      if (ss.neighborMin !== metrics.neighborMin) err('meta.spawnStats.neighborMin mismatch');
      if (JSON.stringify(ss.centerDistances) !== JSON.stringify(centerD)) err('meta.spawnStats.centerDistances mismatch');
      if (JSON.stringify(ss.crossingDistances) !== JSON.stringify(crossD)) err('meta.spawnStats.crossingDistances mismatch');
      if (JSON.stringify(ss.neighborCounts) !== JSON.stringify(nbrCount)) err('meta.spawnStats.neighborCounts mismatch');
      if (ss.requiredGap !== 3) err('spawn gap was relaxed to ' + ss.requiredGap);
    } else err('meta.spawnStats missing');

    // --- movement-cost fairness (sampled by the caller to bound runtime) --------
    if (ctx.checkCosts) {
      const bridgeEnds = [];
      for (const e of edgeMap.values()) if (e.type === 'wood' || e.type === 'stone') bridgeEnds.push(e.a, e.b);
      const cCosts = [], bCosts = [];
      for (const sp of spawns) {
        if (!set.has(sp)) continue;
        const d = G.entryCostMap(map, edges, sp, { water: 'normal' });
        cCosts.push(d.has(centerKey) ? d.get(centerKey) : null);
        let bm = null;
        for (const be of bridgeEnds) { const c = d.get(be); if (c != null && (bm == null || c < bm)) bm = c; }
        bCosts.push(bm);
      }
      if (cCosts.some(c => c == null)) err('a spawn cannot reach the center at normal water');
      if (bridgeEnds.length && bCosts.some(c => c == null)) err('a spawn cannot reach any bridge endpoint');
      if (cCosts.every(c => c != null)) {
        const spread = maxOf(cCosts) - minOf(cCosts);
        metrics.centerCostSpread = spread;
        if (spread > 8) err('spawn -> center movement cost spread ' + spread + ' > 8');
      }
      if (bridgeEnds.length && bCosts.every(c => c != null)) {
        const spread = maxOf(bCosts) - minOf(bCosts);
        metrics.bridgeCostSpread = spread;
        if (spread > 9) err('spawn -> nearest bridge movement cost spread ' + spread + ' > 9');
      }
    }

    // --- template theme / resource checks ---------------------------------------
    const isPlainBase = ctx.baseKind === 'plain';
    function regionCountsOfRegion(ri, tileSet) {
      let n = 0;
      for (const k of regions[ri]) if (tileSet.has(map[k])) n++;
      return n;
    }
    if (geo === 'split') {
      // The independent region list is ordered by smallest cell, not by A/B
      // label; split bank sizes always differ by exactly one on a full hex map,
      // so the forestSide entry in meta.regions identifies the right region.
      const fEntry = Array.isArray(meta.regions) ? meta.regions.find(r => r.id === (meta.theme && meta.theme.forestSide)) : null;
      let fi = -1;
      if (fEntry) fi = regions.findIndex(r => r.length === fEntry.size);
      if (!fEntry || fi < 0) err('meta.theme.forestSide missing or unmatched');
      else if (regions[0].length === regions[1].length) err('split banks unexpectedly equal size (cannot map forestSide)');
      else {
        const regs = [0, 1].map(ri => {
          let wood = 0, rr = 0;
          for (const k of regions[ri]) { if (map[k] === 'wood') wood++; else if (map[k] === 'rock' || map[k] === 'ridge') rr++; }
          return { wood, rr, size: regions[ri].length, ws: wood / regions[ri].length, rs: rr / regions[ri].length };
        });
        const fw = regs[fi].ws, rw = regs[1 - fi].ws, frr = regs[fi].rs, rrr = regs[1 - fi].rs;
        if (fw - rw < 0.12) err(`split banks not distinct enough: wood ${fw.toFixed(3)} vs ${rw.toFixed(3)}`);
        if (rrr - frr < 0.12) err(`split banks not distinct enough: rock/ridge ${rrr.toFixed(3)} vs ${frr.toFixed(3)}`);
        if (isPlainBase) {
          if (fw < 0.42) err('split woodland bank wood share ' + fw.toFixed(3) + ' < 0.42 on clean base');
          if (rrr < 0.42) err('split ruins bank rock/ridge share ' + rrr.toFixed(3) + ' < 0.42 on clean base');
          if (regs[fi].wood < 6 || regs[1 - fi].rr < 6) err('split themed sides too small');
        }
        metrics.split = { woodDiff: fw - rw, rrDiff: rrr - frr, forestWood: fw, forestRR: frr, ruinsWood: rw, ruinsRR: rrr };
      }
      if (!regions.every(r => r.some(k => RICH.has(map[k])))) err('split bank lacks resources');
    } else if (geo === 'triple' || geo === 'marsh') {
      if (Array.isArray(meta.regions)) {
        if (meta.regions.length !== regions.length) err('meta.regions length ' + meta.regions.length);
        const inferredRes = regions.map((_, i) => regionCountsOfRegion(i, RICH)).sort((a, b) => a - b);
        const metaRes = meta.regions.map(r => r.resources || 0).sort((a, b) => a - b);
        if (JSON.stringify(inferredRes) !== JSON.stringify(metaRes)) err(`${geo} meta.regions resources ${JSON.stringify(metaRes)} != ${JSON.stringify(inferredRes)}`);
        for (let i = 0; i < regions.length; i++) {
          const nr = regionCountsOfRegion(i, RICH);
          if (nr < 1) err(`${geo} region ${i} lacks a resource tile`);
          if (isPlainBase) {
            if (regionCountsOfRegion(i, new Set(['wood'])) < 1) err(`${geo} region ${i} has no woodland on clean base`);
            const rr = regionCountsOfRegion(i, new Set(['rock', 'ridge']));
            if (rr < 1) err(`${geo} region ${i} has no ruins/highland on clean base`);
          }
        }
      } else err('meta.regions missing');
    } else if (geo === 'citadel') {
      const innerIdx = regionOf.get(centerKey);
      const inner = regions[innerIdx] || [];
      let innerValue = 0, innerFacility = 0;
      for (const k of inner) { if (INNER_VALUE.has(map[k])) innerValue++; if (HIGH_VALUE.has(map[k])) innerFacility++; }
      if (innerValue < 2) err('citadel inner-city value tiles ' + innerValue + ' < 2');
      if (isPlainBase) {
        if (!inner.some(k => map[k] === 'well') || !inner.some(k => map[k] === 'ridge')) err('citadel clean-base inner city lacks planted well/ridge');
        if (innerFacility < 4) err('citadel clean-base inner high-value count ' + innerFacility + ' < 4');
        const outer = regions[1 - innerIdx];
        let ow = 0, orr = 0;
        for (const k of outer) { if (map[k] === 'wood') ow++; else if (map[k] === 'rock' || map[k] === 'ridge') orr++; }
        if (ow < 3 || orr < 3) err('citadel clean-base outer lacks forest/ruins theme');
      }
      if (meta.citadel && meta.citadel.innerValue !== innerValue) err('meta.citadel.innerValue mismatch');
      if (meta.citadel && meta.citadel.innerCells !== 7) err('meta.citadel.innerCells != 7');
    } else if (geo === 'plain') {
      if (meta.theme && meta.theme.changed < 1) err('plain map has no theme touches');
      if (meta.theme && meta.theme.changed > Math.ceil(cells.length * 0.3)) err('plain theme touches too many cells: ' + meta.theme.changed + '/' + cells.length);
    }

    // --- meta counts / shape -----------------------------------------------------
    if (meta.geo !== geo) err('meta.geo mismatch');
    if (meta.radius !== radius) err('meta.radius mismatch');
    if (meta.players !== players) err('meta.players mismatch');
    if (ctx.field != null && meta.field !== ctx.field) err('meta.field mismatch');
    if (meta.bridgeWood !== tally.wood) err('meta.bridgeWood mismatch');
    if (meta.bridgeStone !== tally.stone) err('meta.bridgeStone mismatch');
    if (meta.shoals !== tally.shoals) err('meta.shoals mismatch');
    if (meta.floodedShoals !== tally.flood) err('meta.floodedShoals mismatch');
    if (meta.openShoals !== tally.open) err('meta.openShoals mismatch');
    if (meta.bridges !== tally.bridges) err('meta.bridges mismatch');
    if (meta.boundaryEdges !== edgeMap.size) err('meta.boundaryEdges mismatch');
    if (meta.crossingCount !== tally.crossings) err('meta.crossingCount mismatch');
    if (meta.riverEdges !== edgeMap.size - tally.crossings) err('meta.riverEdges mismatch');
    if (meta.regionCount !== regions.length) err('meta.regionCount mismatch');
    if (!meta.pattern) err('meta.pattern missing');
    if (meta.fallback !== false) err('unexpected fallback');
    if (meta.connectivity) {
      if (meta.connectivity.passable !== passable.size) err('meta.connectivity.passable mismatch');
      if (meta.connectivity.durable !== conn.worst) err('meta.connectivity.durable mismatch');
      for (const k of ['initial', 'noBridgesNormal', 'noBridgesHigh', 'highWater']) if (meta.connectivity[k] !== true) err('meta.connectivity.' + k + ' not true');
    } else err('meta.connectivity missing');
    if (meta.finale) {
      if (meta.finale.allWorstConnected !== (finalBad === 0)) err('meta.finale.allWorstConnected mismatch');
      if (meta.finale.minWorstReach !== finalMin) err('meta.finale.minWorstReach mismatch');
      if (meta.finale.centers !== 7) err('meta.finale.centers mismatch');
    } else err('meta.finale missing');
    if (meta.arms) {
      const expectArms = geo === 'split' ? 1 : geo === 'triple' ? 3 : geo === 'marsh' ? 4 : geo === 'citadel' ? 1 : 0;
      if (meta.arms.length !== expectArms) err('meta.arms length ' + meta.arms.length + ' != ' + expectArms);
    } else if (geo !== 'plain') err('meta.arms missing');

    // plan must be JSON-safe (publicGeoPlan serialises meta with JSON.parse(JSON.stringify))
    try {
      const round = JSON.parse(JSON.stringify(plan));
      if (JSON.stringify(round) !== JSON.stringify(plan)) err('plan is not JSON round-trip stable');
    } catch (e) { err('plan not JSON serialisable: ' + e.message); }

    metrics.tally = tally;
    metrics.regionSizes = regions.map(r => r.length);
    metrics.passable = passable.size;
    metrics.durable = conn.worst;
    metrics.finaleOk = finalBad === 0;
    metrics.themeChanged = meta.theme ? meta.theme.changed : 0;
    return { errors, metrics };
  } catch (e) {
    err('audit threw: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
    return { errors, metrics };
  }
}

// ---------------------------------------------------------------------------
// Test case matrix
// ---------------------------------------------------------------------------
function radiusFor(players, pace) {
  return pace === 'quick'
    ? (players <= 4 ? 4 : 5)
    : (players === 2 ? 5 : players <= 4 ? 6 : 7);
}

const cases = [];
const seenKeys = new Set();
function addCase(c) {
  const k = [c.geo, c.players, c.radius, c.field, c.baseKind, c.seed].join('/');
  if (seenKeys.has(k)) throw new Error('duplicate case ' + k);
  seenKeys.add(k);
  c.index = cases.length;
  c.tag = `#${cases.length} ${c.geo} p${c.players} R${c.radius} f${c.field} ${c.baseKind} seed=${c.seed}`;
  cases.push(c);
}
const FIELDS = [1, 2, 3];
// Sweep A: explicit geo x players x quick/hunt x field x base kind x 3 seeds = 720
for (const geo of GEO_IDS) for (const players of PLAYERS) for (const pace of ['quick', 'hunt'])
  for (const field of FIELDS) for (const baseKind of ['plain', 'game']) for (let rep = 0; rep < 3; rep++) {
    const radius = radiusFor(players, pace);
    addCase({ geo, players, radius, pace, field, baseKind, rep, seed: fnv(['geo82-A', geo, players, pace, field, baseKind, rep]) });
  }
// Sweep B: every template x every radius 4..7 x players x 2 seeds = 160
for (const geo of GEO_IDS) for (const radius of RADII) for (const players of PLAYERS) for (let rep = 0; rep < 2; rep++) {
  const field = FIELDS[(radius + players + rep) % 3];
  const baseKind = rep === 0 ? 'plain' : 'game';
  addCase({ geo, players, radius, field, baseKind, rep, seed: fnv(['geo82-B', geo, radius, players, rep]) });
}
// Sweep C: seeded random template choice — 4 players x 4 radii x 13 seeds = 208
for (const players of PLAYERS) for (const radius of RADII) for (let rep = 0; rep < 13; rep++) {
  const seed = fnv(['geo82-C', players, radius, rep]);
  const geo = G.chooseGeo({ players, radius, seed, requested: 'random' });
  const field = FIELDS[rep % 3];
  const baseKind = rep % 3 === 0 ? 'plain' : 'game';
  addCase({ geo, players, radius, field, baseKind, rep, chosenByRandom: true, seed });
}
// Sweep D: explicitly requested templates for "unsuitable" player counts/radii
const EDGE_COMBOS = [
  ['triple', 2, 4], ['triple', 2, 7], ['triple', 5, 5], ['triple', 6, 4],
  ['split', 6, 4], ['split', 6, 7], ['split', 3, 5],
  ['citadel', 2, 4], ['citadel', 2, 6], ['citadel', 5, 5],
  ['marsh', 2, 4], ['marsh', 2, 7], ['marsh', 6, 4], ['plain', 6, 4], ['plain', 3, 7]
];
for (const [geo, players, radius] of EDGE_COMBOS) for (const baseKind of ['plain', 'game']) {
  addCase({ geo, players, radius, pace: 'explicit', field: FIELDS[(players + radius) % 3], baseKind, rep: 0, edgeCase: true, seed: fnv(['geo82-D', geo, players, radius, baseKind]) });
}
const MATRIX_COUNT = cases.length;

// ---------------------------------------------------------------------------
// Run the matrix
// ---------------------------------------------------------------------------
const failures = [];
const stats = {
  maps: 0, byGeo: {}, byPlayers: {}, byRadius: {}, byPace: {}, byField: {},
  genMs: 0, genMaxMs: 0, genSlow: 0,
  minPair: Infinity, minNeighbors: 99, maxCenterSpread: 0, maxCrossSpread: 0,
  maxCenterCostSpread: 0, maxBridgeCostSpread: 0, costSamples: 0,
  minDurable: Infinity, finaleBad: 0, attemptsMax: 0,
  splitMinWoodDiff: 9, splitMinRRDiff: 9, splitMinForestWood: 9, splitMinRuinsRR: 9,
  bridgeMin: 99, bridgeMax: -1, shoalsMin: 99, shoalsMax: -1, riverMin: 99,
  citadelOpenMin: 99, marshCrossMin: 99, tripleCrossMin: 99, splitCrossMin: 99,
  geoBridges: {}, geoCrossings: {}, geoOpenShoals: {},
  fallbacks: 0, randomChoices: {},
  sampleCost: []
};
for (const g of GEO_IDS) { stats.geoBridges[g] = [99, -1]; stats.geoCrossings[g] = [99, -1]; stats.geoOpenShoals[g] = [99, -1]; }

const tGenStart = process.hrtime.bigint();
for (let ci = 0; ci < cases.length; ci++) {
  const c = cases[ci];
  const base = c.baseKind === 'plain' ? plainBase(c.radius) : gameBase(c.radius, c.seed, c.field);
  const reserved = new Set(['0,0']);
  const before = JSON.stringify(base);
  const t0 = process.hrtime.bigint();
  let plan;
  try {
    // Sweep C passes geo:'random' so plan() itself exercises chooseGeo; it must
    // resolve to exactly the template chooseGeo returned for the same inputs.
    plan = G.plan({ radius: c.radius, seed: c.seed, geo: c.chosenByRandom ? 'random' : c.geo, players: c.players, map: base, reserved, field: c.field });
  } catch (e) {
    failures.push(c.tag + ': plan threw: ' + e.message);
    stats.fallbacks++;
    continue;
  }
  const ms = hrtimeMs(t0);
  stats.genMs += ms;
  if (ms > stats.genMaxMs) stats.genMaxMs = ms;
  if (ms > 40) stats.genSlow++;
  if (JSON.stringify(base) !== before) failures.push(c.tag + ': plan mutated input map');
  if (!plan || plan.geo !== c.geo) {
    failures.push(c.tag + ': expected geo ' + c.geo + ' got ' + (plan && plan.geo) + ' fallback=' + (plan && plan.meta && plan.meta.fallback) + ' reason=' + (plan && plan.meta && plan.meta.fallbackReason));
    stats.fallbacks++;
    continue;
  }
  if (plan.meta && plan.meta.fallback) { failures.push(c.tag + ': unexpected fallback'); stats.fallbacks++; }
  if (plan.meta && plan.meta.requested) {
    const wantReq = c.chosenByRandom ? 'random' : c.geo;
    if (plan.meta.requested !== wantReq) failures.push(c.tag + ': meta.requested ' + plan.meta.requested + ' != ' + wantReq);
  }
  const audit = auditPlan(plan, {
    base, reserved, baseKind: c.baseKind, players: c.players, radius: c.radius, field: c.field,
    tag: c.tag, checkCosts: (ci % 4 === 0)
  });
  if (audit.errors.length) { failures.push(...audit.errors); continue; }
  const m = audit.metrics;

  // second opinion from the module's own validator
  const rep = G.validatePlan(plan, { map: base, reservedSet: reserved, players: c.players, radius: c.radius, minSpawnGap: 3 });
  if (!rep.ok) { failures.push(c.tag + ': validatePlan: ' + rep.errors.slice(0, 4).join(' | ')); continue; }

  stats.maps++;
  stats.byGeo[c.geo] = (stats.byGeo[c.geo] || 0) + 1;
  stats.byPlayers[c.players] = (stats.byPlayers[c.players] || 0) + 1;
  stats.byRadius[c.radius] = (stats.byRadius[c.radius] || 0) + 1;
  stats.byPace[c.pace] = (stats.byPace[c.pace] || 0) + 1;
  stats.byField[c.field] = (stats.byField[c.field] || 0) + 1;
  stats.minPair = Math.min(stats.minPair, m.minPair);
  stats.minNeighbors = Math.min(stats.minNeighbors, m.neighborMin);
  stats.maxCenterSpread = Math.max(stats.maxCenterSpread, m.centerSpread);
  stats.maxCrossSpread = Math.max(stats.maxCrossSpread, m.crossSpread);
  if (m.centerCostSpread != null) { stats.maxCenterCostSpread = Math.max(stats.maxCenterCostSpread, m.centerCostSpread); stats.costSamples++; }
  if (m.bridgeCostSpread != null) stats.maxBridgeCostSpread = Math.max(stats.maxBridgeCostSpread, m.bridgeCostSpread);
  stats.minDurable = Math.min(stats.minDurable, m.durable);
  stats.finaleBad += m.finaleBad;
  stats.attemptsMax = Math.max(stats.attemptsMax, plan.meta.attempts || 1);
  const t = m.tally;
  stats.bridgeMin = Math.min(stats.bridgeMin, t.bridges); stats.bridgeMax = Math.max(stats.bridgeMax, t.bridges);
  stats.shoalsMin = Math.min(stats.shoalsMin, t.shoals); stats.shoalsMax = Math.max(stats.shoalsMax, t.shoals);
  const riverN = plan.meta.riverEdges;
  stats.riverMin = Math.min(stats.riverMin, riverN);
  const gb = stats.geoBridges[c.geo], gc = stats.geoCrossings[c.geo], go = stats.geoOpenShoals[c.geo];
  gb[0] = Math.min(gb[0], t.bridges); gb[1] = Math.max(gb[1], t.bridges);
  gc[0] = Math.min(gc[0], t.crossings); gc[1] = Math.max(gc[1], t.crossings);
  go[0] = Math.min(go[0], t.open); go[1] = Math.max(go[1], t.open);
  if (c.geo === 'split' && m.split) {
    stats.splitMinWoodDiff = Math.min(stats.splitMinWoodDiff, m.split.woodDiff);
    stats.splitMinRRDiff = Math.min(stats.splitMinRRDiff, m.split.rrDiff);
    stats.splitMinForestWood = Math.min(stats.splitMinForestWood, m.split.forestWood);
    stats.splitMinRuinsRR = Math.min(stats.splitMinRuinsRR, m.split.ruinsRR);
  }
  if (c.geo === 'citadel') stats.citadelOpenMin = Math.min(stats.citadelOpenMin, t.open);
  if (c.geo === 'marsh') stats.marshCrossMin = Math.min(stats.marshCrossMin, t.crossings);
  if (c.geo === 'triple') stats.tripleCrossMin = Math.min(stats.tripleCrossMin, t.crossings);
  if (c.geo === 'split') stats.splitCrossMin = Math.min(stats.splitCrossMin, t.crossings);
}
stats.genMs = hrtimeMs(tGenStart);

console.log(`[1] matrix: ${MATRIX_COUNT} cases generated, ${stats.maps} fully audited, ${failures.length} failure(s), ${stats.genMs.toFixed(0)} ms total plan() time`);
console.log(`    plan(): avg ${(stats.genMs / Math.max(1, MATRIX_COUNT)).toFixed(2)} ms/map, max ${stats.genMaxMs.toFixed(1)} ms, >40ms ${stats.genSlow}; attempts max ${stats.attemptsMax}`);
console.log('    geo:', JSON.stringify(stats.byGeo));
console.log('    players:', JSON.stringify(stats.byPlayers), 'radii:', JSON.stringify(stats.byRadius), 'fields:', JSON.stringify(stats.byField), 'paces:', JSON.stringify(stats.byPace));

// ---------------------------------------------------------------------------
// [2] Template statistics
// ---------------------------------------------------------------------------
console.log('\n[2] template stats across audited maps:');
for (const g of GEO_IDS) {
  if (!stats.geoBridges[g][1] || stats.geoBridges[g][1] < 0) continue;
  const b = stats.geoBridges[g], c = stats.geoCrossings[g], o = stats.geoOpenShoals[g];
  console.log(`    ${g.padEnd(7)} bridges ${b[0]}..${b[1]}, crossings ${c[0]}..${c[1]}, always-open shoals ${o[0]}..${o[1]}`);
}
console.log(`    min durable ${stats.minDurable} (>=14 required); finale disc failures ${stats.finaleBad}`);
console.log(`    spawn gap min ${stats.minPair} (>=3), same-region moves min ${stats.minNeighbors} (>=2), center hex spread max ${stats.maxCenterSpread}, crossing hex spread max ${stats.maxCrossSpread}`);
console.log(`    movement-cost spreads (${stats.costSamples} sampled maps): to center max ${stats.maxCenterCostSpread}, to nearest bridge max ${stats.maxBridgeCostSpread}`);
console.log(`    split contrast: wood diff min ${stats.splitMinWoodDiff.toFixed(3)}, ruins rock/ridge diff min ${stats.splitMinRRDiff.toFixed(3)}; across all bases forest wood min ${stats.splitMinForestWood.toFixed(3)}, ruins rock/ridge min ${stats.splitMinRuinsRR.toFixed(3)} (clean-base thresholds 0.42 passed)`);
console.log(`    citadel always-open shoals min ${stats.citadelOpenMin}; crossings min: split ${stats.splitCrossMin}, triple ${stats.tripleCrossMin}, marsh ${stats.marshCrossMin}`);

// ---------------------------------------------------------------------------
// [3] chooseGeo — deterministic weighted selection
// ---------------------------------------------------------------------------
{
  const fails = [];
  const f = (m) => fails.push(m);
  for (const id of GEO_IDS) {
    for (const p of PLAYERS) for (const R of RADII) {
      if (G.chooseGeo({ players: p, radius: R, seed: 123, requested: id }) !== id) f(`explicit ${id} not passed through (p${p} R${R})`);
    }
  }
  if (G.chooseGeo({ players: 4, radius: 5, seed: 7, requested: 'none' }) !== 'plain') f("requested 'none' must mean plain");
  if (G.chooseGeo({ players: 4, radius: 5, seed: 7, requested: 'plain' }) !== 'plain') f("requested 'plain' failed");
  const a = G.chooseGeo({ players: 3, radius: 5, seed: 99, requested: 'random' });
  const b = G.chooseGeo({ players: 3, radius: 5, seed: 99, requested: 'random' });
  if (a !== b || !GEO_IDS.includes(a)) f('random choice not deterministic / invalid');
  if (G.chooseGeo({ players: 3, radius: 5, seed: 99 }) !== a) f('missing requested should behave like random');
  const unknown = G.chooseGeo({ players: 3, radius: 5, seed: 99, requested: 'not-a-template' });
  if (!GEO_IDS.includes(unknown)) f('unknown requested should fall back to random');

  // distribution: 1000 seeds per selected combo
  const dist = {};
  for (const [p, R, N] of [[2, 4, 1000], [3, 5, 1000], [4, 6, 1000], [6, 7, 1000]]) {
    const cnt = {}; for (const id of GEO_IDS) cnt[id] = 0;
    for (let s = 0; s < N; s++) cnt[G.chooseGeo({ players: p, radius: R, seed: 0x900000 + s * 7919, requested: 'random' })]++;
    dist[`${p}p/R${R}`] = cnt;
    for (const id of GEO_IDS) if (cnt[id] === 0) f(`random ${p}p R${R}: ${id} never selected in ${N} seeds`);
    if (cnt.plain === 0) f(`random ${p}p R${R}: no-river plain not retained`);
    const sumCnt = sum(Object.values(cnt));
    if (sumCnt !== N) f('random choice count mismatch');
  }
  const d24 = dist['2p/R4'], d35 = dist['3p/R5'], d67 = dist['6p/R7'];
  if (d24.split <= d24.marsh) f('2p R4: split should outweigh marsh');
  if (d24.plain < 150) f('2p R4: plain share too low ' + d24.plain);
  if (d24.split < 300) f('2p R4: split share too low ' + d24.split);
  if (d24.marsh > 150) f('2p R4: marsh share too high ' + d24.marsh);
  if (d67.marsh < 200) f('6p R7: marsh should be common (' + d67.marsh + ')');
  if (d67.plain < 80) f('6p R7: plain share too low (' + d67.plain + ')');
  if (d35.triple < 200) f('3p R5: triple should be common (' + d35.triple + ')');
  // marsh more common on larger maps than small ones
  let m4 = 0, m6 = 0;
  for (let s = 0; s < 1000; s++) {
    if (G.chooseGeo({ players: 3, radius: 4, seed: 0xabc000 + s * 131, requested: 'random' }) === 'marsh') m4++;
    if (G.chooseGeo({ players: 3, radius: 6, seed: 0xabc000 + s * 131, requested: 'random' }) === 'marsh') m6++;
  }
  if (!(m6 > m4 * 2)) f(`marsh should be clearly more common at r>=5 (r4=${m4}, r6=${m6})`);
  console.log('\n[3] chooseGeo: random distributions');
  for (const [k, v] of Object.entries(dist)) console.log(`    ${k}: ${GEO_IDS.map(id => id + '=' + v[id]).join(' ')}`);
  console.log(`    marsh frequency r4=${m4}/1000 vs r6=${m6}/1000`);
  if (fails.length) failures.push(...fails.map(x => 'chooseGeo: ' + x));
}

// ---------------------------------------------------------------------------
// [4] Legacy maps, reserved cells, existing special terrain, reserved + spawns
// ---------------------------------------------------------------------------
{
  const fail = m => failures.push('edge: ' + m);
  // legacy occupied river/bridge/swell/broken cells must be normalised to plain,
  // while genuine special terrain and reserved cells are preserved.
  for (const geo of ['plain', 'split', 'triple', 'citadel', 'marsh']) {
    const R = 5;
    const base = plainBase(R);
    const legacy = ['2,-1', '2,0', '1,1', '-2,1', '-2,0'];
    const types = ['river', 'bridge', 'swell', 'broken', 'river'];
    legacy.forEach((k, i) => { base[k] = types[i]; });
    base['3,-1'] = 'rock'; base['-3,1'] = 'wood'; base['0,3'] = 'well';
    const before = JSON.stringify(base);
    let plan;
    try { plan = G.plan({ radius: R, seed: fnv(['legacy', geo]), geo, players: 4, map: base, reserved: new Set(['0,0']), field: 2 }); }
    catch (e) { fail(`legacy ${geo} threw: ${e.message}`); continue; }
    if (JSON.stringify(base) !== before) fail(`legacy ${geo}: input mutated`);
    const legacyLeft = Object.keys(plan.map).filter(k => ['river', 'swell', 'bridge', 'broken'].includes(plan.map[k]));
    if (legacyLeft.length) fail(`legacy ${geo}: occupied legacy tiles remain: ${legacyLeft.join(',')}`);
    for (const [k, t] of [['3,-1', 'rock'], ['-3,1', 'wood'], ['0,3', 'well']]) if (plan.map[k] !== t) fail(`legacy ${geo}: special ${k}=${t} became ${plan.map[k]}`);
    if (plan.map['0,0'] !== 'center') fail(`legacy ${geo}: center changed`);
    if (!plan.edges || plan.geo !== geo) fail(`legacy ${geo}: fell back / missing edges`);
    const rep = G.validatePlan(plan, { map: base, reservedSet: new Set(['0,0']), players: 4, radius: R, minSpawnGap: 3 });
    if (!rep.ok) fail(`legacy ${geo}: validate ${rep.errors.slice(0, 3).join(' | ')}`);
    const audit = auditPlan(plan, { base, reserved: new Set(['0,0']), baseKind: 'legacy', players: 4, radius: R, field: 2, tag: 'legacy-' + geo });
    if (audit.errors.length) fail(`legacy ${geo}: audit ${audit.errors.slice(0, 3).join(' | ')}`);
  }

  // reserved cells must never be repainted; extra existing specials preserved.
  for (const geo of ['plain', 'split', 'triple', 'citadel', 'marsh']) {
    const R = 5;
    const base = plainBase(R);
    base['2,0'] = 'inn'; base['-2,0'] = 'echo'; base['1,2'] = 'ridge';
    const reserved = new Set(['0,0', '3,0', '0,3', '-3,0', '0,-3', '3,-3', '-3,3', '2,-1']);
    for (const k of reserved) if (k !== '0,0' && !['inn', 'echo', 'ridge'].includes(base[k])) base[k] = 'plain';
    let plan;
    try { plan = G.plan({ radius: R, seed: fnv(['reserved', geo]), geo, players: 4, map: base, reserved, field: 3 }); }
    catch (e) { fail(`reserved ${geo} threw: ${e.message}`); continue; }
    for (const k of reserved) {
      const want = k === '0,0' ? 'center' : base[k];
      if (plan.map[k] !== want) fail(`reserved ${geo}: ${k} ${want} -> ${plan.map[k]}`);
    }
    for (const [k, t] of [['2,0', 'inn'], ['-2,0', 'echo'], ['1,2', 'ridge']]) if (plan.map[k] !== t) fail(`reserved ${geo}: special ${k} overwritten`);
    const rep = G.validatePlan(plan, { map: base, reservedSet: reserved, players: 4, radius: R, minSpawnGap: 3 });
    if (!rep.ok) fail(`reserved ${geo}: validate ${rep.errors.slice(0, 3).join(' | ')}`);
    const audit = auditPlan(plan, { base, reserved, baseKind: 'special', players: 4, radius: R, field: 3, tag: 'reserved-' + geo });
    if (audit.errors.length) fail(`reserved ${geo}: audit ${audit.errors.slice(0, 3).join(' | ')}`);
  }
  console.log('\n[4] edge inputs: legacy occupied river/bridge cells, reserved cells, pre-existing specials — checked for all 5 templates');
}

// ---------------------------------------------------------------------------
// [5] Determinism & requested/random geo semantics
// ---------------------------------------------------------------------------
{
  const fail = m => failures.push('determinism: ' + m);
  for (let i = 0; i < 6; i++) {
    const geo = GEO_IDS[i % GEO_IDS.length];
    const players = PLAYERS[i % PLAYERS.length];
    const radius = RADII[(i + 1) % RADII.length];
    const field = FIELDS[i % 3];
    const seed = fnv(['det', i, geo]);
    const base = i % 2 ? plainBase(radius) : gameBase(radius, seed, field);
    const cfg = { radius, seed, geo, players, map: base, reserved: new Set(['0,0']), field };
    const p1 = G.plan(cfg);
    const p2 = G.plan({ ...cfg, map: { ...base } });
    if (JSON.stringify(p1) !== JSON.stringify(p2)) fail(`same inputs differ (${geo} p${players} R${radius})`);
    const p3 = G.plan({ ...cfg, seed: (seed ^ 0x9e3779b9) >>> 0 });
    if (JSON.stringify(p1.map) === JSON.stringify(p3.map) && JSON.stringify(p1.edges) === JSON.stringify(p3.edges)) fail(`different seeds produced identical map (${geo})`);
  }
  // plan(geo:'random') / omitted geo must use chooseGeo and report it
  for (let i = 0; i < 8; i++) {
    const players = PLAYERS[i % PLAYERS.length], radius = RADII[(i + 2) % RADII.length];
    const seed = fnv(['plan-random', i]);
    const base = plainBase(radius);
    const want = G.chooseGeo({ players, radius, seed, requested: 'random' });
    const p = G.plan({ radius, seed, geo: 'random', players, map: base, reserved: new Set(['0,0']), field: 1 });
    if (p.geo !== want) fail(`plan(geo:'random') picked ${p.geo}, chooseGeo said ${want}`);
    if (p.meta.requested !== 'random') fail(`plan(geo:'random') meta.requested=${p.meta.requested}`);
    if (p.meta.fallback) fail('plan(geo:"random") fell back');
  }
  console.log('\n[5] determinism: repeated calls identical, different seeds differ, plan(geo:"random") uses chooseGeo');
}

// ---------------------------------------------------------------------------
// [6] Performance assertion (>=1000 map generation target < 10s)
// ---------------------------------------------------------------------------
{
  const targetMs = 10000;
  const perMapBudget = targetMs / MATRIX_COUNT;
  console.log(`\n[6] performance: ${MATRIX_COUNT} plan() calls in ${stats.genMs.toFixed(0)} ms (avg ${(stats.genMs / MATRIX_COUNT).toFixed(2)} ms, budget ${perMapBudget.toFixed(2)} ms/map for <10 s / 1000 maps)`);
  if (stats.genMs >= targetMs) failures.push(`performance: ${MATRIX_COUNT} maps took ${stats.genMs.toFixed(0)} ms >= ${targetMs} ms`);
  if (stats.genMaxMs > 500) failures.push(`performance: single map took ${stats.genMaxMs.toFixed(1)} ms (>500 ms)`);
}

// ---------------------------------------------------------------------------
// Finish
// ---------------------------------------------------------------------------
const elapsed = hrtimeMs(T0);
if (failures.length) {
  console.error(`\nFAILED: ${failures.length} problem(s):`);
  for (const f of failures.slice(0, 30)) console.error('  - ' + f);
  process.exitCode = 1;
} else {
  assert(stats.maps >= 1000, 'need >=1000 audited maps, got ' + stats.maps);
  for (const p of PLAYERS) assert(stats.byPlayers[p] > 0, 'no maps for ' + p + ' players');
  for (const r of RADII) assert(stats.byRadius[r] > 0, 'no maps for radius ' + r);
  for (const g of GEO_IDS) assert(stats.byGeo[g] > 0, 'no maps for ' + g);
  assert(stats.finaleBad === 0, 'finale bad discs');
  console.log(`\nPASS — ${stats.maps} maps audited independently, 0 failures; ${MATRIX_COUNT} plan() calls in ${stats.genMs.toFixed(0)} ms; total test time ${(elapsed / 1000).toFixed(1)} s`);
}
