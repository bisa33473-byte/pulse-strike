#!/usr/bin/env node
'use strict';
/*
 * Pulse Strike V8.2.0 — boundary core QA (independent, read-only against ../script.js).
 *
 *   node tests/boundary-core82.cjs
 *
 * Covers:
 *   - edgeId / edgeEnds canonical, undirected, invalid handling
 *   - edgeInfo state matrix (normal/river/shoal/flood/wood/stone/damaged/broken/lost/invalid)
 *   - rain=3, storm=4, normal=2 shoal surcharge; flood shoal closes on high water
 *   - entry / routes AP with bridges, shoals, forest, slide/sneak/dash/rush/heal/aid
 *   - walk re-validation against real state/AP; crossedEdges / crossedShoal
 *   - meleeConnected + cross-river shooting / cross-river spike
 *   - shoal water sound through hunt/hear and quick/listen (sneak cannot stay silent)
 *   - view/watch edge & bridgeHp filtering, known-but-not-visible memory
 *   - protocol 94 (free/team) / 93 (coop), old 88/89 rejected
 *   - legacy tile maps without boundary edges still follow old terrain rules
 *   - finaleCounts current vs worst, fracture >=14 & no bridge-only lifeline, makeRift, evacuate
 *
 * Only tests/boundary-core82.cjs is written by this test. No engine file is modified.
 * Synthetic boards are built after create/start, so geology.js is not required for the fixtures
 * (rules.geo = 'none' keeps the base map plain; tests never count on random spawns).
 *
 * Contract interpretation notes:
 *   - The contract's meleeConnected bullet mentions "未涨水浅滩为 true" but its bold rule says
 *     shoal melee is forbidden; per lead decision this test expects shoal => false.
 *   - "known-but-not-visible uses memory": view.bridgeHp must use last-seen memory, never the
 *     live value. The same no-hidden-leak rule is asserted for end-state replay rows: with no
 *     per-round visibility history, player-view history must omit `edgeHp` values that were
 *     never visible to that player (see the last view test; the engine now drops row.edgeHp
 *     from player-view history).
 *   - waterInfo(view) must agree with the view's published waterNext / waterState.next. Views
 *     carry no `seasons`, so waterInfo prefers waterLevel/waterNext/waterState on a view.
 */

const assert = require('node:assert/strict');
const F = require('../script.js');
const NET = require('../network.js');

let passed = 0;
let failed = 0;
let currentTest = '';
const failures = [];

function test(name, fn) {
  currentTest = name;
  try {
    fn();
    passed++;
    console.log('ok ' + String(passed + failed).padStart(2, '0') + ' - ' + name);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error('not ok ' + String(passed + failed).padStart(2, '0') + ' - ' + name);
    const text = String((err && err.stack) || err);
    console.error(text.split('\n').slice(0, 16).map(line => '    ' + line).join('\n'));
  }
}
function section(title) { console.log('\n== ' + title + ' =='); }

// ---------------------------------------------------------------------------
// Deterministic fixture helpers
// ---------------------------------------------------------------------------
const TOKENS = ['a', 'b', 'c', 'd', 'e', 'f'];
let rngSeed = 0;
function resetRandom(seed) {
  rngSeed = seed >>> 0;
  Math.random = () => ((rngSeed = (Math.imul(rngSeed, 1664525) + 1013904223) >>> 0) / 4294967296);
}
function makeGame(n, { mode = 'free', pace = 'quick', seed = 12345 } = {}) {
  resetRandom(seed);
  const g = F.create(mode, '甲', 'a');
  Object.assign(g.rules, {
    pace, fog: false, scan: false, sky: false, woods: false, burn: false, core: 'off',
    tracks: false, snare: false, geo: 'none', sentry: false, spread: false, intercept: false,
    precise: true, area: true, shade: true, reach: true,
  });
  g.bless = false;
  for (let i = 1; i < n; i++) F.apply(g, TOKENS[i], { type: 'join', name: '乙丙丁戊己'[i - 1] });
  for (let i = 1; i < n; i++) {
    F.apply(g, TOKENS[i], { type: 'ready', value: true, session: g.session, configRev: g.configRev || 0 });
  }
  g.layout = 1;
  F.apply(g, 'a', { type: 'start', session: g.session, configRev: g.configRev || 0 });
  assert.equal(g.state, 'fight', 'fixture start should enter fight');
  return g;
}
/**
 * Overwrite the started game with a synthetic, fully plain board + chosen edges/tiles.
 * Clears hazards/finale/economy so tests only see what they injected.
 */
function flatBoard(g, { edges = {}, bridgeHp = {}, tiles = {}, lost = {}, fall = null, hasten = [] } = {}) {
  for (const k of Object.keys(g.base)) { g.base[k] = 'plain'; g.map[k] = 'plain'; }
  for (const [k, t] of Object.entries(tiles)) {
    if (g.base[k] === undefined) throw new Error('fixture tile on unknown cell ' + k);
    g.base[k] = t; g.map[k] = t;
  }
  g.edges = { ...edges };
  g.bridgeHp = { ...bridgeHp };
  g.works = {}; g.lost = { ...lost }; g.fall = fall; g.hasten = hasten ? [...hasten] : []; g.rift = null;
  g.finaleCenter = null; g.finaleName = ''; g.finaleTurn = 0; g.finaleCells = null; g.finaleMap = null; g.finale = null;
  g.readyAt = {}; g.burned = {}; g.seasons = []; g.weather = '';
  g.waterLevel = 'normal'; g.waterNext = 'normal'; g.water = false; g.waterState = F.waterInfo(g);
  g.history = []; g.chat = []; g.taken = null; g.prize = null; g.future = null; g.choosing = false; g.clues = [];
  return g;
}
/** Replace unit combat state, gives every unit full knowledge of the synthetic board. */
function setUnits(g, specs) {
  assert.equal(specs.length, g.units.length, 'setUnits needs one spec per unit');
  const cells = Object.keys(g.base);
  g.units.forEach((u, i) => {
    const s = specs[i] || {};
    Object.assign(u, {
      hp: s.hp ?? 8, max: s.max ?? 8, ap: s.ap ?? 4, ammo: s.ammo ?? 3, shield: s.shield ?? 0,
      pos: s.pos ?? u.pos,
    });
    u.seen = [...cells];
    u.knownMap = { ...g.map };
    u.knownEdges = { ...(g.edges || {}) };
    u.bridgeMemory = {};
    for (const [id, rec] of Object.entries(g.edges || {})) {
      if (rec.type === 'wood' || rec.type === 'stone') u.bridgeMemory[id] = F.bridgeHpAt(g, id);
    }
    Object.assign(u, {
      read: {}, memory: {}, news: [], order: null, last: '', lastHealRound: 0, cd: 0, predictAt: 0,
      skillCD: 0, cool: 0, directHit: false, healStrain: false, exhaustOffset: false, damageParts: [],
      hidden: false, silent: false, veil: 0, revived: false, charged: 0, heat: 0, watch: 0, watchCell: null,
      trail: [], trace: [], signals: [], lastSound: [], listen: false, blind: false, core: null, branches: [],
      focused: false, scan: 0, beam: null, evade: false, escapeCD: 0, reveal: false, decoy: '', fleeing: [],
      trip: null, aim: null, attack: 0, sources: [], hits: 0, damage: 0, cover: 0, extra: 0, restore: 0,
      dodged: false, note: '', grade: '', marks: [], edgeHit: 0, edge: null, repairEdge: null, fromIds: [],
      observed: {}, rushed: false,
    });
    delete u.stats;
  });
  return g;
}
function attempt(fn) {
  try { return { ok: true, value: fn() }; } catch (err) { return { ok: false, message: String((err && err.message) || err) }; }
}
/** Submit all living human orders through the public apply path (last one resolves). */
function submit(g, orders, sequence = null) {
  const round = g.round;
  const living = g.units.filter(u => u.hp > 0 && !u.ai);
  for (const u of living) assert.ok(orders[u.id], 'missing order for P' + u.id + ' at round ' + round);
  const list = sequence ? sequence.map(id => g.units.find(u => u.id === id)) : living;
  for (const u of list) {
    const checked = F.check(g, u, orders[u.id]);
    F.apply(g, u.token, { type: 'order', session: g.session, round, order: checked });
  }
  const rec = g.history[g.history.length - 1];
  assert.ok(rec && rec.r === round, 'round ' + round + ' did not resolve');
  return rec;
}
const E = (a, b) => F.edgeId(a, b);
const set = arr => new Set(arr);
const sameSet = (a, b) => { assert.equal(a.size, b.size, 'set sizes'); for (const x of a) assert.ok(b.has(x), 'missing ' + x); };

/**
 * Minimal engine-shaped state for the pure Frontier API. No started game needed and no
 * geology.js dependency. `round`/`seasons`/`weather` drive weatherAt/waterAt.
 */
function state(opts = {}) {
  const map = { ...(opts.map || {}) };
  return {
    round: opts.round ?? 1,
    seasons: opts.seasons ? opts.seasons.map(s => ({ ...s })) : [],
    weather: opts.weather ?? '',
    edges: { ...(opts.edges || {}) },
    bridgeHp: { ...(opts.bridgeHp || {}) },
    lost: { ...(opts.lost || {}) },
    map,
    base: { ...map },
  };
}

/**
 * Corridor board: only 0,0..4,0 are walkable (the rest is peak). This makes
 * one chosen boundary the only possible crossing for routes()/check()/walk().
 */
function corridorGame(kind, { tile = 'plain', bridgeHp, ap = 4, hp = 8, ammo = 3, pace = 'quick', seed = 700, edge = null } = {}) {
  const g = makeGame(2, { pace, seed });
  const tiles = {};
  for (const k of Object.keys(g.base)) tiles[k] = 'peak';
  for (const k of ['0,0', '1,0', '2,0', '3,0', '4,0']) tiles[k] = 'plain';
  if (tile !== 'plain') tiles['1,0'] = tile;
  const edges = {};
  const rec = edge || (kind ? { type: kind } : null);
  if (rec) edges[E('0,0', '1,0')] = rec;
  const bh = {};
  if (bridgeHp != null && rec && (rec.type === 'wood' || rec.type === 'stone')) bh[E('0,0', '1,0')] = bridgeHp;
  flatBoard(g, { tiles, edges, bridgeHp: bh });
  setUnits(g, [{ pos: '0,0', ap, hp, ammo }, { pos: '4,0', ap: 4, hp: 8, ammo: 3 }]);
  return g;
}

// ===========================================================================
section('1. edgeId / edgeEnds');
// ===========================================================================
test('edgeId is canonical, undirected and accepts id / {a,b} / [a,b]', () => {
  const id = E('0,-1', '1,-1');
  assert.equal(id, '0,-1|1,-1');
  assert.equal(E('1,-1', '0,-1'), id, 'A→B and B→A are the same id');
  assert.equal(F.edgeKey('1,-1', '0,-1'), id);
  assert.equal(F.boundaryId('0,-1', '1,-1'), id);
  assert.equal(E(id), id, 'single id argument parses');
  assert.equal(E({ a: '1,-1', b: '0,-1' }), id, 'object parses');
  assert.equal(E(['1,-1', '0,-1']), id, 'array parses');
  assert.equal(E(' 0,-1 ', ' 1,-1 '), id, 'whitespace is trimmed');
  assert.equal(E('0,0', '1,0'), '0,0|1,0');
  assert.equal(E('0,0', '-1,0'), '-1,0|0,0', 'string sort, not numeric');
  assert.equal(E('0,0', '0,1'), '0,0|0,1');
  // a canonical table never stores the reverse record
  const edges = {};
  for (const [a, b] of [['0,0', '1,0'], ['1,0', '0,0'], ['0,0', '0,1'], ['1,0', '2,0'], ['2,0', '1,0']]) {
    const e = E(a, b); edges[e] = { type: 'river' };
  }
  assert.deepEqual(Object.keys(edges).sort(), ['0,0|0,1', '0,0|1,0', '1,0|2,0']);
  for (const eid of Object.keys(edges)) assert.equal(E(eid), eid);
});

test('edgeId rejects invalid / same-cell / non-adjacent pairs; edgeEnds mirrors', () => {
  for (const bad of [
    ['0,0', '0,0'], ['0,0', '2,0'], ['0,0', '1,1'], ['0,0', '0,2'], ['0,0', '3,-1'],
    ['0,0', ''], ['', '0,0'], ['x,y', '0,0'], [null, '0,0'], [undefined, undefined], ['0,0', 7],
  ]) {
    assert.equal(E(bad[0], bad[1]), '', 'edgeId(' + bad[0] + ',' + bad[1] + ') must be empty');
  }
  assert.equal(E('0,0'), '');
  assert.equal(E('not-an-id'), '');
  assert.equal(E('0,0|2,0'), '', 'non-adjacent id parses but fails adjacency');
  assert.equal(E('0,0|0,0'), '');
  // six legal neighbours of 0,0
  for (const n of ['1,0', '0,1', '-1,1', '-1,0', '0,-1', '1,-1']) assert.equal(F.edgeId('0,0', n), E('0,0', n));
  // edgeEnds
  assert.deepEqual(F.edgeEnds('1,0|0,0'), ['0,0', '1,0']);
  assert.deepEqual(F.edgeEnds('0,0|1,0'), ['0,0', '1,0']);
  assert.deepEqual(F.edgeEnds(' -1,1 | 0,0 '), ['-1,1', '0,0']);
  for (const bad of ['', '0,0', 'garbage', '0,0|0,0', '0,0|2,0', '0,0|1,0|2,0', '0,0|', '|0,0', 'a|b', null, undefined, 5]) {
    assert.equal(F.edgeEnds(bad), null, 'edgeEnds(' + String(bad) + ')');
  }
});

// ===========================================================================
section('2. edgeInfo state matrix');
// ===========================================================================
const HUB_EDGES = () => ({
  [E('0,0', '1,0')]: { type: 'river' },
  [E('0,0', '0,1')]: { type: 'shoal', flood: false },
  [E('0,0', '-1,1')]: { type: 'shoal', flood: true },
  [E('0,0', '-1,0')]: { type: 'wood' },
  [E('0,0', '0,-1')]: { type: 'stone' },
});
const HUB_BRIDGES = () => ({ [E('0,0', '0,-1')]: 3 });

test('edgeInfo: normal, river, shoal/flood shoal, intact/damaged/broken bridges', () => {
  const g = state({ edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES() });
  let i = F.edgeInfo(g, '0,0', '1,-1'); // no record => normal
  assert.deepEqual(i, {
    id: '0,0|1,-1', a: '0,0', b: '1,-1', kind: 'normal', baseType: 'normal', hp: 0, maxHp: 0,
    damaged: false, broken: false, passable: true, cost: 0, blocked: false, reason: '',
    flood: false, weather: '', waterLevel: 'normal', endpointLost: false,
  });
  i = F.edgeInfo(g, '0,0', '1,0'); // river
  assert.equal(i.kind, 'river'); assert.equal(i.baseType, 'river');
  assert.equal(i.passable, false); assert.equal(i.cost, Infinity); assert.equal(i.blocked, true);
  assert.equal(i.reason, 'river'); assert.equal(i.maxHp, 0); assert.equal(i.broken, false);
  i = F.edgeInfo(g, '0,0', '0,1'); // open shoal
  assert.equal(i.kind, 'shoal'); assert.equal(i.baseType, 'shoal'); assert.equal(i.flood, false);
  assert.equal(i.passable, true); assert.equal(i.cost, 2); assert.equal(i.blocked, false); assert.equal(i.reason, '');
  assert.equal(i.hp, 0); assert.equal(i.maxHp, 0);
  i = F.edgeInfo(g, '0,0', '-1,1'); // flood shoal, normal water
  assert.equal(i.kind, 'shoal'); assert.equal(i.flood, true); assert.equal(i.passable, true);
  assert.equal(i.cost, 2); assert.equal(i.reason, '');
  i = F.edgeInfo(g, '0,0', '-1,0'); // wood, default hp 2
  assert.equal(i.kind, 'wood'); assert.equal(i.baseType, 'wood'); assert.equal(i.hp, 2); assert.equal(i.maxHp, 2);
  assert.equal(i.damaged, false); assert.equal(i.broken, false); assert.equal(i.passable, true);
  assert.equal(i.cost, 0); assert.equal(i.blocked, false); assert.equal(i.reason, '');
  assert.equal(i.endpointLost, false);
  i = F.edgeInfo(g, '0,0', '0,-1'); // stone damaged 3/4
  assert.equal(i.kind, 'stone'); assert.equal(i.baseType, 'stone'); assert.equal(i.hp, 3); assert.equal(i.maxHp, 4);
  assert.equal(i.damaged, true); assert.equal(i.broken, false); assert.equal(i.passable, true); assert.equal(i.cost, 0);
  // damaged wood still passable, cost 0
  g.bridgeHp[E('0,0', '-1,0')] = 1;
  i = F.edgeInfo(g, '0,0', '-1,0');
  assert.equal(i.kind, 'wood'); assert.equal(i.damaged, true); assert.equal(i.passable, true); assert.equal(i.cost, 0);
  // broken wood: dynamic kind broken, static baseType wood, not passable
  g.bridgeHp[E('0,0', '-1,0')] = 0;
  i = F.edgeInfo(g, '0,0', '-1,0');
  assert.equal(i.kind, 'broken'); assert.equal(i.baseType, 'wood'); assert.equal(i.hp, 0); assert.equal(i.maxHp, 2);
  assert.equal(i.damaged, false); assert.equal(i.broken, true); assert.equal(i.passable, false);
  assert.equal(i.cost, Infinity); assert.equal(i.blocked, true); assert.equal(i.reason, 'broken');
  // broken stone
  g.bridgeHp[E('0,0', '0,-1')] = 0;
  i = F.edgeInfo(g, '0,0', '0,-1');
  assert.equal(i.kind, 'broken'); assert.equal(i.baseType, 'stone'); assert.equal(i.hp, 0); assert.equal(i.maxHp, 4);
  assert.equal(i.broken, true); assert.equal(i.passable, false); assert.equal(i.cost, Infinity); assert.equal(i.reason, 'broken');
  // blocked always mirrors !passable on every state above
  for (const id of Object.values(g.edges)) { void id; }
  for (const pair of [['0,0', '1,-1'], ['0,0', '1,0'], ['0,0', '0,1'], ['0,0', '-1,1'], ['0,0', '-1,0'], ['0,0', '0,-1']]) {
    const s = F.edgeInfo(g, pair[0], pair[1]);
    assert.equal(s.blocked, !s.passable, 'blocked mirrors passable for ' + s.id);
  }
});

test('bridgeHp defaults to max, clamps out-of-range values, broken only from hp<=0', () => {
  const id = E('0,0', '-1,0');
  const g = state({ edges: { [id]: { type: 'wood' }, [E('0,0', '0,-1')]: { type: 'stone' } } });
  assert.equal(F.bridgeHpAt(g, id), 2, 'missing entry defaults to max');
  assert.equal(F.bridgeHpAt(g, E('0,0', '0,-1')), 4);
  assert.equal(F.bridgeMaxFor(g, id), 2);
  assert.equal(F.bridgeMaxFor(g, E('0,0', '1,0')), 0);
  g.bridgeHp[id] = 99;
  assert.equal(F.bridgeHpAt(g, id), 2, 'over-max clamps to max');
  g.bridgeHp[id] = -5;
  assert.equal(F.bridgeHpAt(g, id), 0, 'negative clamps to 0');
  assert.equal(F.edgeInfo(g, '0,0', '-1,0').broken, true);
  g.bridgeHp[id] = 0;
  assert.equal(F.edgeInfo(g, '0,0', '-1,0').broken, true);
  g.bridgeHp[id] = 0.5;
  assert.equal(F.edgeInfo(g, '0,0', '-1,0').broken, false, 'positive fractional hp is damaged, not broken');
  assert.equal(F.edgeInfo(g, '0,0', '-1,0').damaged, true);
  g.bridgeHp = undefined;
  assert.equal(F.bridgeHpAt(g, id), 2, 'missing bridgeHp table behaves as default max');
  assert.equal(F.edgeInfo(g, '0,0', '-1,0').hp, 2);
  const v = { ...state({ edges: { [id]: { type: 'stone' } } }), bridgeHp: { [id]: 1 } };
  assert.equal(F.edgeInfo(v, '0,0', '-1,0').hp, 1, 'edgeInfo accepts a view-shaped object');
});

test('endpoint collapse overrides passability but leaves g.edges records intact', () => {
  const edges = HUB_EDGES();
  const g = state({ edges, bridgeHp: HUB_BRIDGES(), lost: { '0,0': 1 } });
  // normal edge
  let i = F.edgeInfo(g, '0,0', '1,-1');
  assert.equal(i.kind, 'normal'); assert.equal(i.endpointLost, true); assert.equal(i.passable, false);
  assert.equal(i.cost, Infinity); assert.equal(i.blocked, true); assert.equal(i.reason, 'collapsed');
  // river
  i = F.edgeInfo(g, '0,0', '1,0');
  assert.equal(i.kind, 'river'); assert.equal(i.endpointLost, true); assert.equal(i.passable, false);
  assert.equal(i.reason, 'collapsed'); assert.equal(i.cost, Infinity);
  // shoal & flood shoal
  i = F.edgeInfo(g, '0,0', '0,1');
  assert.equal(i.endpointLost, true); assert.equal(i.passable, false); assert.equal(i.reason, 'collapsed');
  i = F.edgeInfo(g, '0,0', '-1,1');
  assert.equal(i.flood, true); assert.equal(i.endpointLost, true); assert.equal(i.passable, false); assert.equal(i.reason, 'collapsed');
  // intact bridge: static kind kept, but not passable
  i = F.edgeInfo(g, '0,0', '-1,0');
  assert.equal(i.kind, 'wood'); assert.equal(i.baseType, 'wood'); assert.equal(i.hp, 2); assert.equal(i.broken, false);
  assert.equal(i.endpointLost, true); assert.equal(i.passable, false); assert.equal(i.cost, Infinity);
  assert.equal(i.blocked, true); assert.equal(i.reason, 'collapsed');
  // broken bridge at a collapsed endpoint
  g.bridgeHp[E('0,0', '-1,0')] = 0;
  i = F.edgeInfo(g, '0,0', '-1,0');
  assert.equal(i.kind, 'broken'); assert.equal(i.endpointLost, true); assert.equal(i.passable, false);
  assert.equal(i.reason, 'collapsed'); assert.equal(i.cost, Infinity);
  // the records were not deleted or rewritten
  assert.deepEqual(g.edges, edges);
  assert.deepEqual(g.lost, { '0,0': 1 });
  // lost only on the other endpoint has same effect
  const g2 = state({ edges, lost: { '1,-1': 1 } });
  assert.equal(F.edgeInfo(g2, '0,0', '1,-1').endpointLost, true);
  assert.equal(F.edgeInfo(g2, '0,0', '1,-1').passable, false);
  // unrelated edge unaffected
  assert.equal(F.edgeInfo(g2, '0,1', '1,1').passable, true);
});

test('edgeInfo: invalid ids return reason invalid and never throw', () => {
  const g = state({ edges: HUB_EDGES() });
  const cases = [
    () => F.edgeInfo(g, '0,0', '2,0'),
    () => F.edgeInfo(g, '0,0', '0,0'),
    () => F.edgeInfo(g, 'nope', '0,0'),
    () => F.edgeInfo(g, '0,0'),
    () => F.edgeInfo(g, '0,0|2,0'),
    () => F.edgeInfo(g, '0,0|0,0'),
    () => F.edgeInfo(g, undefined, undefined),
    () => F.edgeInfo(g, null, null),
    () => F.edgeInfo(g, '0,0', '1,0|2,0'),
  ];
  for (const fn of cases) {
    const i = fn();
    assert.equal(i.reason, 'invalid');
    assert.equal(i.passable, false);
    assert.equal(i.cost, Infinity);
    assert.equal(i.blocked, true);
    assert.equal(i.id, '');
    assert.equal(i.flood, false);
    assert.equal(i.endpointLost, false);
  }
});

test('edgeInfo accepts edge id / {a,b} / [a,b] and boundaryAt/edgeState aliases', () => {
  const g = state({ edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES() });
  const ref = F.edgeInfo(g, '0,0', '0,-1');
  for (const arg of ['0,0|0,-1', '0,-1|0,0', ' 0,0|0,-1 ', { a: '0,-1', b: '0,0' }, ['0,-1', '0,0'], '0,-1|0,0 ']) {
    assert.deepEqual(F.edgeInfo(g, arg), ref, 'single-arg form ' + JSON.stringify(arg));
  }
  assert.deepEqual(F.edgeInfo(g, '0,0', '0,-1'), ref);
  assert.deepEqual(F.edgeInfo(g, '0,-1', '0,0'), ref, 'reversed call returns same state');
  assert.deepEqual(F.boundaryAt(g, '0,0', '0,-1'), ref);
  assert.deepEqual(F.edgeState(g, '0,0|0,-1'), ref);
  assert.equal(typeof F.boundaryAt, 'function');
  assert.equal(typeof F.edgeState, 'function');
});

test('edgeAt/edgesAt: six canonical edges, current-by-default and atRound weather', () => {
  const seasons = [{ name: 'rain', r: 2, len: 1 }, { name: 'storm', r: 4, len: 2 }];
  const g = state({ edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES(), round: 1, seasons });
  const list = F.edgesAt(g, '0,0');
  assert.equal(list.length, 6);
  assert.deepEqual(list.map(e => e.kind), ['river', 'shoal', 'shoal', 'wood', 'stone', 'normal']);
  for (const e of list) { assert.equal(F.edgeId(e.a, e.b), e.id, 'canonical id'); assert.ok(e.a < e.b, 'endpoints sorted'); }
  assert.equal(new Set(list.map(e => e.id)).size, 6, 'six unique neighbor edges');
  // current round = normal
  assert.equal(F.edgeAt(g, E('0,0', '0,1')).cost, 2);
  // rain at 2: shoal +3, flood shoal closed
  let e = F.edgeAt(g, E('0,0', '0,1'), 2);
  assert.equal(e.cost, 3); assert.equal(e.weather, 'rain'); assert.equal(e.waterLevel, 'high'); assert.equal(e.passable, true);
  e = F.edgeAt(g, E('0,0', '-1,1'), 2);
  assert.equal(e.passable, false); assert.equal(e.cost, Infinity); assert.equal(e.reason, 'highwater');
  // storm at 4: shoal +4
  e = F.edgeAt(g, E('0,0', '0,1'), 4);
  assert.equal(e.cost, 4); assert.equal(e.weather, 'storm'); assert.equal(e.waterLevel, 'high');
  assert.equal(F.edgeAt(g, E('0,0', '0,1'), 5).cost, 4, 'storm season length covers round 5');
  // back to normal at 3 / 6
  assert.equal(F.edgeAt(g, E('0,0', '0,1'), 3).cost, 2);
  assert.equal(F.edgeAt(g, E('0,0', '0,1'), 3).weather, '');
  assert.equal(F.edgeAt(g, E('0,0', '-1,1'), 3).passable, true);
  e = F.edgeAt(g, E('0,0', '0,1'), 6);
  assert.equal(e.cost, 2); assert.equal(e.waterLevel, 'normal');
  // bridges are never affected by water
  for (const r of [1, 2, 4]) {
    const b = F.edgeAt(g, E('0,0', '-1,0'), r);
    assert.equal(b.passable, true); assert.equal(b.cost, 0); assert.equal(b.kind, 'wood');
  }
  // invalid id
  const bad = F.edgeAt(g, '0,0|2,0');
  assert.equal(bad.reason, 'invalid'); assert.equal(bad.passable, false); assert.equal(bad.id, '');
  // edgesAt agrees with edgeAt for every id
  for (const x of list) assert.deepEqual(F.edgesAt(g, '0,0').find(y => y.id === x.id), F.edgeAt(g, x.id));
});

test('edgePassable/entryEdgeCost/melee aliases and edgeRepairCost/bridgeInfo', () => {
  const g = state({ edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES() });
  assert.equal(F.edgePassable(g, '0,0', '1,0'), false);
  assert.equal(F.edgePassable(g, '0,0', '0,1'), true);
  assert.equal(F.entryEdgeCost(g, '0,0', '0,1'), 2);
  assert.equal(F.entryEdgeCost(g, '0,0', '-1,0'), 0);
  assert.equal(F.entryEdgeCost(g, '0,0', '1,0'), Infinity);
  assert.equal(F.meleeEdge, F.meleeConnected);
  assert.equal(F.canMeleeEdge, F.meleeConnected);
  // repair cost is static per bridge type and 0 elsewhere
  assert.equal(F.edgeRepairCost(g, E('0,0', '-1,0')), 1);
  assert.equal(F.edgeRepairCost(g, E('0,0', '0,-1')), 2);
  assert.equal(F.edgeRepairCost(g, E('0,0', '-1,1')), 0);
  assert.equal(F.edgeRepairCost(g, E('0,0', '1,-1')), 0);
  assert.equal(F.edgeRepairCost(g, 'nope'), 0);
  assert.equal(F.edgeRepairCost(g, '0,0|2,0'), 0);
  // bridgeInfo
  let b = F.bridgeInfo(g, E('0,0', '-1,0'));
  assert.equal(b.id, E('0,0', '-1,0'));
  assert.equal(b.kind, 'wood'); assert.equal(b.type, 'wood'); assert.equal(b.hp, 2); assert.equal(b.maxHp, 2);
  assert.equal(b.damaged, false); assert.equal(b.broken, false); assert.equal(b.editable, false);
  assert.deepEqual(b.endpoints, ['-1,0', '0,0']);
  assert.match(b.label, /木桥/); assert.match(b.label, /2\/2/);
  b = F.bridgeInfo(g, E('0,0', '0,-1')); // stone 3/4
  assert.equal(b.kind, 'stone'); assert.equal(b.type, 'stone'); assert.equal(b.hp, 3); assert.equal(b.maxHp, 4);
  assert.equal(b.damaged, true); assert.equal(b.broken, false); assert.equal(b.editable, true);
  assert.match(b.label, /石桥/); assert.match(b.label, /3\/4/);
  g.bridgeHp[E('0,0', '-1,0')] = 0;
  b = F.bridgeInfo(g, E('0,0', '-1,0'));
  assert.equal(b.kind, 'broken'); assert.equal(b.broken, true); assert.equal(b.damaged, false);
  assert.equal(b.editable, true, 'a broken bridge can be repaired');
  assert.match(b.label, /已断/);
  g.lost['0,0'] = 1;
  b = F.bridgeInfo(g, E('0,0', '-1,0'));
  assert.equal(b.editable, false, 'collapsed endpoint blocks repair');
  assert.equal(b.endpointLost, true);
  assert.equal(F.bridgeInfo(g, E('0,0', '0,1')), null, 'shoal has no bridgeInfo');
  assert.equal(F.bridgeInfo(g, E('0,0', '1,-1')), null, 'normal edge has no bridgeInfo');
  assert.equal(F.bridgeInfo(g, 'nope'), null);
  assert.equal(F.bridgeInfo(g, '0,0|2,0'), null);
});

// ===========================================================================
section('3. weather / water level');
// ===========================================================================
test('rain=3, storm=4, normal=2 shoal cost; flooded shoals close at high water', () => {
  const seasons = [{ name: 'rain', r: 2, len: 1 }, { name: 'storm', r: 4, len: 2 }];
  const g = state({ edges: HUB_EDGES(), round: 1, seasons });
  const open = E('0,0', '0,1'), flood = E('0,0', '-1,1');
  assert.equal(F.edgeInfo(g, open).cost, 2, 'normal open shoal');
  assert.equal(F.edgeInfo(g, open).flood, false);
  assert.equal(F.edgeInfo(g, flood).flood, true);
  assert.equal(F.edgeInfo(g, flood).passable, true, 'flooded shoal is still passable at normal water');
  assert.equal(F.edgeInfo(g, flood).cost, 2);
  // edgeAt gives the future round; _edgeInfo with optional round is not part of the contract.
  assert.equal(F.edgeAt(g, open, 2).cost, 3);
  assert.equal(F.edgeAt(g, open, 4).cost, 4);
  assert.equal(F.edgeAt(g, open, 5).cost, 4);
  const f2 = F.edgeAt(g, flood, 2);
  assert.equal(f2.passable, false); assert.equal(f2.cost, Infinity); assert.equal(f2.blocked, true);
  assert.equal(f2.reason, 'highwater'); assert.equal(f2.kind, 'shoal'); assert.equal(f2.flood, true);
  assert.equal(F.edgeAt(g, flood, 4).passable, false);
  assert.equal(F.edgeAt(g, flood, 4).reason, 'highwater');
  assert.equal(F.edgeAt(g, open, 2).passable, true, 'non-flood shoal stays passable in rain');
  assert.equal(F.edgeAt(g, open, 4).passable, true, 'non-flood shoal stays passable in storm');
  assert.equal(F.edgeAt(g, open, 3).cost, 2, 'water drops after the rain season');
  // bridges & river unaffected in storm
  const g2 = state({ edges: HUB_EDGES(), round: 4, seasons, weather: 'storm' });
  assert.equal(F.edgeInfo(g2, E('0,0', '-1,0')).passable, true);
  assert.equal(F.edgeInfo(g2, E('0,0', '-1,0')).cost, 0);
  assert.equal(F.edgeInfo(g2, E('0,0', '1,0')).reason, 'river');
  assert.equal(F.edgeInfo(g2, open).cost, 4);
});

test('weatherAt/waterAt/waterInfo expose current and next weather and water level', () => {
  const seasons = [{ name: 'rain', r: 2, len: 1 }, { name: 'storm', r: 4, len: 2 }];
  const g = state({ round: 1, seasons });
  assert.equal(F.weatherAt(g, 1), ''); assert.equal(F.waterAt(g, 1), 'normal');
  assert.equal(F.weatherAt(g, 2), 'rain'); assert.equal(F.waterAt(g, 2), 'high');
  assert.equal(F.weatherAt(g, 3), ''); assert.equal(F.waterAt(g, 3), 'normal');
  assert.equal(F.weatherAt(g, 4), 'storm'); assert.equal(F.waterAt(g, 4), 'high');
  assert.equal(F.weatherAt(g, 5), 'storm');
  // waterInfo at round 1: currently normal, next round rain
  let w = F.waterInfo(g);
  assert.equal(w.level, 'normal'); assert.equal(w.next, 'high');
  assert.equal(w.weather, ''); assert.equal(w.nextWeather, 'rain');
  assert.equal(typeof w.labels, 'object'); assert.ok(w.labels);
  // waterInfo at round 2: currently rain, next normal
  w = F.waterInfo({ ...g, round: 2, weather: 'rain' });
  assert.equal(w.level, 'high'); assert.equal(w.next, 'normal');
  assert.equal(w.weather, 'rain'); assert.equal(w.nextWeather, '');
  // at round 3: next is storm
  w = F.waterInfo({ ...g, round: 3 });
  assert.equal(w.level, 'normal'); assert.equal(w.next, 'high');
  assert.equal(w.weather, ''); assert.equal(w.nextWeather, 'storm');
  // g.weather fallback is only used for the current round
  const gf = state({ round: 5, weather: 'rain' });
  assert.equal(F.weatherAt(gf, 5), 'rain');
  assert.equal(F.waterAt(gf, 5), 'high');
  assert.equal(F.weatherAt(gf, 6), '');
  assert.equal(F.waterAt(gf, 6), 'normal');
  // unknown weather names are not high water
  assert.equal(F.waterAt({ ...gf, weather: 'mist' }, 5), 'normal');
  assert.equal(F.waterAt({ ...gf, weather: 'day' }, 5), 'normal');
});

test('prepare syncs waterLevel/waterNext/waterState/water and view mirrors it', () => {
  const g = makeGame(2, { pace: 'hunt', seed: 811 });
  flatBoard(g, {});
  g.round = 2;
  g.seasons = [{ name: 'rain', r: 2, len: 1 }, { name: 'storm', r: 4, len: 2 }];
  F.prepare(g);
  assert.equal(g.weather, 'rain');
  assert.equal(g.waterLevel, 'high');
  assert.equal(g.waterNext, 'normal');
  assert.equal(g.water, true);
  assert.equal(g.waterState.level, 'high');
  assert.equal(g.waterState.next, 'normal');
  assert.equal(g.waterState.weather, 'rain');
  let v = F.view(g, 'a');
  assert.equal(v.waterLevel, 'high'); assert.equal(v.waterNext, 'normal'); assert.equal(v.water, true);
  assert.equal(v.waterState.level, 'high'); assert.equal(v.waterState.next, 'normal');
  assert.equal(v.waterState.weather, 'rain');
  assert.ok(v.waterInfo);
  // round 3: water has dropped, next round storm rises again
  g.round = 3; F.prepare(g);
  assert.equal(g.weather, ''); assert.equal(g.waterLevel, 'normal'); assert.equal(g.waterNext, 'high'); assert.equal(g.water, false);
  assert.equal(g.waterState.nextWeather, 'storm');
  v = F.view(g, 'a');
  assert.equal(v.waterLevel, 'normal'); assert.equal(v.waterNext, 'high'); assert.equal(v.water, false);
  // round 4: storm in effect
  g.round = 4; F.prepare(g);
  assert.equal(g.weather, 'storm'); assert.equal(g.waterLevel, 'high'); assert.equal(g.water, true);
  assert.equal(g.waterState.weather, 'storm');
  assert.equal(F.edgeAt(g, E('0,0', '-1,1'), 4).weather, 'storm');
});

test('waterInfo(view) still reflects the current level for the player view', () => {
  // The view does not carry g.seasons, so only the time-independent current level is asserted here.
  const g = makeGame(2, { pace: 'hunt', seed: 812 });
  flatBoard(g, { edges: { [E('0,0', '0,1')]: { type: 'shoal', flood: false } } });
  setUnits(g, [{ pos: '4,0' }, { pos: '0,4' }]); // full knowledge so the shoal is in the view
  g.round = 2;
  g.seasons = [{ name: 'rain', r: 2, len: 2 }];
  F.prepare(g);
  const v = F.view(g, 'a');
  assert.equal(v.waterLevel, 'high');
  assert.equal(F.waterInfo(v).level, 'high');
  assert.equal(F.edgeInfo(v, '0,0', '0,1').cost, 3, 'edgeInfo on a view sees the view weather/water level');
  assert.equal(F.meleeConnected(v, '0,0', '0,1'), false, 'shoal is still not melee-connected in a view');
});

test('waterInfo(view) must agree with view.waterNext / waterState.next for the next round', () => {
  // Current round is dry; next round is rain (water rises). view() publishes the correct forecast
  // (waterNext, waterState.next); the documented waterInfo(view) helper must not contradict it.
  const g = makeGame(2, { pace: 'hunt', seed: 813 });
  flatBoard(g, { edges: { [E('0,0', '0,1')]: { type: 'shoal', flood: true } } });
  setUnits(g, [{ pos: '4,0' }, { pos: '0,4' }]);
  g.round = 2;
  g.seasons = [{ name: 'rain', r: 3, len: 1 }];
  F.prepare(g);
  assert.equal(g.waterLevel, 'normal');
  assert.equal(g.waterNext, 'high');
  const v = F.view(g, 'a');
  assert.equal(v.waterLevel, 'normal');
  assert.equal(v.waterNext, 'high');
  assert.equal(v.waterState.next, 'high');
  assert.equal(v.waterState.nextWeather, 'rain');
  const w = F.waterInfo(v);
  assert.equal(w.level, 'normal');
  assert.equal(w.next, v.waterNext, 'waterInfo(view).next must match the published next-round water level');
  assert.equal(w.nextWeather, v.waterState.nextWeather, 'waterInfo(view).nextWeather must match the published next weather');
  // the flood shoal will close next round according to the view forecast
  assert.equal(v.waterNext, 'high');
});

// ===========================================================================
section('4. edgeConnected / edgeComponents');
// ===========================================================================
const CHAIN = ['0,0', '0,1', '1,1', '1,2'];
const chainEdges = () => ({
  [E('0,0', '0,1')]: { type: 'shoal', flood: true },
  [E('0,1', '1,1')]: { type: 'shoal', flood: false },
  [E('1,1', '1,2')]: { type: 'wood' },
});

test('edgeComponents/edgeConnected: current, flooded, worst and round options', () => {
  const seasons = [{ name: 'rain', r: 2, len: 2 }];
  const g = state({ edges: chainEdges(), round: 1, seasons });
  let c = F.edgeComponents(g, CHAIN);
  assert.equal(c.length, 1); assert.equal(c[0].length, 4);
  assert.equal(F.edgeConnected(g, CHAIN).length, 4);
  // rain at round 2 closes the flood shoal
  c = F.edgeComponents(g, CHAIN, { round: 2 });
  assert.deepEqual(c.map(x => x.length), [3, 1]);
  assert.deepEqual(set(c[0]), set(['0,1', '1,1', '1,2']));
  assert.deepEqual(c[1], ['0,0']);
  assert.equal(F.edgeConnected(g, CHAIN, { round: 2 }).length, 3);
  // worst always drops bridges AND flooded shoals, even at normal water
  c = F.edgeComponents(g, CHAIN, { worst: true });
  assert.deepEqual(c.map(x => x.length), [2, 1, 1]);
  assert.deepEqual(set(c[0]), set(['0,1', '1,1']));
  assert.deepEqual(c[1], ['0,0']);
  assert.deepEqual(c[2], ['1,2']);
  assert.deepEqual(F.edgeConnected(g, CHAIN, { worst: true }), c[0]);
  // worst + round is still the worst case
  c = F.edgeComponents(g, CHAIN, { worst: true, round: 2 });
  assert.deepEqual(c.map(x => x.length), [2, 1, 1]);
  // empty / single / unknown cells
  assert.deepEqual(F.edgeComponents(g, []), []);
  assert.deepEqual(F.edgeConnected(g, []), []);
  assert.deepEqual(F.edgeConnected(g, ['0,0']), ['0,0']);
  assert.deepEqual(F.edgeConnected(g, ['0,0', '9,9']), ['0,0']);
  // no record => normal passable
  assert.deepEqual(set(F.edgeConnected(g, ['0,0', '1,-1', '1,0'])), set(['0,0', '1,-1', '1,0']));
  // determinism / largest first, stable tie order
  const a = F.edgeComponents(g, CHAIN, { round: 2 });
  const b = F.edgeComponents(g, CHAIN, { round: 2 });
  assert.deepEqual(a, b);
});

test('worst connectivity on a legacy bridge tile drops that tile; non-legacy empty edges stay geometric', () => {
  const legacy = state({
    map: { '0,0': 'plain', '1,0': 'bridge', '2,0': 'plain' },
    round: 1,
  });
  assert.equal(F.edgeComponents(legacy, ['0,0', '1,0', '2,0']).length, 1, 'legacy current geometry ignores the bridge tile');
  const w = F.edgeComponents(legacy, ['0,0', '1,0', '2,0'], { worst: true });
  assert.deepEqual(w.map(x => x.length), [1, 1], 'worst removes legacy bridge tiles');
  assert.deepEqual(w.map(x => x[0]).sort(), ['0,0', '2,0']);
  // new map without any edges is not legacy: plain cells stay connected even in worst case
  const modern = state({ map: { '0,0': 'plain', '1,0': 'plain', '2,0': 'plain' } });
  assert.equal(F.edgeComponents(modern, ['0,0', '1,0', '2,0'], { worst: true }).length, 1);
  assert.equal(F.edgeConnected(modern, ['0,0', '1,0', '2,0'], { worst: true }).length, 3);
  // but a modern bridge record between them is removed in worst
  const bridged = state({
    map: { '0,0': 'plain', '1,0': 'plain', '2,0': 'plain' },
    edges: { [E('1,0', '2,0')]: { type: 'wood' } },
  });
  assert.equal(F.edgeConnected(bridged, ['0,0', '1,0', '2,0']).length, 3);
  const bw = F.edgeComponents(bridged, ['0,0', '1,0', '2,0'], { worst: true });
  assert.deepEqual(bw.map(x => x.length), [2, 1]);
  assert.deepEqual(set(bw[0]), set(['0,0', '1,0']));
});

// ===========================================================================
section('5. entry cost');
// ===========================================================================
test('entry adds boundary cost to base terrain: shoal +2, bridge 0, forest 2 => 4', () => {
  const g = makeGame(2, { seed: 821 });
  flatBoard(g, {
    edges: HUB_EDGES(),
    bridgeHp: HUB_BRIDGES(),
    tiles: { '0,1': 'wood', '0,-1': 'wood' },
  });
  setUnits(g, [{ pos: '0,0', ap: 4 }, { pos: '4,0' }]);
  const p = g.units[0];
  assert.equal(F.entry(g, p, '0,0', '1,-1'), 1, 'normal edge to plain: base 1 + 0');
  assert.equal(F.entry(g, p, '0,0', '1,0'), Infinity, 'river edge is impassable');
  assert.equal(F.entry(g, p, '0,0', '0,1'), 4, 'shoal(2) + forest(2) = 4');
  assert.equal(F.entry(g, p, '0,0', '-1,0'), 1, 'wood bridge(0) + plain(1) = 1');
  assert.equal(F.entry(g, p, '0,0', '0,-1'), 2, 'stone bridge(0) + forest(2) = 2');
  assert.equal(F.entry(g, p, '0,0', '-1,1'), 3, 'flood shoal(2) + plain(1) = 3 at normal water');
  // component view: edge surcharge is separate from the base terrain cost
  assert.equal(F.entryEdgeCost(g, '0,0', '0,1'), 2);
  assert.equal(F.edgeInfo(g, '0,0', '0,1').cost, 2);
  // bank movement along the same side of the river has no boundary surcharge
  assert.equal(F.entry(g, p, '0,1', '1,0'), 1, 'bank adjacency not crossing river/shoal costs base only');
  // broken bridge & lost endpoints are not enterable even at plain base 1
  g.bridgeHp[E('0,0', '-1,0')] = 0;
  assert.equal(F.entry(g, p, '0,0', '-1,0'), Infinity);
  g.bridgeHp[E('0,0', '-1,0')] = 2;
  g.lost['-1,0'] = 1;
  assert.equal(F.entry(g, p, '0,0', '-1,0'), Infinity, 'lost bridge endpoint blocks entry');
  assert.equal(F.entry(g, p, '0,0', '1,-1'), 1, 'unrelated edge unaffected by endpoint loss elsewhere');
});

test('rain/storm entry cost, flooded shoal block, and bank adjacency is free', () => {
  const seasons = [{ name: 'rain', r: 2, len: 1 }, { name: 'storm', r: 4, len: 2 }];
  const g = makeGame(2, { pace: 'hunt', seed: 822 });
  flatBoard(g, {
    edges: HUB_EDGES(),
    bridgeHp: HUB_BRIDGES(),
    tiles: { '0,1': 'wood', '0,-1': 'wood' },
  });
  setUnits(g, [{ pos: '0,0', ap: 4 }, { pos: '4,0' }]);
  g.round = 2; g.seasons = seasons; g.weather = 'rain';
  const p = g.units[0];
  assert.equal(F.entry(g, p, '0,0', '0,1'), 5, 'rain: forest 2 + shoal 3 = 5');
  assert.equal(F.entry(g, p, '0,0', '-1,1'), Infinity, 'rain closes flood shoal');
  assert.equal(F.entry(g, p, '0,0', '-1,0'), 1, 'bridge unaffected by rain');
  assert.equal(F.entry(g, p, '0,0', '1,-1'), 1, 'normal unaffected by rain');
  g.round = 4; g.weather = 'storm';
  assert.equal(F.entry(g, p, '0,0', '0,1'), 6, 'storm: forest 2 + shoal 4 = 6');
  assert.equal(F.entry(g, p, '0,0', '-1,1'), Infinity);
  g.round = 3; g.weather = '';
  assert.equal(F.entry(g, p, '0,0', '0,1'), 4);
  assert.equal(F.entry(g, p, '0,0', '-1,1'), 3);
  assert.equal(F.entry(g, p, '0,1', '1,0'), 1, 'moving along the bank still ignores water');
});

// ===========================================================================
section('6. routes / AP');
// ===========================================================================
test('guard routes apply shoal/bridge/forest cost and the AP ceiling', () => {
  const g = makeGame(2, { seed: 831 });
  flatBoard(g, {
    edges: HUB_EDGES(),
    bridgeHp: HUB_BRIDGES(),
    tiles: { '0,1': 'wood', '0,-1': 'wood' },
  });
  setUnits(g, [{ pos: '0,0', ap: 4 }, { pos: '4,0' }]);
  const p = g.units[0];
  const r = F.routes(g, p, 'guard');
  const costs = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.cost]));
  assert.deepEqual(costs, { '0,0': 0, '1,-1': 1, '-1,0': 1, '0,-1': 2, '-1,1': 3, '0,1': 4 });
  assert.deepEqual(r['0,1'].path, ['0,1']);
  assert.deepEqual(r['-1,0'].path, ['-1,0']);
  // river cannot be entered directly; no other 1-step path exists
  assert.equal(r['1,0'], undefined);
  // AP ceiling: with only 2 AP, shoal(4) and forest(2)+shoal(4) drop out
  p.ap = 2;
  let r2 = F.routes(g, p, 'guard');
  assert.equal(r2['0,1'], undefined);
  assert.equal(r2['-1,1'], undefined);
  assert.ok(r2['-1,0']); assert.ok(r2['1,-1']); assert.ok(r2['0,-1']);
  p.ap = 3;
  r2 = F.routes(g, p, 'guard');
  assert.equal(r2['0,1'], undefined, '4 AP shoal cell is outside a 3 AP budget');
  assert.equal(r2['0,-1'] && r2['0,-1'].cost, 2);
  assert.equal(r2['-1,1'].cost, 3);
});

test('dash honors boundaries: can cross shoal, cannot cross river/broken/flooded shoal', () => {
  // shoal corridor (only crossing is 0,0 -> 1,0): dash 1 step = 3 AP, 2 steps = 4 AP
  let g = corridorGame('shoal', { seed: 832 });
  let p = g.units[0];
  let d = F.routes(g, p, 'dash');
  assert.equal(d['1,0'] && d['1,0'].cost, 3, 'dash pays the shoal surcharge');
  assert.deepEqual(d['1,0'].path, ['1,0']);
  assert.equal(d['2,0'] && d['2,0'].cost, 4);
  assert.equal(d['3,0'], undefined, '5 AP exceeds the dash budget');
  assert.equal(F.entry(g, p, '0,0', '1,0'), 3);
  assert.ok(F.check(g, p, { a: 'dash', to: '2,0' }));
  // river corridor: cannot cross at all
  g = corridorGame('river', { seed: 833 });
  p = g.units[0];
  d = F.routes(g, p, 'dash');
  assert.deepEqual(Object.keys(d), ['0,0']);
  assert.equal(d['1,0'], undefined);
  assert.equal(d['2,0'], undefined);
  assert.throws(() => F.check(g, p, { a: 'dash', to: '1,0' }), /无法抵达该地格/);
  // broken bridge corridor
  g = corridorGame('wood', { seed: 834, bridgeHp: 0 });
  p = g.units[0];
  d = F.routes(g, p, 'dash');
  assert.deepEqual(Object.keys(d), ['0,0']);
  // flooded shoal in rain
  g = corridorGame('shoal', { seed: 835, edge: { type: 'shoal', flood: true } });
  p = g.units[0];
  g.seasons = [{ name: 'rain', r: 1, len: 2 }]; g.weather = 'rain';
  d = F.routes(g, p, 'dash');
  assert.deepEqual(Object.keys(d), ['0,0']);
  assert.equal(F.entry(g, p, '0,0', '1,0'), Infinity);
  // intact bridge corridor: dash reaches 1..4 at 1 AP each
  g = corridorGame('wood', { seed: 836 });
  p = g.units[0];
  d = F.routes(g, p, 'dash');
  assert.equal(d['1,0'].cost, 1); assert.equal(d['2,0'].cost, 2);
  assert.equal(d['3,0'].cost, 3); assert.equal(d['4,0'].cost, 4);
  // dash route around a river is not a direct river crossing
  const hub = makeGame(2, { seed: 837 });
  flatBoard(hub, { edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES() });
  setUnits(hub, [{ pos: '0,0', ap: 4 }, { pos: '4,0' }]);
  const across = F.routes(hub, hub.units[0], 'dash')['1,0'];
  assert.ok(across, 'other side is still reachable by going around');
  assert.deepEqual(across.path, ['1,-1', '1,0'], 'river edge 0,0|1,0 was not used; detour around the bank');
  assert.equal(across.cost, 2);
});

test('slide may use normal/bridge but never shoal or river', () => {
  // shoal corridor
  let g = corridorGame('shoal', { seed: 841 });
  let p = g.units[0];
  assert.deepEqual(F.routes(g, p, 'slide'), {});
  assert.throws(() => F.check(g, p, { a: 'slide', to: '1,0' }), /无法抵达该地格/);
  // river corridor
  g = corridorGame('river', { seed: 842 });
  p = g.units[0];
  assert.deepEqual(F.routes(g, p, 'slide'), {});
  assert.throws(() => F.check(g, p, { a: 'slide', to: '1,0' }), /无法抵达该地格/);
  // broken bridge corridor
  g = corridorGame('wood', { seed: 843, bridgeHp: 0 });
  p = g.units[0];
  assert.deepEqual(F.routes(g, p, 'slide'), {});
  // intact bridge corridor: slide = 2 AP fee + 1 AP entry = 3
  g = corridorGame('wood', { seed: 844 });
  p = g.units[0];
  let s = F.routes(g, p, 'slide');
  assert.equal(s['1,0'] && s['1,0'].cost, 3);
  assert.equal(s['2,0'], undefined, 'slide moves at most one cell');
  assert.ok(F.check(g, p, { a: 'slide', to: '1,0' }));
  // normal edge also allowed: 2 AP + 1 = 3
  g = corridorGame(null, { seed: 845 });
  p = g.units[0];
  s = F.routes(g, p, 'slide');
  assert.equal(s['1,0'] && s['1,0'].cost, 3);
  // hub: shoal & river removed, normal/bridge/stone kept
  const hub = makeGame(2, { seed: 846 });
  flatBoard(hub, { edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES(), tiles: { '0,1': 'wood', '0,-1': 'wood' } });
  setUnits(hub, [{ pos: '0,0', ap: 4 }, { pos: '4,0' }]);
  const hp = hub.units[0];
  const hs = F.routes(hub, hp, 'slide');
  assert.equal(hs['-1,0'].cost, 3, 'wood bridge: slide fee 2 + entry 1');
  assert.equal(hs['0,-1'].cost, 4, 'stone bridge to forest: 2 + 2');
  assert.equal(hs['1,-1'].cost, 3, 'normal edge: 2 + 1');
  assert.equal(hs['0,1'], undefined, 'shoal dest excluded');
  assert.equal(hs['-1,1'], undefined, 'flood shoal dest excluded');
  assert.equal(hs['1,0'], undefined, 'river dest excluded');
});

test('sneak may use shoal and charges its cost; rush uses 2-step boundary paths', () => {
  // hunt pace is required for sneak
  let g = corridorGame('shoal', { pace: 'hunt', seed: 851, ap: 4 });
  let p = g.units[0];
  assert.ok(F.check(g, p, { a: 'sneak', to: '1,0' }), 'sneak into a shoal is legal');
  let sn = F.routes(g, p, 'sneak');
  assert.equal(sn['1,0'] && sn['1,0'].cost, 4, 'sneak fee 1 + shoal 3 = 4');
  assert.equal(sn['2,0'], undefined, 'next plain step would be 5 AP > 4');
  assert.equal(sn['0,0'], undefined, 'sneak must move');
  assert.throws(() => F.check(g, p, { a: 'sneak', to: '0,0' }), /无法抵达该地格/);
  // sneak cannot cross river or broken bridge
  g = corridorGame('river', { pace: 'hunt', seed: 852 });
  p = g.units[0];
  assert.deepEqual(F.routes(g, p, 'sneak'), {});
  g = corridorGame('wood', { pace: 'hunt', seed: 853, bridgeHp: 0 });
  p = g.units[0];
  assert.deepEqual(F.routes(g, p, 'sneak'), {});
  assert.throws(() => F.check(g, p, { a: 'sneak', to: '1,0' }), /无法抵达该地格/);
  // sneak over intact bridge: fee 1 + bridge entry 1 = 2
  g = corridorGame('wood', { pace: 'hunt', seed: 854 });
  p = g.units[0];
  assert.equal(F.routes(g, p, 'sneak')['1,0'].cost, 2);
  // sneak is not available in quick mode
  g = corridorGame(null, { seed: 855 });
  p = g.units[0];
  assert.throws(() => F.check(g, p, { a: 'sneak', to: '1,0' }), /快速局没有此指令/);

  // rush: exactly 2 steps, fee 1 for reload + shoal 3 + plain 1 = 5
  g = corridorGame('shoal', { seed: 856, ap: 6 });
  p = g.units[0];
  const rr = F.routes(g, p, 'reload', true);
  assert.deepEqual(Object.keys(rr), ['2,0']);
  assert.equal(rr['2,0'].cost, 5);
  assert.deepEqual(rr['2,0'].path, ['1,0', '2,0']);
  assert.equal(F.routes(g, p, 'reload', false)['1,0'].cost, 3, 'non-rush reload: fee 0 + shoal 3');
  const co = F.check(g, p, { a: 'reload', rush: true, to: '2,0' });
  assert.equal(co.rush, true); assert.equal(co.cost, 5);
  assert.throws(() => F.check(g, p, { a: 'reload', rush: true, to: '1,0' }), /无法抵达该地格/, 'rush needs a 2-step path');
  assert.throws(() => F.check(g, p, { a: 'shoot', rush: true, to: '2,0', edge: E('0,0', '1,0'), n: 1 }), /疾行仅可搭配/);
});

test('heal/aid routes include boundary surcharge; heal actually walks the shoal', () => {
  let g = corridorGame('shoal', { seed: 861, ap: 4 });
  let p = g.units[0];
  p.hp = 7; p.shield = 2;
  const hr = F.routes(g, p, 'heal');
  assert.equal(hr['1,0'] && hr['1,0'].cost, 4, 'heal fee 1 + shoal 3 = 4');
  const hc = attempt(() => F.check(g, p, { a: 'heal', to: '1,0' }));
  assert.ok(hc.ok, 'heal to adjacent shoal cell should be reachable with 4 AP: ' + hc.message);
  assert.equal(hc.value.cost, 4);
  assert.deepEqual(hc.value.path, ['1,0']);
  // with 3 AP the shoal heal is instead out of budget
  p.ap = 3;
  const short = attempt(() => F.check(g, p, { a: 'heal', to: '1,0' }));
  assert.equal(short.ok, false);
  assert.match(short.message, /无法抵达该地格|行动点不足/);
  // aid: the V8.1 skill table gives aid moveLimit 0 (2 AP / 2 shield self-heal, no move).
  // A boundary surcharge can therefore only matter for the action fee; the only route is self.
  // The contract wording "heal, aid 可走路径" is vacuous for aid in this build; document it here.
  p.ap = 6; p.hp = 6; p.shield = 3; p.cd = 0;
  const ar = F.routes(g, p, 'aid');
  assert.deepEqual(Object.keys(ar), ['0,0'], 'aid cannot leave its current cell (moveLimit 0)');
  assert.equal(ar['0,0'].cost, 2, 'aid stays 2 AP');
  const ac = attempt(() => F.check(g, p, { a: 'aid', to: '1,0' }));
  assert.equal(ac.ok, false, 'aid cannot cross a shoal because aid has no movement path');
  const acSelf = attempt(() => F.check(g, p, { a: 'aid', to: '0,0' }));
  assert.ok(acSelf.ok, 'self aid is legal: ' + acSelf.message);
  assert.equal(acSelf.value.cost, 2);

  // full round: heal walks across the shoal, AP = 4 - 4 + 1, hp 7 -> 8
  g = corridorGame('shoal', { seed: 862, ap: 4 });
  p = g.units[0];
  p.hp = 7; p.shield = 2; p.cd = 0;
  submit(g, { 1: { a: 'heal', to: '1,0' }, 2: { a: 'guard', to: '4,0' } });
  assert.equal(p.pos, '1,0');
  assert.equal(p.hp, 8);
  assert.equal(p.shield, 0, 'heal cost 2 shield');
  assert.equal(p.ap, 1, '4 AP - (1 fee + 3 shoal) + 1 heal return = 1');
  assert.equal(p.crossedShoal, true);
  assert.deepEqual(p.crossedEdges, [{ id: E('0,0', '1,0'), kind: 'shoal', from: '0,0', to: '1,0' }]);
});

test('walk rechecks real bridge state and AP; it stops before an invalid step', () => {
  // bridge breaks after check but before walk
  let g = corridorGame('wood', { seed: 871 });
  let p = g.units[0]; let p2 = g.units[1];
  const o1 = F.check(g, p, { a: 'guard', to: '1,0' });
  const o2 = F.check(g, p2, { a: 'guard', to: '4,0' });
  assert.deepEqual(o1.path, ['1,0']); assert.equal(o1.cost, 1);
  g.bridgeHp[E('0,0', '1,0')] = 0; // state changed after the order was validated
  p.order = o1; p2.order = o2;
  F.resolve(g);
  assert.equal(p.pos, '0,0', 'invalidated bridge: must not cross');
  assert.equal(p.ap, 6, 'no movement cost, guard returned 2 AP');
  assert.deepEqual(o1.path, []); assert.equal(o1.cost, 0);
  assert.deepEqual(p.crossedEdges, []); assert.equal(p.crossedShoal, false);
  assert.equal(g.history[0].units[0].end, '0,0');
  // AP cut after check: shoal step (3 AP) no longer affordable
  g = corridorGame('shoal', { seed: 872 });
  p = g.units[0]; p2 = g.units[1];
  const a1 = F.check(g, p, { a: 'guard', to: '1,0' });
  const a2 = F.check(g, p2, { a: 'guard', to: '4,0' });
  assert.equal(a1.cost, 3); assert.deepEqual(a1.path, ['1,0']);
  p.ap = 2;
  p.order = a1; p2.order = a2;
  F.resolve(g);
  assert.equal(p.pos, '0,0', 'AP-insufficient step is not taken');
  assert.deepEqual(a1.path, []); assert.equal(a1.cost, 0);
  assert.equal(p.crossedShoal, false);
  assert.equal(p.ap, 4, 'no movement AP spent (guard still returns 2 AP: 2 + 2 = 4)');
  // a multi-step dash that cannot pay the second step keeps the first
  g = corridorGame('shoal', { seed: 873, ap: 4 });
  p = g.units[0]; p2 = g.units[1];
  const d1 = F.check(g, p, { a: 'dash', to: '2,0' });
  const d2 = F.check(g, p2, { a: 'guard', to: '4,0' });
  assert.deepEqual(d1.path, ['1,0', '2,0']); assert.equal(d1.cost, 4);
  p.ap = 3;
  p.order = d1; p2.order = d2;
  F.resolve(g);
  assert.equal(p.pos, '1,0', 'first step (3 AP) succeeds, second (would be 4) stops');
  assert.deepEqual(d1.path, ['1,0']); assert.equal(d1.cost, 3);
  assert.equal(p.crossedShoal, true);
});

test('walk records crossedEdges / crossedShoal; ordinary bank moves do not', () => {
  // bridge crossing: kind wood recorded, no shoal flag
  let g = corridorGame('wood', { seed: 881 });
  let p = g.units[0];
  submit(g, { 1: { a: 'guard', to: '1,0' }, 2: { a: 'guard', to: '4,0' } });
  assert.equal(p.pos, '1,0');
  assert.equal(p.crossedShoal, false);
  assert.deepEqual(p.crossedEdges, [{ id: E('0,0', '1,0'), kind: 'wood', from: '0,0', to: '1,0' }]);
  // normal edge: nothing recorded
  g = corridorGame(null, { seed: 882 });
  p = g.units[0];
  submit(g, { 1: { a: 'guard', to: '1,0' }, 2: { a: 'guard', to: '4,0' } });
  assert.equal(p.pos, '1,0');
  assert.equal(p.crossedShoal, false);
  assert.deepEqual(p.crossedEdges, []);
  // bank move in the hub: no edge crossed
  g = makeGame(2, { seed: 883 });
  flatBoard(g, { edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES() });
  setUnits(g, [{ pos: '0,1', ap: 4 }, { pos: '4,0' }]);
  p = g.units[0];
  submit(g, { 1: { a: 'guard', to: '1,0' }, 2: { a: 'guard', to: '4,0' } });
  assert.equal(p.pos, '1,0');
  assert.equal(p.crossedShoal, false);
  assert.deepEqual(p.crossedEdges, []);
});

// ===========================================================================
section('7. meleeConnected & ranged cross-river');
// ===========================================================================
test('meleeConnected: same cell + normal/intact bridges true; river/shoal/broken/lost false', () => {
  const g = state({ edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES() });
  assert.equal(F.meleeConnected(g, '0,0', '0,0'), true, 'same cell');
  assert.equal(F.meleeConnected(g, '0,0', '1,-1'), true, 'normal edge');
  assert.equal(F.meleeConnected(g, '0,0', '-1,0'), true, 'intact wood bridge');
  assert.equal(F.meleeConnected(g, '0,0', '0,-1'), true, 'damaged (3/4) stone bridge is still intact');
  assert.equal(F.meleeConnected(g, '0,0', '1,0'), false, 'river');
  assert.equal(F.meleeConnected(g, '0,0', '0,1'), false, 'open shoal (lead decision: no melee across shoal)');
  assert.equal(F.meleeConnected(g, '0,0', '-1,1'), false, 'flood shoal at normal water');
  assert.equal(F.meleeConnected(g, '0,0', '0,2'), false, 'not adjacent');
  assert.equal(F.meleeConnected(g, '0,0', 'bad'), false);
  assert.equal(F.meleeConnected(g, null, '0,0'), false);
  // high water does not change normal/bridge melee; flood shoal still false
  const rain = state({ edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES(), seasons: [{ name: 'rain', r: 1, len: 2 }], round: 1, weather: 'rain' });
  assert.equal(F.meleeConnected(rain, '0,0', '1,-1'), true);
  assert.equal(F.meleeConnected(rain, '0,0', '-1,0'), true);
  assert.equal(F.meleeConnected(rain, '0,0', '-1,1'), false);
  assert.equal(F.meleeConnected(rain, '0,0', '0,1'), false);
  // broken bridge
  rain.bridgeHp[E('0,0', '-1,0')] = 0;
  assert.equal(F.meleeConnected(rain, '0,0', '-1,0'), false);
  // endpoint collapse blocks melee on otherwise normal & bridge edges
  const lost = state({ edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES(), lost: { '0,0': 1 } });
  assert.equal(F.meleeConnected(lost, '0,0', '1,-1'), false);
  assert.equal(F.meleeConnected(lost, '0,0', '-1,0'), false);
  assert.equal(F.meleeConnected(lost, '0,0', '0,-1'), false);
  assert.equal(F.meleeConnected(lost, '0,0', '0,0'), true, 'same cell rule is independent of edges');
});

test('cross-river shooting/prediction allowed; cross-river and cross-shoal spike rejected', () => {
  const edges = { [E('0,0', '1,0')]: { type: 'river' } };
  const g = makeGame(2, { seed: 891 });
  flatBoard(g, { edges });
  setUnits(g, [{ pos: '0,0', ammo: 3, ap: 4, hp: 8 }, { pos: '1,0', hp: 8, ap: 4, ammo: 3 }]);
  const [p1, p2] = g.units;
  // spike locked target across the river is rejected at check
  assert.throws(() => F.check(g, p1, { a: 'spike', to: '0,0', id: 2 }), /请选择射程内可见的敌人/);
  // spike prediction across the river is rejected by meleeConnected
  assert.throws(() => F.check(g, p1, { a: 'spike', to: '0,0', aim: '1,0' }), /隔河|隔.*浅滩|无法近身/);
  // ordinary locked shot across the river is allowed and lands
  const so = F.check(g, p1, { a: 'shoot', to: '0,0', id: 2, n: 1 });
  assert.ok(so);
  let rec = submit(g, { 1: { a: 'shoot', to: '0,0', id: 2, n: 1 }, 2: { a: 'reload', to: '1,0' } });
  assert.equal(p2.hp, 7, 'cross-river shot deals 1 damage');
  assert.equal(rec.units[1].damage, 1);
  // cross-river prediction also allowed
  const g2 = makeGame(2, { seed: 892 });
  flatBoard(g2, { edges });
  setUnits(g2, [{ pos: '0,0', ammo: 3, ap: 4, hp: 8 }, { pos: '1,0', hp: 8, ap: 4, ammo: 3 }]);
  const [q1, q2] = g2.units;
  const po = attempt(() => F.check(g2, q1, { a: 'shoot', to: '0,0', aim: '1,0', n: 1 }));
  assert.ok(po.ok, 'predict across river should be legal: ' + po.message);
  submit(g2, { 1: { a: 'shoot', to: '0,0', aim: '1,0', n: 1 }, 2: { a: 'reload', to: '1,0' } });
  assert.equal(q2.hp, 6, 'cross-river single-cell prediction: 1 + precise centre bonus 1 = 2');
  assert.equal(q1.note, '中心命中');
  // across a shoal: shoot allowed, spike still rejected
  const g3 = makeGame(2, { seed: 893 });
  flatBoard(g3, { edges: { [E('0,0', '0,1')]: { type: 'shoal', flood: false } } });
  setUnits(g3, [{ pos: '0,0', ammo: 3, ap: 4, hp: 8 }, { pos: '0,1', hp: 8, ap: 4, ammo: 3 }]);
  const [r1, r2] = g3.units;
  assert.throws(() => F.check(g3, r1, { a: 'spike', to: '0,0', id: 2 }), /请选择射程内可见的敌人/);
  assert.throws(() => F.check(g3, r1, { a: 'spike', to: '0,0', aim: '0,1' }), /隔河|隔.*浅滩|无法近身/);
  assert.ok(F.check(g3, r1, { a: 'shoot', to: '0,0', id: 2, n: 1 }), 'shooting across a shoal is allowed');
  submit(g3, { 1: { a: 'shoot', to: '0,0', id: 2, n: 1 }, 2: { a: 'reload', to: '0,1' } });
  assert.equal(r2.hp, 7);
  // adjacent across a normal edge: spike is legal
  const g4 = makeGame(2, { seed: 894 });
  flatBoard(g4, {});
  setUnits(g4, [{ pos: '0,0', ammo: 3, ap: 4, hp: 8 }, { pos: '1,-1', hp: 8, ap: 4, ammo: 3 }]);
  assert.ok(F.check(g4, g4.units[0], { a: 'spike', to: '0,0', id: 2 }), 'spike on a normal adjacent enemy');
});

// ===========================================================================
section('8. shoal water sound');
// ===========================================================================
function signalShape(s) {
  assert.equal(typeof s, 'object');
  assert.deepEqual(Object.keys(s).sort(), ['dir', 'type'], 'signal must only carry fuzzy dir + type, never a coordinate');
  assert.equal(Number.isInteger(s.dir), true);
  assert.ok(s.dir >= 0 && s.dir < 6);
  assert.equal(typeof s.type, 'string');
  assert.match(s.type, /水声/);
}

test('sneak across a shoal still makes water sound (hunt/hear) while invisible', () => {
  const g = makeGame(2, { pace: 'hunt', seed: 901 });
  const id = E('0,0', '0,1');
  flatBoard(g, { edges: { [id]: { type: 'shoal', flood: false } } });
  setUnits(g, [{ pos: '0,0', ap: 4, hp: 8 }, { pos: '0,3', ap: 4, hp: 8 }]);
  const [p1, p2] = g.units;
  assert.ok(F.detect(g, p2, p1) > 0, 'setup: listener has some contact before the sneak');
  const co = F.check(g, p1, { a: 'sneak', to: '0,1' });
  assert.equal(co.cost, 4, 'sneak fee 1 + shoal 3');
  const rec = submit(g, { 1: { a: 'sneak', to: '0,1' }, 2: { a: 'guard', to: '0,3' } });
  assert.equal(p1.pos, '0,1');
  assert.equal(p1.silent, true, 'sneak flag set');
  assert.equal(F.canSee(g, p2, p1), false, 'silent mover is not visible to the listener');
  assert.equal(F.detect(g, p2, p1), 0, 'silent shoal mover drops out of enemy detection');
  assert.equal(p1.crossedShoal, true);
  assert.equal(p1.crossedShoalAt, '0,1');
  assert.deepEqual(p1.crossedEdges, [{ id, kind: 'shoal', from: '0,0', to: '0,1' }]);
  assert.ok(Array.isArray(p2.signals) && p2.signals.length >= 1, 'listener must get a water signal');
  const water = p2.signals.filter(s => /水声/.test(s.type));
  assert.ok(water.length >= 1, 'water signal present: ' + JSON.stringify(p2.signals));
  for (const s of water) signalShape(s);
  assert.ok(!p2.signals.some(s => !/水声/.test(s.type)), 'only water sound: ' + JSON.stringify(p2.signals));
  assert.ok(p2.lastSound.some(s => /水声/.test(s.type)), 'water sound stored in lastSound');
  assert.equal(JSON.stringify(p2.signals).includes('0,1'), false, 'no exact coordinate in signals');
  assert.equal(rec.units[0].a, 'sneak');
  assert.equal(rec.units[0].end, '0,1');
});

test('sneaking over a bridge makes no water sound (silent, no shoal flag)', () => {
  const g = makeGame(2, { pace: 'hunt', seed: 902 });
  const id = E('0,0', '0,1');
  flatBoard(g, { edges: { [id]: { type: 'wood' } } });
  setUnits(g, [{ pos: '0,0', ap: 4, hp: 8 }, { pos: '0,3', ap: 4, hp: 8 }]);
  const [p1, p2] = g.units;
  const co = F.check(g, p1, { a: 'sneak', to: '0,1' });
  assert.equal(co.cost, 2, 'sneak fee 1 + bridge entry 1');
  submit(g, { 1: { a: 'sneak', to: '0,1' }, 2: { a: 'guard', to: '0,3' } });
  assert.equal(p1.pos, '0,1');
  assert.equal(p1.silent, true);
  assert.equal(p1.crossedShoal, false);
  assert.deepEqual(p1.crossedEdges, [{ id, kind: 'wood', from: '0,0', to: '0,1' }]);
  assert.equal(F.canSee(g, p2, p1), false);
  assert.deepEqual(p2.signals, [], 'no footstep/noise when sneaking over a bridge');
});

test('quick-mode listen also reports shoal water sound through blocked sight', () => {
  const g = makeGame(2, { pace: 'quick', seed: 903 });
  const id = E('0,0', '0,1');
  flatBoard(g, { edges: { [id]: { type: 'shoal', flood: false } }, tiles: { '0,2': 'rock' } });
  setUnits(g, [{ pos: '0,0', ap: 4, hp: 8 }, { pos: '0,4', ap: 4, hp: 8 }]);
  const [p1, p2] = g.units;
  const co = F.check(g, p1, { a: 'guard', to: '0,1' });
  assert.equal(co.cost, 3);
  assert.equal(F.canSee(g, p2, p1), false, 'setup: rock blocks sight at the water cell');
  submit(g, { 1: { a: 'guard', to: '0,1' }, 2: { a: 'guard', to: '0,4' } });
  assert.equal(p1.pos, '0,1');
  assert.equal(p1.crossedShoal, true);
  assert.equal(p1.crossedShoalAt, '0,1');
  assert.equal(F.canSee(g, p2, p1), false);
  const water = p2.signals.filter(s => /水声/.test(s.type));
  assert.equal(water.length, 1, 'listener gets one water signal: ' + JSON.stringify(p2.signals));
  signalShape(water[0]);
  assert.equal(p2.knownMap['0,1'] === undefined || p2.knownMap['0,1'] === 'plain', true);
});

// ===========================================================================
section('9. view / watch filtering');
// ===========================================================================
test('view filters edges to seen boundaries and hides unseen bridge records', () => {
  const g = makeGame(2, { seed: 911 });
  const e1 = E('0,0', '0,1');           // near P1, known by P2 via memory
  const e2 = E('2,-4', '3,-4');         // far, unknown to P2
  const e3 = E('-1,4', '0,4');          // known to P2 via memory
  flatBoard(g, {
    edges: { [e1]: { type: 'wood' }, [e2]: { type: 'wood' }, [e3]: { type: 'wood' } },
    bridgeHp: { [e1]: 1, [e2]: 2, [e3]: 2 },
  });
  setUnits(g, [{ pos: '0,0' }, { pos: '4,0' }]);
  const [p1, p2] = g.units;
  p2.seen = ['0,0', '0,1', '-1,4', '0,4', '4,0', '4,1', '3,0', '3,1', '3,-1', '4,-1'];
  p2.knownMap = Object.fromEntries(p2.seen.map(k => [k, g.map[k]]));
  p2.bridgeMemory = { [e1]: 2, [e3]: 1 };
  const v = F.view(g, 'b');
  assert.deepEqual(set(Object.keys(v.edges)), set([e1, e3]), 'only boundaries incident to seen cells');
  assert.equal(e2 in v.edges, false, 'unseen bridge record must not leak');
  assert.equal(e2 in v.bridgeHp, false, 'unseen bridge hp must not leak');
  assert.deepEqual(Object.keys(v.bridgeHp).sort(), [e1, e3].sort());
  assert.deepEqual(v.edges[e1], { type: 'wood' }, 'static record only, no hp field');
  assert.deepEqual(v.edges[e3], { type: 'wood' });
  assert.equal(JSON.stringify(v.edges).includes('hp'), false);
  assert.equal(v.bridgeHp[e1], 2, 'known-but-hidden uses memory (actual is 1)');
  assert.equal(v.bridgeHp[e3], 1, 'known-but-hidden uses memory (actual is 2)');
  assert.equal(v.bridgeHp[e1] === 1, false, 'view must not expose the live hp');
  assert.equal(v.bridgeHp[e3] === 2, false, 'view must not expose the live hp');
  assert.equal(v.map['2,-4'], undefined, 'unseen map cell missing');
  assert.equal(v.map['3,-4'], undefined);
  assert.deepEqual(set(Object.keys(p2.knownEdges)), set([e1, e3]), 'syncEdgeKnowledge only keeps known edges');
  // moving into sight shows the live value
  p2.pos = '1,0';
  const vv = F.view(g, 'b');
  assert.equal(vv.bridgeHp[e1], 1, 'visible bridge reports live hp');
  assert.equal(p2.bridgeMemory[e1], 1, 'visible bridge refreshes memory');
  assert.equal(e2 in vv.edges, false, 'moving does not reveal unseen boundaries');
  // hidden damage while away keeps the last-seen value
  p2.pos = '4,0'; g.bridgeHp[e1] = 0;
  const vf = F.view(g, 'b');
  assert.equal(vf.bridgeHp[e1], 1, 'memory value retained after hidden damage');
  assert.equal(vf.bridgeHp[e1] === 0, false, 'live hp 0 must not leak through bridgeHp');
  // a player with a small seen set gets only their own edges
  p1.seen = ['0,0', '0,1']; p1.knownMap = { '0,0': 'plain', '0,1': 'plain' };
  const va = F.view(g, 'a');
  assert.deepEqual(Object.keys(va.edges), [e1], 'P1 has only seen the near bridge');
  assert.equal(e3 in va.edges, false);
  assert.equal(e2 in va.edges, false);
  assert.ok(Object.keys(va.bridgeHp).every(id => id in va.edges), 'bridgeHp keys are always a subset of sent edges');
});

test('free watch exposes the full boundary map and live bridge hp', () => {
  const g = makeGame(2, { seed: 912 });
  const e1 = E('0,0', '0,1'), e2 = E('-1,4', '0,4');
  flatBoard(g, {
    edges: { [e1]: { type: 'wood' }, [e2]: { type: 'wood' } },
    bridgeHp: { [e1]: 1, [e2]: 0 },
  });
  setUnits(g, [{ pos: '0,0' }, { pos: '4,0' }]);
  const w = F.watch(g, g.units[0]);
  assert.equal(w.restricted, false);
  assert.deepEqual(set(Object.keys(w.edges)), set([e1, e2]));
  assert.equal(w.bridgeHp[e1], 1);
  assert.equal(w.bridgeHp[e2], 0, 'free spectating sees the broken bridge live');
  assert.equal(Object.keys(w.map).length, Object.keys(g.base).length);
  assert.equal(w.me, g.units[0].id);
});

test('team watch restricts edges/bridgeHp/units to allies knowledge; enemy-only edges absent', () => {
  const g = makeGame(4, { mode: 'team', seed: 913 });
  const e1 = E('0,0', '0,1');      // P1 sees, P3 remembers
  const e2 = E('2,-4', '3,-4');    // only enemy P2 knows (far from both allies)
  const e3 = E('-1,4', '0,4');     // P3 has seen it, currently out of sight for both allies
  flatBoard(g, {
    edges: { [e1]: { type: 'wood' }, [e2]: { type: 'wood' }, [e3]: { type: 'wood' } },
    bridgeHp: { [e1]: 1, [e2]: 2, [e3]: 2 },
  });
  setUnits(g, [{ pos: '0,0' }, { pos: '2,-4' }, { pos: '4,0' }, { pos: '0,4' }]);
  const [p1, p2, p3, p4] = g.units;
  assert.deepEqual(g.units.map(u => u.side), [1, 2, 1, 2]);
  p1.seen = F.visible(g, p1);
  p1.knownMap = Object.fromEntries(p1.seen.map(k => [k, g.map[k]]));
  p1.bridgeMemory = { [e1]: 1 };
  p3.seen = [...new Set([...F.visible(g, p3), '0,0', '0,1', '-1,4', '0,4'])];
  p3.knownMap = Object.fromEntries(p3.seen.map(k => [k, g.map[k]]));
  p3.bridgeMemory = { [e1]: 1, [e3]: 1 };
  p2.seen = [...new Set([...F.visible(g, p2), '2,-4', '3,-4'])];
  p2.bridgeMemory = { [e2]: 2 };
  p4.seen = F.visible(g, p4);
  const allyVis = new Set([...F.visible(g, p1), ...F.visible(g, p3)]);
  // sanity: e2 endpoints are not currently visible to either ally and are not in their seen sets
  assert.equal(allyVis.has('2,-4'), false);
  assert.equal(allyVis.has('3,-4'), false);
  assert.equal(p1.seen.includes('2,-4') || p3.seen.includes('2,-4'), false);
  // sanity: e3 is known to P3 but not currently visible
  assert.equal(allyVis.has('-1,4'), false);
  assert.equal(allyVis.has('0,4'), false);
  const w = F.watch(g, p1);
  assert.equal(w.restricted, true);
  assert.deepEqual(set(Object.keys(w.edges)), set([e1, e3]), 'ally-known edges only; enemy-only e2 absent');
  assert.equal(e2 in w.edges, false);
  assert.equal(e2 in w.bridgeHp, false);
  assert.equal(w.bridgeHp[e1], 1, 'currently visible via P1 => live hp');
  assert.equal(w.bridgeHp[e3], 1, 'known but out of sight => ally memory (actual is 2)');
  assert.equal(w.bridgeHp[e3] === 2, false, 'team watch must not leak hidden hp');
  assert.deepEqual(set(Object.keys(w.map)), allyVis, 'map is the allies visible union only');
  assert.equal('2,-4' in w.map, false);
  assert.equal('3,-4' in w.map, false);
  assert.equal('-1,4' in w.map, false);
  assert.equal('0,4' in w.map, false);
  assert.deepEqual(w.units.map(u => u.id), [1, 3], 'unseen enemies are omitted for the team spectator');
  assert.equal(w.units.some(u => u.id === 2 || u.id === 4), false);
  // the viewer does not need to be the only ally: if P3's side were dead their seen/memory still applies
  // (covered structurally by seers including viewer + living allies)
});

test('view at end must not expose hidden per-round bridge hp in history', () => {
  // P2 knows e1 only from memory (2/2); P1+P3 destroy it from out of P2's sight.
  // Round 2's snapshot stores the real 0 while P2's bridgeHp stays 2, so a raw
  // history[].edgeHp would leak hidden dynamic durability into P2's view.
  const g = makeGame(3, { seed: 914 });
  const e1 = E('0,0', '0,1');
  flatBoard(g, { edges: { [e1]: { type: 'wood' } }, bridgeHp: { [e1]: 2 } });
  setUnits(g, [{ pos: '2,0', ammo: 3 }, { pos: '4,0' }, { pos: '2,-1', ammo: 3 }]);
  const [p1, p2, p3] = g.units;
  p2.seen = ['0,0', '0,1', '4,0', '4,1', '3,0', '3,1', '3,-1', '4,-1'];
  p2.knownMap = Object.fromEntries(p2.seen.map(k => [k, g.map[k]]));
  p2.bridgeMemory = { [e1]: 2 };
  F.view(g, 'b');
  submit(g, {
    1: { a: 'shoot', to: '2,0', edge: e1, n: 1 },
    2: { a: 'guard', to: '4,0' },
    3: { a: 'shoot', to: '2,-1', edge: e1, n: 1 },
  });
  assert.equal(g.bridgeHp[e1], 0);
  assert.equal(p2.bridgeMemory[e1], 2, 'P2 never saw the bridge after it was damaged');
  assert.equal(F.visible(g, p2).includes('0,0'), false);
  assert.equal(F.visible(g, p2).includes('0,1'), false);
  let v = F.view(g, 'b');
  assert.equal(v.bridgeHp[e1], 2, 'live view still uses memory');
  assert.equal(v.history, undefined, 'history only exists after the game ends');
  // second round starts with the real (hidden) hp 0 in the record snapshot
  submit(g, {
    1: { a: 'guard', to: '2,0' },
    2: { a: 'guard', to: '4,0' },
    3: { a: 'guard', to: '2,-1' },
  });
  assert.deepEqual(g.history.map(h => h.edgeHp[e1]), [2, 0], 'server record keeps real per-round hp');
  g.state = 'end'; g.result = '测试结束';
  v = F.view(g, 'b');
  assert.equal(v.bridgeHp[e1], 2, 'view.bridgeHp stays memory even at end');
  assert.ok(Array.isArray(v.history), 'history is sent at end');
  for (const row of v.history) {
    if (row.edgeHp && Object.prototype.hasOwnProperty.call(row.edgeHp, e1)) {
      assert.equal(row.edgeHp[e1], 2,
        'history row edgeHp leaked hidden bridge hp ' + row.edgeHp[e1] + ' for a bridge P2 only remembers as 2');
    }
  }
});

// ===========================================================================
section('10. protocol');
// ===========================================================================
test('create and network expectedProtocol: free/team 94, coop 93; old 88/89 rejected', () => {
  assert.equal(F.create('free', '甲', 't1').protocol, 94);
  assert.equal(F.create('team', '甲', 't1').protocol, 94);
  assert.equal(F.create('coop', '甲', 't1').protocol, 93);
  const I = NET._internals;
  assert.equal(typeof I.expectedProtocol, 'function');
  assert.equal(I.expectedProtocol({ mode: 'free' }), 94);
  assert.equal(I.expectedProtocol({ mode: 'team' }), 94);
  assert.equal(I.expectedProtocol({ mode: 'coop' }), 93);
  assert.equal(I.checkProtocol({ mode: 'free', protocol: 94 }), true);
  assert.equal(I.checkProtocol({ mode: 'team', protocol: 94 }), true);
  assert.equal(I.checkProtocol({ mode: 'coop', protocol: 93 }), true);
  for (const [mode, protocol] of [['free', 92], ['team', 92], ['free', 90], ['team', 90], ['coop', 91], ['free', 88], ['team', 89], ['free', 93], ['coop', 92], ['coop', 89], ['free', 87]]) {
    assert.throws(() => I.checkProtocol({ mode, protocol }), /请用同一版本新建房间/, mode + '/' + protocol + ' must be rejected');
  }
  // a real created game passes the protocol check
  for (const mode of ['free', 'team', 'coop']) {
    assert.doesNotThrow(() => I.checkProtocol(F.create(mode, '甲', 'tok')));
  }
});

// ===========================================================================
section('11. legacy tile maps (no boundary edges)');
// ===========================================================================
function legacyBoard(g, { tiles = {}, edges = {} } = {}) {
  flatBoard(g, { tiles, edges });
  // old saves may have no g.edges at all
  if (edges === null) delete g.edges;
  return g;
}
test('legacy maps keep old tile costs: river 2, swell 3, bridge 1, broken blocked', () => {
  const g = makeGame(2, { seed: 921 });
  legacyBoard(g, {
    tiles: { '0,1': 'river', '0,2': 'river', '0,-1': 'swell', '1,0': 'bridge', '-1,0': 'broken' },
  });
  setUnits(g, [{ pos: '0,0', ap: 6 }, { pos: '4,0' }]);
  const p = g.units[0];
  assert.equal(F.entry(g, p, '0,0', '0,1'), 2, 'legacy river enter cost 2');
  assert.equal(F.entry(g, p, '0,0', '0,-1'), 3, 'legacy swell enter cost 3');
  assert.equal(F.entry(g, p, '0,0', '1,0'), 1, 'legacy bridge enter cost 1');
  assert.equal(F.entry(g, p, '0,0', '-1,0'), 99, 'legacy broken tile keeps its old sentinel cost');
  assert.equal(F.entry(g, p, '0,0', '1,-1'), 1, 'plain still plain');
  assert.equal(F.entry(g, p, '0,1', '0,2'), 1, 'legacy river -> river is 1');
  const r = F.routes(g, p, 'guard');
  assert.equal(r['0,1'] && r['0,1'].cost, 2);
  assert.equal(r['0,-1'] && r['0,-1'].cost, 3);
  assert.equal(r['1,0'] && r['1,0'].cost, 1);
  assert.equal(r['-1,0'], undefined, 'legacy broken tile is blocked for routes');
  assert.equal(r['1,-1'] && r['1,-1'].cost, 1);
  // legacy tiles are not boundary edges: edgeInfo stays normal and does not throw
  const info = F.edgeInfo(g, '0,0', '0,1');
  assert.equal(info.kind, 'normal'); assert.equal(info.passable, true);
  assert.equal(F.edgeRepairCost(g, E('0,0', '0,1')), 0);
  assert.equal(F.bridgeInfo(g, E('0,0', '1,0')), null, 'legacy bridge tile is not an edge record');
  // a legacy river can still be walked into (old tile behaviour)
  submit(g, { 1: { a: 'guard', to: '0,1' }, 2: { a: 'guard', to: '4,0' } });
  assert.equal(p.pos, '0,1');
  assert.equal(p.crossedShoal, false);
  assert.deepEqual(p.crossedEdges, []);
  assert.equal(p.ap, 5, 'guard: 6 - 2 entry + 1 moved-guard return = 5');
});

test('legacy finaleCounts treats bridge tiles as non-durable and does not use edges', () => {
  const g = makeGame(2, { seed: 922 });
  legacyBoard(g, {});
  g.finaleCells = ['0,0', '1,0', '2,0'];
  g.lost = {};
  g.map['1,0'] = 'bridge'; g.base['1,0'] = 'bridge';
  let fc = F.finaleCounts(g);
  assert.equal(fc.standing, 3);
  assert.deepEqual(set(fc.open), set(['0,0', '1,0', '2,0']), 'legacy bridge tile is still passable terrain');
  assert.equal(fc.passable, 3);
  assert.equal(fc.durable, 1, 'worst case drops the bridge tile: 0,0 and 2,0 are not adjacent');
  assert.deepEqual(fc.durableCells, ['0,0']);
  // river tiles are passable old terrain and stay durable (not boundary edges)
  g.finaleCells = ['0,0', '0,1', '0,2'];
  g.map['0,1'] = 'river'; g.base['0,1'] = 'river';
  g.map['1,0'] = 'plain'; g.base['1,0'] = 'plain';
  fc = F.finaleCounts(g);
  assert.equal(fc.standing, 3); assert.equal(fc.open.length, 3);
  assert.equal(fc.passable, 3); assert.equal(fc.durable, 3);
});

test('missing g.edges / g.bridgeHp (old saves) never throws and keeps old behaviour', () => {
  const g = makeGame(2, { seed: 923 });
  legacyBoard(g, { tiles: { '0,1': 'river', '1,0': 'bridge' } });
  delete g.edges;
  delete g.bridgeHp;
  setUnits(g, [{ pos: '0,0', ap: 4 }, { pos: '4,0' }]);
  const p = g.units[0];
  assert.equal(F.entry(g, p, '0,0', '0,1'), 2);
  assert.equal(F.entry(g, p, '0,0', '1,0'), 1);
  const r = F.routes(g, p, 'guard');
  assert.equal(r['0,1'].cost, 2);
  assert.equal(r['1,0'].cost, 1);
  assert.equal(F.edgeInfo(g, '0,0', '1,0').kind, 'normal', 'no edge table => no boundary override');
  assert.equal(F.edgeRepairCost(g, '0,0|1,0'), 0);
  g.finaleCells = ['0,0', '1,0', '2,0']; g.lost = {};
  const fc = F.finaleCounts(g);
  assert.equal(fc.passable, 3);
  assert.equal(fc.durable, 1);
  // a real round still resolves
  submit(g, { 1: { a: 'guard', to: '0,1' }, 2: { a: 'guard', to: '4,0' } });
  assert.equal(p.pos, '0,1');
  // new-map save without g.bridgeHp: bridges default to max hp
  const g2 = makeGame(2, { seed: 924 });
  flatBoard(g2, { edges: { [E('0,0', '1,0')]: { type: 'wood' } } });
  delete g2.bridgeHp;
  setUnits(g2, [{ pos: '0,0' }, { pos: '4,0' }]);
  assert.equal(F.edgeInfo(g2, '0,0', '1,0').hp, 2);
  assert.equal(F.entry(g2, g2.units[0], '0,0', '1,0'), 1);
});

// ===========================================================================
section('12. finaleCounts');
// ===========================================================================
test('finaleCounts: current passable vs worst durable (bridges + flood shoals)', () => {
  const g = state({ edges: chainEdges(), round: 1 });
  g.finaleCells = CHAIN.slice(); g.lost = {}; g.map = Object.fromEntries(CHAIN.map(k => [k, 'plain'])); g.base = { ...g.map };
  let fc = F.finaleCounts(g);
  assert.equal(fc.standing, 4); assert.equal(fc.open.length, 4);
  assert.equal(fc.passable, 4, 'normal water: flood shoal open + bridge intact => all 4');
  assert.equal(fc.durable, 2, 'worst: flood shoal closed + wood bridge down => only {0,1,1,1} remains');
  assert.deepEqual(set(fc.durableCells), set(['0,1', '1,1']));
  assert.deepEqual(fc.components, [4]);
  // rain closes the flood shoal
  g.seasons = [{ name: 'rain', r: 2, len: 2 }]; g.round = 2; g.weather = 'rain';
  fc = F.finaleCounts(g);
  assert.equal(fc.passable, 3, 'rain cuts 0,0 off via the flood shoal');
  assert.deepEqual(fc.components, [3, 1]);
  assert.equal(fc.durable, 2);
  // all bridges down at normal water: wood breaks, flood shoal open
  g.round = 1; g.weather = ''; g.seasons = [];
  g.bridgeHp[E('1,1', '1,2')] = 0;
  fc = F.finaleCounts(g);
  assert.equal(fc.passable, 3, 'open flood shoal keeps 0,0 connected to 0,1 and 1,1');
  assert.deepEqual(fc.components, [3, 1]);
  assert.equal(fc.durable, 2);
  // lost cells are removed from live/open before counting
  g.bridgeHp = {}; g.lost = { '0,0': 1 };
  fc = F.finaleCounts(g);
  assert.equal(fc.standing, 3); assert.equal(fc.open.length, 3);
  assert.equal(fc.passable, 3); assert.equal(fc.durable, 2);
});

test('finaleCounts: standing includes blocked tiles, open excludes them; lost endpoints disconnect', () => {
  const g = state({ round: 1 });
  g.finaleCells = ['0,0', '1,0', '2,0', '3,0']; g.lost = {};
  g.map = { '0,0': 'plain', '1,0': 'plain', '2,0': 'plain', '3,0': 'plain' }; g.base = { ...g.map };
  g.edges = { [E('0,0', '1,0')]: { type: 'river' } };
  let fc = F.finaleCounts(g);
  assert.deepEqual(fc.open, ['0,0', '1,0', '2,0', '3,0']);
  assert.equal(fc.passable, 3, 'river splits 0,0 from 1..3');
  assert.deepEqual(fc.components, [3, 1]);
  assert.equal(fc.durable, 3, 'no bridges/flood shoals: worst is the same as current');
  // a peak removes a cell from open (but it is still standing)
  g.map['2,0'] = 'peak'; g.base['2,0'] = 'peak';
  fc = F.finaleCounts(g);
  assert.equal(fc.standing, 4); assert.equal(fc.open.length, 3);
  assert.deepEqual(set(fc.open), set(['0,0', '1,0', '3,0']));
  assert.equal(fc.passable, 1, '0,0|1,0 is river; removing 2,0 also leaves 1,0 and 3,0 non-adjacent');
  assert.equal(fc.durable, 1);
  // lost cell is not standing; the edge through it is unusable
  g.map['2,0'] = 'plain'; g.base['2,0'] = 'plain';
  g.lost = { '1,0': 1 };
  fc = F.finaleCounts(g);
  assert.equal(fc.standing, 3); assert.deepEqual(set(fc.open), set(['0,0', '2,0', '3,0']));
  assert.equal(fc.passable, 2); assert.equal(fc.durable, 2);
  // endpoint lost breaks an otherwise healthy bridge
  g.lost = {}; g.edges = { [E('1,0', '2,0')]: { type: 'wood' } }; g.map['1,0'] = 'plain';
  fc = F.finaleCounts(g);
  assert.equal(fc.passable, 4, 'normal edges all connect');
  g.lost = { '2,0': 1 };
  fc = F.finaleCounts(g);
  assert.equal(fc.standing, 3); assert.equal(fc.passable, 2, '1,0 cannot reach 3,0 over the collapsed bridge endpoint');
  assert.equal(fc.durable, 2);
});

test('finaleCounts agrees with independent BFS over edgeInfo on seeded random boards', () => {
  for (let t = 0; t < 14; t++) {
    resetRandom(18000 + t);
    const g = makeGame(2, { seed: 18000 + t });
    const cells = Object.keys(g.base).filter(k => F.dist(k, '0,0') <= 3);
    const edges = {}, bridgeHp = {};
    for (const k of cells) for (const j of F.around(k)) {
      if (k >= j || !cells.includes(j)) continue;
      const roll = Math.random();
      if (roll < 0.3) {
        const v = Math.random();
        if (v < 0.42) edges[E(k, j)] = { type: 'river' };
        else if (v < 0.66) edges[E(k, j)] = { type: 'shoal', flood: Math.random() < 0.5 };
        else if (v < 0.86) {
          edges[E(k, j)] = { type: 'wood' };
          if (Math.random() < 0.35) bridgeHp[E(k, j)] = Math.floor(Math.random() * 2);
        } else {
          edges[E(k, j)] = { type: 'stone' };
          if (Math.random() < 0.35) bridgeHp[E(k, j)] = Math.floor(Math.random() * 4);
        }
      }
    }
    flatBoard(g, { edges, bridgeHp });
    g.finaleCells = cells; g.lost = {};
    const fc = F.finaleCounts(g);
    // independent BFS using edgeInfo only (no edgeConnected/edgeComponents call)
    const bfs = (list, worst) => {
      const left = new Set(list); let best = 0;
      for (const start of [...left].sort()) {
        if (!left.has(start)) continue;
        left.delete(start); const q = [start];
        for (const u of q) for (const j of F.around(u)) {
          if (!left.has(j)) continue;
          const info = F.edgeInfo(g, u, j);
          let ok = info.passable && !info.endpointLost;
          if (worst && ok && (info.baseType === 'wood' || info.baseType === 'stone')) ok = false;
          if (worst && ok && info.kind === 'shoal' && info.flood) ok = false;
          if (ok) { left.delete(j); q.push(j); }
        }
        best = Math.max(best, q.length);
      }
      return best;
    };
    assert.equal(fc.standing, cells.length, 'seed ' + t + ' standing');
    assert.equal(fc.open.length, cells.length, 'seed ' + t + ' open');
    assert.equal(fc.passable, bfs(cells, false), 'seed ' + t + ' current passable');
    assert.equal(fc.durable, bfs(cells, true), 'seed ' + t + ' worst durable');
    assert.equal(fc.durable <= fc.passable, true, 'durable cannot exceed passable');
  }
});

test('fracture on a plain 37-cell board keeps open connected current+worst and >=14', () => {
  const g = makeGame(2, { seed: 931 });
  flatBoard(g, {});
  g.round = 16;
  F.prepare(g);
  assert.equal(g.finaleCenter === null || g.finaleCenter === undefined, false, 'prepare should set up finale');
  assert.equal(g.finaleCells.length, 37);
  const fc = F.finaleCounts(g);
  assert.equal(fc.standing, 37); assert.equal(fc.open.length, 37);
  assert.equal(fc.passable, 37); assert.equal(fc.durable, 37);
  assert.ok(g.fall, 'first wave should be scheduled');
  assert.equal(g.fall.due, 17);
  assert.ok(g.fall.cells.length > 0 && g.fall.cells.length <= 6, 'wave size 1..6');
  assert.equal(new Set(g.fall.cells).size, g.fall.cells.length, 'no duplicate wave cells');
  for (const k of g.fall.cells) assert.ok(fc.open.includes(k), 'fall cells must be open cells');
  const rest = fc.open.filter(k => !g.fall.cells.includes(k));
  assert.ok(rest.length >= 14, 'must leave >=14 cells');
  assert.equal(F.edgeConnected(g, rest).length, rest.length, 'remaining open set still fully connected');
  assert.equal(F.edgeConnected(g, rest, { worst: true }).length, rest.length, 'remaining set still fully connected in worst case');
  // synced fields
  assert.equal(g.standing, 37); assert.equal(g.passable, 37); assert.equal(g.durable, 37);
  // no boundary records were deleted / changed by fracture
  assert.deepEqual(g.edges, {});
});

test('fracture refuses a bridge-only lifeline and never deletes edge records', () => {
  const g = makeGame(2, { seed: 932 });
  const cells = Object.keys(g.base).filter(k => F.dist(k, '0,0') <= 3);
  const edges = {};
  for (const n of ['1,0', '0,1', '-1,1', '-1,0', '0,-1', '1,-1']) edges[E('0,0', n)] = { type: 'wood' };
  flatBoard(g, { edges });
  g.finaleCells = cells; g.finaleCenter = '0,0'; g.finaleTurn = 16; g.round = 16;
  g.finaleMap = {}; g.z = { c: '0,0', rad: 3 }; g.lost = {};
  const before = F.finaleCounts(g);
  assert.equal(before.open.length, 37);
  assert.equal(before.passable, 37, 'current: intact bridges connect the centre');
  assert.equal(before.durable, 36, 'worst: the centre (and only the centre) is isolated once all six bridges fail');
  const snapshot = JSON.stringify(g.edges);
  F.fracture(g);
  assert.equal(JSON.stringify(g.edges), snapshot, 'fracture must not touch static boundary records');
  // The contract forbids a bridge-only lifeline; because the centre is only reachable in the
  // worst case over bridges, no batch can be validated -> the collapse must stop (not rely on bridges).
  if (g.fall) {
    const fc = F.finaleCounts(g);
    const rest = fc.open.filter(k => !g.fall.cells.includes(k));
    assert.equal(F.edgeConnected(g, rest, { worst: true }).length, rest.length,
      'if a wave is scheduled, the remaining set must be fully connected even without bridges');
    assert.ok(rest.length >= 14);
  } else {
    assert.equal(g.fall, null, 'bridge-only lifeline: collapse stops');
    const fc = F.finaleCounts(g);
    assert.equal(fc.durable, 36); assert.equal(fc.passable, 37);
    assert.ok(fc.durable >= 14);
  }
  assert.equal(g.standing, 37);
});

test('four-wave collapse keeps >=14, connected current+worst, and does not touch edges', () => {
  const g = makeGame(2, { seed: 933 });
  flatBoard(g, {});
  g.round = 16;
  const living = g.units.filter(u => u.hp > 0);
  const beforeEdges = JSON.stringify(g.edges);
  let waves = 0;
  for (let step = 0; step < 12; step++) {
    F.prepare(g);
    const fc = F.finaleCounts(g);
    assert.ok(fc.passable >= 14, 'step ' + step + ' passable ' + fc.passable);
    assert.ok(fc.durable >= 14, 'step ' + step + ' durable ' + fc.durable);
    assert.equal(g.standing, fc.standing); assert.equal(g.passable, fc.passable); assert.equal(g.durable, fc.durable);
    assert.equal(JSON.stringify(g.edges), beforeEdges, 'edges untouched at step ' + step);
    if (!g.fall) break;
    assert.ok(g.fall.cells.length <= 6);
    assert.equal(g.fall.due, g.round + 1);
    const rest = fc.open.filter(k => !g.fall.cells.includes(k));
    assert.ok(rest.length >= 14, 'peeling leaves ' + rest.length + ' >= 14');
    assert.equal(F.edgeConnected(g, rest).length, rest.length, 'current connected after peel');
    assert.equal(F.edgeConnected(g, rest, { worst: true }).length, rest.length, 'worst connected after peel');
    // collapse at due round
    g.round = g.fall.due;
    F.evacuate(g, living);
    const after = F.finaleCounts(g);
    assert.ok(after.passable >= 14, 'after collapse passable ' + after.passable);
    assert.ok(after.durable >= 14, 'after collapse durable ' + after.durable);
    assert.equal(g.standing, after.standing); assert.equal(g.passable, after.passable); assert.equal(g.durable, after.durable);
    waves++;
    g.round = g.round + 1;
  }
  assert.ok(waves >= 3, 'expected several collapse waves, got ' + waves);
  assert.ok(g.standing >= 14, 'standing ' + g.standing + ' >= 14');
  const end = F.finaleCounts(g);
  assert.ok(end.durable >= 14);
  assert.equal(end.passable, g.passable);
  assert.equal(end.durable, g.durable);
});

test('makeRift picks only currently passable main-component cells; excludes forecasts and occupants', () => {
  const g = makeGame(2, { seed: 941 });
  const chain = ['0,0', '0,1', '1,1', '1,2'];
  flatBoard(g, {
    edges: {
      [E('0,0', '0,1')]: { type: 'shoal', flood: true },
      [E('0,1', '1,1')]: { type: 'shoal', flood: false },
      [E('1,1', '1,2')]: { type: 'shoal', flood: false },
    },
  });
  g.finaleCells = chain; g.finaleCenter = '0,0'; g.finaleTurn = 16; g.finaleMap = {};
  g.z = { c: '0,0', rad: 3 };
  g.seasons = [{ name: 'rain', r: 16, len: 40 }]; g.weather = 'rain';
  g.fall = { due: 99, cells: ['0,0'] };
  g.hasten = ['1,2'];
  setUnits(g, [{ pos: '4,0', hp: 8 }, { pos: '4,1', hp: 8 }]);
  const main = new Set(F.edgeConnected(g, chain));
  assert.deepEqual(set(main), set(['0,1', '1,1', '1,2']), 'rain cuts 0,0 off behind the flood shoal');
  let found = 0;
  for (let r = 16; r < 44; r++) {
    g.round = r;
    const rift = F.makeRift(g);
    if (!rift) continue;
    found++;
    assert.ok(Array.isArray(rift.cells) && rift.cells.length >= 2, 'rift has 2..3 cells');
    assert.equal(rift.round, r);
    for (const k of rift.cells) {
      assert.ok(main.has(k), 'rift cell ' + k + ' must be in the current main boundary component');
      assert.equal(k === '0,0', false, 'isolated flood-shoal cell cannot be chosen');
      assert.equal(k === '1,2', false, 'hasten forecast cell cannot be chosen');
      assert.equal(g.fall.cells.includes(k), false, 'fall forecast cell cannot be chosen');
      assert.notEqual(g.units[0].pos, k); assert.notEqual(g.units[1].pos, k);
      assert.equal(g.lost?.[k], undefined);
    }
  }
  assert.ok(found > 0, 'fixture should produce at least one rift over 28 rounds');
});

test('evacuate uses boundary components, avoids lost cells, spreads units, costs 1 hp', () => {
  const g = makeGame(2, { seed: 942 });
  const cells = ['0,0', '-1,0', '0,-1', '-1,1', '1,0', '2,0', '2,-1', '1,1'];
  flatBoard(g, { edges: { [E('0,0', '1,0')]: { type: 'river' } } });
  g.finaleCells = cells; g.finaleCenter = '0,0'; g.finaleTurn = 16; g.round = 17;
  g.finaleMap = {}; g.z = { c: '0,0', rad: 3 };
  g.fall = { due: 17, cells: ['0,0', '-1,0'] };
  setUnits(g, [{ pos: '0,0', hp: 8, ap: 4 }, { pos: '-1,0', hp: 8, ap: 4 }]);
  const [p1, p2] = g.units;
  F.evacuate(g, g.units.filter(u => u.hp > 0));
  assert.deepEqual(g.lost, { '0,0': 17, '-1,0': 17 });
  assert.equal(g.standing, 6);
  assert.equal(g.passable, 4, 'only {1,0,2,0,2,-1,1,1} is connected after a river-cut collapse');
  assert.equal(g.durable, 4);
  const safe = new Set(F.edgeConnected(g, g.finaleCells.filter(k => !g.lost[k])));
  assert.deepEqual(safe, set(['1,0', '2,0', '2,-1', '1,1']), 'largest current boundary component');
  assert.notEqual(p1.pos, p2.pos, 'two evacuees should get different cells when available');
  for (const u of [p1, p2]) {
    assert.ok(safe.has(u.pos), 'evacuated to the largest safe boundary component: ' + u.pos);
    assert.equal(g.lost[u.pos], undefined);
    assert.equal(u.hp, 8, 'hp is applied after heal/damage; evacuation only adds damage');
    assert.equal(u.damage, 1, 'collapse costs 1 hp');
    assert.ok(u.damageParts.some(d => d.kind === 'fall' && d.n === 1));
    assert.ok(u.news.some(line => line.includes('地面塌陷')));
  }
  assert.deepEqual(g.fall.cells, [], 'due fall cells are consumed');
  // falling on a unit that is not on a lost cell does nothing
  const g2 = makeGame(2, { seed: 943 });
  flatBoard(g2, {});
  g2.finaleCells = ['0,0', '1,0', '2,0']; g2.finaleCenter = '0,0'; g2.finaleTurn = 16; g2.round = 17;
  g2.finaleMap = {}; g2.z = { c: '0,0', rad: 3 }; g2.lost = {};
  g2.fall = null;
  setUnits(g2, [{ pos: '0,0' }, { pos: '2,0' }]);
  F.evacuate(g2, g2.units.filter(u => u.hp > 0));
  assert.deepEqual(g2.lost, {});
  assert.equal(g2.units[0].pos, '0,0');
  assert.equal(g2.units[0].damage, 0);
});

// ===========================================================================
section('13. edgeRouteInfo');
// ===========================================================================
test('edgeRouteInfo summarizes the boundary steps of a previewed route', () => {
  const g = makeGame(2, { seed: 951 });
  flatBoard(g, { edges: HUB_EDGES(), bridgeHp: HUB_BRIDGES(), tiles: { '0,1': 'wood', '0,-1': 'wood' } });
  setUnits(g, [{ pos: '0,0', ap: 4 }, { pos: '4,0' }]);
  const p = g.units[0];
  let rows = F.edgeRouteInfo(g, p, 'guard', false, '0,1');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, E('0,0', '0,1'));
  assert.equal(rows[0].kind, 'shoal'); assert.equal(rows[0].cost, 2);
  assert.equal(rows[0].from, '0,0'); assert.equal(rows[0].to, '0,1');
  rows = F.edgeRouteInfo(g, p, 'guard', false, '-1,0');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, E('0,0', '-1,0')); assert.equal(rows[0].kind, 'wood'); assert.equal(rows[0].cost, 0);
  rows = F.edgeRouteInfo(g, p, 'guard', false, '1,-1');
  assert.deepEqual(rows, [], 'normal edges are omitted from the boundary summary');
  rows = F.edgeRouteInfo(g, p, 'guard', false, '1,0');
  assert.deepEqual(rows, [], 'unreachable destination has no summary');
  assert.deepEqual(F.edgeRouteInfo(g, p, 'guard', false, null), []);
});

// ===========================================================================
// Summary
// ===========================================================================
console.log('\n============================================================');
console.log('BOUNDARY CORE 82: ' + passed + ' passed, ' + failed + ' failed');
if (failed) {
  for (const f of failures) console.log('  FAIL: ' + f.name);
  process.exitCode = 1;
} else {
  console.log('BOUNDARY CORE 82 TESTS OK');
}
