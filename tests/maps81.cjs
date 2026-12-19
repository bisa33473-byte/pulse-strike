'use strict';
// V8.1 "绝境争锋" map pressure + P0 fixed-seed regressions.
// Run: node tests/maps81.cjs
//
// Part 1: 504 deterministic maps (2/3/4/6 players x quick/hunt x layouts 1/2/3, 21 seeds each)
//         are checked for terrain shape, connectivity and all four finale collapse waves.
// Part 2: fixed P0 cases from REQUIREMENTS-V8.1.txt, proven on the old V8.0.0.4 baseline
//         (tests/baseline-v8.0.0.4.cjs) and on the current V8.1 engine.
// Part 3: multi-hasten resolve, and breaking every bridge in the middle of a finale run.
//
// Only the old baseline's default exports are used. After prepare(), its own overlayWorks()
// has written the effective terrain into g.map, so old passable sets are derived from g.map.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const START_NS = process.hrtime.bigint();
const ROOT = path.resolve(__dirname, '..');
const F = require(path.join(ROOT, 'script.js'));

function loadBaseline() {
  const js = fs.readFileSync(path.join(__dirname, 'baseline-v8.0.0.4.cjs'), 'utf8');
  const a = js.indexOf('const Frontier=');
  const b = js.indexOf('// Optional local network host');
  assert(a >= 0 && b > a, 'baseline-v8.0.0.4.cjs: Frontier block not found');
  return Function(js.slice(a, b) + ';return Frontier')();
}
const OLD = loadBaseline();

// ---------------------------------------------------------------------------
// Deterministic randomness. Same Numerical Recipes LCG as tests/terrain8.cjs.
// ---------------------------------------------------------------------------
function makeRng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function withRng(seed, fn) {
  const saved = Math.random;
  Math.random = makeRng(seed);
  try { return fn(); } finally { Math.random = saved; }
}
function startSeeded(engine, seed, players, pace, layout) {
  return withRng(seed, () => {
    const g = engine.create('free', '甲', 'a');
    g.rules.pace = pace;
    g.rules.bless = false;
    g.layout = layout;
    for (let i = 1; i < players; i++) engine.apply(g, 'a', { type: 'bot' });
    engine.apply(g, 'a', { type: 'start' });
    return g;
  });
}

const PLAYERS = [2, 3, 4, 6];
const PACES = ['quick', 'hunt'];
const LAYOUTS = [1, 2, 3];
const MAPS_PER_CELL = 21;
const MAP_SEED_BASE = 0x81a50000;
const MAP_SEED_STEP = 0x9e3779b1; // 0x9e3779b1 is the conventional golden-ratio step
function mapSeed(index) {
  return (MAP_SEED_BASE + Math.imul(index, MAP_SEED_STEP)) >>> 0;
}

// ---------------------------------------------------------------------------
// Small graph / terrain helpers
// ---------------------------------------------------------------------------
function bfsReach(engine, start, allowed) {
  if (!allowed.has(start)) return new Set();
  const seen = new Set([start]);
  const q = [start];
  for (let i = 0; i < q.length; i++) {
    for (const j of engine.around(q[i])) {
      if (allowed.has(j) && !seen.has(j)) { seen.add(j); q.push(j); }
    }
  }
  return seen;
}
function componentsOf(engine, cells) {
  const left = new Set(cells);
  const out = [];
  for (const start of cells) {
    if (!left.has(start)) continue;
    left.delete(start);
    const q = [start];
    for (let i = 0; i < q.length; i++) {
      for (const j of engine.around(q[i])) if (left.delete(j)) q.push(j);
    }
    out.push(q);
  }
  return out.sort((a, b) => b.length - a.length || String(a[0]).localeCompare(String(b[0])));
}

// Initial map invariants (before the finale starts).
function verifyInitial(engine, g, meta, tag) {
  const keys = Object.keys(g.map);
  const bridges = keys.filter(k => g.map[k] === 'bridge');
  const rivers = keys.filter(k => g.map[k] === 'river');
  const cliffs = keys.filter(k => g.map[k] === 'cliff');

  assert(bridges.length >= 1 && bridges.length <= 2,
    `${tag}: bridge count ${bridges.length} not in 1..2`);
  if (bridges.length === 2) {
    assert(g.radius >= 5, `${tag}: twin bridges on radius ${g.radius} (<5)`);
    const gap = engine.dist(bridges[0], bridges[1]);
    assert(gap >= 3, `${tag}: twin bridges ${bridges.join(' / ')} too close (gap ${gap})`);
  }
  assert(rivers.length >= 3, `${tag}: only ${rivers.length} river cells (<3)`);
  assert.equal(cliffs.length, 2, `${tag}: cliff count ${cliffs.length} !== 2`);
  assert(engine.around(cliffs[0]).includes(cliffs[1]),
    `${tag}: cliffs ${cliffs.join(' / ')} are not adjacent`);

  assert.equal(g.units.length, meta.players, `${tag}: player count ${g.units.length}`);
  const units = g.units.filter(u => u.hp > 0);
  assert.equal(units.length, meta.players, `${tag}: living spawns ${units.length}`);
  assert(!g.lost || Object.keys(g.lost).length === 0, `${tag}: unexpected lost cells before finale`);

  const pass = keys.filter(k => !engine.blockedTile(g.map[k]));
  const passSet = new Set(pass);
  assert(engine.connected(pass), `${tag}: initial passable region is disconnected`);
  const noBridge = pass.filter(k => g.map[k] !== 'bridge');
  const noBridgeSet = new Set(noBridge);
  assert(engine.connected(noBridge), `${tag}: bridge-free passable region is disconnected`);

  for (const u of units) {
    assert(passSet.has(u.pos),
      `${tag}: spawn P${u.id} at ${u.pos} is blocked (${g.map[u.pos]})`);
    const reached = bfsReach(engine, u.pos, passSet);
    assert.equal(reached.size, pass.length,
      `${tag}: spawn P${u.id} at ${u.pos} reaches ${reached.size}/${pass.length} passable cells`);
    assert(noBridgeSet.has(u.pos), `${tag}: spawn P${u.id} at ${u.pos} is a bridge`);
    const reachedNoBridge = bfsReach(engine, u.pos, noBridgeSet);
    assert.equal(reachedNoBridge.size, noBridge.length,
      `${tag}: spawn P${u.id} reaches ${reachedNoBridge.size}/${noBridge.length} bridge-free cells`);
  }

  const sig = keys.slice().sort().map(k => k + ':' + g.map[k]).join('|');
  return {
    bridges, rivers: rivers.length, cliffs: cliffs.slice(), sig,
    passable: pass.length, bridgeFree: noBridge.length,
    twinGap: bridges.length === 2 ? engine.dist(bridges[0], bridges[1]) : null,
  };
}

// New-engine finale state. g.standing/g.passable/g.durable must agree with real terrain.
function inspectFinale(engine, g, where) {
  assert(Array.isArray(g.finaleCells) && g.finaleCells.length > 0, `${where}: no finaleCells`);
  const c = engine.finaleCounts(g);
  const lostKeys = Object.keys(g.lost || {});
  for (const k of lostKeys) {
    assert(g.finaleCells.includes(k), `${where}: lost cell ${k} is outside finaleCells`);
  }
  const live = g.finaleCells.filter(k => !g.lost?.[k]);
  const open = live.filter(k => !engine.blockedTile(engine.effectiveTile(g, k)));
  const durable = open.filter(k => engine.effectiveTile(g, k) !== 'bridge');

  assert.equal(c.live.length, live.length, `${where}: finaleCounts.live ${c.live.length} !== ${live.length}`);
  assert.equal(c.standing, live.length, `${where}: finaleCounts.standing ${c.standing} !== ${live.length}`);
  assert.equal(c.passable, open.length, `${where}: finaleCounts.passable ${c.passable} !== ${open.length}`);
  assert.equal(c.durableCount, durable.length, `${where}: finaleCounts.durableCount ${c.durableCount} !== ${durable.length}`);
  assert.equal(c.durable.length, durable.length, `${where}: finaleCounts.durable.length ${c.durable.length} !== ${durable.length}`);

  assert.equal(g.standing, live.length, `${where}: g.standing ${g.standing} !== live ${live.length}`);
  assert.equal(g.passable, open.length, `${where}: g.passable ${g.passable} !== passable ${open.length}`);
  assert.equal(g.durable, durable.length, `${where}: g.durable ${g.durable} !== durable ${durable.length}`);
  assert(g.standing >= g.passable, `${where}: standing ${g.standing} < passable ${g.passable}`);
  assert(g.passable >= g.durable, `${where}: passable ${g.passable} < durable ${g.durable}`);
  assert(g.passable >= 14, `${where}: passable ${g.passable} < 14`);
  assert(g.durable >= 14, `${where}: durable ${g.durable} < 14`);
  assert(engine.connected(open), `${where}: passable region disconnected (${open.length} cells)`);
  assert(engine.connected(durable), `${where}: bridge-free durable region disconnected (${durable.length} cells)`);

  return { c, live, open, durable, openSet: new Set(open), durableSet: new Set(durable) };
}

// Rift legality at the current state (called right after prepare()).
function verifyRift(engine, g, where) {
  const rift = g.rift;
  if (!rift) return 0;
  const cells = rift.cells;
  assert(Array.isArray(cells) && cells.length > 0, `${where}: rift has no cells`);
  assert.deepEqual(cells, cells.slice().sort(), `${where}: rift cells not sorted: ${cells.join(' / ')}`);
  assert.equal(new Set(cells).size, cells.length, `${where}: duplicate rift cells ${cells.join(' / ')}`);
  assert.equal(rift.round, g.round, `${where}: rift.round ${rift.round} !== ${g.round}`);
  assert.equal(rift.turn, g.round, `${where}: rift.turn ${rift.turn} !== ${g.round}`);

  const open = new Set(engine.finaleCounts(g).open);
  const occupied = new Set(g.units.filter(u => u.hp > 0).map(u => u.pos));
  const fall = new Set(g.fall?.cells || []);
  const hasten = new Set(g.hasten || []);
  for (const k of cells) {
    assert(g.finaleCells.includes(k), `${where}: rift ${k} outside finaleCells`);
    assert(!g.lost?.[k], `${where}: rift ${k} is already lost`);
    assert(!engine.blockedTile(engine.effectiveTile(g, k)),
      `${where}: rift ${k} is blocked (${engine.effectiveTile(g, k)})`);
    assert(engine.passableAt(g, k), `${where}: rift ${k} is not currently passable`);
    assert(open.has(k), `${where}: rift ${k} is not in the current open set`);
    assert(!fall.has(k), `${where}: rift ${k} overlaps the fall warning`);
    assert(!hasten.has(k), `${where}: rift ${k} overlaps g.hasten`);
    assert(!occupied.has(k), `${where}: rift ${k} is occupied by a living unit`);
  }
  return cells.length;
}

// Full new-engine finale run: rounds r..r+8, four waves, post-final state r+8.
// Losses are applied at odd t (matching the existing terrain8.cjs simulation convention):
// g.fall is marked lost during the due round, then the next prepare() applies it.
function checkNewFinale(engine, g, r, tag, stats) {
  g.round = r - 1;
  engine.prepare(g);
  const waves = [];
  const lostSoFar = new Set();
  const lostRound = new Map();
  let entry = null;

  for (let t = 0; t <= 8; t++) {
    g.round = r + t;
    engine.prepare(g);
    const where = `${tag} t=${t} round=${g.round}`;
    const st = inspectFinale(engine, g, where);

    // 1. Every marked loss has taken effect, and no other cell was lost.
    const lostKeys = Object.keys(g.lost || {});
    assert.equal(lostKeys.length, lostSoFar.size,
      `${where}: ${lostKeys.length} lost cells, expected ${lostSoFar.size}`);
    for (const k of lostKeys) {
      assert(lostSoFar.has(k), `${where}: unexpected lost cell ${k}`);
      assert.equal(g.lost[k], lostRound.get(k),
        `${where}: lost-round stamp for ${k} is ${g.lost[k]}, expected ${lostRound.get(k)}`);
      assert(engine.blockedTile(engine.effectiveTile(g, k)),
        `${where}: lost ${k} is still passable (${engine.effectiveTile(g, k)})`);
    }
    for (const k of lostSoFar) {
      assert(g.lost?.[k], `${where}: expected lost cell ${k} is missing`);
      assert(engine.blockedTile(engine.effectiveTile(g, k)),
        `${where}: lost ${k} is passable in effective terrain (${engine.effectiveTile(g, k)})`);
    }
    if (lostSoFar.size) {
      assert.equal(g.standing, g.finaleCells.length - lostSoFar.size,
        `${where}: standing ${g.standing} !== 37 - ${lostSoFar.size} lost`);
    }

    // 2. Warning / wave timing. Exactly four non-empty waves, then no fall.
    if (t % 2 === 0) {
      if (t < 8) {
        assert(g.fall, `${where}: expected collapse wave ${waves.length + 1}; only ${waves.length} found`);
      } else {
        assert.equal(g.fall, null, `${where}: extra fifth collapse wave after four waves`);
      }
      if (g.fall) {
        const cells = g.fall.cells;
        assert.equal(g.fall.due, g.round + 1,
          `${where}: new wave due ${g.fall.due}, expected ${g.round + 1}`);
        assert(Array.isArray(cells) && cells.length >= 1 && cells.length <= 6,
          `${where}: fall wave size ${cells && cells.length} not in 1..6`);
        assert.equal(new Set(cells).size, cells.length,
          `${where}: duplicate fall cells ${cells.join(' / ')}`);
        assert.equal(waves.length, t / 2, `${where}: wave numbering drifted`);
        for (const k of cells) {
          assert(st.openSet.has(k), `${where}: fall cell ${k} is not in the current passable set`);
          assert(engine.passableAt(g, k), `${where}: fall cell ${k} is not passableAt`);
          assert(!engine.blockedTile(engine.effectiveTile(g, k)),
            `${where}: fall cell ${k} is blocked (${engine.effectiveTile(g, k)})`);
          assert(!g.lost?.[k], `${where}: fall cell ${k} is already lost`);
          assert(!lostSoFar.has(k), `${where}: fall cell ${k} was already collapsed`);
          assert(!g.rift?.cells.includes(k), `${where}: fall cell ${k} overlaps the current rift`);
        }
        waves.push(cells.slice());
        if (stats) { stats.waves++; stats.fallCells += cells.length; stats.maxWave = Math.max(stats.maxWave, cells.length); }
      }
    } else {
      assert(g.fall, `${where}: warning disappeared before its due round`);
      assert.equal(g.fall.due, g.round, `${where}: warning due ${g.fall.due} !== current round ${g.round}`);
      assert.deepEqual(g.fall.cells, waves[waves.length - 1],
        `${where}: warning cells changed between issue and due round`);
      assert.equal(waves.length, (t + 1) / 2, `${where}: missing warning wave`);
      for (const k of g.fall.cells) {
        assert(st.openSet.has(k), `${where}: warned cell ${k} is not passable at due time`);
        assert(engine.passableAt(g, k), `${where}: warned cell ${k} not passableAt at due time`);
      }
    }

    // 3. Entry snapshot for fixed-case assertions/candidate selection.
    if (t === 0) {
      entry = {
        standing: g.standing, passable: g.passable, durable: g.durable,
        fallDue: g.fall?.due ?? null, fallCells: g.fall?.cells.length ?? 0,
        riftCells: g.rift?.cells.length ?? 0,
        bridges: Object.keys(g.map).filter(k => engine.effectiveTile(g, k) === 'bridge'),
        bridgesInCircle: g.finaleCells.filter(k => engine.effectiveTile(g, k) === 'bridge'),
        tiles: Object.fromEntries(g.finaleCells.map(k => [k, engine.effectiveTile(g, k)])),
      };
    }

    // 4. Rift legality: checked on every prepare, i.e. for every wave event.
    const riftN = verifyRift(engine, g, where);
    if (riftN) {
      assert(!g.rift.cells.some(k => g.fall?.cells.includes(k)), `${where}: rift/fall overlap`);
      if (stats) { stats.riftEvents++; stats.riftCells += riftN; }
    }

    if (stats) {
      stats.minStanding = Math.min(stats.minStanding, g.standing);
      stats.minPassable = Math.min(stats.minPassable, g.passable);
      stats.minDurable = Math.min(stats.minDurable, g.durable);
    }

    // 5. Due cells keep exactly the announced list, then become lost for next prepare().
    if (t % 2 === 1) {
      assert(g.fall, `${where}: no warning to collapse`);
      for (const k of g.fall.cells) {
        assert(!lostSoFar.has(k), `${where}: warning re-lists already collapsed ${k}`);
        assert(engine.passableAt(g, k), `${where}: warning cell ${k} not passable just before collapse`);
      }
      g.lost ??= {};
      for (const k of g.fall.cells) {
        g.lost[k] = g.round;
        lostSoFar.add(k);
        lostRound.set(k, g.round);
      }
    }

    if (t === 8) {
      if (stats) {
        stats.finalStandingSum += g.standing;
        stats.finalPassableSum += g.passable;
        stats.finalDurableSum += g.durable;
      }
    }
  }

  assert.equal(waves.length, 4, `${tag}: expected exactly 4 waves, saw ${waves.length}`);
  const waveTotal = waves.reduce((n, w) => n + w.length, 0);
  assert.equal(waveTotal, lostSoFar.size, `${tag}: waves sum ${waveTotal} !== lost cells ${lostSoFar.size}`);
  assert.equal(lostSoFar.size, Object.keys(g.lost || {}).length, `${tag}: lost count drift after run`);
  assert.equal(g.fall, null, `${tag}: fall wave still present after 4 waves`);
  for (const k of lostSoFar) {
    assert(engine.blockedTile(engine.effectiveTile(g, k)), `${tag}: final lost cell ${k} became passable`);
  }
  return {
    entry, waves, lost: lostSoFar.size,
    final: { standing: g.standing, passable: g.passable, durable: g.durable, fall: g.fall, lost: lostSoFar.size },
  };
}

// ---------------------------------------------------------------------------
// PART 1 — 504-map stress test
// ---------------------------------------------------------------------------
const CASES = [];
for (const players of PLAYERS) for (const pace of PACES) for (const layout of LAYOUTS) for (let rep = 0; rep < MAPS_PER_CELL; rep++) {
  CASES.push({ players, pace, layout, rep });
}
assert.equal(CASES.length, 504, 'expected 24 combos x 21 = 504 maps');

const stats = {
  maps: 0, combos: new Map(), bridgeHist: { 1: 0, 2: 0 }, riverHist: {},
  twin: 0, single: 0, singleShort: 0, singleMid: 0, singleWide: 0, twinGapMin: Infinity,
  waves: 0, fallCells: 0, maxWave: 0, riftEvents: 0, riftCells: 0,
  minStanding: Infinity, minPassable: Infinity, minDurable: Infinity,
  finalStandingSum: 0, finalPassableSum: 0, finalDurableSum: 0,
};
const mapSignatures = new Set();
const mapSeedSeen = new Set();
const breakCandidates = { quick: null, hunt: null };

for (let i = 0; i < CASES.length; i++) {
  const meta = CASES[i];
  const tag = `[map ${String(i).padStart(3, '0')} ${meta.players}p/${meta.pace}/L${meta.layout}#${meta.rep}]`;
  const g = startSeeded(F, mapSeed(i), meta.players, meta.pace, meta.layout);
  const info = verifyInitial(F, g, meta, tag);

  assert(!mapSignatures.has(info.sig), `${tag}: duplicate map terrain signature`);
  mapSignatures.add(info.sig);
  const seedKey = mapSeed(i);
  assert(!mapSeedSeen.has(seedKey), `${tag}: duplicate seed ${seedKey}`);
  mapSeedSeen.add(seedKey);

  const combo = `${meta.players}/${meta.pace}/L${meta.layout}`;
  stats.combos.set(combo, (stats.combos.get(combo) || 0) + 1);
  stats.bridgeHist[info.bridges.length]++;
  stats.riverHist[info.rivers] = (stats.riverHist[info.rivers] || 0) + 1;
  if (info.bridges.length === 2) {
    stats.twin++;
    stats.twinGapMin = Math.min(stats.twinGapMin, info.twinGap);
  } else {
    stats.single++;
    // River-count inference: the generator's long/shoal routes can both yield 4-5 rivers,
    // so these are families rather than exact pattern labels (see summary below).
    if (info.rivers <= 3) stats.singleShort++;
    else if (info.rivers === 4) stats.singleMid++;
    else stats.singleWide++;
  }

  const r = meta.pace === 'hunt' ? 44 : 16;
  const res = checkNewFinale(F, g, r, tag, stats);
  stats.maps++;

  // Sample every pace for the mid-finale all-bridges-broken run: prefer a twin-bridge map
  // whose bridges all sit inside the finale circle.
  const cand = { index: i, meta, bridges: res.entry.bridgesInCircle.slice() };
  if (res.entry.bridges.length === res.entry.bridgesInCircle.length && cand.bridges.length >= 1) {
    const prev = breakCandidates[meta.pace];
    if (!prev || (prev.bridges.length < 2 && cand.bridges.length === 2)) breakCandidates[meta.pace] = cand;
  }
}

assert.equal(stats.maps, 504, `stress maps ${stats.maps}`);
assert.equal(mapSignatures.size, 504, `unique maps ${mapSignatures.size}`);
assert.equal(stats.combos.size, 24, `combos ${stats.combos.size}`);
for (const [combo, n] of stats.combos) assert.equal(n, MAPS_PER_CELL, `combo ${combo}: ${n} maps`);
assert(stats.twin > 0, 'no twin-bridge map in 504');
assert(stats.single > 0, 'no single-bridge map in 504');
assert(breakCandidates.quick && breakCandidates.hunt, 'missing mid-finale bridge-break samples');

console.log(`[1] map stress: ${stats.maps} distinct maps across ${stats.combos.size} player/pace/layout combos (21 each); unique terrain signatures ${mapSignatures.size}/504`);
console.log(`    bridges: 1=${stats.bridgeHist[1]}, 2=${stats.bridgeHist[2]} (twin radius>=5, min bridge gap ${stats.twinGapMin}); river cells per map: ${Object.entries(stats.riverHist).sort((a, b) => a[0] - b[0]).map(([n, c]) => `${n}→${c}`).join(', ')}`);
console.log(`    river-layout inference (not an exact pattern label): twin=${stats.twin}; single-bridge=${stats.single} → 3 rivers=${stats.singleShort} (valley-like), 4 rivers=${stats.singleMid}, 5 rivers=${stats.singleWide} (long/shoal overlap)`);
console.log(`    finale: ${stats.waves} waves / ${stats.fallCells} warned cells collapsed (max wave ${stats.maxWave}); rifts ${stats.riftEvents} events / ${stats.riftCells} cells, invalid=0`);
console.log(`    min standing/passable/durable=${stats.minStanding}/${stats.minPassable}/${stats.minDurable}; final avg standing/passable/durable=${(stats.finalStandingSum / stats.maps).toFixed(2)}/${(stats.finalPassableSum / stats.maps).toFixed(2)}/${(stats.finalDurableSum / stats.maps).toFixed(2)}`);

// ---------------------------------------------------------------------------
// PART 2 — Fixed P0 regression cases
// ---------------------------------------------------------------------------
const FIXED_A = { seed: 821683147, players: 4, pace: 'quick', layout: 1, bridge: '1,0' };
const FIXED_B = { seed: 2824832794, players: 6, pace: 'quick', layout: 3, bridge: '0,3' };

function oldOpen(engine, g) {
  return g.finaleCells.filter(k => !g.lost?.[k] && !engine.blockedTile(g.map[k]));
}
function oldDurable(engine, g) {
  return oldOpen(engine, g).filter(k => g.map[k] !== 'bridge');
}

// ---- Case A, old engine: main bridge broken before the finale ----
function runOldCaseA() {
  const tag = '[fixed A old]';
  const g = startSeeded(OLD, FIXED_A.seed, FIXED_A.players, FIXED_A.pace, FIXED_A.layout);
  assert.equal(g.map[FIXED_A.bridge], 'bridge', `${tag}: baseline natural bridge ${FIXED_A.bridge} missing`);
  g.works = { ...(g.works || {}), [FIXED_A.bridge]: { type: 'broken' } };
  g.round = 15; OLD.prepare(g);
  assert.equal(g.map[FIXED_A.bridge], 'broken', `${tag}: baseline overlayWorks did not break the bridge`);
  assert.equal(g.works[FIXED_A.bridge].type, 'broken', `${tag}: baseline broken work missing`);

  const lost = new Set();
  const lostRound = new Map();
  const report = {};
  for (let t = 0; t <= 10; t++) {
    g.round = 16 + t;
    OLD.prepare(g);
    const where = `${tag} t=${t} round=${g.round}`;
    const live = g.finaleCells.filter(k => !g.lost?.[k]);
    const open = oldOpen(OLD, g);
    const durable = oldDurable(OLD, g);
    assert.equal(g.standing, live.length, `${where}: old standing ${g.standing} !== live ${live.length}`);
    assert(OLD.connected(open), `${where}: baseline passable region disconnected`);
    assert(OLD.connected(durable), `${where}: baseline bridge-free region disconnected`);
    assert.equal(Object.keys(g.lost || {}).length, lost.size, `${where}: baseline lost count drift`);
    for (const k of lost) {
      assert(g.lost?.[k], `${where}: baseline lost cell ${k} missing`);
      assert.equal(g.lost[k], lostRound.get(k), `${where}: baseline lost round stamp changed for ${k}`);
      assert.equal(g.map[k], 'chasm', `${where}: baseline lost cell ${k} not chasm`);
    }

    if (t % 2 === 0) {
      if (t <= 8) {
        assert(g.fall, `${where}: baseline wave missing`);
        assert.equal(g.fall.due, g.round + 1, `${where}: baseline wave due ${g.fall.due}`);
        assert(g.fall.cells.length >= 1 && g.fall.cells.length <= 6,
          `${where}: baseline fall wave size ${g.fall.cells.length}`);
        assert.equal(new Set(g.fall.cells).size, g.fall.cells.length, `${where}: baseline duplicate fall cells`);
      }
      if (t === 0) {
        report.entry = { standing: g.standing, passable: open.length, durable: durable.length, fall: g.fall.cells.length, fallDue: g.fall.due };
        assert.equal(g.map[FIXED_A.bridge], 'broken', `${tag}: baseline bridge 1,0 not broken at r16 entry`);
        assert.equal(g.standing, 37, `${tag}: baseline r16 standing ${g.standing}`);
        assert.equal(open.length, 34, `${tag}: baseline r16 passable ${open.length}`);
        assert.equal(durable.length, 34, `${tag}: baseline r16 durable ${durable.length}`);
      }
      if (t === 8) {
        report.r24 = {
          standing: g.standing, passable: open.length, durable: durable.length,
          fall: g.fall ? g.fall.cells.length : 0, fallDue: g.fall ? g.fall.due : null,
        };
        assert.equal(g.standing, 16, `${tag}: baseline r24 standing should be 16, got ${g.standing}`);
        assert.equal(open.length, 15, `${tag}: baseline r24 actual passable should be 15, got ${open.length}`);
        assert.equal(durable.length, 15, `${tag}: baseline r24 durable should be 15, got ${durable.length}`);
        assert(g.fall && g.fall.cells.length > 0 && g.fall.due === 25,
          `${tag}: baseline should still schedule a fifth wave at round 25`);
      }
      if (t === 10) {
        report.r26 = { standing: g.standing, passable: open.length, durable: durable.length, fall: g.fall };
        assert.equal(g.standing, 14, `${tag}: baseline r26 standing should be 14 after extra wave, got ${g.standing}`);
        assert.equal(open.length, 13, `${tag}: baseline r26 actual passable should still be 13, got ${open.length}`);
        assert.equal(durable.length, 13, `${tag}: baseline r26 durable should still be 13, got ${durable.length}`);
        assert.equal(g.fall, null, `${tag}: baseline should stop after the extra wave`);
      }
    } else {
      assert(g.fall, `${where}: baseline warning vanished before due round`);
      assert.equal(g.fall.due, g.round, `${where}: baseline warning due ${g.fall.due}`);
      for (const k of g.fall.cells) {
        assert(!lost.has(k), `${where}: baseline warning lists already lost ${k}`);
      }
      g.lost ??= {};
      for (const k of g.fall.cells) { g.lost[k] = g.round; lost.add(k); lostRound.set(k, g.round); }
    }
    if (t === 10) break;
  }
  return report;
}

function runNewCaseA() {
  const tag = '[fixed A new]';
  const g = startSeeded(F, FIXED_A.seed, FIXED_A.players, FIXED_A.pace, FIXED_A.layout);
  assert.equal(g.map[FIXED_A.bridge], 'bridge', `${tag}: new natural bridge ${FIXED_A.bridge} missing`);
  g.works = { ...(g.works || {}), [FIXED_A.bridge]: { type: 'broken' } };
  const res = checkNewFinale(F, g, 16, tag);
  assert.equal(res.entry.tiles[FIXED_A.bridge], 'broken', `${tag}: bridge not broken at r16 entry`);
  assert.equal(res.entry.standing, 37, `${tag}: r16 standing ${res.entry.standing}`);
  assert.equal(res.entry.passable, 34, `${tag}: r16 passable ${res.entry.passable}`);
  assert.equal(res.entry.durable, 34, `${tag}: r16 durable ${res.entry.durable}`);
  assert.equal(res.waves.length, 4, `${tag}: expected 4 waves, got ${res.waves.length}`);
  assert.equal(g.round, 24, `${tag}: run ended at round ${g.round}`);
  assert.equal(g.standing, 17, `${tag}: r24 standing ${g.standing}, expected 17`);
  assert.equal(g.passable, 14, `${tag}: r24 passable ${g.passable}, expected 14`);
  assert.equal(g.durable, 14, `${tag}: r24 durable ${g.durable}, expected 14`);
  assert.equal(g.fall, null, `${tag}: r24 should have no extra wave`);
  const c = F.finaleCounts(g);
  assert(F.connected(c.open), `${tag}: r24 passable disconnected`);
  assert(F.connected(c.durable), `${tag}: r24 bridge-free durable disconnected`);

  // An extra round must not resurrect a fifth wave or change the settled counts.
  g.round = 25;
  F.prepare(g);
  assert.equal(g.fall, null, `${tag}: extra wave appeared at round 25`);
  assert.equal(g.standing, 17, `${tag}: r25 standing ${g.standing}`);
  assert.equal(g.passable, 14, `${tag}: r25 passable ${g.passable}`);
  assert.equal(g.durable, 14, `${tag}: r25 durable ${g.durable}`);
  return { entry: res.entry, final: res.final, waves: res.waves };
}

const oldA = runOldCaseA();
const newA = runNewCaseA();
console.log('\n[2] fixed case A — seed 821683147, 4p quick, layout 1, bridge 1,0 broken before finale');
console.log(`    old baseline: r16 standing/passable/durable=${oldA.entry.standing}/${oldA.entry.passable}/${oldA.entry.durable}; r24=${oldA.r24.standing}/${oldA.r24.passable}/${oldA.r24.durable} with fall ${oldA.r24.fall} cells due r${oldA.r24.fallDue} (5th wave required); r26 after extra wave=${oldA.r26.standing}/${oldA.r26.passable}/${oldA.r26.durable}, fall=${oldA.r26.fall}`);
console.log(`    new V8.1:     r16 standing/passable/durable=${newA.entry.standing}/${newA.entry.passable}/${newA.entry.durable}; r24=${newA.final.standing}/${newA.final.passable}/${newA.final.durable}, fall=${newA.final.fall}; r25 still no fall; passable + bridge-free connected at every checked round`);

// ---- Case B, old engine: natural bridge at '0,3' broken before the finale ----
function runOldCaseB() {
  const tag = '[fixed B old]';
  const g = startSeeded(OLD, FIXED_B.seed, FIXED_B.players, FIXED_B.pace, FIXED_B.layout);
  assert.equal(g.map[FIXED_B.bridge], 'bridge', `${tag}: baseline natural bridge ${FIXED_B.bridge} missing (got ${g.map[FIXED_B.bridge]})`);
  assert.deepEqual(Object.keys(g.map).filter(k => g.map[k] === 'bridge'), [FIXED_B.bridge],
    `${tag}: baseline expected exactly the 0,3 bridge`);
  g.works = { ...(g.works || {}), [FIXED_B.bridge]: { type: 'broken' } };
  g.round = 15; OLD.prepare(g);
  g.round = 16; OLD.prepare(g);
  assert.equal(g.map[FIXED_B.bridge], 'broken', `${tag}: baseline overlayWorks did not break 0,3`);
  const open = oldOpen(OLD, g);
  const durable = oldDurable(OLD, g);
  const comps = componentsOf(OLD, open);
  assert.equal(g.standing, 37, `${tag}: baseline r16 standing ${g.standing}`);
  assert.equal(open.length, 34, `${tag}: baseline r16 actual passable ${open.length}`);
  assert.equal(durable.length, 34, `${tag}: baseline r16 durable ${durable.length}`);
  assert.equal(OLD.connected(open), false, `${tag}: baseline broken-bridge passable region should be disconnected`);
  assert(comps.length >= 2, `${tag}: baseline expected >=2 passable components, got ${comps.length}`);
  return {
    bridges: [FIXED_B.bridge], standing: g.standing, passable: open.length, durable: durable.length,
    components: comps.map(c => c.length), isolated: comps.slice(1).flat(), fall: g.fall?.cells.length ?? 0,
  };
}

function runNewCaseB() {
  const tag = '[fixed B new]';

  // Natural (uninjected) map: no bridge at 0,3, and all waves still valid.
  const gn = startSeeded(F, FIXED_B.seed, FIXED_B.players, FIXED_B.pace, FIXED_B.layout);
  const initialBridges = Object.keys(gn.map).filter(k => gn.map[k] === 'bridge');
  const initialTile03 = gn.map[FIXED_B.bridge];
  assert(!initialBridges.includes(FIXED_B.bridge),
    `${tag}: new generator naturally placed a bridge at 0,3 (${initialBridges.join(' / ')})`);
  assert.notEqual(initialTile03, 'bridge', `${tag}: new initial tile 0,3 is a bridge`);
  const natural = checkNewFinale(F, gn, 16, `${tag} natural`);
  assert(!natural.entry.bridges.includes(FIXED_B.bridge),
    `${tag}: new finale entry has a natural bridge at 0,3`);
  assert.notEqual(natural.entry.tiles[FIXED_B.bridge], 'bridge',
    `${tag}: natural finale tile 0,3 is a bridge`);

  // Regression fixture: inject 0,3 as a bridge and break it before the finale.
  const gi = startSeeded(F, FIXED_B.seed, FIXED_B.players, FIXED_B.pace, FIXED_B.layout);
  assert.deepEqual(Object.keys(gi.map).filter(k => gi.map[k] === 'bridge'), initialBridges,
    `${tag}: natural and injected runs did not start from the same seeded map`);
  assert.notEqual(gi.map[FIXED_B.bridge], 'bridge', `${tag}: fresh map already has bridge at 0,3`);
  gi.base[FIXED_B.bridge] = 'bridge';
  gi.works = { ...(gi.works || {}), [FIXED_B.bridge]: { type: 'broken' } };
  const injected = checkNewFinale(F, gi, 16, `${tag} injected`);
  assert.equal(injected.entry.tiles[FIXED_B.bridge], 'broken',
    `${tag}: injected bridge 0,3 not broken at r16 entry (${injected.entry.tiles[FIXED_B.bridge]})`);
  assert(!injected.entry.bridges.includes(FIXED_B.bridge),
    `${tag}: injected broken 0,3 still counted as an intact bridge`);
  assert(!F.passableAt(gi, FIXED_B.bridge), `${tag}: injected 0,3 unexpectedly passable at final state`);
  assert.equal(gi.round, 24, `${tag}: injected run ended at round ${gi.round}`);
  assert.equal(gi.fall, null, `${tag}: injected run has a fall wave after 4 waves`);

  return {
    initialBridges, initialTile03,
    natural: { entry: natural.entry, final: natural.final },
    injected: { entry: injected.entry, final: injected.final },
  };
}

const oldB = runOldCaseB();
const newB = runNewCaseB();
console.log('\n[3] fixed case B — seed 2824832794, 6p quick, layout 3, bridge 0,3');
console.log(`    old baseline: natural bridge=${oldB.bridges.join(' / ')}; broken at r16 → standing=${oldB.standing}, actual passable=${oldB.passable}, durable=${oldB.durable}, components=${oldB.components.join('+')} (isolated ${oldB.isolated.join(' / ')}), connected=false`);
console.log(`    new natural:  initial bridges=${newB.initialBridges.join(' / ')}, initial 0,3=${newB.initialTile03}; finale entry 0,3=${newB.natural.entry.tiles[FIXED_B.bridge]}, entry 37-grid standing/passable/durable=${newB.natural.entry.standing}/${newB.natural.entry.passable}/${newB.natural.entry.durable}; final=${newB.natural.final.standing}/${newB.natural.final.passable}/${newB.natural.final.durable}`);
console.log(`    new injected: base 0,3=bridge + works broken → entry tile ${newB.injected.entry.tiles[FIXED_B.bridge]}, entry standing/passable/durable=${newB.injected.entry.standing}/${newB.injected.entry.passable}/${newB.injected.entry.durable}; final=${newB.injected.final.standing}/${newB.injected.final.passable}/${newB.injected.final.durable}; connected at every checked round`);

// ---------------------------------------------------------------------------
// PART 3 — Simultaneous multi-hasten and mid-finale all-bridges-broken
// ---------------------------------------------------------------------------
function runMultiHasten() {
  const tag = '[multi-hasten]';
  const g = startSeeded(F, FIXED_A.seed, FIXED_A.players, FIXED_A.pace, FIXED_A.layout);
  assert.equal(g.map[FIXED_A.bridge], 'bridge', `${tag}: natural bridge 1,0 missing`);
  g.works = { ...(g.works || {}), [FIXED_A.bridge]: { type: 'broken' } };
  g.round = 15; F.prepare(g);
  g.round = 16; F.prepare(g);
  const before = inspectFinale(F, g, `${tag} r16`);
  assert(g.fall && g.fall.cells.length >= 4, `${tag}: fixture needs at least 4 warning cells`);
  const fallBefore = g.fall.cells.slice();
  const hasten = fallBefore.slice(0, 3);
  assert.equal(new Set(hasten).size, 3, `${tag}: fixture hasten cells not distinct`);
  for (const k of hasten) {
    assert(before.durableSet.has(k), `${tag}: fixture warning cell ${k} is not durable/passable`);
  }
  const avoid = new Set([...fallBefore, ...(g.rift?.cells || [])]);
  const safePool = before.open.filter(k => !avoid.has(k));
  assert(safePool.length >= 1, `${tag}: no safe destination for the non-warned unit`);
  const places = [...hasten, safePool[0]];
  assert.equal(new Set(places).size, g.units.length, `${tag}: fixture unit placement collides`);
  assert.equal(g.units.length, 4, `${tag}: fixture expects 4 players, got ${g.units.length}`);

  // Put three units on three warned cells and the fourth on a safe cell, all inside the finale circle.
  for (let i = 0; i < g.units.length; i++) {
    const u = g.units[i];
    u.ai = false;
    u.hp = 8; u.max = 8; u.ap = 4;
    u.damage = 0; u.damageParts = []; u.fx = {}; u.hidden = false; u.order = null;
    u.pos = places[i];
    u.seen = [...new Set([...(u.seen || []), ...g.finaleCells])];
    u.knownMap = { ...(u.knownMap || {}) };
    for (const k of g.finaleCells) if (!F.blockedTile(F.effectiveTile(g, k))) u.knownMap[k] = g.map[k];
    u.order = F.check(g, u, { a: 'duck', to: u.pos });
  }
  assert(g.units.every(u => u.order), `${tag}: not every unit has an order`);

  const beforeHp = new Map(g.units.map(u => [u.id, u.hp]));
  const beforePos = new Map(g.units.map(u => [u.id, u.pos]));
  const beforeCounts = inspectFinale(F, g, `${tag} pre-resolve`);
  g.hasten = hasten.slice();

  withRng(0x81a5a5a5, () => F.resolve(g));

  assert.equal(g.round, 17, `${tag}: resolve did not advance to round 17`);
  assert(!g.hasten || g.hasten.length === 0, `${tag}: g.hasten was not cleared`);
  const after = inspectFinale(F, g, `${tag} post-resolve`);

  const lostKeys = Object.keys(g.lost || {}).sort();
  assert.deepEqual(lostKeys, hasten.slice().sort(), `${tag}: g.lost is not exactly the hastened cells`);
  for (const k of hasten) {
    assert.equal(g.lost[k], 16, `${tag}: lost cell ${k} stamped ${g.lost[k]}, expected 16`);
    assert(!F.passableAt(g, k), `${tag}: hastened cell ${k} remains passable`);
  }
  const remaining = fallBefore.filter(k => !hasten.includes(k));
  assert(g.fall, `${tag}: remaining warning wave disappeared`);
  assert.equal(g.fall.due, 17, `${tag}: remaining warning due ${g.fall.due}, expected 17`);
  assert.deepEqual(g.fall.cells.slice().sort(), remaining.slice().sort(),
    `${tag}: remaining warning cells changed`);
  assert.equal(g.fall.cells.length, fallBefore.length - 3, `${tag}: remaining warning size`);
  assert(!g.fall.cells.some(k => g.lost[k]), `${tag}: remaining warning overlaps lost cells`);

  const moved = [];
  for (let i = 0; i < 3; i++) {
    const u = g.units[i];
    const from = beforePos.get(u.id);
    assert.equal(from, hasten[i], `${tag}: fixture unit ${u.id} was not on warned cell ${hasten[i]}`);
    assert.notEqual(u.pos, from, `${tag}: unit ${u.id} was not relocated off ${from}`);
    assert(!g.lost?.[u.pos], `${tag}: unit ${u.id} relocated onto lost ${u.pos}`);
    assert(F.passableAt(g, u.pos), `${tag}: unit ${u.id} relocated onto non-passable ${u.pos}`);
    assert(!F.blockedTile(F.effectiveTile(g, u.pos)), `${tag}: unit ${u.id} relocated onto blocked ${u.pos}`);
    assert(after.openSet.has(u.pos), `${tag}: unit ${u.id} relocated outside the connected passable region: ${u.pos}`);
    assert(!g.fall.cells.includes(u.pos), `${tag}: unit ${u.id} relocated onto remaining warning ${u.pos}`);
    assert.equal(u.hp, beforeHp.get(u.id) - 1,
      `${tag}: unit ${u.id} hp ${u.hp} != ${beforeHp.get(u.id) - 1} after one fall hit`);
    assert.equal(u.damage, 1, `${tag}: unit ${u.id} total damage ${u.damage}, expected only the 1 fall damage`);
    const fallParts = (u.damageParts || []).filter(p => p.kind === 'fall');
    assert.equal(fallParts.reduce((n, p) => n + (p.n || 0), 0), 1,
      `${tag}: unit ${u.id} fall damage is not exactly 1`);
    assert.equal(u.fx?.fall, from, `${tag}: unit ${u.id} fx.fall ${u.fx?.fall} != ${from}`);
    moved.push(u.pos);
  }
  const stationary = g.units[3];
  assert.equal(stationary.pos, beforePos.get(stationary.id), `${tag}: non-warned unit moved`);
  assert.equal(stationary.hp, beforeHp.get(stationary.id), `${tag}: non-warned unit lost hp`);
  assert.equal(stationary.damage, 0, `${tag}: non-warned unit took damage ${stationary.damage}`);
  assert.equal((stationary.damageParts || []).length, 0, `${tag}: non-warned unit has damage parts`);

  assert.equal(new Set(moved).size, moved.length, `${tag}: duplicate relocation targets ${moved.join(' / ')}`);
  assert.equal(new Set(g.units.map(u => u.pos)).size, g.units.length,
    `${tag}: duplicate living unit positions in this fixture`);
  assert.equal(g.standing, beforeCounts.c.standing - 3, `${tag}: standing drift`);
  assert.equal(g.passable, beforeCounts.c.passable - 3, `${tag}: passable drift`);
  assert.equal(g.durable, beforeCounts.c.durableCount - 3, `${tag}: durable drift`);
  assert.equal(g.passable, after.open.length, `${tag}: passable count inconsistent after resolve`);
  assert(g.passable >= 14, `${tag}: passable ${g.passable} < 14`);
  assert(g.durable >= 14, `${tag}: durable ${g.durable} < 14`);
  verifyRift(F, g, `${tag} post-resolve`);

  return {
    fallBefore: fallBefore.length, hasten, remaining: remaining.length,
    before: { standing: beforeCounts.c.standing, passable: beforeCounts.c.passable, durable: beforeCounts.c.durableCount },
    after: { standing: g.standing, passable: g.passable, durable: g.durable },
    moved, stationary: stationary.pos, riftPost: g.rift?.cells.length ?? 0,
  };
}

const multi = runMultiHasten();
console.log(`\n[4] multi-hasten resolve — case A map, bridge 1,0 broken, r16: 3 of ${multi.fallBefore} warned cells added to g.hasten, 3 units stand on them`);
console.log(`    before=${multi.before.standing}/${multi.before.passable}/${multi.before.durable}; after r17=${multi.after.standing}/${multi.after.passable}/${multi.after.durable}; remaining fall=${multi.remaining} cells due r17; rifts at r17=${multi.riftPost}`);
console.log(`    hastened=${multi.hasten.join(' / ')}; relocated → ${multi.moved.join(' / ')} (distinct); each warned unit lost exactly 1 HP from fall; stationary unit untouched`);

// ---- All bridges broken mid-finale: sample one quick and one hunt map ----
function runBridgeBreak(sample, pace) {
  const { meta, index } = sample;
  const tag = `[bridge-break ${pace} map#${index}]`;
  const g = startSeeded(F, mapSeed(index), meta.players, meta.pace, meta.layout);
  const r = meta.pace === 'hunt' ? 44 : 16;
  g.round = r - 1; F.prepare(g);
  g.round = r; F.prepare(g);
  const c0 = inspectFinale(F, g, `${tag} entry`);
  const bridges = Object.keys(g.map).filter(k => F.effectiveTile(g, k) === 'bridge');
  assert.deepEqual(bridges.slice().sort(), sample.bridges.slice().sort(), `${tag}: regenerated bridge set drifted`);
  assert(bridges.length >= 1, `${tag}: no bridges to break`);
  assert(bridges.every(k => g.finaleCells.includes(k)), `${tag}: sample bridge outside finaleCells`);
  assert(g.units.length >= bridges.length, `${tag}: not enough units to occupy ${bridges.length} bridges`);

  // Put one unit on each bridge and all remaining units on safe cells in the circle.
  const fall0 = new Set(g.fall?.cells || []);
  const rift0 = new Set(g.rift?.cells || []);
  const safePool = c0.open.filter(k => !bridges.includes(k) && !fall0.has(k) && !rift0.has(k));
  assert(safePool.length >= g.units.length - bridges.length, `${tag}: not enough safe fixture cells`);
  const stuck = new Map();
  const placed = [];
  for (let i = 0; i < g.units.length; i++) {
    const u = g.units[i];
    const pos = i < bridges.length ? bridges[i] : safePool[i - bridges.length];
    u.pos = pos;
    placed.push(pos);
    if (i < bridges.length) stuck.set(u.id, pos);
    assert(c0.openSet.has(pos), `${tag}: fixture placed unit ${u.id} on blocked ${pos}`);
  }
  assert.equal(new Set(placed).size, placed.length, `${tag}: fixture placement is not distinct`);

  // Break every bridge at once, then run prepare() again for this round.
  g.works = { ...(g.works || {}) };
  for (const k of bridges) g.works[k] = { type: 'broken' };
  g.round = r;
  F.prepare(g);

  let c = inspectFinale(F, g, `${tag} after break`);
  for (const k of bridges) {
    assert.equal(g.works?.[k]?.type, 'broken', `${tag}: work for bridge ${k} is not broken`);
    assert.equal(g.map[k], 'broken', `${tag}: bridge ${k} map tile ${g.map[k]} !== broken`);
    assert.equal(F.effectiveTile(g, k), 'broken', `${tag}: bridge ${k} effective tile is not broken`);
    assert(F.blockedTile(F.effectiveTile(g, k)), `${tag}: bridge ${k} is still walkable`);
  }
  assert.equal(g.passable, g.durable,
    `${tag}: all bridges are broken, so passable ${g.passable} should equal durable ${g.durable}`);
  const moved = [];
  for (const [id, from] of stuck) {
    const u = g.units.find(x => x.id === id);
    assert.notEqual(u.pos, from, `${tag}: unit ${id} stayed on broken bridge ${from}`);
    assert(c.openSet.has(u.pos), `${tag}: unit ${id} relocated to ${u.pos}, outside connected passable area`);
    assert(!g.lost?.[u.pos], `${tag}: unit ${id} relocated onto lost ${u.pos}`);
    assert(F.passableAt(g, u.pos), `${tag}: unit ${id} relocated onto non-passable ${u.pos}`);
    assert(!F.blockedTile(F.effectiveTile(g, u.pos)), `${tag}: unit ${id} relocated onto blocked ${u.pos}`);
    moved.push({ id, from, to: u.pos });
  }
  for (const u of g.units) assert(c.openSet.has(u.pos), `${tag}: living unit ${u.id} is not on a valid finale cell (${u.pos})`);
  verifyRift(F, g, `${tag} after break`);

  // Continue the remaining waves, using the real evacuate() at each due round (as resolve does)
  // so warned units are relocated rather than left on chasm cells.
  const freshWaveSizes = [];
  if (g.fall) freshWaveSizes.push(g.fall.cells.length);
  let waves = g.fall ? 1 : 0;
  let lostCount = Object.keys(g.lost || {}).length;
  let fallHits = 0;
  for (let t = 1; t <= 8; t++) {
    g.round = r + t;
    F.prepare(g);
    c = inspectFinale(F, g, `${tag} t=${t}`);
    assert.equal(g.passable, g.durable,
      `${tag} t=${t}: all bridges should remain broken; passable ${g.passable} vs durable ${g.durable}`);
    for (const k of bridges) {
      assert(F.blockedTile(F.effectiveTile(g, k)),
        `${tag} t=${t}: original bridge cell ${k} became passable again (${F.effectiveTile(g, k)})`);
    }
    assert.equal(Object.keys(g.lost || {}).length, lostCount, `${tag} t=${t}: unexpected lost count`);
    assert(g.units.every(u => c.openSet.has(u.pos)),
      `${tag} t=${t}: a living unit left the connected passable area`);
    verifyRift(F, g, `${tag} t=${t}`);

    if (t % 2 === 0) {
      if (t < 8) {
        assert(g.fall, `${tag} t=${t}: missing collapse wave ${waves + 1}`);
        assert.equal(g.fall.due, g.round + 1, `${tag} t=${t}: new wave due ${g.fall.due}`);
        assert(g.fall.cells.length >= 1 && g.fall.cells.length <= 6,
          `${tag} t=${t}: wave size ${g.fall.cells.length}`);
        assert.equal(new Set(g.fall.cells).size, g.fall.cells.length, `${tag} t=${t}: duplicate fall cells`);
        waves++;
        freshWaveSizes.push(g.fall.cells.length);
      } else {
        assert.equal(g.fall, null, `${tag}: extra collapse wave after four waves`);
      }
    } else {
      assert(g.fall && g.fall.cells.length >= 1, `${tag} t=${t}: due warning missing`);
      assert.equal(g.fall.due, g.round, `${tag} t=${t}: due warning round ${g.fall.due} != ${g.round}`);
      const due = g.fall.cells.slice();
      assert(due.length <= 6, `${tag} t=${t}: due wave too large`);
      assert.equal(new Set(due).size, due.length, `${tag} t=${t}: duplicate due cells`);
      assert(due.every(k => c.openSet.has(k) && F.passableAt(g, k)),
        `${tag} t=${t}: due cell not currently passable`);

      const onFall = new Set(g.units.filter(u => u.hp > 0 && due.includes(u.pos)).map(u => u.id));
      for (const u of g.units) { u.damage = 0; u.damageParts = []; u.fx = {}; }
      F.evacuate(g, g.units);
      lostCount += due.length;
      fallHits += onFall.size;

      const ca = inspectFinale(F, g, `${tag} t=${t} after evacuate`);
      assert(Array.isArray(g.fall?.cells) && g.fall.cells.length === 0,
        `${tag} t=${t}: evacuate did not remove all due cells from g.fall`);
      assert.equal(Object.keys(g.lost || {}).length, lostCount, `${tag} t=${t}: lost count after evacuate`);
      for (const k of due) {
        assert(g.lost?.[k], `${tag} t=${t}: due cell ${k} not marked lost`);
        assert(!F.passableAt(g, k), `${tag} t=${t}: due cell ${k} still passableAt after evacuate`);
      }
      for (const u of g.units) {
        if (onFall.has(u.id)) {
          assert.equal(u.damage, 1, `${tag} t=${t}: unit ${u.id} should take exactly 1 fall damage, got ${u.damage}`);
          const n = (u.damageParts || []).filter(p => p.kind === 'fall').reduce((s, p) => s + (p.n || 0), 0);
          assert.equal(n, 1, `${tag} t=${t}: unit ${u.id} fall parts sum ${n}`);
        } else {
          assert.equal(u.damage, 0, `${tag} t=${t}: unit ${u.id} was not on a due cell but took damage ${u.damage}`);
        }
        assert(u.hp > 0, `${tag} t=${t}: unit ${u.id} died in fixture`);
        assert(!g.lost?.[u.pos], `${tag} t=${t}: unit ${u.id} remains on lost cell ${u.pos}`);
        assert(F.passableAt(g, u.pos), `${tag} t=${t}: unit ${u.id} is on non-passable ${u.pos}`);
        assert(ca.openSet.has(u.pos), `${tag} t=${t}: unit ${u.id} at ${u.pos} is outside the connected passable area`);
        assert(!F.blockedTile(F.effectiveTile(g, u.pos)), `${tag} t=${t}: unit ${u.id} is on blocked ${u.pos}`);
      }
    }
  }

  assert.equal(waves, 4, `${tag}: expected 4 waves after break, saw ${waves}`);
  assert.equal(freshWaveSizes.length, 4, `${tag}: fresh wave count ${freshWaveSizes.length}`);
  assert.equal(g.fall, null, `${tag}: fall wave still present after 4 waves`);
  assert.equal(lostCount, freshWaveSizes.reduce((n, w) => n + w, 0), `${tag}: lost cells do not match waves`);
  assert.equal(Object.keys(g.lost || {}).length, lostCount, `${tag}: final lost count drift`);
  assert.equal(g.passable, g.durable, `${tag}: passable != durable at final state`);
  assert(g.passable >= 14 && g.durable >= 14, `${tag}: final passable/durable ${g.passable}/${g.durable} < 14`);
  for (const k of bridges) assert(F.blockedTile(F.effectiveTile(g, k)), `${tag}: bridge cell ${k} passable at final state`);
  assert(g.units.every(u => F.passableAt(g, u.pos) && !g.lost?.[u.pos]),
    `${tag}: a unit ended on a non-passable or lost cell`);
  assert(g.units.every(u => c.openSet.has(u.pos)), `${tag}: a unit ended outside the connected passable region`);

  return {
    meta, index, r, bridges, moved, fallHits, waveSizes: freshWaveSizes,
    entry: { standing: c0.c.standing, passable: c0.c.passable, durable: c0.c.durableCount },
    final: { standing: g.standing, passable: g.passable, durable: g.durable },
  };
}

const breakQuick = runBridgeBreak(breakCandidates.quick, 'quick');
const breakHunt = runBridgeBreak(breakCandidates.hunt, 'hunt');
for (const [label, br] of [['quick', breakQuick], ['hunt', breakHunt]]) {
  console.log(`\n[5] all bridges broken mid-finale — ${label} sample: map#${br.index} ${br.meta.players}p/${br.meta.pace}/L${br.meta.layout}, r${br.r}, bridges ${br.bridges.join(' / ')}`);
  console.log(`    entry=${br.entry.standing}/${br.entry.passable}/${br.entry.durable}; moved units ${br.moved.map(m => `P${m.id}:${m.from}→${m.to}`).join(', ')}; post-break passable=durable; wave sizes ${br.waveSizes.join('+')}; ${br.fallHits} fall hit(s) at due rounds; final=${br.final.standing}/${br.final.passable}/${br.final.durable}, connected`);
}

// ---------------------------------------------------------------------------
// Finish
// ---------------------------------------------------------------------------
const elapsedMs = Number(process.hrtime.bigint() - START_NS) / 1e6;
console.log('\nSummary:');
console.log(`- maps=${stats.maps}; unique=${mapSignatures.size}; combos=${stats.combos.size}; waves=${stats.waves}; collapsed=${stats.fallCells}; rifts=${stats.riftEvents} events/${stats.riftCells} cells (0 invalid)`);
console.log(`- fixed A: old r24 standing 16 + extra wave (r26 actual passable 13) → new r24 standing/passable/durable 17/14/14, no extra wave`);
console.log(`- fixed B: old natural bridge 0,3 broken → disconnected [${oldB.components.join(',')}]; new natural 0,3=${newB.initialTile03} (no bridge); injected broken 0,3 stays connected, final ${newB.injected.final.standing}/${newB.injected.final.passable}/${newB.injected.final.durable}`);
console.log(`- multi-hasten: ${multi.hasten.length} units took exactly 1 fall damage each and relocated to distinct passable cells; ${multi.remaining} warnings remain; passable=${multi.after.passable}`);
console.log(`- bridge break mid-finale: 2 samples × 4 waves, all units relocated off broken bridges and kept on passable connected cells`);
console.log(`Runtime: ${(elapsedMs / 1000).toFixed(2)}s`);
console.log('All maps81 checks passed');
