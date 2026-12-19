#!/usr/bin/env node
'use strict';
/*
 * V8.2 边界 AI 专项模拟：60 局固定种子（4 地理模板 × 2/3/4 人 × quick/hunt 交替 × 5）。
 * 通过公开 F.create/F.apply/F.resolve 驱动真实 AI；仅从结算后的公开 history 行统计：
 *   record.units[].edge / edgeHit（打桥）、repairEdge（抢修）。
 * 同时验证零异常、零未结束、至少出现主动拆桥与抢修，并将结果写入 tests/sim82-edge-result.json。
 * 运行：node tests/sim82.cjs
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const F = require('../script.js');

const OUT = path.join(__dirname, 'sim82-edge-result.json');
const GEOS = ['split', 'triple', 'citadel', 'marsh'];
let seed = 1234567;
function rng() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
Math.random = rng;

const stats = {
  games: 0, ended: 0, errors: 0, attackGames: 0, attacks: 0, shots: 0, destroyed: 0,
  repairGames: 0, repairs: 0, geo: {}, issues: [],
};
for (const geo of GEOS) {
  stats.geo[geo] = { games: 0, attacks: 0, repairGames: 0, repairs: 0, attackGames: 0, destroyed: 0 };
  for (const n of [2, 3, 4]) for (let gi = 0; gi < 5; gi++) {
    const pace = gi % 2 ? 'hunt' : 'quick';
    const g = F.create('free', '模拟', 'a');
    Object.assign(g.rules, { bless: false, pace, geo });
    for (let i = 1; i < n; i++) F.apply(g, 'a', { type: 'bot' });
    F.apply(g, 'a', { type: 'start' });
    g.watchBots = true;
    for (const u of g.units) u.ai = true;
    let atk = 0, shots = 0, rep = 0;
    try {
      for (let r = 0; r < 72 && g.state === 'fight'; r++) {
        F.resolve(g);
        const rec = g.history[g.history.length - 1];
        for (const row of rec.units || []) {
          if (row.edge) { atk++; shots += row.edgeHit || 0; }
          if (row.repairEdge) rep++;
        }
      }
      assert(g.state === 'end', 'game should end');
      stats.ended++;
    } catch (e) {
      stats.errors++;
      stats.issues.push({ geo, players: n, index: gi, round: g.round, message: e.message });
    }
    stats.games++;
    const gs = stats.geo[geo];
    gs.games++;
    if (atk) { stats.attackGames++; gs.attackGames++; stats.attacks += atk; stats.shots += shots; gs.attacks += atk; }
    if (rep) { stats.repairGames++; gs.repairGames++; stats.repairs += rep; gs.repairs += rep; }
    for (const hp of Object.values(g.bridgeHp || {})) if (hp === 0) { stats.destroyed++; gs.destroyed++; }
  }
}
stats.ok = stats.errors === 0 && stats.ended === stats.games;
fs.writeFileSync(OUT, JSON.stringify(stats, null, 2) + '\n');
console.log(JSON.stringify(stats, null, 2));
if (!stats.ok) process.exitCode = 1;
assert(stats.attackGames > 0 && stats.attacks > 0, 'AI should actively attack bridges in some games');
assert(stats.repairGames > 0 && stats.repairs > 0, 'AI should repair broken bridges in some games');
assert(stats.errors === 0, 'no AI exceptions');
console.log('SIM82 EDGE OK:', stats.games + ' games, ' + stats.attackGames + ' attack games, ' + stats.repairGames + ' repair games');
