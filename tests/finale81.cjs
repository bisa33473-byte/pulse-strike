#!/usr/bin/env node
'use strict';
/*
 * Pulse Strike V8.1 — settlement (12B) and rift/collapse timing regression tests.
 *
 *   node tests/finale81.cjs
 *
 * Only reads ../script.js and never mutates engine files.  All games go through the
 * real Frontier API (F.create / F.apply(join, ready, start, order) / F.check / F.resolve /
 * F.prepare / F.evacuate); order submission is done through F.apply so the normal
 * "last order auto-resolves" path is exercised too.
 *
 * Fixtures are deterministic: Math.random is replaced by a seeded LCG before each game.
 * For settlement fixtures the finale anchors are injected so F.prepare works at round 30
 * without needing a full 30-round game: all plain map, 37 finale cells around 0,0,
 * finaleTurn 16 (quick) / 44 (long), all units reset to a known combat state.
 * Unrelated hazards (fall / rift) are cleared after prepare in tests that only probe the
 * exhaustion/offset or healing rules; tests that examine hazards build their own real state.
 */

const assert = require('node:assert/strict');
const F = require('../script.js');

// ---------------------------------------------------------------------------
// Tiny test runner: keeps going after a failure, reports pass/fail counts.
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const failures = [];
let currentTest = '';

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
    console.error(text.split('\n').map(line => '    ' + line).join('\n'));
  }
}

// ---------------------------------------------------------------------------
// Deterministic fixtures
// ---------------------------------------------------------------------------
const TOKENS = ['a', 'b', 'c', 'd', 'e', 'f'];
let rngSeed = 0;

function resetRandom(seed) {
  rngSeed = seed >>> 0;
  Math.random = () => ((rngSeed = (Math.imul(rngSeed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

/**
 * Create a free / team / coop game using only public F.apply lobby actions.
 * Rules are overridden before start: quick|hunt, no fog/sky/woods/burn/core/tracks/scan/snare.
 * g.bless=false prevents gift offers; g.layout=1 removes layout randomness.
 */
function makeGame(n, { pace = 'quick', mode = 'free', seed = 12345, spread = false } = {}) {
  resetRandom(seed);
  const g = F.create(mode, '甲', 'a');
  Object.assign(g.rules, {
    pace, fog: false, scan: false, sky: false, woods: false, burn: false,
    core: 'off', tracks: false, snare: false,
  });
  if (spread) g.rules.spread = true;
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

const UNIT_RESET = {
  max: 8, ammo: 3, shield: 0, ap: 4, core: null, branches: [], last: '', order: null,
  cd: 0, heat: 0, revived: false, hidden: false, veil: 0, ai: false, news: [], lastHealRound: 0,
  predictAt: 0, skillCD: 0, cool: 0, directHit: false, exhaustOffset: false, healStrain: false,
  damageParts: [], restore: 0, damage: 0, hits: 0, cover: 0, extra: 0, sources: [], dodged: false,
  note: '', trip: null, grade: '', marks: [], watch: 0, watchCell: null, trail: [], fleeing: [],
  memory: {}, signals: [], track: [], escapeCD: 0, blind: false, charged: 0, silent: false,
  focused: false, decoy: '', aim: null, attack: 0, trace: [], fromIds: [], observed: {},
  listen: false, lastSound: [], beam: null, scan: 0,
};

function resetUnit(u, { hp = 8, ammo = 3, shield = 0, cells, map } = {}) {
  Object.assign(u, UNIT_RESET, {
    hp, ammo, shield, seen: cells.slice(), knownMap: { ...map },
    // UNIT_RESET only holds shapes: never share mutable arrays/objects between units!
    branches: [], news: [], damageParts: [], marks: [], trail: [], fleeing: [], memory: {},
    signals: [], track: [], fromIds: [], observed: {}, lastSound: [], sources: [], hitBy: [],
    read: {},
  });
  return u;
}

/**
 * Controlled free-mode fixture with forced finale anchors. Does NOT call prepare.
 * All map cells are plain (optionally with bridges / fire tiles) and every unit is human.
 */
function rawFixture(opts = {}) {
  const {
    n = 2, r = 30, pace = 'quick', mode = 'free', seed = 12345,
    bridge = [], fire = [], spread = false, hp = 8,
  } = opts;
  const g = makeGame(n, { pace, mode, seed, spread });
  g.round = r;
  const cells = Object.keys(g.base);
  g.base = Object.fromEntries(cells.map(k => [k, 'plain']));
  for (const k of bridge) g.base[k] = 'bridge';
  for (const k of fire) g.base[k] = 'fire';
  g.map = { ...g.base };
  g.finaleCenter = '0,0';
  g.finaleName = '测试终局';
  g.finaleTurn = pace === 'hunt' ? 44 : 16;
  g.finaleCells = cells.filter(k => F.dist(k, '0,0') <= 3);
  g.finaleMap = {};
  g.fall = null; g.lost = {}; g.works = {}; g.hasten = []; g.rift = null; g.burned = {}; g.readyAt = {};
  for (const u of g.units) resetUnit(u, { hp, cells, map: g.map });
  return g;
}

/** Settlement fixture: raw fixture + real prepare + remove unrelated hazards. */
function settleFixture(opts = {}) {
  const g = rawFixture(opts);
  F.prepare(g);
  return calmHazards(g);
}

function calmHazards(g) {
  g.fall = null;
  g.rift = null;
  g.hasten = [];
  return g;
}

function place(g, ...positions) {
  positions.forEach((pos, i) => { g.units[i].pos = pos; });
  return g;
}

function allCells(g) { return Object.keys(g.base); }
function refreshSight(g) {
  const cells = allCells(g);
  for (const u of g.units) {
    u.seen = cells.slice();
    u.knownMap = { ...g.map };
  }
  return g;
}

/**
 * Submit every living human's order through the public F.apply lobby path, letting the
 * last order trigger the engine's auto-resolve.  Returns the round's history record.
 */
function submit(g, orders) {
  const round = g.round;
  const list = g.units.filter(u => u.hp > 0 && !u.ai);
  for (const u of list) assert.ok(orders[u.id], `missing order for P${u.id} at round ${round}`);
  for (const u of list) {
    F.apply(g, u.token, {
      type: 'order', session: g.session, round,
      order: F.check(g, u, orders[u.id]),
    });
  }
  const record = g.history[g.history.length - 1];
  assert.ok(record && record.r === round, `round ${round} did not resolve through F.apply`);
  return record;
}

const rowOf = (record, id) => record.units.find(row => row.id === id);
const exhaustPart = p => p.damageParts.filter(x => x.kind === 'exhaust');
const hasOffsetPart = p => p.damageParts.some(x => x.offset === true);
const hasAttackNews = p => p.news.some(line => line.includes('主动进攻'));
const countExactNews = (p, text) => p.news.filter(line => line === text).length;

// ===========================================================================
// 1. Timeline
// ===========================================================================
function zoneTick(pace, r) {
  const hunt = pace === 'hunt';
  const start = hunt ? 20 : 12, mid = hunt ? 28 : 16, late = hunt ? 36 : 20, end = hunt ? 52 : 24;
  return r < start ? 0
    : r < mid ? Number((r - start) % 3 === 2)
      : r < late ? Number((r - mid) % 2 === 1)
        : r < end ? 1 : 2;
}

function expectFreeStorm(pace, r) {
  const hunt = pace === 'hunt';
  const lateStart = hunt ? 44 : 16, unstableStart = hunt ? 53 : 25;
  const globalStart = hunt ? 60 : 30, finalStart = hunt ? 65 : 35, hardEnd = hunt ? 70 : 38;
  const unstable = r >= unstableStart && r < globalStart;
  const global = r >= finalStart ? 1 : r >= globalStart ? Number((r - globalStart) % 2 === 0) : 0;
  let globalNext = null;
  if (r < hardEnd) {
    for (let t = Math.max(r, globalStart); t < hardEnd; t++) {
      if (t >= finalStart || (t - globalStart) % 2 === 0) { globalNext = t; break; }
    }
  }
  const phase = r >= finalStart ? '最终决战'
    : r >= globalStart ? '全域衰竭'
      : unstable ? '战场失稳'
        : r >= lateStart ? '终局塌陷' : '';
  return {
    loss: zoneTick(pace, r), global, globalNext, phase, unstable,
    strain: r >= unstableStart, startsIn: Math.max(0, globalStart - r),
    offset: global === 1, hardEnd,
  };
}

function assertFreeStorm(g, pace, r) {
  const e = expectFreeStorm(pace, r);
  const s = F.storm(g, r);
  const tag = `${pace} r${r}`;
  assert.equal(s.loss, e.loss, `${tag} loss (outside-zone schedule unchanged)`);
  assert.equal(s.global, e.global, `${tag} global`);
  assert.equal(s.globalNext, e.globalNext, `${tag} globalNext`);
  assert.equal(s.phase, e.phase, `${tag} phase`);
  assert.equal(s.label, e.phase, `${tag} label mirrors phase`);
  assert.equal(s.unstable, e.unstable, `${tag} unstable`);
  assert.equal(s.strain, e.strain, `${tag} strain`);
  assert.equal(s.startsIn, e.startsIn, `${tag} startsIn`);
  assert.equal(s.offset, e.offset, `${tag} offset`);
  assert.equal(s.hardEnd, e.hardEnd, `${tag} hardEnd`);
}

test('timeline: free quick — finale 16, unstable 25-29, global 30/32/34 then 35+, hard end 38', () => {
  const g = makeGame(3, { pace: 'quick', seed: 0x81a001 });
  for (let r = 1; r <= 38; r++) assertFreeStorm(g, 'quick', r);
  const at = r => F.storm(g, r);
  // Landmarks from the requirements.
  assert.equal(at(15).phase, '');
  assert.equal(at(16).phase, '终局塌陷');
  assert.equal(at(24).unstable, false);
  assert.equal(at(25).phase, '战场失稳');
  assert.equal(at(29).unstable, true);
  assert.equal(at(30).phase, '全域衰竭');
  assert.equal(at(30).unstable, false);
  assert.equal(at(30).global, 1);
  assert.equal(at(31).global, 0);
  assert.equal(at(32).global, 1);
  assert.equal(at(33).global, 0);
  assert.equal(at(34).global, 1);
  for (let r = 35; r <= 38; r++) assert.equal(at(r).global, 1, `r${r} final-global`);
  assert.equal(at(34).phase, '全域衰竭');
  assert.equal(at(35).phase, '最终决战');
  assert.equal(at(38).globalNext, null);
  assert.equal(at(34).globalNext, 34);
  assert.equal(at(33).globalNext, 34);
  assert.equal(at(31).globalNext, 32);
  // Player-facing prompts (requirement 6.4) come from storm().
  assert.equal(at(28).warning, '全域衰竭将在2回合后开始');
  assert.equal(at(29).warning, '全域衰竭将在下回合开始');
  assert.ok(at(25).warning.includes('战场失稳') && at(25).warning.includes('30'));
  assert.ok(at(30).warning.includes('本回合全员损失1点生命'));
  assert.ok(at(30).warning.includes('主动进攻'));
  assert.ok(at(31).warning.includes('下回合全员损失1点生命'));
  assert.ok(at(35).warning.includes('最终决战'));
  assert.ok(at(35).warning.includes('主动进攻'));
});

test('timeline: free long — finale 44, unstable 53-59, global 60/62/64 then 65+, hard end 70', () => {
  const g = makeGame(3, { pace: 'hunt', seed: 0x81a002 });
  for (let r = 1; r <= 70; r++) assertFreeStorm(g, 'hunt', r);
  const at = r => F.storm(g, r);
  assert.equal(at(43).phase, '');
  assert.equal(at(44).phase, '终局塌陷');
  assert.equal(at(52).unstable, false);
  assert.equal(at(53).phase, '战场失稳');
  assert.equal(at(59).unstable, true);
  assert.equal(at(60).phase, '全域衰竭');
  assert.equal(at(60).unstable, false);
  assert.equal(at(60).global, 1);
  assert.equal(at(61).global, 0);
  assert.equal(at(62).global, 1);
  assert.equal(at(63).global, 0);
  assert.equal(at(64).global, 1);
  for (let r = 65; r <= 70; r++) assert.equal(at(r).global, 1, `r${r} final-global`);
  assert.equal(at(64).phase, '全域衰竭');
  assert.equal(at(65).phase, '最终决战');
  assert.equal(at(70).globalNext, null);
  assert.equal(at(64).globalNext, 64);
  assert.equal(at(63).globalNext, 64);
  assert.equal(at(61).globalNext, 62);
  assert.equal(at(58).warning, '全域衰竭将在2回合后开始');
  assert.equal(at(59).warning, '全域衰竭将在下回合开始');
  assert.ok(at(53).warning.includes('战场失稳') && at(53).warning.includes('60'));
  assert.ok(at(60).warning.includes('本回合全员损失1点生命'));
  assert.ok(at(60).warning.includes('主动进攻'));
  assert.ok(at(61).warning.includes('下回合全员损失1点生命'));
  assert.ok(at(65).warning.includes('最终决战'));
  assert.ok(at(65).warning.includes('主动进攻'));
});

test('timeline: finale terrain reshape begins exactly at 16 (quick) / 44 (long)', () => {
  for (const [pace, f0] of [['quick', 16], ['hunt', 44]]) {
    const g = makeGame(3, { pace, seed: 0x81b000 + (pace === 'hunt' ? 1 : 0) });
    g.round = f0 - 1;
    F.prepare(g);
    assert.equal(g.finaleCenter, undefined, `${pace} r${f0 - 1} should not have a finale anchor`);
    assert.equal(g.finaleTurn, undefined, `${pace} r${f0 - 1} should not have finaleTurn`);
    assert.equal(F.storm(g).phase, '', `${pace} r${f0 - 1} phase`);
    g.round = f0;
    F.prepare(g);
    assert.ok(g.finaleCenter, `${pace} r${f0} must create a finale center`);
    assert.equal(g.finaleTurn, f0, `${pace} finaleTurn`);
    assert.equal(g.z.c, g.finaleCenter, `${pace} finale center is the safe-zone center`);
    assert.equal(g.z.rad, 3, `${pace} finale radius`);
    assert.equal(g.finaleCells.length, 37, `${pace} finale cell count`);
    assert.ok(g.finaleName && g.finaleName.length > 0, `${pace} finale name`);
    assert.equal(F.storm(g).phase, '终局塌陷', `${pace} r${f0} phase`);
    const center = g.finaleCenter, cells = g.finaleCells.slice();
    g.round = f0 + 8;
    F.prepare(g);
    assert.equal(g.finaleCenter, center, `${pace} finale center stays fixed`);
    assert.deepEqual(g.finaleCells, cells, `${pace} finale cells stay fixed`);
    assert.equal(F.storm(g).phase, '终局塌陷', `${pace} r${f0 + 8} is still collapse phase`);
    assert.equal(F.storm(g).unstable, false);
    g.round = f0 + 9;
    F.prepare(g);
    assert.equal(F.storm(g).phase, '战场失稳', `${pace} r${f0 + 9} phase`);
    assert.equal(F.storm(g).unstable, true);
  }
});

test('timeline: team keeps the old 27 / 60 global schedule and never offsets', () => {
  const g = makeGame(2, { mode: 'team', pace: 'quick', seed: 0x81e001 });
  const check = (pace, hardEnd, startAt) => {
    for (let r = 1; r <= hardEnd; r++) {
      const s = F.storm(g, r);
      const global = Number(r >= startAt);
      assert.equal(s.global, global, `${pace} r${r} team global`);
      assert.equal(s.offset, false, `${pace} r${r} team never offsets`);
      assert.equal(s.unstable, false, `${pace} r${r} team never unstable`);
      assert.equal(s.strain, false, `${pace} r${r} team never has heal strain`);
      assert.equal(s.startsIn, null, `${pace} r${r} startsIn`);
      assert.equal(s.phase, global ? '全域衰竭' : '', `${pace} r${r} phase`);
      assert.equal(s.label, '', `${pace} r${r} label`);
      assert.equal(s.warning, '', `${pace} r${r} warning`);
      assert.equal(s.loss, zoneTick(pace, r), `${pace} r${r} team zone loss`);
      assert.equal(s.hardEnd, hardEnd, `${pace} r${r} hardEnd`);
    }
  };
  check('quick', 38, 27);
  assert.equal(F.storm(g, 26).global, 0);
  assert.equal(F.storm(g, 27).global, 1);
  g.rules.pace = 'hunt';
  check('hunt', 70, 60);
  assert.equal(F.storm(g, 59).global, 0);
  assert.equal(F.storm(g, 60).global, 1);
});

test('timeline: coop has no global exhaustion, no loss and no offset', () => {
  const g = makeGame(3, { mode: 'coop', pace: 'quick', seed: 0x81f001 });
  for (const pace of ['quick', 'hunt']) {
    g.rules.pace = pace;
    for (let r = 1; r <= 70; r++) {
      const s = F.storm(g, r);
      assert.equal(s.loss, 0, `${pace} r${r} coop loss`);
      assert.equal(s.global, 0, `${pace} r${r} coop global`);
      assert.equal(s.globalNext, null, `${pace} r${r} coop globalNext`);
      assert.equal(s.phase, '', `${pace} r${r} coop phase`);
      assert.equal(s.label, '', `${pace} r${r} coop label`);
      assert.equal(s.warning, '', `${pace} r${r} coop warning`);
      assert.equal(s.unstable, false, `${pace} r${r} coop unstable`);
      assert.equal(s.strain, false, `${pace} r${r} coop strain`);
      assert.equal(s.startsIn, null, `${pace} r${r} coop startsIn`);
      assert.equal(s.offset, false, `${pace} r${r} coop offset`);
      assert.equal(s.hardEnd, null, `${pace} r${r} coop hardEnd`);
      assert.equal(s.next, r, `${pace} r${r} coop next tick`);
    }
  }
});

test('timeline: hard end via finish unchanged — quick 38, long 70', () => {
  for (const [pace, pre, hard] of [['quick', 37, 38], ['hunt', 69, 70]]) {
    const g = settleFixture({ n: 2, r: pre, pace });
    place(g, '0,0', '1,0');
    g.units[0].ammo = 0;
    g.units[1].ammo = 0;
    const idle = { 1: { a: 'reload', to: '0,0' }, 2: { a: 'reload', to: '1,0' } };

    let rec = submit(g, idle);
    assert.equal(g.state, 'fight', `${pace} r${pre} should not end early`);
    assert.equal(g.round, hard, `${pace} r${pre} advances to hard-end round`);
    assert.equal(g.result, undefined, `${pace} r${pre} no result yet`);
    assert.equal(g.units[0].hp, 7, `${pace} r${pre} global 1`);
    assert.equal(g.units[1].hp, 7, `${pace} r${pre} global 1`);
    assert.ok(!rec.units.some(r => r.offset), `${pace} r${pre} no offsets`);

    calmHazards(g);
    rec = submit(g, idle);
    assert.equal(g.state, 'end', `${pace} r${hard} must hard-end`);
    assert.equal(g.result, '战线崩塌，平局', `${pace} hard-end result unchanged`);
    assert.equal(g.round, hard, `${pace} hard-end round does not advance`);
    for (const p of g.units) {
      assert.equal(p.hp, 6, `${pace} r${hard} final hp after global`);
      assert.equal(p.damage, 1, `${pace} r${hard} only exhaustion damage`);
      assert.equal(p.exhaustOffset, false, `${pace} r${hard} no offset without hits`);
      assert.deepEqual(p.damageParts, [{ kind: 'exhaust', n: 1 }], `${pace} r${hard} damageParts`);
    }
    for (const row of rec.units) {
      assert.equal(row.offset, false, `${pace} r${hard} record offset`);
      assert.equal(row.damage, 1, `${pace} r${hard} record damage`);
      assert.equal(row.after, 6, `${pace} r${hard} record after`);
    }
  }
});

test('settlement: team round 27 direct hits do not offset exhaustion', () => {
  const g = makeGame(2, { mode: 'team', pace: 'quick', seed: 0x81e002 });
  g.round = 27;
  const cells = Object.keys(g.map);
  g.base = Object.fromEntries(cells.map(k => [k, 'plain']));
  g.map = { ...g.base };
  g.fall = null; g.lost = {}; g.works = {}; g.hasten = []; g.rift = null; g.burned = {}; g.readyAt = {};
  for (const u of g.units) resetUnit(u, { cells, map: g.map });
  F.prepare(g);
  calmHazards(g);
  assert.equal(F.storm(g).global, 1, 'team round 27 must have global exhaustion');
  assert.equal(F.storm(g).offset, false, 'team storm never advertises offset');
  const p1 = g.units[0], p2 = g.units[1];
  p1.pos = g.z.c;
  p2.pos = F.around(g.z.c).find(k => g.map[k] === 'plain' && F.passableAt(g, k) && F.dist(k, g.z.c) <= g.z.rad);
  assert.ok(p2.pos, 'team fixture needs a safe adjacent cell inside the zone');
  refreshSight(g);
  const rec = submit(g, {
    1: { a: 'shoot', to: p1.pos, id: 2, n: 1 },
    2: { a: 'shoot', to: p2.pos, id: 1, n: 1 },
  });
  assert.equal(g.round, 28, 'team round advances');
  for (const p of [p1, p2]) {
    assert.equal(p.hp, 6, `team P${p.id} hp`);
    assert.equal(p.damage, 2, `team P${p.id} takes shot + global`);
    assert.equal(p.directHit, true, `team P${p.id} did hit an enemy`);
    assert.equal(p.exhaustOffset, false, `team P${p.id} must not offset`);
    assert.equal(p.damageParts.length, 2, `team P${p.id} damageParts`);
    assert.deepEqual(p.damageParts.filter(x => x.kind === 'exhaust'), [{ kind: 'exhaust', n: 1 }]);
    assert.ok(!hasOffsetPart(p), `team P${p.id} has no offset marker`);
    assert.ok(!hasAttackNews(p), `team P${p.id} has no offset news`);
    assert.ok(p.news.includes('全域衰竭 −1'), `team P${p.id} news shows global damage`);
  }
  for (const row of rec.units) {
    assert.equal(row.offset, false, 'team record offset false');
    assert.equal(row.damage, 2, 'team record damage');
    assert.equal(row.after, 6, 'team record after');
  }
});

// ===========================================================================
// 2. Requirements 12B — active attacks offset 1 global exhaustion
// ===========================================================================
test('offset: actual shot HP damage offsets global exhaustion; target still takes shot + own global', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[1].ammo = 0;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'reload', to: '1,0' },
  });
  const a = g.units[0], b = g.units[1];
  // attacker: 1 shot landed -> global exhaustion (1) skipped, no HP lost, no heal
  assert.equal(a.exhaustOffset, true);
  assert.equal(a.directHit, true);
  assert.equal(a.damage, 0);
  assert.equal(a.hp, 8);
  assert.equal(a.restore, 0);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
  assert.equal(exhaustPart(a).length, 1);
  assert.equal(hasOffsetPart(a), true);
  // target: still takes 1 shot + its own 1 exhaustion (2 total)
  assert.equal(b.exhaustOffset, false);
  assert.equal(b.damage, 2);
  assert.equal(b.hp, 6);
  assert.deepEqual(b.damageParts, [
    { kind: 'shoot', by: 1, n: 1 },
    { kind: 'exhaust', n: 1 },
  ]);
  // record.units[].offset and record.damageParts
  const ra = rowOf(rec, 1), rb = rowOf(rec, 2);
  assert.equal(ra.offset, true);
  assert.equal(ra.damage, 0);
  assert.equal(ra.after, 8);
  assert.deepEqual(ra.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
  assert.equal(rb.offset, false);
  assert.equal(rb.damage, 2);
  assert.equal(rb.after, 6);
  // news: attacker has both the offset banner and the damage summary
  assert.ok(a.news.includes('主动进攻 · 抵消衰竭 1 点'), 'attacker news includes offset banner');
  assert.ok(a.news.some(line => line.startsWith('受伤明细')), 'attacker news includes damage details');
  assert.ok(a.news.includes('受伤明细 · 主动进攻 · 抵消衰竭 1 点'), 'attacker damage detail shows offset line');
  assert.ok(!a.news.includes('全域衰竭 −1'), 'attacker news has no exhaustion damage line');
  assert.equal(b.news.includes('受伤明细 · 射击 P1 −1 / 全域衰竭 −1'), true, 'target damage detail');
  assert.equal(b.news.includes('全域衰竭 −1'), true);
  assert.ok(!hasAttackNews(b), 'target must not claim to offset');
});

test('offset: fully guarded shot gives no offset', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[1].ammo = 0;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'guard', to: '1,0' },
  });
  const a = g.units[0], b = g.units[1];
  // guard from 0 shield -> 1 shield, 1 shot fully blocked
  assert.equal(b.shield, 0, 'guard shield was consumed by the shot');
  assert.equal(b.hp, 7, 'target only lost the 1 exhaustion hp');
  assert.equal(b.damage, 1);
  assert.equal(b.exhaustOffset, false);
  assert.equal(b.fx.blocked, true, 'guard blocked the shot');
  assert.deepEqual(b.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.ok(!hasAttackNews(b), 'guarded target has no offset news');
  // attacker shot was completely blocked -> no direct hit -> takes the 1 exhaustion
  assert.equal(a.exhaustOffset, false);
  assert.equal(a.directHit, false);
  assert.equal(a.damage, 1);
  assert.equal(a.hp, 7);
  assert.equal(a.note, '被抵挡');
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.ok(!hasAttackNews(a), 'attacker gets no offset news on a fully blocked shot');
  assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
  assert.deepEqual(rec.units.map(r => r.damage), [1, 1]);
  assert.deepEqual(rec.units.map(r => r.after), [7, 7]);
});

test('offset: partial shield block leaving >=1 HP damage still offsets', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[0].ammo = 5;
  g.units[1].ammo = 0;
  g.units[1].shield = 1; // guard adds +1 -> 2 shield; 3 shots leave 1 hp damage
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 3 },
    2: { a: 'guard', to: '1,0' },
  });
  const a = g.units[0], b = g.units[1];
  assert.equal(b.shield, 0, '2 shields absorbed 2 of 3 shots');
  assert.equal(b.damage, 2, 'target takes 1 hp from the shot + 1 global');
  assert.equal(b.hp, 6);
  assert.equal(b.fx.blocked, true);
  assert.equal(b.fx.broke, true);
  assert.deepEqual(b.damageParts, [
    { kind: 'shoot', by: 1, n: 1 },
    { kind: 'exhaust', n: 1 },
  ]);
  assert.equal(b.exhaustOffset, false);
  assert.equal(a.directHit, true, 'shield only partially blocked: HP damage was dealt');
  assert.equal(a.exhaustOffset, true);
  assert.equal(a.damage, 0);
  assert.equal(a.hp, 8);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
  assert.deepEqual(rec.units.map(r => r.offset), [true, false]);
  assert.deepEqual(rec.units.map(r => r.after), [8, 6]);
});

test('offset: dodging with duck or slide gives no offset', () => {
  for (const [action, orders, expectedPos] of [
    ['duck', { 1: { a: 'shoot', to: '0,0', id: 2, n: 1 }, 2: { a: 'duck', to: '1,0' } }, '1,0'],
    ['slide', { 1: { a: 'shoot', to: '0,0', id: 2, n: 1 }, 2: { a: 'slide', to: '0,1' } }, '0,1'],
  ]) {
    const g = settleFixture({ n: 2, r: 30 });
    place(g, '0,0', '1,0');
    g.units[1].ammo = 0;
    const rec = submit(g, orders);
    const a = g.units[0], b = g.units[1];
    assert.equal(b.pos, expectedPos, `${action} target position`);
    assert.equal(b.dodged, true, `${action} was a dodge`);
    assert.equal(b.last, action);
    assert.equal(a.note, '对方闪避', `${action} attacker note`);
    assert.equal(a.exhaustOffset, false, `${action} attacker no offset`);
    assert.equal(a.directHit, false, `${action} attacker no direct hit`);
    assert.equal(a.damage, 1, `${action} attacker takes global`);
    assert.equal(a.hp, 7);
    assert.equal(b.exhaustOffset, false, `${action} target no offset`);
    assert.equal(b.damage, 1, `${action} target only takes its global`);
    assert.equal(b.hp, 7);
    assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }], `${action} attacker parts`);
    assert.deepEqual(b.damageParts, [{ kind: 'exhaust', n: 1 }], `${action} target parts`);
    assert.ok(!hasAttackNews(a), `${action} attacker has no offset news`);
    assert.ok(!hasAttackNews(b), `${action} target has no offset news`);
    assert.deepEqual(rec.units.map(r => r.offset), [false, false], `${action} record offsets`);
    assert.deepEqual(rec.units.map(r => r.damage), [1, 1], `${action} record damage`);
  }
});

test('offset: target moves out of range / shot misses gives no offset', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '2,0');
  g.units[1].ammo = 0;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'reload', to: '3,0' },
  });
  const a = g.units[0], b = g.units[1];
  assert.equal(b.pos, '3,0', 'target moved to distance 3');
  assert.equal(a.note, '目标脱离锁定');
  assert.equal(a.directHit, false);
  assert.equal(a.exhaustOffset, false);
  assert.equal(a.damage, 1);
  assert.equal(a.hp, 7);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.equal(b.damage, 1);
  assert.equal(b.hp, 7);
  assert.equal(b.exhaustOffset, false);
  assert.deepEqual(b.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.ok(!hasAttackNews(a));
  assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
});

test('offset: terrain-only prediction on a bridge (no enemy in area) gives no offset', () => {
  const g = settleFixture({ n: 2, r: 30, bridge: ['2,0'] });
  place(g, '0,0', '-2,0');
  g.units[0].ammo = 3;
  g.units[1].ammo = 0;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', aim: '2,0', n: 2 },
    2: { a: 'reload', to: '-2,0' },
  });
  const a = g.units[0], b = g.units[1];
  // the 2 aimed shots destroyed the bridge but hit no enemy
  assert.equal(g.map['2,0'], 'broken', 'bridge broken by 2 aimed shots');
  assert.equal(g.works['2,0'].type, 'broken');
  assert.equal(F.passableAt(g, '2,0'), false);
  assert.equal(g.passable, 36, 'bridge no longer counts as passable');
  assert.equal(a.note, '预判落空');
  assert.deepEqual(a.marks, [], 'terrain prediction marked no target');
  assert.equal(a.aim, '2,0');
  assert.equal(a.directHit, false);
  assert.equal(a.exhaustOffset, false);
  assert.equal(a.damage, 1);
  assert.equal(a.hp, 7);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.equal(b.damage, 1);
  assert.equal(b.hp, 7);
  assert.equal(b.exhaustOffset, false);
  assert.ok(!hasAttackNews(a), 'destroying terrain must not trigger offset news');
  assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
  assert.equal(rowOf(rec, 1).aim, '2,0');
  assert.equal(rowOf(rec, 2).offset, false);
});

test('offset: dash shot (rush) that hits offsets exhaustion', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,1');
  g.units[0].ap = 6;
  g.units[0].ammo = 3;
  g.units[1].ammo = 0;
  const rec = submit(g, {
    1: { a: 'shoot', rush: true, to: '2,0', id: 2, n: 1 },
    2: { a: 'reload', to: '1,1' },
  });
  const a = g.units[0], b = g.units[1];
  assert.equal(a.pos, '2,0', 'rush moved 2 cells');
  assert.equal(a.rushed, true);
  assert.equal(a.last, 'shoot');
  assert.equal(a.directHit, true);
  assert.equal(a.exhaustOffset, true);
  assert.equal(a.damage, 0);
  assert.equal(a.hp, 8);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
  assert.ok(a.news.some(line => line.includes('疾行＋')), 'news marks rush action');
  assert.ok(a.news.includes('主动进攻 · 抵消衰竭 1 点'));
  assert.equal(b.exhaustOffset, false);
  assert.equal(b.damage, 2);
  assert.equal(b.hp, 6);
  assert.deepEqual(b.damageParts, [
    { kind: 'shoot', by: 1, n: 1 },
    { kind: 'exhaust', n: 1 },
  ]);
  assert.deepEqual(rec.units.map(r => r.offset), [true, false]);
});

test('offset: prediction (aim) hit offsets exhaustion', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[0].ammo = 3;
  g.units[1].ammo = 0;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', aim: '1,0', n: 1 },
    2: { a: 'reload', to: '1,0' },
  });
  const a = g.units[0], b = g.units[1];
  // 1 aimed shot at the target centre = 1 shot + 1 centre-precision bonus = 2 damage
  assert.equal(a.grade, '中心命中');
  assert.equal(a.marks.length, 1);
  assert.equal(a.marks[0].grade, '中心命中');
  assert.equal(a.marks[0].k, '1,0');
  assert.equal(a.directHit, true);
  assert.equal(a.exhaustOffset, true);
  assert.equal(a.damage, 0);
  assert.equal(a.hp, 8);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
  assert.ok(a.news.some(line => line.includes('预判')) && a.news.some(line => line.includes('中心命中')));
  assert.ok(a.news.includes('主动进攻 · 抵消衰竭 1 点'));
  assert.equal(b.exhaustOffset, false);
  assert.equal(b.damage, 3, '2 prediction damage + 1 own global');
  assert.equal(b.hp, 5);
  assert.deepEqual(b.damageParts, [
    { kind: 'shoot', by: 1, n: 2 },
    { kind: 'exhaust', n: 1 },
  ]);
  assert.equal(rowOf(rec, 1).grade, '中心命中');
  assert.equal(rowOf(rec, 1).offset, true);
  assert.equal(rowOf(rec, 2).offset, false);
});

test('offset: spike hit on a ducking or sliding target offsets exhaustion', () => {
  for (const [action, orders, targetEnd] of [
    ['duck', { 1: { a: 'spike', aim: '1,0', to: '0,0' }, 2: { a: 'duck', to: '1,0' } }, '1,0'],
    ['slide', { 1: { a: 'spike', aim: '0,1', to: '0,0' }, 2: { a: 'slide', to: '0,1' } }, '0,1'],
  ]) {
    const g = settleFixture({ n: 2, r: 30 });
    place(g, '0,0', '1,0');
    g.units[1].ammo = 0;
    const rec = submit(g, orders);
    const a = g.units[0], b = g.units[1];
    assert.equal(b.pos, targetEnd, `${action} target end position`);
    assert.equal(b.last, action);
    assert.equal(a.note, '地刺命中');
    assert.equal(a.directHit, true, `${action} spike is a direct hit`);
    assert.equal(a.exhaustOffset, true, `${action} attacker offsets`);
    assert.equal(a.damage, 0, `${action} attacker takes no exhaustion`);
    assert.equal(a.hp, 8);
    assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
    assert.equal(b.exhaustOffset, false, `${action} defender does not offset`);
    assert.equal(b.damage, 3, `${action} target takes 2 spike + 1 global`);
    assert.equal(b.hp, 5);
    assert.deepEqual(b.damageParts, [
      { kind: 'spike', by: 1, n: 2 },
      { kind: 'exhaust', n: 1 },
    ]);
    assert.deepEqual(rec.units.map(r => r.offset), [true, false], `${action} record offsets`);
  }
});

test('offset: spike reflected by stone — attacker takes rebound + global, defender only global, no offset', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[1].ammo = 0;
  const rec = submit(g, {
    1: { a: 'spike', aim: '1,0', to: '0,0' },
    2: { a: 'stone', to: '1,0' },
  });
  const a = g.units[0], b = g.units[1];
  assert.equal(a.fx.rebound, true);
  assert.equal(b.fx.reflect, true);
  assert.equal(a.note, '地刺被反弹');
  assert.equal(a.directHit, false, 'rebound is not a direct attack');
  assert.equal(a.exhaustOffset, false);
  assert.equal(a.damage, 2, 'attacker takes 1 rebound + 1 global');
  assert.equal(a.hp, 6);
  assert.deepEqual(a.damageParts, [
    { kind: 'rebound', by: 2, n: 1 },
    { kind: 'exhaust', n: 1 },
  ]);
  assert.equal(b.directHit, false);
  assert.equal(b.exhaustOffset, false);
  assert.equal(b.damage, 1, 'defender takes only its own global');
  assert.equal(b.hp, 7);
  assert.deepEqual(b.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.ok(!hasAttackNews(a), 'rebounded attacker has no offset news');
  assert.ok(!hasAttackNews(b), 'stone defender has no offset news');
  assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
  assert.deepEqual(rec.units.map(r => r.damage), [2, 1]);
});

test('offset: multi-target spread (3 players, 1 shot each at 2 targets) offsets exactly once, no heal', () => {
  const g = settleFixture({ n: 3, r: 30, spread: true });
  place(g, '0,0', '1,0', '-1,0');
  g.units[0].hp = 4; // 4/8: a heal/overflow would be visible
  g.units[0].ammo = 3;
  g.units[1].ammo = 0;
  g.units[2].ammo = 0;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', aim: '1,0', n: 2, volley: ['1,0', '-1,0'] },
    2: { a: 'reload', to: '1,0' },
    3: { a: 'reload', to: '-1,0' },
  });
  const a = g.units[0], b = g.units[1], c = g.units[2];
  // attacker: exactly one offset marker, no exhaust n:1, no hp change, no restore
  assert.equal(a.exhaustOffset, true);
  assert.equal(a.directHit, true);
  assert.equal(a.damage, 0);
  assert.equal(a.hp, 4, 'offset must not heal or overflow (stays 4/8)');
  assert.equal(a.restore, 0, 'no healing was applied');
  assert.equal(a.shield, 0);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
  assert.equal(a.damageParts.filter(x => x.offset).length, 1);
  assert.equal(exhaustPart(a).length, 1);
  assert.equal(countExactNews(a, '主动进攻 · 抵消衰竭 1 点'), 1, 'offset banner news appears once');
  assert.ok(a.news.includes('受伤明细 · 主动进攻 · 抵消衰竭 1 点'));
  // both targets take their shot + own global exhaustion
  for (const t of [b, c]) {
    const id = t.id;
    assert.equal(t.exhaustOffset, false, `target P${id} no offset`);
    assert.equal(t.damage, 2, `target P${id} takes shot + global`);
    assert.equal(t.hp, 6);
    assert.deepEqual(t.damageParts, [
      { kind: 'shoot', by: 1, n: 1 },
      { kind: 'exhaust', n: 1 },
    ], `target P${id} damageParts`);
    assert.ok(!hasAttackNews(t), `target P${id} no offset news`);
  }
  assert.deepEqual(rec.units.map(r => r.offset), [true, false, false]);
  assert.deepEqual(rec.units.map(r => r.damage), [0, 2, 2]);
  assert.deepEqual(rec.units.map(r => r.after), [4, 6, 6]);
  assert.equal(rowOf(rec, 1).damageParts.filter(x => x.offset).length, 1);
});

test('offset: outside zone + rift + global + hit — only global is offset; zone(2)+rift(1) still apply', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '4,0', '3,0'); // P1 dist 4 > finale radius 3; P2 dist 3 is inside
  g.units[0].hp = 7; // 7 -> 4: proves no heal / no overflow
  g.units[1].hp = 7;
  g.units[0].ammo = 5;
  g.units[1].ammo = 0;
  // force this round's rift onto P1's cell (manual public state, as the UI preview would show)
  g.rift = { cells: ['4,0'], round: 30, turn: 30 };
  const rec = submit(g, {
    1: { a: 'shoot', to: '4,0', id: 2, n: 1 },
    2: { a: 'reload', to: '3,0' },
  });
  const a = g.units[0], b = g.units[1];
  assert.equal(a.exhaustOffset, true, 'global exhaustion is offset');
  assert.equal(a.directHit, true);
  assert.equal(a.damage, 3, 'zone 2 + rift 1 remain; only global 1 was offset');
  assert.equal(a.hp, 4, '7 - 3 = 4 (no healing/overflow)');
  assert.equal(a.restore, 0);
  assert.deepEqual(a.damageParts, [
    { kind: 'zone', n: 2 },
    { kind: 'exhaust', n: 0, offset: true },
    { kind: 'rift', n: 1 },
  ]);
  assert.equal(countExactNews(a, '主动进攻 · 抵消衰竭 1 点'), 1);
  assert.ok(a.news.includes('圈外 −2'));
  assert.ok(a.news.includes('风暴裂隙 −1'));
  assert.ok(a.news.includes('受伤明细 · 圈外 −2 / 风暴裂隙 −1 / 主动进攻 · 抵消衰竭 1 点'));
  assert.ok(!a.news.includes('全域衰竭 −1'), 'no global damage line when offset');
  // P2 is inside the zone, not on the rift, does not hit -> shot? no; only own global (1)
  assert.equal(b.exhaustOffset, false);
  assert.equal(b.damage, 2, 'P2 took P1 shot (1) + own global (1)');
  assert.equal(b.hp, 5);
  assert.deepEqual(b.damageParts, [
    { kind: 'shoot', by: 1, n: 1 },
    { kind: 'exhaust', n: 1 },
  ]);
  assert.equal(rowOf(rec, 1).offset, true);
  assert.equal(rowOf(rec, 1).damage, 3);
  assert.equal(rowOf(rec, 1).after, 4);
});

test('offset: overheat / self-damage does not offset and still takes overheat + global', () => {
  // overheat: reload on a fire tile at heat 3 -> +2 heat -> overheat 1; no attack
  {
    const g = settleFixture({ n: 2, r: 30, fire: ['1,0'] });
    place(g, '1,0', '-1,0');
    g.units[0].heat = 3;
    g.units[0].ammo = 0;
    g.units[1].ammo = 0;
    const rec = submit(g, {
      1: { a: 'reload', to: '1,0' },
      2: { a: 'reload', to: '-1,0' },
    });
    const a = g.units[0], b = g.units[1];
    assert.equal(a.heat, 0, 'overheat resets heat');
    assert.equal(a.ammo, 2, 'fire tile reload gives +2 ammo');
    assert.equal(a.directHit, false);
    assert.equal(a.exhaustOffset, false);
    assert.equal(a.damage, 2, 'overheat 1 + global 1');
    assert.equal(a.hp, 6);
    assert.deepEqual(a.damageParts, [
      { kind: 'overheat', n: 1 },
      { kind: 'exhaust', n: 1 },
    ]);
    assert.ok(a.news.includes('过热 −1'));
    assert.ok(a.news.includes('全域衰竭 −1'));
    assert.ok(!hasAttackNews(a));
    assert.equal(b.exhaustOffset, false);
    assert.equal(b.damage, 1);
    assert.equal(b.hp, 7);
    assert.deepEqual(b.damageParts, [{ kind: 'exhaust', n: 1 }]);
    assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
  }
  // self-damage: 嗜血 reload spends 1 hp for +2 ammo; that is not a direct hit either
  {
    const g = settleFixture({ n: 2, r: 30 });
    place(g, '0,0', '1,0');
    g.rules.blood = false; // with blood rule on, the self-cost becomes a charged shot instead
    g.units[0].core = 3; // 嗜血狂热
    g.units[0].branches = [];
    g.units[0].hp = 5;
    g.units[0].ammo = 0;
    g.units[1].ammo = 0;
    const rec = submit(g, {
      1: { a: 'reload', to: '0,0', blood: true },
      2: { a: 'reload', to: '1,0' },
    });
    const a = g.units[0], b = g.units[1];
    assert.equal(a.note, '嗜血');
    assert.equal(a.ammo, 3, 'blood reload: base 1 + 2 extra ammo');
    assert.equal(a.directHit, false);
    assert.equal(a.exhaustOffset, false);
    assert.equal(a.damage, 1, 'only global exhaustion is in damageParts');
    assert.equal(a.hp, 3, '5 - 1 self damage - 1 global');
    assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }]);
    assert.ok(a.news.includes('全域衰竭 −1'));
    assert.ok(!hasAttackNews(a));
    assert.equal(b.damage, 1);
    assert.equal(b.hp, 7);
    assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
  }
});

test('offset: simultaneous lethal hits — both die, 同归于尽, both offset flags true', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[0].hp = 1;
  g.units[1].hp = 1;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'shoot', to: '1,0', id: 1, n: 1 },
  });
  assert.equal(g.state, 'end');
  assert.equal(g.result, '同归于尽');
  assert.equal(g.round, 30, 'no prepare after the mutual kill');
  for (const p of g.units) {
    assert.equal(p.hp, 0);
    assert.equal(p.damage, 1, 'only the lethal shot; global exhaustion was offset');
    assert.equal(p.exhaustOffset, true, 'global skipped but shot lethal — offset flag still true');
    assert.equal(p.directHit, true);
    assert.deepEqual(p.damageParts, [
      { kind: 'shoot', by: p.id === 1 ? 2 : 1, n: 1 },
      { kind: 'exhaust', n: 0, offset: true },
    ]);
    assert.ok(p.news.includes('主动进攻 · 抵消衰竭 1 点'));
    assert.ok(p.news.includes('受伤明细 · 射击 P' + (p.id === 1 ? 2 : 1) + ' −1 / 主动进攻 · 抵消衰竭 1 点'));
    assert.ok(!p.news.includes('全域衰竭 −1'));
  }
  assert.deepEqual(rec.units.map(r => r.offset), [true, true]);
  assert.deepEqual(rec.units.map(r => r.damage), [1, 1]);
  assert.deepEqual(rec.units.map(r => r.after), [0, 0]);
  assert.deepEqual(rec.units.map(r => r.hp), [1, 1]);
});

test('offset: revive (归光还魂, core 8) — lethal shot, global offset, revive to 2, flags kept', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[0].core = 8;
  g.units[0].branches = [];
  g.units[0].hp = 1;
  g.units[0].ammo = 3;
  g.units[0].shield = 1;
  g.units[1].hp = 5;
  const rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'shoot', to: '1,0', id: 1, n: 1 },
  });
  const a = g.units[0], b = g.units[1];
  assert.equal(g.round, 31, 'round advances; revive keeps the game alive');
  assert.equal(g.state, 'fight');
  // A: had 1 hp, took 1 shot (would be lethal) and offset the global -> revive to 2
  assert.equal(a.revived, true, '归光还魂 triggered');
  assert.equal(a.hp, 2, 'revives to exactly 2 hp');
  assert.equal(a.damage, 1, 'only the lethal shot counted; global exhaustion was offset');
  assert.equal(a.exhaustOffset, true, 'offset flag survives revive');
  assert.equal(a.directHit, true);
  assert.equal(a.fx.rise, true);
  assert.equal(a.note, '归光复活');
  assert.equal(a.ammo, 0, 'revive clears ammo');
  assert.equal(a.shield, 0, 'revive clears shield');
  assert.deepEqual(a.damageParts, [
    { kind: 'shoot', by: 2, n: 1 },
    { kind: 'exhaust', n: 0, offset: true },
  ]);
  assert.ok(a.news.includes('主动进攻 · 抵消衰竭 1 点'));
  assert.ok(a.news.some(line => line.includes('归光复活')), 'news mentions revive');
  assert.ok(!a.news.includes('全域衰竭 −1'), 'no global damage line');
  // B also hit A, so B is a direct-hit attacker too and offsets its own global; it survives on 4.
  assert.equal(b.hp, 4);
  assert.equal(b.damage, 1);
  assert.equal(b.exhaustOffset, true);
  assert.deepEqual(b.damageParts, [
    { kind: 'shoot', by: 1, n: 1 },
    { kind: 'exhaust', n: 0, offset: true },
  ]);
  const ra = rowOf(rec, 1);
  assert.equal(ra.offset, true, 'record keeps offset=true for revived attacker');
  assert.equal(ra.damage, 1);
  assert.equal(ra.after, 2, 'record after-hp shows revived value');
});

test('no carry: an offset round does not make the next non-global hit offset, nor later idle rounds', () => {
  const g = settleFixture({ n: 2, r: 30 });
  place(g, '0,0', '1,0');
  g.units[1].ammo = 0;
  const calm = () => calmHazards(g);

  // r30: hit -> offset (no global hp loss)
  let rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'reload', to: '1,0' },
  });
  assert.equal(g.round, 31);
  assert.equal(rec.units.find(r => r.id === 1).offset, true);
  assert.equal(g.units[0].hp, 8);
  assert.equal(g.units[1].hp, 6);
  calm();

  // r31: non-global round; a hit is still recorded but there is nothing to offset
  const offsetBannerBefore = countExactNews(g.units[0], '主动进攻 · 抵消衰竭 1 点');
  rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'reload', to: '1,0' },
  });
  let a = g.units[0], b = g.units[1];
  assert.equal(g.round, 32);
  assert.equal(a.directHit, true, 'r31 shot really hit');
  assert.equal(a.exhaustOffset, false, 'no offset flag in a non-global round');
  assert.equal(a.damage, 0, 'no damage in a non-global round');
  assert.equal(a.hp, 8);
  assert.deepEqual(a.damageParts, [], 'no exhaust entry at all in a non-global round');
  // news is a rolling 14-line feed, so the r30 banner may still be present; a fresh
  // r31 banner must NOT have been added because there was no exhaustion to offset.
  assert.equal(countExactNews(a, '主动进攻 · 抵消衰竭 1 点'), offsetBannerBefore, 'no new offset banner in a non-global round');
  const r31Line = a.news.find(line => line.startsWith('R31 · 射击')) || '';
  assert.ok(!r31Line.includes('主动抵消衰竭'), 'r31 action line must not claim an offset');
  assert.equal(rec.units.find(r => r.id === 1).offset, false);
  assert.equal(b.hp, 5, 'target took r31 shot only');
  assert.equal(b.damage, 1);
  assert.deepEqual(b.damageParts, [{ kind: 'shoot', by: 1, n: 1 }]);
  calm();

  // r32: global again, no hit -> exhaustion applies and is not carried from r30
  rec = submit(g, {
    1: { a: 'reload', to: '0,0' },
    2: { a: 'reload', to: '1,0' },
  });
  a = g.units[0]; b = g.units[1];
  assert.equal(g.round, 33);
  assert.equal(a.exhaustOffset, false);
  assert.equal(a.directHit, false);
  assert.equal(a.damage, 1);
  assert.equal(a.hp, 7);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.equal(b.damage, 1);
  assert.equal(b.hp, 4);
  assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
});

test('no banking: a failed offset (fully guarded hit) at a global round does not offset a later global round', () => {
  const g = settleFixture({ n: 2, r: 32 });
  place(g, '0,0', '1,0');
  g.units[1].ammo = 0;
  const calm = () => calmHazards(g);

  // r32: shot fully guarded -> no offset, attacker takes global (hp 8 -> 7)
  let rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'guard', to: '1,0' },
  });
  let a = g.units[0], b = g.units[1];
  assert.equal(a.exhaustOffset, false, 'r32 fully guarded hit gives no offset');
  assert.equal(a.directHit, false);
  assert.equal(a.damage, 1);
  assert.equal(a.hp, 7);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.equal(b.hp, 7, 'defender takes only its global (shot fully blocked)');
  assert.equal(b.damage, 1);
  assert.equal(b.fx.blocked, true);
  assert.equal(rec.units.find(r => r.id === 1).offset, false);
  calm();

  // r33: non-global round, real hit; offset remains false (nothing to offset)
  rec = submit(g, {
    1: { a: 'shoot', to: '0,0', id: 2, n: 1 },
    2: { a: 'reload', to: '1,0' },
  });
  a = g.units[0]; b = g.units[1];
  assert.equal(g.round, 34);
  assert.equal(a.directHit, true);
  assert.equal(a.exhaustOffset, false);
  assert.equal(a.damage, 0);
  assert.equal(a.hp, 7);
  assert.deepEqual(a.damageParts, []);
  assert.equal(b.hp, 6);
  assert.equal(b.damage, 1);
  assert.deepEqual(b.damageParts, [{ kind: 'shoot', by: 1, n: 1 }]);
  calm();

  // r34: global round, no hit -> still takes global; the r32 failed attempt was not banked
  rec = submit(g, {
    1: { a: 'reload', to: '0,0' },
    2: { a: 'reload', to: '1,0' },
  });
  a = g.units[0]; b = g.units[1];
  assert.equal(g.round, 35);
  assert.equal(a.exhaustOffset, false);
  assert.equal(a.directHit, false);
  assert.equal(a.damage, 1);
  assert.equal(a.hp, 6);
  assert.deepEqual(a.damageParts, [{ kind: 'exhaust', n: 1 }]);
  assert.equal(b.damage, 1);
  assert.equal(b.hp, 5);
  assert.deepEqual(rec.units.map(r => r.offset), [false, false]);
});

// ===========================================================================
// 3. Heal strain (连疗负荷) from round 25
// ===========================================================================
test('heal strain: normal before 25, then recent-heal penalty (min 1, +1 cd), old heals expire, 余光 still adds', () => {
  const cases = [
    // r24: still normal; a heal after round 20 is not strained before round 25
    { label: 'r24 heal, lhr0', r: 24, a: 'heal', lhr: 0, shield: 2, restore: 1, cd: 2, strain: false },
    { label: 'r24 aid, lhr21', r: 24, a: 'aid', lhr: 21, shield: 3, restore: 2, cd: 3, strain: false },
    // r25: strain rules
    { label: 'r25 heal, lhr24 -> min 1, cd 3', r: 25, a: 'heal', lhr: 24, shield: 2, restore: 1, cd: 3, strain: true },
    { label: 'r25 aid, lhr21 (4 rounds) -> 1, cd 4', r: 25, a: 'aid', lhr: 21, shield: 3, restore: 1, cd: 4, strain: true },
    { label: 'r25 aid, lhr20 (5 rounds) -> normal 2, cd 3', r: 25, a: 'aid', lhr: 20, shield: 3, restore: 2, cd: 3, strain: false },
    { label: 'r25 first aid, lhr0 -> normal 2, cd 3', r: 25, a: 'aid', lhr: 0, shield: 3, restore: 2, cd: 3, strain: false },
    // 余光 (core 1, branch 0) adds +1 on top of the strained base, not instead of the minimum
    { label: 'r25 strained heal + 余光', r: 25, a: 'heal', lhr: 24, shield: 1, core: 1, branches: [0], restore: 2, cd: 3, strain: true, cost: 1 },
    { label: 'r25 strained aid + 余光', r: 25, a: 'aid', lhr: 24, shield: 2, core: 1, branches: [0], restore: 2, cd: 4, strain: true, cost: 2 },
  ];
  for (const t of cases) {
    const g = settleFixture({ n: 2, r: t.r });
    place(g, '0,0', '1,0');
    g.units[1].ammo = 0;
    const p = g.units[0];
    Object.assign(p, {
      hp: 4, shield: t.shield, core: t.core ?? null, branches: (t.branches || []).slice(),
      lastHealRound: t.lhr, cd: 0, healStrain: false,
    });
    const cost = t.cost ?? (t.a === 'aid' ? 3 : 2) - (t.core === 1 ? 1 : 0);
    const rec = submit(g, {
      1: { a: t.a, to: '0,0' },
      2: { a: 'reload', to: '1,0' },
    });
    const tag = t.label;
    assert.equal(p.hp, 4 + t.restore, `${tag}: hp = 4 + ${t.restore}`);
    assert.equal(p.restore, t.restore, `${tag}: restore amount`);
    assert.equal(p.lastHealRound, t.r, `${tag}: lastHealRound updated`);
    assert.equal(p.cd, t.cd, `${tag}: cooldown`);
    assert.equal(p.healStrain, t.strain, `${tag}: healStrain flag`);
    assert.equal(p.shield, t.shield - cost, `${tag}: shield cost ${cost}`);
    assert.equal(p.damage, 0, `${tag}: no damage in non-global round`);
    assert.equal(p.exhaustOffset, false, `${tag}: no offset`);
    assert.equal(g.units[1].hp, 8, `${tag}: other player untouched`);
    const row = rowOf(rec, 1);
    assert.equal(row.healStrain, t.strain, `${tag}: record healStrain`);
    assert.equal(row.a, t.a, `${tag}: record action`);
    assert.equal(row.after, 4 + t.restore, `${tag}: record after`);
    if (t.strain) {
      assert.ok(p.news.some(line => line.includes('连疗负荷')), `${tag}: news mentions strain`);
      assert.ok(p.news.some(line => line.includes('基础治疗 −1（最低1）')), `${tag}: news explains penalty`);
    } else {
      assert.ok(!p.news.some(line => line.includes('连疗负荷')), `${tag}: normal heal has no strain news`);
    }
  }
});

// ===========================================================================
// 4. Rift timing
// ===========================================================================
test('rift: identical state clones -> identical prepare output (same rift cells, fall, counts)', () => {
  const g16 = rawFixture({ n: 3, r: 16 });
  F.prepare(g16); // r16 creates the first gold-2 fall wave (due 17)
  assert.ok(g16.fall && g16.fall.due === 17, 'r16 should prepare a gold-2 fall wave');
  const pre = structuredClone(g16);
  pre.round = 17;
  const c1 = structuredClone(pre), c2 = structuredClone(pre);
  F.prepare(c1);
  F.prepare(c2);
  assert.ok(c1.rift, 'fixture r17 should expose a non-null rift');
  assert.deepEqual(c1.rift, c2.rift, 'same pre-prepare state gives same rift object');
  assert.deepEqual(c1.rift.cells, c2.rift.cells, 'same rift cells');
  assert.deepEqual(c1.fall, c2.fall, 'same fall wave');
  assert.deepEqual(c1.lost, c2.lost, 'same lost cells');
  assert.equal(c1.passable, c2.passable);
  assert.equal(c1.durable, c2.durable);
  assert.equal(c1.standing, c2.standing);
  // Re-preparing an already prepared state at the same round is idempotent as well.
  const c3 = structuredClone(c1), c4 = structuredClone(c1);
  F.prepare(c3);
  F.prepare(c4);
  assert.deepEqual(c3.rift, c1.rift, 're-prepare at same round keeps the same rift');
  assert.deepEqual(c3.rift, c4.rift);
  assert.deepEqual(c3.fall, c1.fall);
});

test('rift: candidate shortage never duplicates or invents cells; zero pool yields null', () => {
  const base = rawFixture({ n: 3, r: 16 });
  F.prepare(base); // r16 -> fall due 17
  base.round = 17;
  F.prepare(base); // odd round: same fall wave persists, roll gives a 2-cell rift
  assert.ok(base.rift && base.rift.cells.length === 2, 'fixture r17 needs a 2-cell rift');
  assert.ok(base.fall && base.fall.cells.length > 0, 'fixture r17 needs a fall wave');
  const allowed = base.rift.cells.slice();
  const fallCells = base.fall.cells.slice();
  const free = base.finaleCells.filter(k => !fallCells.includes(k) && !allowed.includes(k));
  const hastenCell = free[0], occCell = free[1], lostCell = free[2], brokenCell = free[3], cliffCell = free[4];
  assert.ok(cliffCell, 'not enough free finale cells for the shortage fixture');

  // --- shortfall: only 2 allowed cells remain, need is 2 (roll unchanged) -> exactly those 2
  {
    const s = structuredClone(base);
    for (const k of base.finaleCells) s.base[k] = 'cliff';
    for (const k of allowed) s.base[k] = 'plain';
    for (const k of fallCells) s.base[k] = 'plain';
    s.base[hastenCell] = 'plain';
    s.base[occCell] = 'plain';
    s.base[lostCell] = 'plain';
    s.base[brokenCell] = 'bridge';
    s.lost = { [lostCell]: base.round - 1 };
    s.works = { [brokenCell]: { type: 'broken' } };
    s.hasten = [hastenCell];
    s.units[0].pos = occCell;
    s.fall = base.fall ? structuredClone(base.fall) : null;
    F.prepare(s);
    assert.deepEqual(s.rift.cells, allowed.slice().sort(), 'short pool must pick exactly the allowed cells');
    assert.equal(new Set(s.rift.cells).size, s.rift.cells.length, 'no duplicate rift cells');
    assert.equal(s.rift.cells.length, 2, 'pool(2) == need(2)');
    // forbidden-but-passable categories are all really present and passable ...
    for (const k of fallCells) assert.ok(F.passableAt(s, k) && !s.lost?.[k] && s.fall.cells.includes(k), `fall cell ${k} should be passable and in fall`);
    assert.ok(F.passableAt(s, hastenCell), 'hasten cell should be passable');
    assert.deepEqual(s.hasten, [hastenCell], 'injected hasten entry preserved by prepare');
    assert.ok(F.passableAt(s, occCell), 'occupied cell should be passable');
    assert.equal(s.units[0].pos, occCell, 'unit stays on the occupied cell');
    assert.ok(!s.lost?.[cliffCell], 'cliff cell is not lost');
    assert.equal(s.base[cliffCell], 'cliff');
    assert.equal(s.map[cliffCell], 'cliff');
    assert.equal(s.lost[lostCell], base.round - 1, 'lost cell recorded');
    assert.equal(s.map[lostCell], 'chasm', 'lost cell becomes chasm');
    assert.equal(s.map[brokenCell], 'broken', 'broken bridge applied by overlayWorks');
    assert.equal(s.works[brokenCell].type, 'broken');
    // ... and none of them appears in the rift.
    assert.ok(!s.rift.cells.includes(hastenCell), 'hasten cell excluded');
    assert.ok(!s.rift.cells.includes(occCell), 'occupied cell excluded');
    assert.equal(s.rift.cells.some(k => fallCells.includes(k)), false, 'fall cells excluded');
    assert.equal(s.rift.cells.some(k => k === lostCell || k === brokenCell || k === cliffCell), false, 'blocked cells excluded');
    for (const k of s.rift.cells) {
      assert.ok(s.finaleCells.includes(k), 'rift cell in finale');
      assert.ok(F.passableAt(s, k), 'rift cell passable');
      assert.ok(!s.lost?.[k], 'rift cell not lost');
      assert.ok(!F.blockedTile(F.effectiveTile(s, k)), 'rift cell not blocked');
    }
    assert.equal(s.passable, 10, 'passable = 2 allowed + 6 fall + 1 hasten + 1 occupied');
  }

  // --- shortfall: only 1 allowed cell remains -> picks 1 (does not duplicate / invent)
  {
    const s = structuredClone(base);
    for (const k of base.finaleCells) s.base[k] = 'cliff';
    s.base[allowed[0]] = 'plain';
    s.fall = null;
    s.hasten = [];
    s.units[0].pos = '4,0';
    s.units[1].pos = '-4,4';
    s.units[2].pos = '0,-4';
    F.prepare(s);
    assert.deepEqual(s.rift.cells, [allowed[0]], 'shortage 1: exactly one valid cell');
    assert.equal(s.rift.cells.length, 1);
    assert.equal(new Set(s.rift.cells).size, 1);
    assert.equal(s.passable, 1);
    assert.equal(s.rift.cells.every(k => F.passableAt(s, k) && s.finaleCells.includes(k)), true);
  }

  // --- zero pool: no passable finale cells -> rift is null (no invalid cells fabricated)
  {
    const s = structuredClone(base);
    for (const k of base.finaleCells) s.base[k] = 'cliff';
    s.fall = null;
    s.hasten = [];
    s.lost = {};
    s.units[0].pos = '4,0';
    s.units[1].pos = '-4,4';
    s.units[2].pos = '0,-4';
    F.prepare(s);
    assert.equal(s.rift, null, 'zero pool -> null rift');
    assert.equal(s.passable, 0);
  }

  // --- zero pool because every passable candidate is occupied -> null
  {
    const s = structuredClone(base);
    for (const k of base.finaleCells) s.base[k] = 'cliff';
    for (const k of allowed) s.base[k] = 'plain';
    s.fall = null;
    s.hasten = [];
    s.units[0].pos = allowed[0];
    s.units[1].pos = allowed[1];
    s.units[2].pos = '4,0';
    F.prepare(s);
    assert.equal(s.passable, 2, 'both allowed cells are passable');
    assert.equal(s.rift, null, 'no unoccupied candidate -> null rift');
  }
});

test('rift timing: hastened gold-2 collapse and rift hit the right units, once; relocation valid; hasten cleared', () => {
  const g = rawFixture({ n: 3, r: 18 });
  F.prepare(g);
  assert.ok(g.fall && g.fall.due === 19, 'r18 prepares a gold-2 fall wave (due 19)');
  assert.equal(g.fall.cells.length, 6);
  assert.equal(g.fall.due, g.round + 1);
  // choose a gold-2 cell with at least two adjacent passable non-fall finale cells
  let pick = null;
  for (const k of g.fall.cells) {
    const nb = F.around(k).filter(j => g.finaleCells.includes(j) && F.passableAt(g, j) && !g.fall.cells.includes(j));
    if (nb.length >= 2) { pick = { k, p2: nb[0], p3: nb[1] }; break; }
  }
  assert.ok(pick, 'needs a fall cell with 2 safe adjacent cells');
  const { k, p2, p3 } = pick;
  assert.notEqual(p2, p3);
  g.units[0].pos = k; // P1 stands on the gold-2 cell
  g.units[1].pos = p2; // P2 adjacent, cracks the fall cell
  g.units[2].pos = p3; // P3 adjacent, also cracks the same cell (duplicate attempt)
  for (const u of g.units) { u.seen = allCells(g); u.knownMap = { ...g.map }; u.ammo = 0; u.ap = 4; u.news = []; }
  assert.equal(F.effectiveTile(g, k), 'plain');
  assert.equal(F.passableAt(g, k), true);
  assert.equal(F.passableAt(g, p2), true);
  assert.equal(F.passableAt(g, p3), true);
  // Manually set the already-announced rift onto P2's safe cell for this round.
  g.rift = { cells: [p2], round: 18, turn: 18 };

  const rec = submit(g, {
    1: { a: 'reload', to: k },
    2: { a: 'stone', to: p2, work: 'crack', aim: k },
    3: { a: 'stone', to: p3, work: 'crack', aim: k },
  });
  const p1 = g.units[0], u2 = g.units[1], u3 = g.units[2];
  assert.equal(g.round, 19, 'round advanced');
  assert.equal(g.state, 'fight');

  // P1: exactly one fall damage (not rift), relocated off the lost cell.
  assert.equal(p1.damage, 1, 'P1 takes exactly 1 fall damage');
  assert.equal(p1.hp, 7);
  assert.deepEqual(p1.damageParts, [{ kind: 'fall', n: 1 }], 'P1 damageParts: only fall');
  assert.equal(p1.fx.fall, k, 'fx.fall records the collapse origin');
  assert.notEqual(p1.pos, k, 'P1 relocated off the collapsed cell');
  assert.ok(g.finaleCells.includes(p1.pos), 'P1 relocated inside finale');
  assert.ok(!g.lost[p1.pos], 'P1 not on a lost cell');
  assert.ok(F.passableAt(g, p1.pos), 'P1 on a passable tile');
  assert.ok(!F.blockedTile(F.effectiveTile(g, p1.pos)), 'P1 not on a blocked tile');
  assert.ok(!g.fall.cells.includes(p1.pos), 'P1 relocated to a non-fall (calm) cell');
  assert.equal(p1.exhaustOffset, false);
  assert.equal(p1.directHit, false);
  assert.ok(p1.news.includes('地面塌陷 −1 · 转移到 ' + p1.pos), 'P1 news shows fall + relocation');
  assert.ok(p1.news.includes('受伤明细 · 地面塌陷 −1'));
  assert.ok(!p1.news.some(line => line.includes('风暴裂隙')), 'P1 never sees rift damage');
  const openAfter = g.finaleCells.filter(x => F.passableAt(g, x));
  assert.ok(F.connected(openAfter), 'passable finale cells remain connected');

  // P2: exactly 1 rift; no fall, no offset, no global at r18.
  assert.equal(u2.damage, 1, 'P2 takes exactly 1 rift damage');
  assert.equal(u2.hp, 7);
  assert.deepEqual(u2.damageParts, [{ kind: 'rift', n: 1 }], 'P2 damageParts: only rift');
  assert.equal(u2.pos, p2, 'P2 stayed on the rift cell');
  assert.equal(u2.exhaustOffset, false);
  assert.ok(u2.news.includes('风暴裂隙 −1'));
  assert.ok(!u2.news.some(line => line.includes('地面塌陷')), 'P2 did not fall');
  assert.ok(u2.news.includes('震裂 · ' + k + ' 本轮末提前塌陷'), 'P2 news records the crack');
  assert.equal(u2.news.filter(line => line.startsWith('震裂 · ')).length, 1, 'P2 has one crack news line');

  // P3: cracked the same cell, but neither fall nor rift (not on rift, not on k).
  assert.equal(u3.damage, 0, 'P3 takes no damage');
  assert.equal(u3.hp, 8);
  assert.deepEqual(u3.damageParts, []);
  assert.equal(u3.pos, p3);
  // The duplicate crack is deduplicated in fieldWork: no second hasten entry, no second news line.
  assert.ok(!u3.news.some(line => line.startsWith('震裂 · ')), 'duplicate crack adds no second hasten/news entry');

  // collapse state: one lost cell; duplicate cracks handled once; hasten cleared
  assert.deepEqual(Object.keys(g.lost), [k], 'only k collapsed, once');
  assert.equal(g.lost[k], 18, 'lost records round 18');
  assert.equal(g.map[k], 'chasm', 'k is chasm after next prepare');
  assert.ok(!g.fall.cells.includes(k), 'k removed from fall.cells');
  assert.equal(g.fall.cells.length, 5, 'remaining five cells of the wave stay');
  assert.equal(g.fall.due, 19);
  assert.deepEqual(g.hasten, [], 'hasten entries removed after evacuation');
  assert.equal(g.passable, 36, 'one finale cell lost');

  // record row: end pos is the relocated cell; damage is fall only
  const r1 = rowOf(rec, 1), r2 = rowOf(rec, 2);
  assert.equal(r1.end, p1.pos, 'record end = relocated P1 cell');
  assert.equal(r1.damage, 1);
  assert.equal(r1.offset, false);
  assert.equal(r2.work, 'crack');
  assert.equal(r2.workTarget, k);
  assert.equal(r2.damage, 1);
  assert.equal(r2.offset, false);
  assert.equal(rec.units.find(r => r.id === 3).work, 'crack');
});

test('rift legality: sampled real prepared rounds never place rift on lost/blocked/fall/broken/cliff/occupied cells', () => {
  let samples = 0, rifts = 0, riftCells = 0, fallRounds = 0, cliffRounds = 0, brokenRounds = 0;
  let lostSeen = 0, minPass = 999, minDur = 999, invalid = 0;
  const issues = [];
  const bad = msg => { invalid++; if (issues.length < 20) issues.push(msg); };

  for (const pace of ['quick', 'hunt']) {
    for (const n of [3, 4]) {
      for (let gi = 0; gi < 2; gi++) {
        const seed = 0x81000000 + (pace === 'quick' ? 0 : 0x10000) + n * 100 + gi;
        const g = makeGame(n, { pace, seed });
        g.watchBots = true;
        for (const u of g.units) u.ai = true;
        const startR = pace === 'hunt' ? 44 : 16;
        const hardEnd = pace === 'hunt' ? 70 : 38;
        let prevRound = 1;
        while (g.state === 'fight' && g.round <= hardEnd) {
          if (g.round >= startR) {
            samples++;
            assert.ok(g.finaleCells && g.finaleCells.length === 37, 'finale cells available');
            const livingUnits = g.units.filter(u => u.hp > 0);
            const livingPos = new Set(livingUnits.map(u => u.pos));
            const open = g.finaleCells.filter(k => F.passableAt(g, k));
            const durable = open.filter(k => F.effectiveTile(g, k) !== 'bridge');
            const live = g.finaleCells.filter(k => !g.lost?.[k]);
            if (g.standing !== live.length) bad(`${pace}/${n}/${gi} r${g.round} standing`);
            if (g.passable !== open.length) bad(`${pace}/${n}/${gi} r${g.round} passable ${g.passable}!=${open.length}`);
            if (g.durable !== durable.length) bad(`${pace}/${n}/${gi} r${g.round} durable`);
            if (g.passable < 14 || g.durable < 14) bad(`${pace}/${n}/${gi} r${g.round} quota ${g.passable}/${g.durable}`);
            minPass = Math.min(minPass, g.passable);
            minDur = Math.min(minDur, g.durable);
            for (const u of livingUnits) {
              if (g.lost?.[u.pos]) bad(`${pace}/${n}/${gi} r${g.round} unit on lost ${u.pos}`);
              if (F.blockedTile(F.effectiveTile(g, u.pos))) bad(`${pace}/${n}/${gi} r${g.round} unit on blocked ${u.pos}`);
            }
            if ((g.hasten || []).length) bad(`${pace}/${n}/${gi} r${g.round} stale hasten`);
            if (g.fall) {
              fallRounds++;
              for (const k of g.fall.cells) {
                if (!g.finaleCells.includes(k) || g.lost?.[k] || !F.passableAt(g, k)) {
                  bad(`${pace}/${n}/${gi} r${g.round} invalid fall ${k}`);
                }
              }
            }
            if (g.finaleCells.some(k => F.effectiveTile(g, k) === 'cliff')) cliffRounds++;
            if (g.finaleCells.some(k => F.effectiveTile(g, k) === 'broken')) brokenRounds++;
            lostSeen = Math.max(lostSeen, Object.keys(g.lost || {}).length);
            if (g.rift) {
              rifts++;
              const cells = g.rift.cells;
              riftCells += cells.length;
              if (g.rift.round !== g.round || g.rift.turn !== g.round) bad(`${pace}/${n}/${gi} r${g.round} rift round`);
              if (new Set(cells).size !== cells.length) bad(`${pace}/${n}/${gi} r${g.round} duplicate rift`);
              if (cells.length < 2 || cells.length > 3) bad(`${pace}/${n}/${gi} r${g.round} rift len ${cells.length}`);
              for (const k of cells) {
                if (!g.finaleCells.includes(k)) bad(`${pace}/${n}/${gi} r${g.round} rift outside ${k}`);
                if (g.lost?.[k]) bad(`${pace}/${n}/${gi} r${g.round} rift on lost ${k}`);
                if (!F.passableAt(g, k)) bad(`${pace}/${n}/${gi} r${g.round} rift impassable ${k}`);
                if (F.blockedTile(F.effectiveTile(g, k))) bad(`${pace}/${n}/${gi} r${g.round} rift blocked ${k} ${F.effectiveTile(g, k)}`);
                if (g.fall && g.fall.cells.includes(k)) bad(`${pace}/${n}/${gi} r${g.round} rift on fall ${k}`);
                if ((g.hasten || []).includes(k)) bad(`${pace}/${n}/${gi} r${g.round} rift on hasten ${k}`);
                if (livingPos.has(k)) bad(`${pace}/${n}/${gi} r${g.round} rift on unit ${k}`);
              }
            }
          }
          F.resolve(g);
          assert.ok(g.round > prevRound || g.state === 'end', `${pace}/${n}/${gi} round must advance or end`);
          prevRound = g.round;
        }
        assert.equal(g.state, 'end', `${pace}/${n}/${gi} must end (round ${g.round})`);
      }
    }
  }
  assert.equal(invalid, 0, 'rift/collapse legality violations: ' + issues.join(' | '));
  assert.ok(samples >= 80, `sampled prepared rounds (${samples})`);
  assert.ok(rifts >= 60, `sampled non-null rifts (${rifts})`);
  assert.ok(riftCells >= 150, `sampled rift cells (${riftCells})`);
  assert.ok(fallRounds >= 40, `sampled fall-warning rounds (${fallRounds})`);
  assert.ok(cliffRounds >= 10, `sampled rounds with finale cliffs (${cliffRounds})`);
  assert.ok(brokenRounds >= 5, `sampled rounds with broken bridges (${brokenRounds})`);
  assert.ok(lostSeen >= 14, `sampled collapse state (max lost ${lostSeen})`);
  assert.ok(minPass >= 14 && minDur >= 14, `min sampled passable/durable ${minPass}/${minDur}`);
});

test('rift: a broken bridge, lost cells and occupied cells are excluded (late-round real state)', () => {
  // Build a real late-round state: plain map + one bridge at the finale centre, four collapse waves.
  const g = rawFixture({ n: 2, r: 16, bridge: ['0,0'] });
  F.prepare(g);
  const alive = () => g.units.filter(p => p.hp > 0);
  for (let r = 17; r <= 30; r++) {
    g.round = r;
    if (g.fall && g.fall.due === r) F.evacuate(g, alive());
    F.prepare(g);
  }
  assert.equal(g.round, 30);
  assert.equal(g.map['0,0'], 'bridge');
  assert.equal(g.passable, 15, '14 durable + 1 bridge passable');
  assert.equal(g.durable, 14);
  assert.equal(g.fall, null);
  assert.equal(Object.keys(g.lost).length, 22);
  assert.ok(g.rift && g.rift.cells.includes('0,0'), 'fixture: the unbroken bridge is a legal rift cell');
  const before = g.rift.cells.slice();

  // Break the bridge without touching the round/seed -> same roll, bridge must drop out of the pool.
  g.works['0,0'] = { type: 'broken' };
  F.prepare(g);
  assert.equal(g.map['0,0'], 'broken');
  assert.equal(g.works['0,0'].type, 'broken');
  assert.equal(F.passableAt(g, '0,0'), false);
  assert.ok(g.rift, 'a rift should still exist after the bridge was excluded');
  assert.ok(!g.rift.cells.includes('0,0'), 'broken bridge (former rift cell) must be excluded: ' + JSON.stringify(before));
  assert.equal(g.rift.round, 30);
  assert.equal(new Set(g.rift.cells).size, g.rift.cells.length, 'unique rift cells');
  assert.ok(g.rift.cells.length >= 2 && g.rift.cells.length <= 3);
  assert.equal(g.passable, 14, 'broken bridge no longer counts as passable');
  assert.equal(g.durable, 14);
  assert.equal(g.standing, 15);
  for (const k of g.rift.cells) {
    assert.ok(g.finaleCells.includes(k), `rift ${k} inside finale`);
    assert.ok(F.passableAt(g, k), `rift ${k} passable`);
    assert.ok(!g.lost[k], `rift ${k} not lost`);
    assert.ok(!F.blockedTile(F.effectiveTile(g, k)), `rift ${k} not blocked`);
    assert.ok(g.units.every(u => !u.hp || u.pos !== k), `rift ${k} unoccupied`);
  }
  const open = g.finaleCells.filter(k => F.passableAt(g, k));
  assert.ok(F.connected(open), 'remaining passable cells connected');
});

// ===========================================================================
// 5. Bridge-broken player relocation
// ===========================================================================
test('bridge relocation: unit on a bridge is shot-broken out and relocated by next prepare (round 30)', () => {
  const g = settleFixture({ n: 2, r: 30, bridge: ['1,0'] });
  place(g, '1,0', '2,0');
  g.units[0].ammo = 0;
  g.units[1].ammo = 3;
  refreshSight(g);
  const p1 = g.units[0], p2 = g.units[1];
  assert.equal(g.map['1,0'], 'bridge');
  assert.equal(F.passableAt(g, '1,0'), true);
  assert.equal(g.finaleCells.includes('1,0'), true);

  const rec = submit(g, {
    1: { a: 'reload', to: '1,0' },
    2: { a: 'shoot', to: '2,0', aim: '1,0', n: 2 },
  });
  assert.equal(g.round, 31);
  assert.equal(g.state, 'fight');
  // bridge is broken and no longer passable
  assert.equal(g.map['1,0'], 'broken');
  assert.equal(g.works['1,0'].type, 'broken');
  assert.equal(F.passableAt(g, '1,0'), false);
  // P1 was moved off the broken bridge to a passable, connected, non-lost finale cell
  assert.notEqual(p1.pos, '1,0', 'P1 relocated off the broken bridge');
  assert.ok(g.finaleCells.includes(p1.pos), 'P1 is inside finale');
  assert.ok(!g.lost[p1.pos], 'P1 is not on a lost cell');
  assert.ok(F.passableAt(g, p1.pos), 'P1 is on a passable tile');
  assert.ok(!F.blockedTile(F.effectiveTile(g, p1.pos)), 'P1 is not on a blocked tile');
  assert.ok(!(g.fall?.cells || []).includes(p1.pos), 'P1 is not on a fall-warning cell');
  const open = g.finaleCells.filter(k => F.passableAt(g, k));
  assert.ok(F.connected(open), 'passable finale region stays connected');
  assert.equal(g.passable, 36, 'only the bridge was lost from passable');
  assert.equal(g.durable, 36);
  assert.equal(g.passable, open.length);
  assert.ok(p1.news.includes('木桥坍塌 · 退到 ' + p1.pos), 'news tells the player where they were moved');
  // P1 was standing on the aimed cell: 2 shots + centre precision bonus = 3 damage, +1 global
  assert.equal(p1.damage, 4);
  assert.equal(p1.hp, 4);
  assert.deepEqual(p1.damageParts, [
    { kind: 'shoot', by: 2, n: 3 },
    { kind: 'exhaust', n: 1 },
  ]);
  assert.ok(!p1.damageParts.some(x => x.kind === 'fall'), 'bridge relocation must not add fall damage');
  assert.equal(p1.exhaustOffset, false);
  // P2's prediction hit P1, so P2 did direct damage and offsets its own global exhaustion.
  assert.equal(p2.pos, '2,0');
  assert.equal(p2.hp, 8);
  assert.equal(p2.damage, 0);
  assert.equal(p2.exhaustOffset, true);
  assert.deepEqual(p2.damageParts, [{ kind: 'exhaust', n: 0, offset: true }]);
  const r1 = rowOf(rec, 1);
  // record.end is the end-of-resolve position (on the now-broken bridge); the move happens
  // in the following prepare's overlayWorks, which is after the history record is written.
  assert.equal(r1.end, '1,0', 'record end is the bridge cell at end of resolve');
  assert.equal(r1.after, 4);
  assert.equal(r1.damage, 4);
  // A freshly generated rift never lands on the relocated player.
  if (g.rift) assert.ok(!g.rift.cells.includes(p1.pos) && !g.rift.cells.includes(p2.pos), 'new rift avoids occupied cells');
});

test('bridge relocation: late (round 37) bridge break still keeps passable >= 14 and connected', () => {
  // Real collapse progression with a bridge at the finale centre: 4 waves -> durable 14, passable 15.
  const g = rawFixture({ n: 2, r: 16, bridge: ['0,0'] });
  F.prepare(g);
  const alive = () => g.units.filter(p => p.hp > 0);
  for (let r = 17; r <= 37; r++) {
    g.round = r;
    if (g.fall && g.fall.due === r) F.evacuate(g, alive());
    F.prepare(g);
  }
  assert.equal(g.round, 37);
  assert.equal(g.map['0,0'], 'bridge');
  assert.equal(g.passable, 15, '14 durable + bridge');
  assert.equal(g.durable, 14);
  assert.equal(g.fall, null);
  assert.equal(Object.keys(g.lost).length, 22);
  assert.equal(g.standing, 15);
  const openBefore = g.finaleCells.filter(k => F.passableAt(g, k));
  assert.equal(openBefore.length, 15);
  assert.ok(F.connected(openBefore));

  // Prepare the final screenplay: P1 stands on the centre bridge; P2 aims at it from within 3.
  const p1 = g.units[0], p2 = g.units[1];
  for (const p of [p1, p2]) {
    Object.assign(p, {
      hp: 8, max: 8, ammo: 0, shield: 0, ap: 4, cd: 0, heat: 0, revived: false,
      core: null, branches: [], last: '', order: null, news: [],
      damageParts: [], exhaustOffset: false, directHit: false, healStrain: false,
      lastHealRound: 0, predictAt: 0, skillCD: 0, cool: 0, ai: false,
    });
  }
  g.units[1].ammo = 3;
  g.units[0].pos = '0,0';
  const p2cell = g.finaleCells
    .filter(k => k !== '0,0' && !g.lost[k] && F.passableAt(g, k) && F.dist(k, '0,0') <= 3)
    .sort()[0];
  assert.ok(p2cell, 'a safe firing cell exists for P2');
  g.units[1].pos = p2cell;
  refreshSight(g);
  g.rift = null; // isolate the bridge/relocation rule from the random rift
  assert.equal(F.storm(g).global, 1, 'round 37 is final-stretch global');
  assert.equal(F.storm(g).offset, true);

  const rec = submit(g, {
    1: { a: 'reload', to: '0,0' },
    2: { a: 'shoot', to: p2cell, aim: '0,0', n: 2 },
  });
  assert.equal(g.round, 38, 'round 37 resolved into the hard-end round');
  assert.equal(g.state, 'fight', 'game still in fight before round 38 resolves');
  assert.equal(g.map['0,0'], 'broken', 'bridge broke on the final stretch');
  assert.equal(g.works['0,0'].type, 'broken');
  assert.equal(F.passableAt(g, '0,0'), false);
  // relocation happened during prepare(38)
  assert.notEqual(p1.pos, '0,0', 'P1 was relocated off the broken bridge');
  assert.ok(g.finaleCells.includes(p1.pos), 'P1 in finale');
  assert.ok(!g.lost[p1.pos], 'P1 not on lost');
  assert.ok(F.passableAt(g, p1.pos), 'P1 on passable tile');
  assert.ok(!g.fall || !g.fall.cells.includes(p1.pos), 'P1 not on a fall-warning tile');
  assert.ok(p1.news.includes('木桥坍塌 · 退到 ' + p1.pos));
  // quota guarantee survives the final bridge break
  const open = g.finaleCells.filter(k => F.passableAt(g, k));
  assert.equal(g.passable, 14, 'passable stays at the 14-cell floor');
  assert.equal(g.durable, 14, 'durable stays at the 14-cell floor');
  assert.equal(g.standing, 15, '15 physical tiles remain; broken bridge is not counted as passable');
  assert.equal(open.length, 14);
  assert.ok(g.passable >= 14, 'minimum 14 passable tiles maintained');
  assert.ok(g.durable >= 14, 'minimum 14 durable tiles maintained');
  assert.ok(F.connected(open), 'remaining passable cells connected');
  // P1 was on the aimed bridge: 2 shots + centre bonus = 3, +1 global; no fall damage.
  assert.equal(p1.hp, 4);
  assert.equal(p1.damage, 4);
  assert.deepEqual(p1.damageParts, [
    { kind: 'shoot', by: 2, n: 3 },
    { kind: 'exhaust', n: 1 },
  ]);
  assert.ok(!p1.damageParts.some(x => x.kind === 'fall'));
  assert.equal(p1.exhaustOffset, false);
  // P2 hit P1, so it offsets its own global; hp stays 8.
  assert.equal(p2.hp, 8);
  assert.equal(p2.damage, 0);
  assert.equal(p2.exhaustOffset, true);
  assert.equal(rowOf(rec, 1).end, '0,0', 'record end is the bridge cell at end of resolve');
  assert.equal(rowOf(rec, 1).after, 4);
  assert.equal(g.fall, null, 'no extra collapse wave after the fourth wave');
});

test('bridge relocation: non-finale bridge break (round 10) moves the unit to a passable connected cell', () => {
  const g = makeGame(2, { pace: 'quick', seed: 0x81b100 });
  g.round = 10;
  const cells = Object.keys(g.map);
  g.base = Object.fromEntries(cells.map(k => [k, 'plain']));
  g.base['2,0'] = 'bridge';
  g.map = { ...g.base };
  g.fall = null; g.lost = {}; g.works = {}; g.hasten = []; g.rift = null; g.burned = {}; g.readyAt = {};
  delete g.finaleCenter; delete g.finaleTurn; delete g.finaleCells; delete g.finaleMap; delete g.finaleName;
  for (const u of g.units) resetUnit(u, { cells, map: g.map });
  F.prepare(g);
  calmHazards(g);
  assert.equal(g.finaleCenter, undefined, 'round 10 has no finale');
  assert.equal(g.rift, null);
  place(g, '2,0', '1,0');
  const p1 = g.units[0], p2 = g.units[1];
  p1.ammo = 0;
  p2.ammo = 3;
  refreshSight(g);
  const rec = submit(g, {
    1: { a: 'reload', to: '2,0' },
    2: { a: 'shoot', to: '1,0', aim: '2,0', n: 2 },
  });
  assert.equal(g.round, 11);
  assert.equal(g.map['2,0'], 'broken');
  assert.notEqual(p1.pos, '2,0', 'P1 relocated off the broken bridge');
  assert.ok(g.map[p1.pos], 'P1 is on an existing map cell');
  assert.ok(F.passableAt(g, p1.pos), 'P1 is on a passable tile');
  assert.ok(!F.blockedTile(F.effectiveTile(g, p1.pos)));
  assert.ok(!p1.news.includes('地面塌陷'), 'bridge break is not a collapse');
  assert.ok(p1.news.includes('木桥坍塌 · 退到 ' + p1.pos));
  const open = cells.filter(k => F.passableAt(g, k));
  assert.ok(F.connected(open), 'whole-map passable area stays connected');
  assert.equal(g.finaleCenter, undefined, 'still no finale after prepare(11)');
  // no global exhaustion at r10; P1 takes only the aimed 3 damage; P2 takes 0
  assert.equal(p1.damage, 3);
  assert.equal(p1.hp, 5);
  assert.equal(p2.damage, 0);
  assert.equal(p2.hp, 8);
  assert.equal(rowOf(rec, 1).end, '2,0', 'record end is the bridge cell at end of resolve');
});

test('old V8.0.0.4 mid-finale save loads in V8.1 with computed passable fallback', () => {
  const Old = require('./baseline-v8.0.0.4.cjs');
  let s = 0x8100c0de;
  const savedRandom = Math.random;
  Math.random = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  try {
    const old = Old.create('free', '旧档', 'a');
    old.rules.pace = 'quick'; old.bless = false;
    Old.apply(old, 'a', { type: 'bot' });
    Old.apply(old, 'a', { type: 'start' });
    old.round = 16; Old.prepare(old); old.round = 17; Old.prepare(old);
    const saved = JSON.parse(JSON.stringify(old));
    delete saved.passable; delete saved.durable; delete saved.exhaust;
    const view = F.view(saved, 'a');
    assert(view.standing >= view.passable && view.passable >= 14 && view.durable >= 14);
    assert.equal(typeof view.exhaust.global, 'number');
    assert.equal(view.step, null);
  } finally { Math.random = savedRandom }
});

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------
console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) {
  console.error('\nFailed tests:');
  for (const f of failures) console.error(' - ' + f.name + ': ' + String(f.err && f.err.message || f.err));
  process.exitCode = 1;
} else {
  console.log('All V8.1 settlement / rift timing checks passed.');
}
