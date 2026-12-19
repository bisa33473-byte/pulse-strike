#!/usr/bin/env node
'use strict';
/*
 * Pulse Strike V8.2.0 — bridge combat / repair QA (independent, read-only against ../script.js).
 *
 *   node tests/combat82.cjs
 *
 * Covers the end-to-end round resolution (F.check -> F.apply/F.resolve -> F.fieldWork):
 *   - bridge attack: only single plain prediction, 1 hp per bullet, shared ammo & recoil,
 *     no person damage / no directHit / no kill / no lifesteal / no exhaust offset
 *   - n 1..burstLimit and every rejected combination (sentry / volley / rush / cast / aim)
 *   - known-but-not-visible bridge can be targeted; real server hp is settled; view stays memory
 *   - multi-attacker damage sum; record edge/edgeHit/edgeHp at round start
 *   - repair AP (wood 1, stone 2, stone refund 3), endpoint rules, broken/full/falling/lost checks
 *   - multi-repair (paid once, settled once) and simultaneous repair+attack formula
 *     next = max(0, maxHp - damage) when repaired, max(0, current - damage) otherwise
 *   - cross bridge then break it in the same round: no retreat, no hp loss; blocked next round
 *
 * Fixtures are synthetic boards injected after create/start (rules.geo='none'): no geology.js
 * dependency and no reliance on random spawns. No engine file is modified.
 */

const assert = require('node:assert/strict');
const F = require('../script.js');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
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
// Deterministic fixture helpers (same conventions as tests/boundary-core82.cjs)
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
function setUnits(g, specs) {
  assert.equal(specs.length, g.units.length, 'setUnits needs one spec per unit');
  const cells = Object.keys(g.base);
  g.units.forEach((u, i) => {
    const s = specs[i] || {};
    Object.assign(u, {
      hp: s.hp ?? 8, max: s.max ?? 8, ap: s.ap ?? 4, ammo: s.ammo ?? 3, shield: s.shield ?? 0,
      pos: s.pos ?? u.pos, core: s.core ?? null, branches: [...(s.branches || [])],
    });
    u.seen = [...cells];
    u.knownMap = { ...g.map };
    u.knownEdges = { ...g.edges };
    u.bridgeMemory = {};
    for (const [id, rec] of Object.entries(g.edges || {})) {
      if (rec.type === 'wood' || rec.type === 'stone') u.bridgeMemory[id] = F.bridgeHpAt(g, id);
    }
    Object.assign(u, {
      read: {}, memory: {}, news: [], order: null, last: '', lastHealRound: 0, cd: 0, predictAt: 0,
      skillCD: 0, cool: 0, directHit: false, healStrain: false, exhaustOffset: false, damageParts: [],
      hidden: false, silent: false, veil: 0, revived: false, charged: 0, heat: 0, watch: 0, watchCell: null,
      trail: [], trace: [], signals: [], lastSound: [], listen: false, blind: false, focused: false, scan: 0,
      beam: null, evade: false, escapeCD: 0, reveal: false, decoy: '', fleeing: [], trip: null, aim: null,
      attack: 0, sources: [], hits: 0, damage: 0, cover: 0, extra: 0, restore: 0, dodged: false, note: '',
      grade: '', marks: [], edgeHit: 0, edge: null, repairEdge: null, fromIds: [], observed: {}, rushed: false,
    });
    delete u.stats;
  });
  return g;
}
function attempt(fn) {
  try { return { ok: true, value: fn() }; } catch (err) { return { ok: false, message: String((err && err.message) || err) }; }
}
function submit(g, orders, sequence = null) {
  const round = g.round;
  const living = g.units.filter(u => u.hp > 0 && !u.ai);
  for (const u of living) assert.ok(orders[u.id], 'missing order for P' + u.id + ' at round ' + round);
  const list = sequence ? sequence.map(id => g.units.find(u => u.id === id)) : living;
  assert.equal(new Set(list.map(u => u.id)).size, living.length, 'sequence must include every living human exactly once');
  for (const u of list) {
    const checked = F.check(g, u, orders[u.id]);
    F.apply(g, u.token, { type: 'order', session: g.session, round, order: checked });
  }
  const rec = g.history[g.history.length - 1];
  assert.ok(rec && rec.r === round, 'round ' + round + ' did not resolve');
  return rec;
}
const E = (a, b) => F.edgeId(a, b);
/** Standard bridge board: wood edge at 0,0|1,0 and a plain 9x... hex board. */
function bridgeBoard(n, { type = 'wood', hp, seed = 1000 } = {}) {
  const g = makeGame(n, { seed });
  const eid = E('0,0', '1,0');
  flatBoard(g, { edges: { [eid]: { type } }, bridgeHp: hp == null ? {} : { [eid]: hp } });
  return { g, eid };
}
const newsHas = (p, text) => p.news.some(line => line.includes(text));

// ===========================================================================
section('1. bridge attack basics & record');
// ===========================================================================
test('bridge attack: 1 hp/bullet, breaks wood, shared ammo & recoil, record edge/edgeHit/edgeHp', () => {
  const { g, eid } = bridgeBoard(2, { seed: 1001 });
  // P1 has 嗜血狂热 branch 1 (hit lifesteal) at 5/8 hp and a 1-hp enemy standing next to the bridge:
  // none of those person benefits may trigger on a bridge shot.
  setUnits(g, [
    { pos: '2,0', ammo: 3, hp: 5, core: 3, branches: [1] },
    { pos: '0,1', hp: 1, ammo: 3 },
  ]);
  const [p1, p2] = g.units;
  const checked = F.check(g, p1, { a: 'shoot', to: '2,0', edge: eid, n: 2 });
  assert.equal(checked.edge, eid);
  assert.equal(checked.aim, null);
  assert.equal(checked.id, 0);
  assert.equal(checked.cost, 0);
  assert.deepEqual(checked.path, []);
  const round = g.round;
  const rec = submit(g, {
    1: { a: 'shoot', to: '2,0', edge: eid, n: 2 },
    2: { a: 'guard', to: '0,1' },
  });
  assert.equal(g.round, round + 1);
  // bridge state
  assert.equal(g.bridgeHp[eid], 0, '2 bullets at 1 hp each break the wood bridge');
  assert.equal(F.edgeInfo(g, '0,0', '1,0').kind, 'broken');
  assert.deepEqual(g.edges[eid], { type: 'wood' }, 'static record is never rewritten to broken');
  // attacker: ammo, cooldown, record flags, zero person benefits
  assert.equal(p1.ammo, 1, 'shared ammo: 3 - 2');
  assert.equal(p1.predictAt, round + 3, 'predictAt = round + 3, shared with prediction');
  assert.equal(p1.edgeHit, 2);
  assert.equal(p1.edge, eid);
  assert.equal(p1.note, '桥梁破坏');
  assert.equal(p1.damage, 0);
  assert.equal(p1.hits, 0);
  assert.equal(p1.directHit, false, 'bridge damage must not count as a direct hit');
  assert.equal(p1.restore, 0, 'no lifesteal / heal from a bridge hit');
  assert.equal(p1.hp, 5, 'lifesteal skill must not trigger');
  assert.equal(p1.kills, 0);
  assert.deepEqual(p1.damageParts, []);
  assert.deepEqual(p1.sources, []);
  assert.equal(p1.exhaustOffset, false);
  assert.equal(p1.attack, 0, 'p.attack stays 0: no unit was attacked');
  // the 1-hp enemy next to the bridge was not hit at all
  assert.equal(p2.hp, 1, 'adjacent 1-hp enemy is untouched by a bridge shot');
  assert.equal(p2.damage, 0);
  assert.equal(p2.hits, 0);
  assert.equal(p2.kills, 0);
  // record snapshot
  assert.equal(rec.r, round);
  assert.equal(rec.edgeHp[eid], 2, 'edgeHp is the hp at round start');
  const row1 = rec.units[0], row2 = rec.units[1];
  assert.equal(row1.edge, eid);
  assert.equal(row1.edgeHit, 2);
  assert.equal(row1.a, 'shoot');
  assert.equal(row1.aim, null, 'bridge target is not a tile aim');
  assert.equal(row1.damage, 0);
  assert.equal(row1.offset, false);
  assert.equal(row2.edge, '');
  assert.equal(row2.edgeHit, 0);
  assert.equal(row2.damage, 0);
  assert.equal(g.history.length, 1);
});

test('stone bridge: n bullets remove exactly n hp (no bonus), n=2 leaves 2/4', () => {
  const { g, eid } = bridgeBoard(2, { type: 'stone', hp: 4, seed: 1002 });
  setUnits(g, [{ pos: '2,0', ammo: 3, hp: 8 }, { pos: '0,1', hp: 8, ammo: 3 }]);
  const [p1] = g.units;
  const rec = submit(g, {
    1: { a: 'shoot', to: '2,0', edge: eid, n: 2 },
    2: { a: 'reload', to: '0,1' },
  });
  assert.equal(g.bridgeHp[eid], 2, 'stone 4 - 2 bullets = 2, no centre/precise bonus');
  assert.equal(F.edgeInfo(g, '0,0', '1,0').kind, 'stone');
  assert.equal(F.edgeInfo(g, '0,0', '1,0').damaged, true);
  assert.equal(F.bridgeInfo(g, eid).editable, true);
  assert.equal(p1.note, '命中桥梁 ×2');
  assert.equal(rec.edgeHp[eid], 4);
  assert.equal(rec.units[0].edge, eid);
  assert.equal(rec.units[0].edgeHit, 2);
  assert.equal(p1.ammo, 1);
});

// ===========================================================================
section('2. recoil / ammo / target validation');
// ===========================================================================
test('recoil is shared with prediction, blocks both for two rounds, and expires at round+3', () => {
  const { g, eid } = bridgeBoard(2, { seed: 1011 });
  setUnits(g, [{ pos: '2,0', ammo: 3, hp: 8 }, { pos: '0,1', hp: 8, ammo: 3 }]);
  const [p1] = g.units;
  submit(g, {
    1: { a: 'shoot', to: '2,0', edge: eid, n: 1 },
    2: { a: 'reload', to: '0,1' },
  });
  assert.equal(g.round, 2);
  assert.equal(g.bridgeHp[eid], 1);
  assert.equal(p1.ammo, 2);
  assert.equal(p1.predictAt, 4);
  assert.equal(F.recoil(g, p1), 2);
  // both a normal prediction and another bridge target are refused during cooldown
  let r = attempt(() => F.check(g, p1, { a: 'shoot', to: '2,0', aim: '1,1', n: 1 }));
  assert.equal(r.ok, false); assert.match(r.message, /预判冷却中/);
  r = attempt(() => F.check(g, p1, { a: 'shoot', to: '2,0', edge: eid, n: 1 }));
  assert.equal(r.ok, false); assert.match(r.message, /预判冷却中/);
  // at round 4 the shared cooldown is over
  g.round = 4;
  assert.equal(F.recoil(g, p1), 0);
  assert.ok(F.check(g, p1, { a: 'shoot', to: '2,0', edge: eid, n: 1 }), 'bridge shot allowed again at round+3');
  assert.ok(F.check(g, p1, { a: 'shoot', to: '2,0', aim: '1,1', n: 1 }), 'prediction allowed again at round+3');
  g.round = 2;

  // and the reverse direction: a normal prediction puts the bridge target on cooldown
  const b = bridgeBoard(2, { seed: 1012 });
  setUnits(b.g, [{ pos: '0,0', ammo: 3, hp: 8 }, { pos: '1,-1', hp: 8, ammo: 3 }]);
  const [q1] = b.g.units;
  submit(b.g, {
    1: { a: 'shoot', to: '0,0', aim: '1,-1', n: 1 },
    2: { a: 'reload', to: '1,-1' },
  });
  assert.equal(q1.predictAt, 4);
  let q = attempt(() => F.check(b.g, q1, { a: 'shoot', to: '0,0', edge: b.eid, n: 1 }));
  assert.equal(q.ok, false); assert.match(q.message, /预判冷却中/);
  q = attempt(() => F.check(b.g, q1, { a: 'shoot', to: '0,0', aim: '1,-1', n: 1 }));
  assert.equal(q.ok, false); assert.match(q.message, /预判冷却中/);
});

test('bridge target validation: only a plain single prediction, ammo limit, range, known/valid bridge', () => {
  const g = makeGame(2, { seed: 1021 });
  const eid = E('0,0', '1,0');
  const eFar = E('-4,0', '-3,0');
  const eShoal = E('0,0', '0,1');
  flatBoard(g, {
    edges: { [eid]: { type: 'wood' }, [eFar]: { type: 'wood' }, [eShoal]: { type: 'shoal', flood: false } },
  });
  setUnits(g, [{ pos: '2,0', ammo: 3, hp: 8 }, { pos: '0,1', hp: 8, ammo: 3 }]);
  const [p1] = g.units;
  const bad = (label, order, pattern) => {
    const r = attempt(() => F.check(g, p1, order));
    assert.equal(r.ok, false, label + ' must be rejected');
    assert.match(r.message, pattern, label + ' message: ' + r.message);
  };
  bad('sentry', { a: 'shoot', to: '2,0', edge: eid, n: 1, sentry: true }, /仅限普通单点预判/);
  bad('volley', { a: 'shoot', to: '2,0', edge: eid, n: 1, volley: ['0,0'] }, /仅限普通单点预判/);
  bad('cast', { a: 'shoot', to: '2,0', edge: eid, n: 1, cast: true }, /仅限普通单点预判/);
  bad('aim', { a: 'shoot', to: '2,0', edge: eid, aim: '0,0', n: 1 }, /仅限普通单点预判/);
  bad('rush', { a: 'shoot', to: '2,0', edge: eid, n: 1, rush: true }, /疾行仅可搭配/);
  bad('n=0', { a: 'shoot', to: '2,0', edge: eid, n: 0 }, /弹药不足或超过发数上限/);
  bad('n=4 with 3 ammo', { a: 'shoot', to: '2,0', edge: eid, n: 4 }, /弹药不足或超过发数上限/);
  bad('non-integer n', { a: 'shoot', to: '2,0', edge: eid, n: 1.5 }, /弹药不足或超过发数上限/);
  bad('far bridge', { a: 'shoot', to: '2,0', edge: eFar, n: 1 }, /射程内/);
  bad('shoal is not a bridge target', { a: 'shoot', to: '2,0', edge: eShoal, n: 1 }, /合法桥梁/);
  bad('non-adjacent edge id', { a: 'shoot', to: '2,0', edge: '0,0|2,0', n: 1 }, /合法桥梁/);
  bad('stone action with edge', { a: 'stone', to: '2,0', edge: eid }, /仅用于预判射击/);
  bad('spike action with edge', { a: 'spike', to: '2,0', edge: eid }, /仅用于预判射击/);
  // ammo limit without a bridge
  p1.ammo = 1;
  bad('n=2 with 1 ammo', { a: 'shoot', to: '2,0', edge: eid, n: 2 }, /弹药不足或超过发数上限/);
  p1.ammo = 3;
  // unseen endpoint
  p1.seen = p1.seen.filter(k => k !== '0,0' && k !== '1,0');
  bad('unseen title endpoint', { a: 'shoot', to: '2,0', edge: eid, n: 1 }, /桥梁尚未探索/);
  p1.seen = [...Object.keys(g.base)];
  // endpoint lost
  g.lost = { '0,0': 1 };
  bad('collapsed endpoint', { a: 'shoot', to: '2,0', edge: eid, n: 1 }, /桥端已塌陷/);
  g.lost = {};
  // endpoint falls this round
  g.fall = { due: g.round, cells: ['0,0'] };
  bad('endpoint falling this round', { a: 'shoot', to: '2,0', edge: eid, n: 1 }, /本轮将塌陷/);
  // endpoint falls next round => allowed target
  g.fall = { due: g.round + 1, cells: ['0,0'] };
  assert.ok(F.check(g, p1, { a: 'shoot', to: '2,0', edge: eid, n: 1 }), 'a fall forecast for next round may still be shot');
  g.fall = null;
  // broken bridge is not targetable
  g.bridgeHp[eid] = 0;
  bad('broken bridge', { a: 'shoot', to: '2,0', edge: eid, n: 1 }, /断桥不可作为攻击目标/);
  // a damaged (not broken) bridge is targetable
  g.bridgeHp[eid] = 1;
  const ok = F.check(g, p1, { a: 'shoot', to: '2,0', edge: eid, n: 1 });
  assert.equal(ok.edge, eid);
  assert.equal(ok.n, 1);
  // none of the rejected attempts created history or state changes
  assert.equal(g.history.length, 0);
  assert.equal(g.round, 1);
  assert.equal(p1.order, null);
  assert.equal(g.bridgeHp[eid], 1);
});

// ===========================================================================
section('3. known-but-not-visible bridges & server-side settlement');
// ===========================================================================
test('known but currently unseen bridge can be targeted; server hp is settled; view stays at memory', () => {
  const { g, eid } = bridgeBoard(2, { hp: 1, seed: 1031 });
  flatBoard(g, {
    edges: { [eid]: { type: 'wood' } },
    bridgeHp: { [eid]: 1 },
    tiles: { '2,0': 'rock' }, // blocks line of sight from P1 at 3,0 to both endpoints
  });
  setUnits(g, [{ pos: '3,0', ammo: 2, hp: 8 }, { pos: '0,1', hp: 8, ammo: 3 }]);
  const [p1, p2] = g.units;
  p1.bridgeMemory[eid] = 2; // P1 remembers it as full; the real value is 1
  assert.equal(F.visible(g, p1).includes('0,0'), false, 'setup: rock blocks sight of the endpoint 0,0');
  assert.equal(F.visible(g, p1).includes('1,0'), false, 'setup: rock blocks sight of the endpoint 1,0');
  assert.ok(p1.seen.includes('0,0') && p1.seen.includes('1,0'), 'setup: bridge is known from earlier scouting');
  let v = F.view(g, 'a');
  assert.ok(v.edges[eid], 'known edge appears in view');
  assert.equal(v.bridgeHp[eid], 2, 'not currently visible => remembered 2, live 1 must not leak');
  assert.equal(v.bridgeHp[eid] === 1, false);
  // range is computed from the shot landing cell (to = 3,0): reach 3 covers 0,0; target is known
  const co = F.check(g, p1, { a: 'shoot', to: '3,0', edge: eid, n: 1 });
  assert.equal(co.edge, eid);
  const rec = submit(g, {
    1: { a: 'shoot', to: '3,0', edge: eid, n: 1 },
    2: { a: 'reload', to: '0,1' },
  });
  assert.equal(g.bridgeHp[eid], 0, 'server settles against the real hp (1 - 1 = 0)');
  assert.equal(p1.edgeHit, 1);
  assert.equal(p1.note, '桥梁破坏');
  assert.equal(rec.edgeHp[eid], 1, 'record snapshot uses the real hp, not P1 memory');
  assert.equal(p2.hp, 8, 'no person is hit');
  // still unseen after the round: view must keep the memory value, not the new 0
  v = F.view(g, 'a');
  assert.equal(F.visible(g, p1).includes('0,0'), false);
  assert.equal(v.bridgeHp[eid], 2, 'hidden after the shot => memory stays 2');
  assert.equal(v.bridgeHp[eid] === 0, false, 'server hp 0 must not leak into view.bridgeHp');
  assert.deepEqual(v.edges[eid], { type: 'wood' }, 'static record still says wood');
});

// ===========================================================================
section('4. multi-attacker / damage sum');
// ===========================================================================
test('two attackers on the same bridge: damage sums, each pays ammo/recoil, occupant is safe', () => {
  const { g, eid } = bridgeBoard(3, { hp: 2, seed: 1041 });
  setUnits(g, [
    { pos: '2,0', ammo: 3, hp: 8 },
    { pos: '2,-1', ammo: 3, hp: 8 },
    { pos: '0,1', hp: 1, ammo: 3 },
  ]);
  const [p1, p2, p3] = g.units;
  const rec = submit(g, {
    1: { a: 'shoot', to: '2,0', edge: eid, n: 1 },
    2: { a: 'shoot', to: '2,-1', edge: eid, n: 1 },
    3: { a: 'reload', to: '0,1' },
  });
  assert.equal(g.bridgeHp[eid], 0, '1 + 1 damage sums and breaks the 2-hp wood bridge');
  assert.equal(p1.edgeHit, 1);
  assert.equal(p2.edgeHit, 1);
  assert.equal(p1.ammo, 2); assert.equal(p2.ammo, 2);
  assert.equal(p1.predictAt, 4); assert.equal(p2.predictAt, 4);
  assert.equal(p1.note, '桥梁破坏'); assert.equal(p2.note, '桥梁破坏');
  assert.equal(p3.hp, 1); assert.equal(p3.damage, 0); assert.equal(p3.hits, 0);
  assert.equal(p1.damage, 0); assert.equal(p2.damage, 0);
  assert.equal(rec.edgeHp[eid], 2, 'round-start hp');
  assert.equal(rec.units[0].edgeHit, 1);
  assert.equal(rec.units[1].edgeHit, 1);
  assert.equal(rec.units[2].edge, '');
});

// ===========================================================================
section('5. repair basics: cost, AP, endpoint rules');
// ===========================================================================
test('wood repair: 1 AP surcharge then stone returns 3 AP; repairEdge/record/news; from either endpoint', () => {
  const { g, eid } = bridgeBoard(2, { hp: 1, seed: 1051 });
  setUnits(g, [{ pos: '0,0', ap: 1, hp: 8 }, { pos: '4,0', hp: 8, ammo: 3 }]);
  const [p1, p2] = g.units;
  const co = F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: eid });
  assert.equal(co.work, 'repair');
  assert.equal(co.aim, eid);
  assert.equal(co.cost, 1, 'wood repair workFee = 1 AP');
  assert.deepEqual(co.path, []);
  const rec = submit(g, {
    1: { a: 'stone', to: '0,0', work: 'repair', aim: eid },
    2: { a: 'reload', to: '4,0' },
  });
  assert.equal(g.bridgeHp[eid], 2, 'damaged 1/2 is repaired to full 2/2');
  assert.equal(p1.ap, 3, '1 - 1 repair + 3 stone return = 3');
  assert.equal(p1.repairEdge, eid);
  assert.equal(p1.last, 'stone');
  assert.equal(p1.damage, 0);
  assert.ok(newsHas(p1, '抢修'), 'repair log line present: ' + JSON.stringify(p1.news));
  assert.ok(p1.news.some(l => l.includes('木桥')), 'log names the wood bridge');
  assert.equal(rec.edgeHp[eid], 1, 'round-start hp in record');
  assert.equal(rec.units[0].repairEdge, eid);
  assert.equal(rec.units[0].edge, '');
  assert.equal(rec.units[0].edgeHit, 0);
  assert.equal(rec.units[1].repairEdge, '');
  // repairing from the other endpoint is equally legal
  const b = bridgeBoard(2, { hp: 1, seed: 1052 });
  setUnits(b.g, [{ pos: '1,0', ap: 1, hp: 8 }, { pos: '4,0', hp: 8, ammo: 3 }]);
  const q = b.g.units[0];
  assert.ok(F.check(b.g, q, { a: 'stone', to: '1,0', work: 'repair', aim: b.eid }));
  submit(b.g, { 1: { a: 'stone', to: '1,0', work: 'repair', aim: b.eid }, 2: { a: 'reload', to: '4,0' } });
  assert.equal(b.g.bridgeHp[b.eid], 2);
  assert.equal(q.ap, 3);
});

test('stone repair costs 2 AP (not 1), stone return still 3; wood costs only 1', () => {
  const { g, eid } = bridgeBoard(2, { type: 'stone', hp: 2, seed: 1061 });
  setUnits(g, [{ pos: '0,0', ap: 1, hp: 8 }, { pos: '4,0', hp: 8, ammo: 3 }]);
  const [p1] = g.units;
  assert.throws(() => F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: eid }), /行动点不足/, '1 AP cannot pay the 2 AP stone repair');
  p1.ap = 2;
  const co = F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: eid });
  assert.equal(co.cost, 2, 'stone repair workFee = 2 AP');
  submit(g, {
    1: { a: 'stone', to: '0,0', work: 'repair', aim: eid },
    2: { a: 'reload', to: '4,0' },
  });
  assert.equal(g.bridgeHp[eid], 4, '2/4 repaired to 4/4');
  assert.equal(p1.ap, 3, '2 - 2 repair + 3 stone return = 3');
  assert.equal(p1.repairEdge, eid);
  assert.ok(newsHas(p1, '石桥'));
  // wood with 1 AP succeeds (same fixture start)
  const b = bridgeBoard(2, { hp: 1, seed: 1062 });
  setUnits(b.g, [{ pos: '0,0', ap: 1, hp: 8 }, { pos: '4,0', hp: 8, ammo: 3 }]);
  assert.ok(F.check(b.g, b.g.units[0], { a: 'stone', to: '0,0', work: 'repair', aim: b.eid }), '1 AP is enough for wood');
});

test('repair eligibility: full, off-endpoint, collapsed, falling now, hastened, broken, shoal, unknown, AP', () => {
  const { g, eid } = bridgeBoard(2, { hp: 1, seed: 1071 });
  const eShoal = E('0,0', '0,1');
  flatBoard(g, {
    edges: { [eid]: { type: 'wood' }, [eShoal]: { type: 'shoal', flood: false } },
    bridgeHp: { [eid]: 1 },
  });
  setUnits(g, [{ pos: '0,0', ap: 4, hp: 8 }, { pos: '4,0', hp: 8, ammo: 3 }]);
  const [p1] = g.units;
  const rej = (label, order, pattern) => {
    const r = attempt(() => F.check(g, p1, order));
    assert.equal(r.ok, false, label + ' must be rejected');
    assert.match(r.message, pattern, label + ' message: ' + r.message);
  };
  // full hp bridge needs no repair
  g.bridgeHp[eid] = 2;
  rej('full bridge', { a: 'stone', to: '0,0', work: 'repair', aim: eid }, /无法施工/);
  g.bridgeHp[eid] = 1;
  // standing next to the bridge but not on an endpoint
  p1.pos = '1,-1';
  rej('not at endpoint', { a: 'stone', to: '1,-1', work: 'repair', aim: eid }, /无法施工/);
  p1.pos = '0,0';
  // collapsed endpoint (either end)
  g.lost = { '1,0': 1 };
  rej('other endpoint collapsed', { a: 'stone', to: '0,0', work: 'repair', aim: eid }, /无法施工/);
  g.lost = { '0,0': 1 };
  rej('own endpoint collapsed', { a: 'stone', to: '0,0', work: 'repair', aim: eid }, /无法施工/);
  g.lost = {};
  // endpoint collapses at the end of this round
  g.fall = { due: g.round, cells: ['1,0'] };
  rej('endpoint falls this round', { a: 'stone', to: '0,0', work: 'repair', aim: eid }, /无法施工/);
  // endpoint hastened this round
  g.fall = null; g.hasten = ['1,0'];
  rej('endpoint hastened this round', { a: 'stone', to: '0,0', work: 'repair', aim: eid }, /无法施工/);
  g.hasten = [];
  // fall forecast for NEXT round may be repaired now (only current-round collapse matters)
  g.fall = { due: g.round + 1, cells: ['1,0'] };
  const nextFall = attempt(() => F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: eid }));
  assert.ok(nextFall.ok, 'next-round fall does not block this round repair: ' + nextFall.message);
  g.fall = null;
  // broken bridge IS repairable
  g.bridgeHp[eid] = 0;
  assert.ok(F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: eid }), 'broken bridge can be repaired from either endpoint');
  g.bridgeHp[eid] = 1;
  // a shoal is not a bridge target for repair
  assert.throws(() => F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: eShoal }), /无法施工/);
  // a plain cell is not a repair target
  assert.throws(() => F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: '1,-1' }), /无法施工/);
  // repair needs the endpoint as the landing cell
  const wrongTo = attempt(() => F.check(g, p1, { a: 'stone', to: '1,-1', work: 'repair', aim: eid }));
  assert.equal(wrongTo.ok, false);
  // AP must cover the dynamic workFee
  p1.ap = 0;
  rej('0 AP cannot repair wood', { a: 'stone', to: '0,0', work: 'repair', aim: eid }, /行动点不足/);
  p1.ap = 4;
  // standing on an endpoint is enough even without having "seen" the bridge record
  const savedSeen = p1.seen;
  p1.seen = ['0,0']; p1.knownMap = { '0,0': 'plain' }; p1.knownEdges = {};
  assert.ok(F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: eid }), 'repair at an endpoint only needs physical position');
  p1.seen = savedSeen;
  // a reversed/non-canonical edge string still resolves to the canonical bridge
  const rev = E('1,0', '0,0');
  const canonCheck = F.check(g, p1, { a: 'stone', to: '0,0', work: 'repair', aim: rev });
  assert.equal(canonCheck.aim, eid, 'workTarget canonicalises the repair target');
  // rejected calls did not mutate the board
  assert.equal(g.bridgeHp[eid], 1);
  assert.equal(g.history.length, 0);
  assert.equal(p1.order, null);
});

// ===========================================================================
section('6. simultaneous repair + attack, multi-repair');
// ===========================================================================
test('multi-repair + attack: each pays AP, repair settles once, next = maxHp - total damage', () => {
  const { g, eid } = bridgeBoard(3, { hp: 1, seed: 1081 });
  setUnits(g, [
    { pos: '0,0', ap: 1, hp: 8 },
    { pos: '1,0', ap: 1, hp: 8 },
    { pos: '2,0', ammo: 3, hp: 8 },
  ]);
  const [p1, p2, p3] = g.units;
  const rec = submit(g, {
    1: { a: 'stone', to: '0,0', work: 'repair', aim: eid },
    2: { a: 'stone', to: '1,0', work: 'repair', aim: eid },
    3: { a: 'shoot', to: '2,0', edge: eid, n: 1 },
  });
  // repaired baseline is max 2, then -1 damage => 1 (NOT current 1 -1 = 0, NOT stacked repair 2/3)
  assert.equal(g.bridgeHp[eid], 1, 'repair+1 damage => maxHp(2) - 1 = 1');
  assert.equal(p1.ap, 3, 'P1 paid 1 AP then got the 3 AP stone return');
  assert.equal(p2.ap, 3, 'P2 paid 1 AP then got the 3 AP stone return');
  assert.equal(p1.repairEdge, eid);
  assert.equal(p2.repairEdge, eid);
  assert.ok(newsHas(p1, '抢修')); assert.ok(newsHas(p2, '抢修'));
  assert.equal(p1.damage, 0); assert.equal(p2.damage, 0);
  assert.equal(p3.ammo, 2);
  assert.equal(p3.edgeHit, 1);
  assert.equal(p3.note, '命中桥梁 ×1');
  assert.equal(rec.edgeHp[eid], 1);
  assert.equal(rec.units[0].repairEdge, eid);
  assert.equal(rec.units[1].repairEdge, eid);
  assert.equal(rec.units[2].edge, eid);
  assert.equal(rec.units[2].edgeHit, 1);
  // each repairer gets exactly one repair log line (settled once, not once per repairer)
  assert.equal(p1.news.filter(l => l.includes('抢修')).length, 1);
  assert.equal(p2.news.filter(l => l.includes('抢修')).length, 1);
});

test('simultaneous repair+attack formula is order independent: wood 1-dmg => 1; stone => 3', () => {
  const run = (sequence, seed) => {
    const { g, eid } = bridgeBoard(2, { hp: 1, seed });
    setUnits(g, [{ pos: '0,0', ap: 1, hp: 8 }, { pos: '2,0', ammo: 3, hp: 8 }]);
    const [p1, p2] = g.units;
    const rec = submit(g, {
      1: { a: 'stone', to: '0,0', work: 'repair', aim: eid },
      2: { a: 'shoot', to: '2,0', edge: eid, n: 1 },
    }, sequence);
    return { g, eid, p1, p2, rec };
  };
  // submit repair first then shot, and shot first then repair (last order resolves)
  for (const seq of [[1, 2], [2, 1]]) {
    const { g, eid, p1, p2, rec } = run(seq, 1091);
    assert.equal(g.bridgeHp[eid], 1, 'same result regardless of submission order: max(2) - 1 = 1 (seq ' + seq + ')');
    assert.equal(p1.ap, 3);
    assert.equal(p2.ammo, 2);
    assert.equal(p1.repairEdge, eid);
    assert.equal(p2.edgeHit, 1);
    assert.equal(rec.edgeHp[eid], 1);
  }
  // no repair: current 1 - 1 = 0
  {
    const { g, eid } = bridgeBoard(2, { hp: 1, seed: 1092 });
    setUnits(g, [{ pos: '0,0', ap: 4, hp: 8 }, { pos: '2,0', ammo: 3, hp: 8 }]);
    submit(g, {
      1: { a: 'guard', to: '0,0' },
      2: { a: 'shoot', to: '2,0', edge: eid, n: 1 },
    });
    assert.equal(g.bridgeHp[eid], 0, 'without repair: current 1 - 1 = 0');
  }
  // stone: repaired max 4 - 1 damage = 3, not current 2 - 1 = 1
  {
    const { g, eid } = bridgeBoard(2, { type: 'stone', hp: 2, seed: 1093 });
    setUnits(g, [{ pos: '0,0', ap: 2, hp: 8 }, { pos: '2,0', ammo: 3, hp: 8 }]);
    const [p1, p2] = g.units;
    submit(g, {
      1: { a: 'stone', to: '0,0', work: 'repair', aim: eid },
      2: { a: 'shoot', to: '2,0', edge: eid, n: 1 },
    });
    assert.equal(g.bridgeHp[eid], 3, 'stone repair+1 damage => 4 - 1 = 3');
    assert.equal(p1.ap, 3);
    assert.equal(p2.ammo, 2);
    assert.equal(p1.repairEdge, eid);
  }
  // overkill after repair: wood 1/2, repair + 2 damage => 0
  {
    const { g, eid } = bridgeBoard(2, { hp: 1, seed: 1094 });
    setUnits(g, [{ pos: '0,0', ap: 1, hp: 8 }, { pos: '2,0', ammo: 3, hp: 8 }]);
    submit(g, {
      1: { a: 'stone', to: '0,0', work: 'repair', aim: eid },
      2: { a: 'shoot', to: '2,0', edge: eid, n: 2 },
    });
    assert.equal(g.bridgeHp[eid], 0, 'max(0, 2 - 2) = 0');
  }
});

// ===========================================================================
section('7. move across then break; next round');
// ===========================================================================
test('cross the bridge then break it in the same round: no retreat, no hp loss, blocked next round', () => {
  const { g, eid } = bridgeBoard(3, { hp: 2, seed: 1101 });
  setUnits(g, [
    { pos: '0,0', ap: 4, hp: 8, ammo: 3 },
    { pos: '0,1', ammo: 3, hp: 8 },
    { pos: '4,0', ammo: 3, hp: 8 },
  ]);
  const [p1, p2, p3] = g.units;
  const co = F.check(g, p1, { a: 'guard', to: '1,0' });
  assert.deepEqual(co.path, ['1,0']);
  assert.equal(co.cost, 1);
  const rec = submit(g, {
    1: { a: 'guard', to: '1,0' },
    2: { a: 'shoot', to: '0,1', edge: eid, n: 2 },
    3: { a: 'guard', to: '4,0' },
  }, [2, 1, 3]); // shooter submits first: movement still happens before fieldWork
  assert.equal(p1.pos, '1,0', 'movement completed before damage settlement; no retreat');
  assert.equal(p1.hp, 8, 'crossing then losing the bridge costs no hp');
  assert.equal(p1.damage, 0);
  assert.equal(p1.sources.length, 0);
  assert.equal(p1.fx.fall === undefined || p1.fx.fall === null || p1.fx.fall === false, true, 'no collapse retreat');
  assert.equal(g.lost[ '1,0' ], undefined);
  assert.equal(Object.keys(g.lost).length, 0);
  assert.ok(!p1.news.some(l => l.includes('退')), 'no forced retreat log');
  assert.deepEqual(p1.crossedEdges, [{ id: eid, kind: 'wood', from: '0,0', to: '1,0' }]);
  assert.equal(rec.units[0].end, '1,0');
  assert.equal(g.bridgeHp[eid], 0);
  assert.equal(F.edgeInfo(g, '0,0', '1,0').kind, 'broken');
  // next round: the broken bridge blocks movement / targeting
  assert.equal(F.entry(g, p1, '1,0', '0,0'), Infinity, 'broken bridge is impassable next round');
  const routes = F.routes(g, p1, 'guard');
  assert.equal(routes['0,0'], undefined, 'no guard route back across the broken bridge');
  assert.throws(() => F.check(g, p1, { a: 'shoot', to: '1,0', edge: eid, n: 1 }), /断桥不可作为攻击目标/);
  // the repairer can stand at the remaining endpoint and fix it
  assert.ok(F.check(g, p1, { a: 'stone', to: '1,0', work: 'repair', aim: eid }), 'P1 now stands at the far endpoint and can repair');
  // round record at the start of round 2 shows the already-broken hp
  assert.equal(rec.r, 1);
  assert.equal(rec.edgeHp[eid], 2);
  const rec2 = submit(g, {
    1: { a: 'guard', to: '1,0' },
    2: { a: 'guard', to: '0,1' },
    3: { a: 'guard', to: '4,0' },
  });
  assert.equal(rec2.edgeHp[eid], 0, 'next round snapshot sees the broken bridge');
  assert.equal(p1.pos, '1,0', 'P1 still stands at 1,0 after another round');
});

// ===========================================================================
section('8. bridge attack gives no person benefit (exhaust offset / lifesteal)');
// ===========================================================================
test('bridge shot never counts as a direct hit and cannot offset free-mode exhaustion', () => {
  // Sanity control: same round, a real shot on a person DOES set directHit and offsets exhaustion.
  {
    const g = makeGame(2, { seed: 1111 });
    flatBoard(g, {});
    setUnits(g, [{ pos: '0,0', ammo: 3, hp: 8 }, { pos: '1,0', hp: 8, ammo: 3 }]);
    g.round = 30; g.z = { c: '0,0', rad: 3 };
    const [p1, p2] = g.units;
    const o1 = F.check(g, p1, { a: 'shoot', to: '0,0', id: 2, n: 1 });
    const o2 = F.check(g, p2, { a: 'reload', to: '1,0' });
    p1.order = o1; p2.order = o2;
    assert.equal(F.storm(g).offset, true, 'round 30 free mode: exhaustion can be offset');
    F.resolve(g);
    assert.equal(p1.directHit, true, 'control: a person hit sets directHit');
    assert.equal(p1.exhaustOffset, true, 'control: person hit offsets exhaustion');
    assert.equal(p1.damage, 0, 'control: no exhaustion damage for the attacker');
    assert.equal(p1.hp, 8);
    assert.equal(p2.damage, 2, 'control: 1 shot + 1 unoffset exhaust');
    assert.equal(p2.hp, 6);
  }
  // Bridge shot in the same exhaustion situation: no directHit, exhaustion still lands.
  {
    const { g, eid } = bridgeBoard(2, { hp: 2, seed: 1112 });
    setUnits(g, [{ pos: '2,0', ammo: 3, hp: 8 }, { pos: '0,1', hp: 8, ammo: 3 }]);
    g.round = 30; g.z = { c: '0,0', rad: 3 };
    const [p1, p2] = g.units;
    const o1 = F.check(g, p1, { a: 'shoot', to: '2,0', edge: eid, n: 1 });
    const o2 = F.check(g, p2, { a: 'reload', to: '0,1' });
    p1.order = o1; p2.order = o2;
    F.resolve(g);
    assert.equal(g.bridgeHp[eid], 1, 'bridge damaged by 1');
    assert.equal(p1.directHit, false, 'bridge damage is not a direct hit');
    assert.equal(p1.exhaustOffset, false, 'no attack-offset from a bridge shot');
    assert.equal(p1.damage, 1, 'bridge attacker still pays the full exhaustion');
    assert.equal(p1.hp, 7);
    assert.deepEqual(p1.damageParts, [{ kind: 'exhaust', n: 1 }]);
    assert.equal(p1.restore, 0, 'no heal/lifesteal from bridge damage');
    assert.equal(p1.edgeHit, 1);
    assert.equal(p1.note, '命中桥梁 ×1');
    assert.equal(p2.damage, 1, 'other player only pays exhaustion, was not shot');
    assert.equal(p2.hp, 7);
    assert.equal(p2.hits, 0);
    assert.equal(g.round, 31);
  }
});

// ===========================================================================
section('9. record edgeHp across rounds');
// ===========================================================================
test('record.edgeHp holds every bridge hp at round start across rounds', () => {
  const g = makeGame(2, { seed: 1121 });
  const e1 = E('0,0', '1,0');   // wood 1/2, gets broken in round 1
  const e2 = E('0,0', '0,-1');  // stone 3/4, untouched
  flatBoard(g, { edges: { [e1]: { type: 'wood' }, [e2]: { type: 'stone' } }, bridgeHp: { [e1]: 1, [e2]: 3 } });
  setUnits(g, [{ pos: '2,0', ammo: 3, hp: 8 }, { pos: '0,1', hp: 8, ammo: 3 }]);
  const [p1, p2] = g.units;
  const r1 = submit(g, {
    1: { a: 'shoot', to: '2,0', edge: e1, n: 1 },
    2: { a: 'reload', to: '0,1' },
  });
  assert.deepEqual(r1.edgeHp, { [e1]: 1, [e2]: 3 }, 'round 1 snapshot: all bridges at round-start hp');
  assert.equal(r1.units[0].edge, e1);
  assert.equal(r1.units[0].edgeHit, 1);
  assert.equal(r1.units[1].edge, '');
  assert.equal(g.bridgeHp[e1], 0);
  assert.equal(g.bridgeHp[e2], 3);
  const r2 = submit(g, {
    1: { a: 'guard', to: '2,0' },
    2: { a: 'guard', to: '0,1' },
  });
  assert.deepEqual(r2.edgeHp, { [e1]: 0, [e2]: 3 }, 'round 2 snapshot reflects the already broken bridge');
  assert.equal(r2.units[0].edge, '');
  assert.equal(r2.units[0].edgeHit, 0);
  assert.equal(g.history.length, 2);
  assert.equal(p1.kills, 0);
  assert.equal(p2.hp, 8);
});

// ===========================================================================
// Summary
// ===========================================================================
console.log('\n============================================================');
console.log('COMBAT 82: ' + passed + ' passed, ' + failed + ' failed');
if (failed) {
  for (const f of failures) console.log('  FAIL: ' + f.name);
  process.exitCode = 1;
} else {
  console.log('COMBAT 82 TESTS OK');
}
