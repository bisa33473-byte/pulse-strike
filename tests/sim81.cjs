#!/usr/bin/env node
'use strict';
/*
 * Pulse Strike V8.1 AI simulation harness (read-only w.r.t. the engine).
 *
 *   node tests/sim81.cjs --engine=tests/baseline-v8.0.0.4.cjs --runs=25 --extra=50 \
 *        --out=tests/sim81-baseline.json [--summary=tests/sim81-baseline-summary.md]
 *
 * Design goals
 *  - Only uses the real Frontier engine: F.create -> bots -> F.apply(start) -> F.resolve loop.
 *  - Every game resets Math.random to the same deterministic LCG (seeded from a fixed cell base
 *    and game index), BEFORE F.create/start, so old and new engines face identical starting seeds.
 *  - Reads only post-resolution state / public history rows. It never feeds hidden information
 *    back into AI decisions, and it never rewrites AI orders.
 *  - Defensive about optional V8.1 fields: record.units[].offset, p.damageParts,
 *    F.storm(g).phase, g.passable. Old engine (V8.0.0.4) lacks all of them and still works.
 *  - No npm packages. Node >= 18.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SCRIPT_DIR = __dirname;
const SCHEMA = 'pulse-strike-sim81/1';
const MAX_ROUND = 71;
const EPS = 1e-6;
const MAX_ISSUES = 500;

// Cell seed bases are fixed forever. Never derive them from time/process order.
const CELL_DEFS = [
  { id: 'quick-2', pace: 'quick', players: 2, kind: 'main', seedBase: 0x81011000 },
  { id: 'quick-3', pace: 'quick', players: 3, kind: 'main', seedBase: 0x81012000 },
  { id: 'quick-4', pace: 'quick', players: 4, kind: 'main', seedBase: 0x81013000 },
  { id: 'quick-6', pace: 'quick', players: 6, kind: 'main', seedBase: 0x81014000 },
  { id: 'hunt-2', pace: 'hunt', players: 2, kind: 'main', seedBase: 0x81015000 },
  { id: 'hunt-3', pace: 'hunt', players: 3, kind: 'main', seedBase: 0x81016000 },
  { id: 'hunt-4', pace: 'hunt', players: 4, kind: 'main', seedBase: 0x81017000 },
  { id: 'hunt-6', pace: 'hunt', players: 6, kind: 'main', seedBase: 0x81018000 },
  { id: 'quick-3-extra', pace: 'quick', players: 3, kind: 'extra', seedBase: 0x81019000 },
  { id: 'hunt-3-extra', pace: 'hunt', players: 3, kind: 'extra', seedBase: 0x8101a000 },
];

const ROUND_BUCKETS = [
  [1, 15, '1-15'], [16, 20, '16-20'], [21, 24, '21-24'], [25, 29, '25-29'],
  [30, 34, '30-34'], [35, 38, '35-38'], [39, 43, '39-43'], [44, 49, '44-49'],
  [50, 54, '50-54'], [55, 59, '55-59'], [60, 64, '60-64'], [65, 70, '65-70'],
  [71, Infinity, '71+'],
];

const WATER_TILES = new Set(['river', 'swell', 'marsh', 'swamp', 'shallow', 'ford', 'wetland']);
const TERRAIN_PRED_TILES = new Set(['bridge', 'cliff', 'rock', 'fort']);
const FALLBACK_BLOCKED = new Set(['chasm', 'peak', 'cliff', 'broken', 'abyss']);
const FALLBACK_AROUND = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];

let F = null;
let ORIGINAL_RANDOM = Math.random;
let LAST_STORM_ERROR = '';
const ISSUES = [];
let ISSUES_OMITTED = 0;

function addIssue(issue) {
  if (ISSUES.length >= MAX_ISSUES) { ISSUES_OMITTED++; return; }
  ISSUES.push(issue);
}

function errMsg(e) {
  if (!e) return String(e);
  return String(e && e.message ? e.message : e).replace(/\s+/g, ' ').slice(0, 500);
}

function round1(x) { return Number.isFinite(x) ? Math.round(x * 10) / 10 : null; }
function round2(x) { return Number.isFinite(x) ? Math.round(x * 100) / 100 : null; }
function pct(n, d) { return d ? Math.round((1000 * n) / d) / 10 : null; }

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function usage() {
  return [
    'Usage: node tests/sim81.cjs [options]',
    '',
    '  --engine=<path>     Engine to require. Default ../script.js (resolved from tests/).',
    '                      Relative paths are tried from CWD first, then from tests/.',
    '  --runs=<n>          Games per main cell (8 cells). Default 25.',
    '  --extra=<n>         Extra games for 3-player quick and 3-player hunt. Default 50.',
    '  --out=<json path>   Output JSON. Default tests/sim81-result.json (relative to CWD).',
    '  --summary=<md path> Optional Markdown summary output.',
    '  --bless=<0|1>       Enable the solo "blessing / gifts" flow (default 0, matches tests/sim8.cjs).',
    '  --label=<text>      Optional label stored in meta and used as the summary heading.',
    '  --quiet             Suppress per-cell console lines.',
    '  --help              Show this help.',
    '',
  ].join('\n');
}

function parseArgs(argv) {
  const a = {
    engine: '../script.js', runs: 25, extra: 50, out: 'tests/sim81-result.json',
    summary: '', bless: false, label: '', quiet: false, help: false,
  };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') { a.help = true; continue; }
    if (!arg.startsWith('--')) throw new Error(`Unknown argument: ${arg}`);
    const eq = arg.indexOf('=');
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const val = eq >= 0 ? arg.slice(eq + 1) : 'true';
    switch (key) {
      case 'engine': a.engine = val; break;
      case 'runs': a.runs = Number(val); break;
      case 'extra': a.extra = Number(val); break;
      case 'out': a.out = val; break;
      case 'summary': a.summary = val; break;
      case 'label': a.label = val; break;
      case 'quiet': a.quiet = val !== '0' && val !== 'false'; break;
      case 'bless': a.bless = val === '1' || val === 'true' || val === 'yes'; break;
      default: throw new Error(`Unknown option: --${key}`);
    }
  }
  if (!a.help) {
    if (!Number.isInteger(a.runs) || a.runs < 1 || a.runs > 100000) throw new Error('--runs must be an integer >= 1');
    if (!Number.isInteger(a.extra) || a.extra < 0 || a.extra > 100000) throw new Error('--extra must be an integer >= 0');
    if (!a.engine || !a.out) throw new Error('--engine and --out must not be empty');
  }
  return a;
}

function resolveEnginePath(input) {
  const candidates = [];
  if (path.isAbsolute(input)) candidates.push(input);
  else {
    candidates.push(path.resolve(process.cwd(), input));
    candidates.push(path.resolve(SCRIPT_DIR, input));
  }
  for (const c of candidates) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  throw new Error(`Engine not found: ${input} (tried ${candidates.join(', ')})`);
}

// ---------------------------------------------------------------------------
// Deterministic randomness
// ---------------------------------------------------------------------------

// seed = (cell seed base + game index * golden ratio constant) mod 2^32.
function gameSeed(base, index) {
  let s = (base + Math.imul(index, 0x9e3779b1)) >>> 0;
  if (!s) s = 0x9e3779b9;
  return s;
}

// Numerical Recipes LCG, identical to tests/sim8.cjs's stream shape.
function createRng(seed) {
  let s = seed >>> 0;
  return function () {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function resetRandom(seed) {
  Math.random = createRng(seed);
}

// ---------------------------------------------------------------------------
// Small geometry / engine-independent helpers
// ---------------------------------------------------------------------------

function hexParts(k) {
  if (typeof k !== 'string') return null;
  const i = k.indexOf(',');
  if (i < 0) return null;
  const q = Number(k.slice(0, i)); const r = Number(k.slice(i + 1));
  return Number.isFinite(q) && Number.isFinite(r) ? [q, r] : null;
}

function hexDist(a, b) {
  const p = hexParts(a); const q = hexParts(b);
  if (!p || !q) return Infinity;
  return Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[0] + p[1] - q[0] - q[1]));
}

function hexAround(k) {
  const p = hexParts(k);
  if (!p) return [];
  return FALLBACK_AROUND.map(([dq, dr]) => `${p[0] + dq},${p[1] + dr}`);
}

function hasOwn(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k); }
function numOr(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }

function isBlockedTile(tile) {
  if (tile === undefined || tile === null) return true;
  if (typeof F.blockedTile === 'function') {
    try { return !!F.blockedTile(tile); } catch (_) { /* fall through */ }
  }
  return FALLBACK_BLOCKED.has(tile);
}

function isBlockedPosition(g, p) {
  if (!p || !(p.hp > 0)) return false;
  if (!hasOwn(g.map, p.pos)) return true;
  if (g.lost && g.lost[p.pos]) return true;
  return isBlockedTile(g.map[p.pos]);
}

function blockedList(g) {
  const out = [];
  for (const p of g.units || []) if (p.hp > 0 && isBlockedPosition(g, p)) out.push(p);
  return out;
}

// g.passable is optional V8.1 state. Accept array / Set / {cells:[...]} / Map.
function getPassableField(g) {
  const p = g && g.passable;
  if (!p) return null;
  let set = null;
  try {
    if (p instanceof Set) set = new Set(p);
    else if (Array.isArray(p)) set = new Set(p);
    else if (p instanceof Map) set = new Set([...p.entries()].filter(([, v]) => v).map(([k]) => k));
    else if (typeof p === 'object' && Array.isArray(p.cells)) set = new Set(p.cells);
    else if (typeof p === 'object' && p.cells instanceof Set) set = new Set(p.cells);
    else if (typeof p === 'object') {
      // plain { "q,r": true } map
      const entries = Object.entries(p).filter(([k, v]) => /^-?\d+,-?\d+$/.test(k) && v === true);
      if (entries.length) set = new Set(entries.map(([k]) => k));
    }
  } catch (_) { set = null; }
  if (!set || !set.size) return null;
  for (const k of set) if (typeof k !== 'string') return null;
  return set;
}

function isPassableCell(g, k, passField) {
  if (passField) return passField.has(k);
  if (!hasOwn(g.map, k)) return false;
  if (g.lost && g.lost[k]) return false;
  return !isBlockedTile(g.map[k]);
}

function isConnected(cells) {
  const set = cells instanceof Set ? cells : new Set(cells);
  if (!set.size) return false;
  const first = set.values().next().value;
  const q = [first]; const seen = new Set([first]);
  for (let i = 0; i < q.length; i++) {
    for (const j of hexAround(q[i])) {
      if (set.has(j) && !seen.has(j)) { seen.add(j); q.push(j); }
    }
  }
  return seen.size === set.size;
}

// ---------------------------------------------------------------------------
// News parsing (old-engine format + tolerant extras)
// ---------------------------------------------------------------------------

const ROUND_HEADER = /^R(\d+)\s*·\s*/;

function roundHeaderRound(line) {
  if (typeof line !== 'string') return null;
  const m = ROUND_HEADER.exec(line);
  return m ? Number(m[1]) : null;
}

// Return the lines belonging to `round`: everything from this round's R-header
// (or top of list if a future format drops the header) until the next older header.
function currentRoundNews(p, round) {
  const news = p && Array.isArray(p.news) ? p.news : null;
  if (!news) return [];
  const out = [];
  let started = false;
  let currentSeen = false;
  for (const line of news) {
    if (typeof line !== 'string') continue;
    const r = roundHeaderRound(line);
    if (r !== null) {
      if (r === round) { started = true; currentSeen = true; out.push(line); continue; }
      if (started || currentSeen) break;
      return [];
    }
    if (started || currentSeen) out.push(line);
    else { out.push(line); started = true; } // tolerate formats without R headers
  }
  return currentSeen || out.length ? out : [];
}

// An actual "offset happened" news line. Avoid counting pure hints/status badges.
function isOffsetNewsLine(line) {
  if (typeof line !== 'string') return false;
  if (!/衰竭/.test(line) || !/(抵消|减免|抵御)/.test(line)) return false;
  if (/(?:可|可以|能够|能)\s*(?:主动)?(?:进攻)?(?:来)?(?:抵消|减免)|可抵消|能够抵消|提示|规则|玩法|说明/.test(line)) return false;
  return /(?:抵消|减免|抵御)[^。；;\n]{0,8}(?:\d|[一二两]|成功|生效|了)|(?:已|成功|触发)[^。；;\n]{0,8}(?:抵消|减免|抵御)|[−–—\-]\s*\d/.test(line);
}

function parseRoundNews(lines) {
  const o = { global: 0, globalNet: 0, zone: 0, rift: 0, heat: 0, fall: 0, other: 0, offset: 0, offsetRaw: 0, envTotal: 0 };
  for (const line of lines || []) {
    if (typeof line !== 'string') continue;
    if (roundHeaderRound(line) !== null) continue; // R# action lines contain "生命 −N", not env source
    // V8.1 adds an aggregated "受伤明细 · ..." line that repeats every source (and the offset line).
    // The individual env/offset lines are still present, so ignore the summary line to avoid
    // counting every environmental point twice.
    if (/^受伤明细\s*·/.test(line)) continue;
    if (/抵消/.test(line) && /衰竭/.test(line)) o.offsetRaw++;
    const offsetLine = isOffsetNewsLine(line);
    if (offsetLine) o.offset++;
    let recognized = false;
    let m;
    if ((m = /圈外\s*[−–—\-]\s*(\d+)/.exec(line))) { o.zone += Number(m[1]); recognized = true; }
    if (/全域衰竭|全局衰竭/.test(line)) {
      recognized = true;
      if (!offsetLine) {
        m = /(?:全域衰竭|全局衰竭)\s*[−–—\-]\s*(\d+)/.exec(line);
        o.global += m ? Number(m[1]) : 1;
      }
    }
    if (/风暴裂隙/.test(line)) {
      recognized = true;
      m = /风暴裂隙\s*[−–—\-]\s*(\d+)/.exec(line);
      o.rift += m ? Number(m[1]) : 1;
    }
    if (/过热/.test(line)) {
      recognized = true;
      m = /过热\s*[−–—\-]\s*(\d+)/.exec(line);
      o.heat += m ? Number(m[1]) : 1;
    }
    if (/地面塌陷|塌陷/.test(line) && !/预告|即将|将/.test(line)) {
      m = /(?:地面)?塌陷\s*[−–—\-]\s*(\d+)/.exec(line);
      if (m) { o.fall += Number(m[1]); recognized = true; }
    }
    if (!recognized && /(毒圈|失稳|落石|灼烧|环境伤害|虚空侵蚀)/.test(line)) {
      m = /[−–—\-]\s*(\d+)/.exec(line);
      if (m) o.other += Number(m[1]);
    }
  }
  // Every successful offset removes at most 1 point of global exhaustion damage. News formats differ:
  // a single "global -1 (offset)" line or a global line + a separate offset line. Netting them
  // keeps the old-proxy env ledger comparable on V8.1; old engine has offset=0 so this is a no-op.
  o.globalNet = Math.max(0, o.global - o.offset);
  o.envTotal = o.globalNet + o.zone + o.rift + o.heat + o.fall + o.other;
  return o;
}

// ---------------------------------------------------------------------------
// Optional V8.1 fields: damageParts / offset / storm phase
// ---------------------------------------------------------------------------

function readOffsetValue(v) {
  if (v == null) return 0;
  if (Array.isArray(v)) return v.length ? (typeof v[0] === 'number' ? v.reduce((a, b) => a + (Number.isFinite(Number(b)) ? Math.abs(Number(b)) : 0), 0) : v.length) : 0;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.abs(v) : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') { const n = Number(v); return Number.isFinite(n) ? Math.abs(n) : (v ? 1 : 0); }
  if (typeof v === 'object') {
    for (const k of ['count', 'amount', 'value', 'offset', 'points']) {
      if (Number.isFinite(Number(v[k]))) return Math.abs(Number(v[k]));
    }
    return (v.applied || v.triggered || v.used || v.success || v.ok || v.fired || v.active) ? 1 : 0;
  }
  return 0;
}

function readDamageParts(row, p) {
  let dp;
  if (hasOwn(row, 'damageParts')) dp = row.damageParts;
  else if (hasOwn(p, 'damageParts')) dp = p.damageParts;
  if (dp == null) return null;
  const out = {
    global: 0, player: 0, envOther: 0, offset: 0, unknown: 0,
    recognized: false, exhaustTicks: 0, exhaustOffset: 0,
  };
  // V8.1 shape: [{kind:'shoot',by:1,n:2}, {kind:'exhaust',n:1}, {kind:'exhaust',n:0,offset:true}, ...]
  const add = (key, val, by, offsetFlag) => {
    if (offsetFlag) { out.offset += 1; out.exhaustTicks++; out.exhaustOffset++; out.recognized = true; return; }
    const amt = Math.abs(Number(val));
    if (!Number.isFinite(amt) || amt === 0) return;
    if (/global|exhaust|衰竭/i.test(key)) { out.global += amt; out.exhaustTicks++; out.recognized = true; }
    else if (/offset|抵消/i.test(key)) { out.offset += amt; out.exhaustTicks++; out.exhaustOffset++; out.recognized = true; }
    else if (by != null || /player|attack|direct|combat|玩家|攻击|shoot|spike|rebound|trip|射击|地刺|反伤|绊阻/i.test(key)) { out.player += amt; out.recognized = true; }
    else if (/zone|circle|storm|rift|heat|fall|collapse|env|environment|圈外|风暴|裂隙|过热|塌陷|环境/i.test(key)) { out.envOther += amt; out.recognized = true; }
    else out.unknown += amt;
  };
  if (Array.isArray(dp)) {
    for (const it of dp) {
      if (!it || typeof it !== 'object') continue;
      const key = String(it.kind ?? it.type ?? it.source ?? it.key ?? it.name ?? '');
      const amt = it.n ?? it.count ?? it.amount ?? it.value ?? it.damage ?? it.dmg ?? 0;
      const offsetFlag = readOffsetValue(it.offset) > 0 || it.offsetApplied === true || it.offset === true;
      add(key, amt, it.by ?? it.player ?? it.from ?? null, offsetFlag);
    }
  } else if (typeof dp === 'object') {
    for (const [k, v] of Object.entries(dp)) {
      if (typeof v === 'number' || typeof v === 'string') add(k, v, null, false);
      else if (v && typeof v === 'object') {
        for (const [kk, vv] of Object.entries(v)) {
          if (typeof vv === 'number' || typeof vv === 'string') add(k + '.' + kk, vv, null, false);
        }
      }
    }
  } else return null;
  return out;
}

function isGlobalPhase(storm) {
  if (!storm) return false;
  if (storm.exhaust || storm.exhaustion || storm.globalExhaustion) return true;
  const raw = storm.phase ?? storm.stage ?? '';
  const txt = typeof raw === 'string' ? raw : (raw && typeof raw === 'object' ? JSON.stringify(raw) : String(raw || ''));
  // "finale"/"finale stage" is NOT necessarily global exhaustion; only match an explicit
  // word "final" (word boundary), exhaustion/global, or the Chinese exhaustion wording.
  const explicitExhaust = /exhaust\w*|衰竭/i.test(txt);
  const explicitPhase = /\b(?:exhaust\w*|global\w*|final)\b|衰竭|最终/i.test(txt);
  if (storm.global !== undefined && storm.global !== null) {
    if (Number(storm.global) || storm.global === true) return true;
    // New V8.1 stages may split the global-exhaustion phase (every 2 rounds then every round)
    // while keeping `global` for the every-round ending. Trust an explicit exhaustion phase,
    // but never treat a generic finale/collapse/unstable phase as global exhaustion.
    return explicitExhaust;
  }
  return explicitPhase;
}

function getStorm(g, r) {
  if (typeof F.storm !== 'function') return null;
  try {
    const s = F.storm(g, r);
    return s && typeof s === 'object' ? s : null;
  } catch (e) {
    if (!LAST_STORM_ERROR) LAST_STORM_ERROR = errMsg(e);
    return null;
  }
}

function parsePlayerSources(g, p) {
  const list = p && Array.isArray(p.sources) ? p.sources
    : (p && Array.isArray(p.damageSources) ? p.damageSources : []);
  const ids = new Set();
  let sum = 0; let envLike = 0;
  for (const s of list) {
    let id; let amt; let isPlayer = true;
    if (Array.isArray(s)) { id = s[0]; amt = Number(s[1]); }
    else if (s && typeof s === 'object') {
      id = s.id ?? s.from ?? s.source ?? s.attacker ?? s.playerId ?? s.p;
      amt = Number(s.amount ?? s.dmg ?? s.damage ?? s.value ?? 0);
      if (s.player === false || s.isPlayer === false) isPlayer = false;
      if (typeof s.kind === 'string' && /env|环境|zone|global|rift|heat|fall/i.test(s.kind)) isPlayer = false;
      if (typeof s.kind === 'string' && /player|attack|玩家|攻击/i.test(s.kind)) isPlayer = true;
    } else continue;
    if (!Number.isFinite(amt) || amt <= 0) continue;
    const unit = (g.units || []).find((u) => u.id === id);
    const player = unit ? true : (typeof id === 'number' && isPlayer);
    if (player) { sum += amt; if (id != null) ids.add(id); }
    else envLike += amt;
  }
  return { sum, ids: [...ids], envLike };
}

function normalizeGrade(grade) {
  const s = String(grade || '');
  if (!s) return 'other';
  if (s.includes('中心')) return '中心命中';
  if (s.includes('邻格')) return '邻格命中';
  if (s.includes('路径')) return '路径拦截';
  if (s.includes('警戒')) return '警戒触发';
  return s.slice(0, 24);
}

// ---------------------------------------------------------------------------
// Counters (all additive; one object per game and one aggregate object)
// ---------------------------------------------------------------------------

function emptyCounters() {
  return {
    rounds: 0,
    roundsObserved: 0,
    // finale
    finaleEntered: 0, aliveAtFinaleEntrySum: 0, finaleDurationSum: 0,
    finaleRoundsObserved: 0, finaleBelow14Rounds: 0, finaleDisconnectedRounds: 0,
    finaleBelow14Games: 0, finaleDisconnectedGames: 0, finalePassableMin: null,
    finalePassableMismatchRounds: 0,
    // global exhaustion
    globalStarted: 0, aliveAtFirstGlobalRoundSum: 0, firstGlobalRoundSum: 0,
    globalTickGames: 0, aliveAtFirstGlobalTickSum: 0, firstGlobalTickRoundSum: 0,
    // deaths
    deaths: 0, playerAttackDeaths: 0, playerOnlyDeaths: 0, envOnlyDeaths: 0,
    envInvolvedDeaths: 0, mixedDeaths: 0, globalInvolvedDeaths: 0, globalOnlyDeaths: 0,
    multiAttackerDeaths: 0, deathsWith3Plus: 0, lowHpCleanupDeaths: 0,
    // endings
    mutualEndings: 0, hardDraws: 0, singleWinnerEndings: 0, otherEndings: 0, finalAliveSum: 0,
    // offset
    offsetField: 0, offsetNews: 0, offsetNewsRaw: 0, offset: 0, offsetRounds: 0, offsetGames: 0,
    // healing
    healActions: 0, aidActions: 0, healingActions: 0, healingGames: 0, restoreHp: 0, effectiveHealHp: 0,
    // terrain work
    bridgeDestroyed: 0, bridgeRepaired: 0, cliffCollapsed: 0, cliffCracked: 0, ruinRepaired: 0,
    workRepair: 0, workCrack: 0, workActions: 0, stoneActions: 0, cellsLost: 0,
    actions: {}, workTargets: {}, terrainChanges: {},
    // wading
    wadeSteps: 0, wadeMoves: 0, wadeRounds: 0, wadeGames: 0,
    // prediction
    predAttempts: 0, predHits: 0, terrainPredAttempts: 0, terrainPredHits: 0, predGrades: {},
    // AI health / anomalies
    stalledRounds: 0, stalledGames: 0, noDamageRounds: 0,
    blockedPositionViolations: 0, blockedAtEnd: 0, blockedPositionGames: 0,
    // P0/P1 diagnostic extras
    riftEvents: 0, riftCells: 0, riftIllegalCells: 0, riftWarnedCells: 0, riftLostCells: 0,
    riftIllegalEvents: 0, riftGames: 0, riftIllegalGames: 0,
    // damage accounting (old-proxy env = total damage - player-sourced damage)
    totalDamage: 0, playerDamage: 0, envDamage: 0,
    unexplainedEnvDamage: 0, overcountedEnvDamage: 0,
    envBreakdown: { global: 0, zone: 0, rift: 0, heat: 0, fall: 0, other: 0 },
    newFields: {
      missingRecordRows: 0,
      offsetRowFields: 0, offsetUnitFields: 0,
      damagePartsUnits: 0, damagePartsGlobal: 0, damagePartsEnvOther: 0, damagePartsPlayer: 0, damagePartsOffset: 0,
      damagePartsExhaustTicks: 0,
      stormPhaseRounds: 0, passableRounds: 0, passableNumericRounds: 0,
    },
  };
}

function addCounters(dst, src) {
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (k === 'finalePassableMin') {
      if (typeof v === 'number' && Number.isFinite(v)) dst[k] = dst[k] == null ? v : Math.min(dst[k], v);
      continue;
    }
    if (typeof v === 'number') { dst[k] = (dst[k] || 0) + v; continue; }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (!dst[k] || typeof dst[k] !== 'object') dst[k] = {};
      for (const kk of Object.keys(v)) {
        const vv = v[kk];
        if (typeof vv === 'number') dst[k][kk] = (dst[k][kk] || 0) + vv;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// One game: setup, deterministic loop, post-round metrics
// ---------------------------------------------------------------------------

function snapshotWorks(g) {
  const w = g.works || {};
  const types = {};
  const sig = [];
  for (const k of Object.keys(w).sort()) {
    const a = w[k] || {};
    types[k] = a.type || '';
    sig.push(`${k}:${a.type || ''}:${a.hp ?? ''}:${a.until ?? ''}:${a.at ?? ''}`);
  }
  return { types, sig: sig.join('|') };
}

function runGame(def, index, seed, opts) {
  const record = {
    group: def.id, pace: def.pace, players: def.players, index, seed,
    ended: false, state: 'init', result: '', rounds: 0, failure: null, error: null,
  };
  const c = emptyCounters();
  resetRandom(seed);
  let g = null;
  let phase = 'setup';
  let seenRift = new Set();
  const local = {
    finaleRound: null, aliveAtFinaleEntry: null,
    firstGlobalRound: null, aliveAtFirstGlobalRound: null,
    firstGlobalTickRound: null, aliveAtFirstGlobalTick: null,
  };

  try {
    // ---- normal solo-style start sequence ---------------------------------
    g = F.create('free', '模拟', 'a');
    g.rules.pace = def.pace;
    g.bless = !!opts.bless;
    for (let i = 1; i < def.players; i++) F.apply(g, 'a', { type: 'bot' });
    g.watchBots = true; // solo UI sets this before applying the start command
    F.apply(g, 'a', { type: 'start' });
    if (opts.bless) {
      // The host seat is still human at this point, so settle() created an initial
      // offer for it. Resolve it through the real 'pick' command with a seeded pick.
      let guard = 0;
      while (g.choosing && guard++ < 12) {
        const seat = (g.units || []).find((p) => Array.isArray(p.offer) && p.offer.length && !p.ai);
        if (!seat) break;
        const pick = seat.offer[Math.floor(Math.random() * seat.offer.length)];
        const level = seat.core == null ? -1 : seat.branches.length;
        F.apply(g, 'a', { type: 'pick', level, pick, session: g.session, round: g.round });
      }
    }
    for (const p of g.units || []) p.ai = true;
    if (g.choosing) {
      // Fallback only (should not be needed): auto-pick any leftover bot offers so resolve() is legal.
      for (const p of g.units || []) {
        if (Array.isArray(p.offer) && p.offer.length) {
          p.core = p.core ?? p.offer[Math.floor(Math.random() * p.offer.length)];
          p.offer = null;
        }
      }
      g.choosing = (g.units || []).some((p) => Array.isArray(p.offer) && p.offer.length);
    }
    if (g.state !== 'fight') throw new Error(`start() produced state=${g.state}`);

    phase = 'game';
    let safety = 0;
    while (g.state === 'fight' && g.round <= MAX_ROUND && safety++ <= MAX_ROUND + 10) {
      const round = g.round;
      const aliveStart = (g.units || []).filter((p) => p.hp > 0);
      const startInfo = new Map(aliveStart.map((p) => [p.id, {
        hp: Number(p.hp), pos: p.pos, shield: Number(p.shield) || 0,
        ammo: Number(p.ammo) || 0, ap: Number(p.ap) || 0,
      }]));
      const mapBefore = { ...(g.map || {}) };
      const worksSnapBefore = snapshotWorks(g);
      const lostBefore = Object.keys(g.lost || {}).length;
      const fallBefore = new Set(Array.isArray(g.fall && g.fall.cells) ? g.fall.cells : []);
      const storm = getStorm(g, round);
      if (storm && hasOwn(storm, 'phase') && storm.phase != null) c.newFields.stormPhaseRounds++;
      const globalNow = isGlobalPhase(storm);
      const passField = getPassableField(g);
      if (passField) c.newFields.passableRounds++;
      const passNumeric = typeof g.passable === 'number' && Number.isFinite(g.passable) ? g.passable : null;
      if (passNumeric != null) c.newFields.passableNumericRounds++;

      // ---- loop-top observations (prepare/overlay already applied) --------
      if (local.finaleRound == null && (g.finaleTurn || g.finaleCenter || g.finale)) {
        local.finaleRound = Number(g.finaleTurn) || round;
        local.aliveAtFinaleEntry = aliveStart.length;
      }
      if (local.firstGlobalRound == null && globalNow) {
        local.firstGlobalRound = round;
        local.aliveAtFirstGlobalRound = aliveStart.length;
      }
      // P0: rifts should only occupy currently passable, non-warning cells.
      if (g.rift && Array.isArray(g.rift.cells) && g.rift.cells.length) {
        const rr = g.rift.round ?? g.rift.turn ?? round;
        const sig = `${rr}|${g.rift.cells.slice().sort().join(',')}`;
        if (!seenRift.has(sig)) {
          seenRift.add(sig);
          c.riftEvents++; c.riftGames = 1;
          let illegal = 0; let warned = 0; let lostCells = 0;
          for (const k of g.rift.cells) {
            const tile = hasOwn(g.map, k) ? g.map[k] : undefined;
            const lost = !!(g.lost && g.lost[k]);
            if (lost) lostCells++;
            if (g.fall && Array.isArray(g.fall.cells) && g.fall.cells.includes(k) && !lost) warned++;
            const bad = !hasOwn(g.map, k) || isBlockedTile(tile) || lost || (passField ? !passField.has(k) : false);
            if (bad) illegal++;
          }
          c.riftCells += g.rift.cells.length;
          c.riftIllegalCells += illegal;
          c.riftWarnedCells += warned;
          c.riftLostCells += lostCells;
          if (illegal > 0) {
            c.riftIllegalEvents++; c.riftIllegalGames = 1;
            addIssue({ kind: 'rift-illegal', group: def.id, index, seed, round, illegal, cells: g.rift.cells.slice(0, 12) });
          }
        }
      }
      // P1: actual passable cells inside the finale circle, connected & >= 14.
      if (local.finaleRound != null) {
        let cells = Array.isArray(g.finaleCells) && g.finaleCells.length ? g.finaleCells : null;
        if (!cells) {
          const center = g.finaleCenter || (g.z && g.z.c);
          cells = Object.keys(g.map || {}).filter((k) => (center ? hexDist(k, center) <= 3 : true));
        }
        const pass = [];
        for (const k of cells) if (isPassableCell(g, k, passField)) pass.push(k);
        const count = pass.length;
        c.finaleRoundsObserved++;
        if (c.finalePassableMin == null || count < c.finalePassableMin) c.finalePassableMin = count;
        if (count < 14) { c.finaleBelow14Rounds++; c.finaleBelow14Games = 1; }
        if (!isConnected(pass)) { c.finaleDisconnectedRounds++; c.finaleDisconnectedGames = 1; }
        // V8.1 exposes g.passable as a NUMBER (count of actual passable finale cells).
        // Cross-check our derived count; mismatch is a diagnostic, not a failure by itself.
        if (passNumeric != null && !passField && passNumeric !== count) c.finalePassableMismatchRounds++;
      }
      // Blocked positions at the start of a round (pre-resolve state).
      for (const p of aliveStart) {
        if (isBlockedPosition(g, p)) {
          c.blockedPositionViolations++; c.blockedPositionGames = 1;
          addIssue({ kind: 'blocked-position', group: def.id, index, seed, round, when: 'pre', id: p.id, pos: p.pos, tile: g.map[p.pos] });
        }
      }

      // ---- the real engine resolves the round -----------------------------
      try { F.resolve(g); }
      catch (e) {
        record.failure = 'resolve';
        record.error = errMsg(e);
        addIssue({ kind: 'resolve-exception', group: def.id, index, seed, round, message: record.error, stack: String(e && e.stack || '').split('\n').slice(0, 4).join(' | ').slice(0, 600) });
        break;
      }

      // ---- post-resolve ------------------------------------------------
      const history = Array.isArray(g.history) ? g.history : [];
      let recordRow = history.length ? history[history.length - 1] : null;
      let rows = recordRow && Array.isArray(recordRow.units) ? recordRow.units : null;
      if (!rows) {
        c.newFields.missingRecordRows = (c.newFields.missingRecordRows || 0) + 1;
        rows = aliveStart.map((p) => {
          const st = startInfo.get(p.id) || {};
          const post = (g.units || []).find((x) => x.id === p.id);
          return { id: p.id, hp: st.hp ?? p.hp, after: post ? post.hp : p.hp, pos: st.pos ?? p.pos, a: '', work: '', workTarget: '' };
        });
      }
      const postById = new Map((g.units || []).map((p) => [p.id, p]));
      const aliveCountStart = rows.length;
      let roundTotalDamage = 0; let roundPlayerDamage = 0; let roundEnvDamage = 0;
      let roundAnyHp = false; let roundAnyPos = false; let roundAnyRes = false;
      let roundWade = false; let roundOffsetField = 0; let roundOffsetNews = 0;
      let sawGlobalNews = false; let sawGlobalParts = false;
      let roundDeaths = 0;

      for (const row of rows) {
        const p = postById.get(row.id);
        const st = startInfo.get(row.id);
        const beforeHp = st ? st.hp : numOr(row.hp, 0);
        const afterHp = row.after !== undefined && row.after !== null ? numOr(row.after, 0)
          : (p ? numOr(p.hp, 0) : 0);
        const restore = p ? numOr(p.restore, 0) : numOr(row.restore, 0);
        const maxHp = p ? numOr(p.max, beforeHp) : beforeHp;
        let totalDamage;
        if (p && Number.isFinite(Number(p.damage))) totalDamage = Number(p.damage);
        else if (row.damage !== undefined) totalDamage = numOr(row.damage, 0);
        else totalDamage = Math.max(0, beforeHp + restore - afterHp);
        if (!Number.isFinite(totalDamage) || totalDamage < 0) totalDamage = 0;
        const src = parsePlayerSources(g, p);
        let playerDmg = src.sum;
        if (playerDmg < EPS) playerDmg = 0;
        let envDmg = Math.max(0, totalDamage - playerDmg);
        if (envDmg < EPS) envDmg = 0;
        const newsLines = p ? currentRoundNews(p, round) : [];
        const news = parseRoundNews(newsLines);
        const parts = readDamageParts(row, p);
        const isDeath = beforeHp > 0 && afterHp <= 0;

        roundTotalDamage += totalDamage; roundPlayerDamage += playerDmg; roundEnvDamage += envDmg;
        c.totalDamage += totalDamage; c.playerDamage += playerDmg; c.envDamage += envDmg;
        c.envBreakdown.global += news.globalNet; c.envBreakdown.zone += news.zone; c.envBreakdown.rift += news.rift;
        c.envBreakdown.heat += news.heat; c.envBreakdown.fall += news.fall; c.envBreakdown.other += news.other;
        c.unexplainedEnvDamage += Math.max(0, envDmg - news.envTotal);
        c.overcountedEnvDamage += Math.max(0, news.envTotal - envDmg);
        if (news.global > 0 || news.offset > 0) sawGlobalNews = true;
        if (parts) {
          c.newFields.damagePartsUnits++;
          c.newFields.damagePartsGlobal += parts.global;
          c.newFields.damagePartsEnvOther += parts.envOther;
          c.newFields.damagePartsPlayer += parts.player;
          c.newFields.damagePartsOffset += parts.offset;
          c.newFields.damagePartsExhaustTicks += parts.exhaustTicks;
          if (parts.exhaustTicks > 0) sawGlobalParts = true;
        }

        // offset field: record.units[].offset preferred, then post-unit p.offset
        let offsetFieldUnit = 0;
        if (hasOwn(row, 'offset')) {
          offsetFieldUnit = readOffsetValue(row.offset); c.newFields.offsetRowFields++;
        } else if (hasOwn(p, 'offset')) {
          offsetFieldUnit = readOffsetValue(p.offset); c.newFields.offsetUnitFields++;
        }
        if (offsetFieldUnit > 0) c.offsetField += offsetFieldUnit;
        c.offsetNews += news.offset;
        c.offsetNewsRaw += news.offsetRaw;
        roundOffsetField += offsetFieldUnit; roundOffsetNews += news.offset;
        const unitOffset = offsetFieldUnit > 0 || news.offset > 0;

        // healing totals
        c.restoreHp += restore;
        c.effectiveHealHp += Math.max(0, Math.min(restore, maxHp - beforeHp));

        // action / work / prediction bookkeeping from the public history row
        if (typeof row.a === 'string' && row.a) c.actions[row.a] = (c.actions[row.a] || 0) + 1;
        if (row.a === 'heal') c.healActions++;
        if (row.a === 'aid') c.aidActions++;
        if (row.a === 'stone') c.stoneActions++;
        if (row.work) {
          c.workActions++;
          const target = typeof row.workTarget === 'string' ? row.workTarget : '';
          const tTile = target && hasOwn(mapBefore, target) ? mapBefore[target] : '?';
          if (row.work === 'repair') {
            c.workRepair++;
            c.workTargets[`repair:${tTile}`] = (c.workTargets[`repair:${tTile}`] || 0) + 1;
          } else if (row.work === 'crack') {
            c.workCrack++;
            if (tTile === 'cliff') { c.cliffCracked++; c.workTargets['crack:cliff'] = (c.workTargets['crack:cliff'] || 0) + 1; }
            else if (fallBefore.has(target)) c.workTargets['crack:warned'] = (c.workTargets['crack:warned'] || 0) + 1;
            else c.workTargets[`crack:${tTile}`] = (c.workTargets[`crack:${tTile}`] || 0) + 1;
          } else {
            c.workTargets[`other:${row.work}`] = (c.workTargets[`other:${row.work}`] || 0) + 1;
          }
        }
        if (row.a === 'shoot' && row.aim && !row.sentry && !row.volley) {
          const aim = row.aim;
          const tileBefore = hasOwn(mapBefore, aim) ? mapBefore[aim] : undefined;
          const grade = String(row.grade || row.predictionGrade || (row.prediction && row.prediction.grade) || '');
          const hit = !!grade || row.predHit === true || row.predictionHit === true || (row.prediction && row.prediction.hit === true);
          if (TERRAIN_PRED_TILES.has(tileBefore)) {
            c.terrainPredAttempts++;
            if (hit) c.terrainPredHits++;
          } else {
            c.predAttempts++;
            if (hit) {
              c.predHits++;
              const gk = normalizeGrade(grade);
              c.predGrades[gk] = (c.predGrades[gk] || 0) + 1;
            }
          }
        }

        // wading: actual movement trace cells (start cell excluded), round-start map
        const trace = p && Array.isArray(p.trace) ? p.trace : [];
        let unitWade = 0;
        for (let ti = 1; ti < trace.length; ti++) {
          const cell = trace[ti];
          if (hasOwn(mapBefore, cell) && WATER_TILES.has(mapBefore[cell])) unitWade++;
        }
        if (unitWade > 0) { c.wadeSteps += unitWade; c.wadeMoves++; roundWade = true; }

        // observable changes for stalled-round detection
        if (st) {
          if (p && p.pos !== st.pos) roundAnyPos = true;
          if (afterHp !== beforeHp) roundAnyHp = true;
          if (p && (numOr(p.shield, 0) !== st.shield || numOr(p.ammo, 0) !== st.ammo || numOr(p.ap, 0) !== st.ap)) roundAnyRes = true;
        } else if (afterHp !== beforeHp) roundAnyHp = true;

        // death classification (old-proxy env = damage - player-sourced damage)
        if (isDeath) {
          roundDeaths++;
          c.deaths++;
          if (playerDmg > 0) {
            c.playerAttackDeaths++;
            if (envDmg === 0) c.playerOnlyDeaths++; else c.mixedDeaths++;
          }
          if (envDmg > 0) {
            c.envInvolvedDeaths++;
            if (playerDmg === 0) c.envOnlyDeaths++;
          }
          // Global exhaustion only damages on tick rounds (V8.1 quick 30/32/34/35+; old quick 27+).
          // Do not treat the whole "全域衰竭" stage as a tick: on off-rounds zone/rift deaths are
          // NOT global-exhaustion deaths. Prefer per-unit news/parts evidence; phase is a fallback
          // only when the engine supplies neither.
          const tickEvidence = news.global > 0 || news.offset > 0 || (parts && parts.exhaustTicks > 0);
          const fallbackTick = !newsLines.length && !parts && globalNow;
          const tickThisRound = tickEvidence || fallbackTick;
          let globalInvolved = false;
          if (envDmg > 0 && tickThisRound) {
            globalInvolved = !(unitOffset > 0 && !(parts && parts.global > 0));
          }
          const otherEnv = (news.zone + news.rift + news.heat + news.fall + news.other) > 0
            || (parts && parts.envOther > 0);
          if (globalInvolved) {
            c.globalInvolvedDeaths++;
            if (playerDmg === 0 && !unitOffset && !otherEnv) c.globalOnlyDeaths++;
          }
          if (src.ids.length >= 2) c.multiAttackerDeaths++;
          if (aliveCountStart >= 3) c.deathsWith3Plus++;
          if (beforeHp <= 3 && aliveCountStart >= 3) c.lowHpCleanupDeaths++;
        }
      }

      c.roundsObserved++;
      if (roundWade) c.wadeRounds++;
      if (roundOffsetField + roundOffsetNews > 0) c.offsetRounds++;
      if (roundTotalDamage === 0) c.noDamageRounds++;
      if (local.firstGlobalTickRound == null && (sawGlobalNews || sawGlobalParts)) {
        local.firstGlobalTickRound = round;
        local.aliveAtFirstGlobalTick = aliveStart.length;
      }

      // ---- terrain transitions (map is post-prepare when the game continues) ----
      let mapChanged = false;
      const allKeys = new Set([...Object.keys(mapBefore), ...Object.keys(g.map || {})]);
      for (const k of allKeys) {
        const a = mapBefore[k]; const b = g.map ? g.map[k] : undefined;
        if (a !== b) {
          mapChanged = true;
          const tr = `${a === undefined ? '?' : a}>${b === undefined ? '?' : b}`;
          c.terrainChanges[tr] = (c.terrainChanges[tr] || 0) + 1;
          if (a === 'bridge' && b === 'broken') c.bridgeDestroyed++;
          if (a === 'cliff' && b === 'ruins') c.cliffCollapsed++;
          if (a === 'broken' && b === 'bridge') c.bridgeRepaired++;
          if (a === 'ruins' && b === 'rock') c.ruinRepaired++;
        }
      }
      // If the game ended before prepare() could apply this round's works, count
      // pending bridge/cliff/repair transitions from g.works as well (deduped against map).
      const worksAfter = snapshotWorks(g);
      for (const [k, t] of Object.entries(worksAfter.types)) {
        const prev = worksSnapBefore.types[k] || '';
        const mBefore = mapBefore[k]; const mAfter = g.map ? g.map[k] : undefined;
        if (t === 'broken' && prev !== 'broken' && mBefore === 'bridge' && mAfter !== 'broken') c.bridgeDestroyed++;
        if (t === 'ruins' && prev !== 'ruins' && mBefore === 'cliff' && mAfter !== 'ruins') c.cliffCollapsed++;
        if (t === 'bridge' && prev !== 'bridge' && mBefore === 'broken' && mAfter !== 'bridge') c.bridgeRepaired++;
        if (t === 'rock' && prev !== 'rock' && mBefore === 'ruins' && mAfter !== 'rock') c.ruinRepaired++;
      }
      const lostAfter = Object.keys(g.lost || {}).length;
      if (lostAfter > lostBefore) c.cellsLost += lostAfter - lostBefore;
      const lostChanged = lostAfter !== lostBefore;
      if (!roundAnyHp && !roundAnyPos && !roundAnyRes && !mapChanged && !lostChanged) c.stalledRounds++;

      if (g.state === 'fight' && g.round <= round) {
        record.failure = 'noAdvance';
        record.error = `resolve() did not advance the round (still round ${round})`;
        addIssue({ kind: 'no-round-advance', group: def.id, index, seed, round });
        break;
      }
    }

    record.rounds = Number.isFinite(Number(g.round)) ? Number(g.round) : 0;
    record.state = g.state;
    record.result = typeof g.result === 'string' ? g.result : '';
    record.ended = g.state === 'end' && !record.failure;
    if (!record.ended && !record.failure) record.failure = g.round > MAX_ROUND ? 'loopTimeout' : 'unfinished';

    // Even a failed/unfinished game gets a compact record; its counters are not aggregated.
    if (record.ended) {
      phase = 'post';
      if (local.firstGlobalRound == null && local.firstGlobalTickRound != null) {
        local.firstGlobalRound = local.firstGlobalTickRound;
        local.aliveAtFirstGlobalRound = local.aliveAtFirstGlobalTick;
      }
      if (local.finaleRound != null) {
        c.finaleEntered = 1;
        c.aliveAtFinaleEntrySum += local.aliveAtFinaleEntry || 0;
        c.finaleDurationSum += Math.max(0, record.rounds - local.finaleRound + 1);
      }
      if (local.firstGlobalRound != null) {
        c.globalStarted = 1;
        c.aliveAtFirstGlobalRoundSum += local.aliveAtFirstGlobalRound || 0;
        c.firstGlobalRoundSum += local.firstGlobalRound;
      }
      if (local.firstGlobalTickRound != null) {
        c.globalTickGames = 1;
        c.aliveAtFirstGlobalTickSum += local.aliveAtFirstGlobalTick || 0;
        c.firstGlobalTickRoundSum += local.firstGlobalTickRound;
      }
      c.offset = c.offsetField > 0 ? c.offsetField : c.offsetNews;
      c.offsetGames = c.offset > 0 ? 1 : 0;
      c.wadeGames = c.wadeRounds > 0 ? 1 : 0;
      c.healingActions = c.healActions + c.aidActions;
      c.healingGames = c.healingActions > 0 ? 1 : 0;
      c.stalledGames = c.stalledRounds > 0 ? 1 : 0;
      c.rounds = record.rounds;

      const result = record.result;
      const mutual = result.includes('同归于尽');
      const hard = result.includes('平局');
      if (mutual) c.mutualEndings++;
      else if (hard) c.hardDraws++;
      else if (/获胜|胜利/.test(result)) c.singleWinnerEndings++;
      else c.otherEndings++;
      const finalAlive = (g.units || []).filter((p) => p.hp > 0).length;
      c.finalAliveSum += finalAlive;
      record.finalAlive = finalAlive;
      record.mutual = mutual; record.hardDraw = hard;

      // final-state blocked positions (not covered by a next loop-top observation)
      for (const p of g.units || []) {
        if (p.hp > 0 && isBlockedPosition(g, p)) {
          c.blockedPositionViolations++; c.blockedAtEnd++; c.blockedPositionGames = 1;
          addIssue({ kind: 'blocked-position', group: def.id, index, seed, round: record.rounds, when: 'end', id: p.id, pos: p.pos, tile: g.map[p.pos] });
        }
      }

      record.finaleRound = local.finaleRound;
      record.finaleDuration = local.finaleRound != null ? Math.max(0, record.rounds - local.finaleRound + 1) : null;
      record.aliveAtFinaleEntry = local.aliveAtFinaleEntry;
      record.finalePassableMin = c.finalePassableMin;
      record.firstGlobalRound = local.firstGlobalRound;
      record.aliveAtFirstGlobalRound = local.aliveAtFirstGlobalRound;
      record.firstGlobalTickRound = local.firstGlobalTickRound;
      record.aliveAtFirstGlobalTick = local.aliveAtFirstGlobalTick;
      record.offsets = c.offset; record.offsetField = c.offsetField; record.offsetNews = c.offsetNews;
      record.deaths = c.deaths;
      record.playerAttackDeaths = c.playerAttackDeaths;
      record.playerOnlyDeaths = c.playerOnlyDeaths;
      record.envOnlyDeaths = c.envOnlyDeaths;
      record.envInvolvedDeaths = c.envInvolvedDeaths;
      record.mixedDeaths = c.mixedDeaths;
      record.globalInvolvedDeaths = c.globalInvolvedDeaths;
      record.globalOnlyDeaths = c.globalOnlyDeaths;
      record.healingActions = c.healingActions;
      record.restoreHp = round2(c.restoreHp);
      record.bridgeDestroyed = c.bridgeDestroyed;
      record.cliffCollapsed = c.cliffCollapsed;
      record.repairActions = c.workRepair;
      record.crackActions = c.workCrack;
      record.wadeMoves = c.wadeMoves;
      record.predictionAttempts = c.predAttempts;
      record.predictionHits = c.predHits;
      record.stalledRounds = c.stalledRounds;
      record.blockedPositionViolations = c.blockedPositionViolations;
      record.riftIllegalCells = c.riftIllegalCells;
    } else {
      if (record.failure === 'setup' || record.failure === 'harness') {
        addIssue({ kind: `${record.failure}-failure`, group: def.id, index, seed, message: record.error || '' });
      } else if (record.failure === 'loopTimeout' || record.failure === 'unfinished') {
        addIssue({ kind: 'incomplete-game', group: def.id, index, seed, failure: record.failure, round: record.rounds, state: record.state });
      }
      record.offsets = c.offsetField > 0 ? c.offsetField : c.offsetNews;
      record.deaths = c.deaths;
    }
  } catch (e) {
    record.failure = phase === 'setup' ? 'setup' : 'harness';
    record.error = errMsg(e);
    record.state = g ? g.state : 'error';
    record.ended = false;
    record.rounds = g && Number.isFinite(Number(g.round)) ? Number(g.round) : 0;
    addIssue({ kind: `${record.failure}-failure`, group: def.id, index, seed, message: record.error, stack: String(e && e.stack || '').split('\n').slice(0, 5).join(' | ').slice(0, 800) });
  }

  return { record, counters: c };
}

// ---------------------------------------------------------------------------
// Aggregation + summary
// ---------------------------------------------------------------------------

function quantile(sorted, p) {
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx); const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function buildAggregate(items) {
  const raw = emptyCounters();
  const rounds = [];
  const failures = { setup: 0, resolve: 0, noAdvance: 0, loopTimeout: 0, unfinished: 0, harness: 0 };
  let attempted = 0; let ended = 0;
  for (const it of items) {
    attempted++;
    if (it.record.ended) {
      ended++;
      rounds.push(it.record.rounds);
      addCounters(raw, it.counters);
    } else {
      const k = it.record.failure || 'unfinished';
      if (hasOwn(failures, k)) failures[k]++; else failures.unfinished++;
    }
  }
  raw.attemptedGames = attempted;
  raw.endedGames = ended;
  raw.setupErrors = failures.setup;
  raw.resolveErrors = failures.resolve;
  raw.noAdvanceErrors = failures.noAdvance;
  raw.loopTimeouts = failures.loopTimeout;
  raw.unfinishedGames = failures.unfinished;
  raw.harnessErrors = failures.harness;
  raw.failedGames = attempted - ended;
  return { raw, rounds, failures, attemptedGames: attempted, endedGames: ended, summary: summarize(raw, rounds) };
}

function summarize(raw, rounds) {
  const n = rounds.length;
  const sorted = rounds.slice().sort((a, b) => a - b);
  const dist = {};
  for (const [, , label] of ROUND_BUCKETS) dist[label] = 0;
  for (const r of rounds) {
    const b = ROUND_BUCKETS.find(([lo, hi]) => r >= lo && r <= hi);
    if (b) dist[b[2]]++; else dist['other'] = (dist.other || 0) + 1;
  }
  const actionCount = Object.values(raw.actions).reduce((a, b) => a + b, 0);
  const deathRate = (x) => pct(x, raw.deaths);
  return {
    // completion
    games: raw.endedGames, attemptedGames: raw.attemptedGames, stateEndRate: pct(raw.endedGames, raw.attemptedGames),
    setupErrors: raw.setupErrors, aiExceptions: raw.resolveErrors, noAdvanceErrors: raw.noAdvanceErrors,
    loopTimeouts: raw.loopTimeouts, unfinishedGames: raw.unfinishedGames, harnessErrors: raw.harnessErrors,
    // rounds
    avgRounds: n ? round2(raw.rounds / n) : null,
    medianRounds: n ? round2(quantile(sorted, 0.5)) : null,
    p25Rounds: n ? round2(quantile(sorted, 0.25)) : null,
    p75Rounds: n ? round2(quantile(sorted, 0.75)) : null,
    minRounds: n ? sorted[0] : null, maxRounds: n ? sorted[sorted.length - 1] : null,
    roundDistribution: dist,
    // finale / global
    finaleGames: raw.finaleEntered, finaleEntryRate: pct(raw.finaleEntered, n),
    avgFinaleRounds: raw.finaleEntered ? round2(raw.finaleDurationSum / raw.finaleEntered) : null,
    avgAliveAtFinaleEntry: raw.finaleEntered ? round2(raw.aliveAtFinaleEntrySum / raw.finaleEntered) : null,
    gamesWithGlobal: raw.globalStarted, avgAliveAtFirstGlobalRound: raw.globalStarted ? round2(raw.aliveAtFirstGlobalRoundSum / raw.globalStarted) : null,
    avgFirstGlobalRound: raw.globalStarted ? round2(raw.firstGlobalRoundSum / raw.globalStarted) : null,
    gamesWithGlobalTick: raw.globalTickGames, avgAliveAtFirstGlobalTick: raw.globalTickGames ? round2(raw.aliveAtFirstGlobalTickSum / raw.globalTickGames) : null,
    avgFirstGlobalTickRound: raw.globalTickGames ? round2(raw.firstGlobalTickRoundSum / raw.globalTickGames) : null,
    // deaths (old-proxy env definition)
    deaths: raw.deaths, deathsPerGame: n ? round2(raw.deaths / n) : null,
    playerAttackDeaths: raw.playerAttackDeaths, playerOnlyDeaths: raw.playerOnlyDeaths,
    envOnlyDeaths: raw.envOnlyDeaths, envInvolvedDeaths: raw.envInvolvedDeaths, mixedDeaths: raw.mixedDeaths,
    globalInvolvedDeaths: raw.globalInvolvedDeaths, globalOnlyDeaths: raw.globalOnlyDeaths,
    multiAttackerDeaths: raw.multiAttackerDeaths, deathsWith3Plus: raw.deathsWith3Plus, lowHpCleanupDeaths: raw.lowHpCleanupDeaths,
    playerAttackOfDeaths: deathRate(raw.playerAttackDeaths), playerOnlyOfDeaths: deathRate(raw.playerOnlyDeaths),
    envOnlyOfDeaths: deathRate(raw.envOnlyDeaths), envInvolvedOfDeaths: deathRate(raw.envInvolvedDeaths),
    globalInvolvedOfDeaths: deathRate(raw.globalInvolvedDeaths), globalOnlyOfDeaths: deathRate(raw.globalOnlyDeaths),
    // endings
    mutualEndings: raw.mutualEndings, hardDraws: raw.hardDraws, singleWinnerEndings: raw.singleWinnerEndings, otherEndings: raw.otherEndings,
    mutualRate: pct(raw.mutualEndings, n), hardDrawRate: pct(raw.hardDraws, n), finalAliveAvg: n ? round2(raw.finalAliveSum / n) : null,
    // offset (new mechanic; 0 on old engine)
    offsets: raw.offset, offsetField: raw.offsetField, offsetNews: raw.offsetNews, offsetNewsRaw: raw.offsetNewsRaw,
    offsetRounds: raw.offsetRounds, offsetGames: raw.offsetGames, offsetGamesRate: pct(raw.offsetGames, n),
    // healing
    healActions: raw.healActions, aidActions: raw.aidActions, healingActions: raw.healingActions,
    healingGames: raw.healingGames, restoreHp: round2(raw.restoreHp), effectiveHealHp: round2(raw.effectiveHealHp),
    // terrain
    bridgeDestroyed: raw.bridgeDestroyed, bridgeRepaired: raw.bridgeRepaired,
    cliffCollapsed: raw.cliffCollapsed, cliffCracked: raw.cliffCracked, ruinRepaired: raw.ruinRepaired,
    workRepair: raw.workRepair, workCrack: raw.workCrack, workActions: raw.workActions, stoneActions: raw.stoneActions,
    workActionRate: pct(raw.workActions, actionCount), cellsLost: raw.cellsLost,
    // wading
    wadeSteps: raw.wadeSteps, wadeMoves: raw.wadeMoves, wadeRounds: raw.wadeRounds, wadeGames: raw.wadeGames,
    wadeGamesRate: pct(raw.wadeGames, n), wadeMovesPerGame: n ? round2(raw.wadeMoves / n) : null,
    // prediction
    predictionAttempts: raw.predAttempts, predictionHits: raw.predHits,
    predictionHitRate: pct(raw.predHits, raw.predAttempts),
    terrainPredictionAttempts: raw.terrainPredAttempts, terrainPredictionHits: raw.terrainPredHits,
    predictionGrades: raw.predGrades,
    // health / anomalies
    stalledRounds: raw.stalledRounds, stalledGames: raw.stalledGames,
    stalledRoundRate: pct(raw.stalledRounds, raw.roundsObserved), noDamageRounds: raw.noDamageRounds,
    blockedPositionViolations: raw.blockedPositionViolations, blockedAtEnd: raw.blockedAtEnd, blockedPositionGames: raw.blockedPositionGames,
    // P0/P1 diagnostics
    riftEvents: raw.riftEvents, riftCells: raw.riftCells, riftIllegalCells: raw.riftIllegalCells,
    riftWarnedCells: raw.riftWarnedCells, riftLostCells: raw.riftLostCells,
    riftIllegalEvents: raw.riftIllegalEvents, riftGames: raw.riftGames, riftIllegalGames: raw.riftIllegalGames,
    riftIllegalCellRate: pct(raw.riftIllegalCells, raw.riftCells),
    finaleRoundsObserved: raw.finaleRoundsObserved, finaleMinPassable: raw.finalePassableMin,
    finalePassableMismatchRounds: raw.finalePassableMismatchRounds,
    finaleBelow14Rounds: raw.finaleBelow14Rounds, finaleBelow14Games: raw.finaleBelow14Games,
    finaleDisconnectedRounds: raw.finaleDisconnectedRounds, finaleDisconnectedGames: raw.finaleDisconnectedGames,
    // damage accounting
    totalDamage: round2(raw.totalDamage), playerDamage: round2(raw.playerDamage), envDamage: round2(raw.envDamage),
    envShareOfDamage: pct(raw.envDamage, raw.totalDamage),
    envBreakdown: raw.envBreakdown,
    unexplainedEnvDamage: round2(raw.unexplainedEnvDamage), overcountedEnvDamage: round2(raw.overcountedEnvDamage),
    // actions
    actions: raw.actions, actionCount,
    newFields: raw.newFields,
    roundsObserved: raw.roundsObserved,
  };
}

// ---------------------------------------------------------------------------
// Markdown summary
// ---------------------------------------------------------------------------

function fmt(x, d = 1) {
  if (x === null || x === undefined) return '–';
  if (typeof x === 'number') return Number.isInteger(x) ? String(x) : x.toFixed(d);
  return String(x);
}
function pctStr(x) { return x === null || x === undefined ? '–' : `${fmt(x, 1)}%`; }

function renderMarkdown(report) {
  const o = report.overall.summary;
  const gs = report.groups;
  const md = [];
  const label = report.meta.label ? ` — ${report.meta.label}` : '';
  md.push(`# Pulse Strike V8.1 AI 模拟${label}`, '');
  md.push(`- 引擎：\`${report.meta.engine.resolvedPath}\` (${report.meta.engine.bytes} bytes, sha256 \`${report.meta.engine.sha256}\`)`);
  md.push(`- 生成时间：${report.meta.generatedAt}`);
  md.push(`- 配置：runs=${report.config.runs}/主格，extra=${report.config.extra}/3 人加测，bless=${report.config.bless ? 'on' : 'off'}，共 ${o.attemptedGames} 局`);
  md.push(`- 完成状态：**${o.games}/${o.attemptedGames} 局 \`state='end'\`**（${pctStr(o.stateEndRate)}）；AI 异常 ${o.aiExceptions}，setup 异常 ${o.setupErrors}，无进展 ${o.noAdvanceErrors}，超时 ${o.loopTimeouts}，其他未完成 ${o.unfinishedGames}，harness 异常 ${o.harnessErrors}`);
  md.push(`- 固定种子：seed = (cellSeedBase + gameIndex × 0x9E3779B1) mod 2^32，每局在 \`F.create/start\` 前把 \`Math.random\` 重置为数值配方 LCG；旧/新引擎同参数即同种子。`);
  md.push(`- 运行耗时：${(report.meta.runtimeMs / 1000).toFixed(1)} s（Node ${report.meta.node}，${report.meta.platform}）`, '');

  md.push('## 分组结果：回合与终局', '');
  md.push('| 分组 | 局数 | 平均 | 中位 | P25 | P75 | 最短 | 最长 | 终局率 | 进入终局 | 终局入场均存活 | 平均终局轮数 |');
  md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const g of gs) {
    const s = g.summary;
    md.push(`| ${g.id} | ${s.games} | ${fmt(s.avgRounds)} | ${fmt(s.medianRounds)} | ${fmt(s.p25Rounds)} | ${fmt(s.p75Rounds)} | ${fmt(s.minRounds)} | ${fmt(s.maxRounds)} | ${pctStr(s.finaleEntryRate)} | ${s.finaleGames} | ${fmt(s.avgAliveAtFinaleEntry)} | ${fmt(s.avgFinaleRounds)} |`);
  }
  md.push('');

  md.push('## 分组结果：阵亡口径', '');
  md.push('| 分组 | 阵亡 | 玩家攻击致死(含混合) | 仅玩家攻击 | 环境单独 | 环境参与 | 混合 | 全局参与 | 全局单独 | 同归于尽 | 平局(硬超时) | 抵消 |');
  md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const g of gs) {
    const s = g.summary;
    md.push(`| ${g.id} | ${s.deaths} | ${s.playerAttackDeaths} | ${s.playerOnlyDeaths} | ${s.envOnlyDeaths} | ${s.envInvolvedDeaths} | ${s.mixedDeaths} | ${s.globalInvolvedDeaths} | ${s.globalOnlyDeaths} | ${s.mutualEndings} | ${s.hardDraws} | ${s.offsets} |`);
  }
  md.push('');

  md.push('## 分组结果：机制与异常', '');
  md.push('| 分组 | 木桥毁 | 裂崖塌 | 抢修 | 震裂 | 涉水步 | 涉水局 | 预判尝试 | 预判命中 | 命中率 | 治疗动作 | 停滞轮 | 阻塞位置 | 非法裂隙格 | 终局最少可通行 |');
  md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const g of gs) {
    const s = g.summary;
    md.push(`| ${g.id} | ${s.bridgeDestroyed} | ${s.cliffCollapsed} | ${s.workRepair} | ${s.workCrack} | ${s.wadeSteps} | ${s.wadeGames} | ${s.predictionAttempts} | ${s.predictionHits} | ${pctStr(s.predictionHitRate)} | ${s.healingActions} | ${s.stalledRounds} | ${s.blockedPositionViolations} | ${s.riftIllegalCells} | ${fmt(s.finaleMinPassable, 0)} |`);
  }
  md.push('');

  if (report.focus3p && report.focus3p.length) {
    md.push('## 三人重点（主格 25 + extra 50 = 75 局 / 节奏）', '');
    md.push('| 节奏 | 局数 | 平均 | 中位 | P25 | P75 | 终局率 | 阵亡 | 玩家攻击致死 | 环境单独 | 环境参与 | 全局参与 | 全局单独 | 同归于尽 | 平局 | 抵消 |');
    md.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
    for (const g of report.focus3p) {
      const s = g.summary;
      md.push(`| 3人-${g.pace} | ${s.games} | ${fmt(s.avgRounds)} | ${fmt(s.medianRounds)} | ${fmt(s.p25Rounds)} | ${fmt(s.p75Rounds)} | ${pctStr(s.finaleEntryRate)} | ${s.deaths} | ${s.playerAttackDeaths} | ${s.envOnlyDeaths} | ${s.envInvolvedDeaths} | ${s.globalInvolvedDeaths} | ${s.globalOnlyDeaths} | ${s.mutualEndings} | ${s.hardDraws} | ${s.offsets} |`);
    }
    md.push('');
  }

  md.push('## 总体关键指标', '');
  md.push('| 指标 | 数值 |', '|---|---:|');
  const kv = [
    ['对局（state=end）', `${o.games} / ${o.attemptedGames}（${pctStr(o.stateEndRate)}）`],
    ['回合：平均 / 中位 / P25 / P75 / 最短 / 最长', `${fmt(o.avgRounds, 2)} / ${fmt(o.medianRounds, 2)} / ${fmt(o.p25Rounds, 2)} / ${fmt(o.p75Rounds, 2)} / ${fmt(o.minRounds)} / ${fmt(o.maxRounds)}`],
    ['进入终局', `${o.finaleGames} 局（${pctStr(o.finaleEntryRate)}）；终局入场均存活 ${fmt(o.avgAliveAtFinaleEntry, 2)}；终局平均 ${fmt(o.avgFinaleRounds, 2)} 轮`],
    ['进入全域衰竭阶段', `${o.gamesWithGlobal} 局；首轮平均存活 ${fmt(o.avgAliveAtFirstGlobalRound, 2)}；平均首轮 R${fmt(o.avgFirstGlobalRound, 1)}`],
    ['发生首次全域衰竭扣血', `${o.gamesWithGlobalTick} 局；平均首轮 R${fmt(o.avgFirstGlobalTickRound, 1)}；首轮平均存活 ${fmt(o.avgAliveAtFirstGlobalTick, 2)}`],
    ['阵亡总数（每局均值）', `${o.deaths}（${fmt(o.deathsPerGame, 2)}/局）`],
    ['玩家来源伤害 >0 的阵亡（含混合）', `${o.playerAttackDeaths}（${pctStr(o.playerAttackOfDeaths)}）；仅玩家来源 ${o.playerOnlyDeaths}（${pctStr(o.playerOnlyOfDeaths)}）`],
    ['环境伤害单独导致（旧口径）', `${o.envOnlyDeaths}（${pctStr(o.envOnlyOfDeaths)}）`],
    ['环境伤害参与（旧口径）', `${o.envInvolvedDeaths}（${pctStr(o.envInvolvedOfDeaths)}）；混合 ${o.mixedDeaths}`],
    ['全域衰竭参与 / 单独导致', `${o.globalInvolvedDeaths}（${pctStr(o.globalInvolvedOfDeaths)}） / ${o.globalOnlyDeaths}（${pctStr(o.globalOnlyOfDeaths)}）`],
    ['同归于尽 / 硬性平局（平局）', `${o.mutualEndings}（${pctStr(o.mutualRate)}） / ${o.hardDraws}（${pctStr(o.hardDrawRate)}）；单胜 ${o.singleWinnerEndings}，其他 ${o.otherEndings}`],
    ['进攻抵消衰竭（offset）', `${o.offsets} 次（field ${o.offsetField} / news ${o.offsetNews}，raw news ${o.offsetNewsRaw}）；涉及 ${o.offsetGames} 局 / ${o.offsetRounds} 轮`],
    ['治疗：heal / aid / 总动作；restore 总量 / 未溢出回复', `${o.healActions} / ${o.aidActions} / ${o.healingActions}；${fmt(o.restoreHp, 1)} / ${fmt(o.effectiveHealHp, 1)}`],
    ['木桥被毁 / 修复；裂崖坍塌 / 主动震裂', `${o.bridgeDestroyed} / ${o.bridgeRepaired}；${o.cliffCollapsed} / ${o.cliffCracked}`],
    ['石工：抢修 / 震裂 / 总动作（占行动）', `${o.workRepair} / ${o.workCrack} / ${o.workActions}（${pctStr(o.workActionRate)}）；石工指令含筑垒共 ${o.stoneActions}`],
    ['涉水：步数 / 移动次数 / 轮 / 局', `${o.wadeSteps} / ${o.wadeMoves} / ${o.wadeRounds} / ${o.wadeGames}（${pctStr(o.wadeGamesRate)}）`],
    ['预判：玩家预判尝试 / 命中 / 命中率；地形预判尝试', `${o.predictionAttempts} / ${o.predictionHits} / ${pctStr(o.predictionHitRate)}；${o.terrainPredictionAttempts}`],
    ['总伤害 / 玩家来源 / 环境（旧口径）/ 环境占比', `${fmt(o.totalDamage, 1)} / ${fmt(o.playerDamage, 1)} / ${fmt(o.envDamage, 1)} / ${pctStr(o.envShareOfDamage)}`],
    ['环境来源细分（news 解析；global 为 offset 后净值）', `global ${fmt(o.envBreakdown.global, 1)} / zone ${fmt(o.envBreakdown.zone, 1)} / rift ${fmt(o.envBreakdown.rift, 1)} / heat ${fmt(o.envBreakdown.heat, 1)} / fall ${fmt(o.envBreakdown.fall, 1)} / other ${fmt(o.envBreakdown.other, 1)}`],
    ['环境账目未解释 / 反向多计', `${fmt(o.unexplainedEnvDamage, 2)} / ${fmt(o.overcountedEnvDamage, 2)}`],
    ['总行动次数；停滞轮 / 无伤害轮', `${o.actionCount}；${o.stalledRounds} / ${o.noDamageRounds}`],
    ['阻塞位置违规（轮初+终局）/ 终局时仍在阻塞格', `${o.blockedPositionViolations} / ${o.blockedAtEnd}`],
    ['非法裂隙：格 / 事件 / 涉及局；裂隙总事件/格', `${o.riftIllegalCells} / ${o.riftIllegalEvents} / ${o.riftIllegalGames}；${o.riftEvents} / ${o.riftCells}`],
    ['裂隙重叠塌陷预告格', `${o.riftWarnedCells}`],
    ['终局可通行数：最少 / 低于14的轮 / 低于14的局 / 断连轮 / 断连局 / 与 g.passable 不一致轮', `${fmt(o.finaleMinPassable, 0)} / ${o.finaleBelow14Rounds} / ${o.finaleBelow14Games} / ${o.finaleDisconnectedRounds} / ${o.finaleDisconnectedGames} / ${o.finalePassableMismatchRounds}`],
    ['AI 异常 / 无进展 / 超时 / 其他未完成', `${o.aiExceptions} / ${o.noAdvanceErrors} / ${o.loopTimeouts} / ${o.unfinishedGames}`],
  ];
  for (const [k, v] of kv) md.push(`| ${k} | ${v} |`);
  md.push('');

  md.push('### 行动分布（全部已完成对局）', '');
  md.push('| 行动 | 次数 |', '|---|---:|');
  for (const [k, v] of Object.entries(o.actions).sort((a, b) => b[1] - a[1])) md.push(`| ${k} | ${v} |`);
  md.push('');

  md.push('## 口径与限制', '');
  md.push('- **对局模型**：`F.create(\'free\', \'模拟\', \'a\')` → 添加 AI 至目标人数 → `watchBots=true` → `F.apply(start)` → 主机席位 `ai=true` → 逐轮 `F.resolve(g)`，直到 `state=\'end\'` 或安全上限 `round>71`。使用真实引擎 AI、视野与指令校验；不向 AI 注入隐藏信息。默认关闭机缘（`bless=false`，与 `tests/sim8.cjs` 基线一致）；可用 `--bless=1` 重跑。');
  md.push('- **阵亡**：轮初 `hp>0` 且结算后 `hp<=0`；`hp` 先归零后再复活的单位不计阵亡。`damage` 取结算后的 `p.damage`；`playerDmg = sum(p.sources)`（旧 `sources` 含地刺/反弹等玩家来源）；`envDmg = max(0, damage − playerDmg)`，这是与旧版对比用的旧口径代理，不是严格因果归因。');
  md.push('- **仅环境阵亡**：`playerDmg<=0 且 envDmg>0`；**环境参与**：`envDmg>0`；**玩家攻击致死**：`playerDmg>0`（可能同时有环境伤害，`mixedDeaths` 为两者皆有）。');
  md.push('- **全域衰竭**：阶段 = `F.storm(g,r).global` 为真；若 `global` 为 0/缺失，仅当 `phase`/`stage` 明确含 exhaust/global/衰竭 才算（`finale/终局塌陷/战场失稳` 不算）。`firstGlobalRound` 取首次满足该判定的轮；旧引擎为 quick R27 / hunt R60 起，V8.1 为 quick R30 / hunt R60 的首个扣血轮（其后间隙轮仍属阶段）。`aliveAtFirstGlobalRound` 取该轮开始前存活人数。`global-involved` 还要求 envDmg>0 **且该单位本轮确有全域衰竭扣血/抵消证据**（`全域衰竭/抵消` 战报或 `damageParts` 的 exhaust tick）；仅处于阶段但非扣血轮不算。`global-only` 还需无玩家来源、无其它环境战报/分量且未抵消。旧引擎每轮固定 global −1，阶段即扣血轮；新引擎（V8.1）在 30/32/34/35+ 或 60/62/64/65+ 的扣血轮判定。');
  md.push('- **抵消**：优先 `record.units[].offset`（V8.1 为布尔；或结算后 `p.offset`），否则回退到战报中含“抵消 + 衰竭”的实际结果行（过滤“可抵消”等提示和重复汇总的 `受伤明细` 行）；同时输出 `offsetField/offsetNews/offsetNewsRaw`。旧引擎三者均为 0。');
  md.push('- **终局**：`g.finaleTurn` 首次出现的轮；终局入场存活 = 该轮开始前存活数；终局轮数 = 结束轮 − finaleTurn + 1。**终局可通行** = `g.finaleCells` 内非 blocked 的格子（若 `g.passable` 是集合则优先用；V8.1 的 `g.passable` 是数值格数，仅用于与派生值交叉核对）；**断连** = 这些可通行格不连通；旧引擎没有 `g.passable`。');
  md.push('- **裂隙合法性**：每个新裂隙在生成后的轮初检查：格必须存在、不是 blocked（chasm/peak/cliff/broken 等）、不在 `g.lost`；若 `g.passable` 是集合则还必须在集合内（V8.1 数值型 `g.passable` 不参与此判定）；与 `g.fall.cells` 重叠单列为 `riftWarnedCells`。旧引擎 `makeRift` 未排除 cliff/broken，基线会体现既有问题。');
  md.push('- **涉水**：结算后 `p.trace` 中除去起点后的实际移动路径格子，在轮初地图 `mapBefore` 上为 river/swell 即计一步。不把被塌陷转移/复活换位算作涉水；旧引擎无涉水标记字段。');
  md.push('- **预判**：`row.a===\'shoot\' && row.aim && !sentry && !volley` 且目标格在轮初地图上不是 bridge/cliff/rock/fort（沿用 sim8 的地形预判分离口径）；命中 = `row.grade` 非空（或 `row.predictionHit/predHit`）。命中率分母不含地形预判与警戒射击。新引擎若改了字段需核对。');
  md.push('- **木桥/裂崖/抢修/震裂**：`bridgeDestroyed`/`cliffCollapsed` 统计 `mapBefore → post-prepare` 的实际 `bridge→broken` / `cliff→ruins` 转变；若对局恰在本轮结束来不及 prepare，则从 `g.works` 补记未落地的 pending 状态（避免漏记末轮）。`workRepair/workCrack` 来自历史 `row.work`；`cliffCracked` 为对 cliff 的 crack。');
  md.push('- **停滞轮**：成功结算的一轮内，无任何存活者 hp 变化、位置变化、AP/护盾/弹药变化，且 `g.map` 无变化、`g.lost` 无新增。它用于提示 AI 完全空转；正常等待/防御且资源有变化时不算。**阻塞位置违规**：存活者站在 blocked 地图格（轮初与终局各查一次）；旧版基线用于确认是否为 0。');
  md.push('- **回合分位**：P25/P50/P75 用线性插值（Excel PERCENTILE.INC 口径）；分桶边界见 JSON 的 `roundDistribution`。');
  md.push('- **新字段探测**：旧引擎没有 `record.units[].offset`、`p.damageParts`、`F.storm().phase`、`g.passable`；`newFields` 计数为 0。V8.1 新引擎里：`row.offset` 为布尔；`damageParts` 为 `{kind,n,by?,offset?}` 数组；`storm.phase` 为中文阶段名、`global` 只在扣血轮为 1；`g.passable` 是数值（实际可通行格数）而非集合——这些均在 `raw.newFields` 留有计数，`g.passable` 另与派生可通行数交叉核对。');
  md.push('- **范围**：仅本地固定种子 AI 模拟；不代表真人胜率/体验，也未覆盖浏览器、联机、手机实机。');
  if (report.issues.length) {
    md.push('', `## 异常样例（共 ${report.issues.length} 条${report.meta.issuesOmitted ? `，另有 ${report.meta.issuesOmitted} 条省略` : ''}）`, '');
    const seenKinds = new Map();
    for (const it of report.issues) {
      const key = it.kind + (it.group ? `@${it.group}` : '');
      seenKinds.set(key, (seenKinds.get(key) || 0) + 1);
    }
    for (const [k, v] of seenKinds) md.push(`- ${k}: ${v}`);
  }
  md.push('');
  return md.join('\n');
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); }
  catch (e) { console.error(`[sim81] ${e.message}\n${usage()}`); process.exitCode = 1; return; }
  if (args.help) { console.log(usage()); return; }

  const startedAt = Date.now();
  let engineResolved;
  try { engineResolved = resolveEnginePath(args.engine); }
  catch (e) { console.error(`[sim81] ${e.message}`); process.exitCode = 1; return; }

  let mod;
  try { mod = require(engineResolved); }
  catch (e) { console.error(`[sim81] failed to require engine: ${errMsg(e)}\n${String(e && e.stack || '').split('\n').slice(0, 5).join('\n')}`); process.exitCode = 1; return; }
  F = mod && mod.default && typeof mod.default.create === 'function' && !mod.create ? mod.default : mod;
  if (!F || typeof F.create !== 'function' || typeof F.apply !== 'function' || typeof F.resolve !== 'function') {
    console.error('[sim81] engine must export Frontier with create/apply/resolve'); process.exitCode = 1; return;
  }
  ORIGINAL_RANDOM = Math.random;

  const tasks = [];
  for (const def of CELL_DEFS) {
    const count = def.kind === 'main' ? args.runs : args.extra;
    if (!count) continue;
    for (let i = 0; i < count; i++) tasks.push({ def, index: i, seed: gameSeed(def.seedBase, i) });
  }

  console.log(`[sim81] engine=${engineResolved}`);
  console.log(`[sim81] ${tasks.length} games (runs=${args.runs}/main cell, extra=${args.extra}/3p cell, bless=${args.bless ? 'on' : 'off'})`);
  const items = [];
  let lastReport = Date.now();
  for (let ti = 0; ti < tasks.length; ti++) {
    const t = tasks[ti];
    items.push(runGame(t.def, t.index, t.seed, args));
    if (!args.quiet && (ti + 1) % 50 === 0) {
      const now = Date.now();
      console.log(`[sim81] ${ti + 1}/${tasks.length} games (${((now - lastReport) / 1000).toFixed(1)}s)`);
      lastReport = now;
    }
  }
  Math.random = ORIGINAL_RANDOM;

  const build = (list) => {
    const a = buildAggregate(list);
    return { attemptedGames: a.attemptedGames, endedGames: a.endedGames, rounds: a.rounds, summary: a.summary, raw: a.raw };
  };

  const groups = [];
  for (const def of CELL_DEFS) {
    const list = items.filter((it) => it.record.group === def.id);
    if (!list.length) continue;
    const agg = build(list);
    groups.push({ id: def.id, pace: def.pace, players: def.players, kind: def.kind, seedBase: def.seedBase, ...agg });
  }
  const overallAgg = build(items);
  const overall = { ...overallAgg, summary: overallAgg.summary };
  const focus3p = [];
  for (const pace of ['quick', 'hunt']) {
    const list = items.filter((it) => it.record.players === 3 && it.record.pace === pace);
    if (!list.length) continue;
    focus3p.push({ pace, players: 3, ...build(list) });
  }
  const engineStat = fs.statSync(engineResolved);
  const engineSha = crypto.createHash('sha256').update(fs.readFileSync(engineResolved)).digest('hex');
  const runtimeMs = Date.now() - startedAt;
  const ended = overall.endedGames;
  const attempted = overall.attemptedGames;
  const report = {
    schema: SCHEMA,
    ok: attempted > 0 && ended === attempted,
    meta: {
      generatedAt: new Date().toISOString(),
      runtimeMs,
      label: args.label || '',
      engine: { path: args.engine, resolvedPath: engineResolved, bytes: engineStat.size, sha256: engineSha },
      node: process.version,
      platform: process.platform,
      cwd: process.cwd(),
      argv: process.argv.slice(2),
      issuesOmitted: ISSUES_OMITTED,
      stormError: LAST_STORM_ERROR || null,
    },
    config: {
      runs: args.runs, extra: args.extra, bless: !!args.bless, maxRound: MAX_ROUND,
      seedFormula: 'seed = (cellSeedBase + gameIndex * 0x9E3779B1) >>> 0; Math.random reset to Numerical Recipes LCG (imul 1664525 + 1013904223) before F.create/start for every game',
      cellSeedBases: Object.fromEntries(CELL_DEFS.map((d) => [d.id, `0x${d.seedBase.toString(16)}`])),
      mainCellCount: 8, extraCellCount: 2,
    },
    definitions: {
      death: 'unit hp>0 at round start and hp<=0 after resolve; revived units are not deaths',
      playerAttackDeaths: 'deaths with player-sourced damage (sum of p.sources by player units) > 0; may also have env damage',
      playerOnlyDeaths: 'player-sourced damage > 0 and envDamage == 0',
      envInvolvedDeaths: 'envDamage = max(0, p.damage - player-sourced damage) > 0 (old-proxy definition)',
      envOnlyDeaths: 'player-sourced damage <= 0 and envDamage > 0 (old-proxy definition)',
      envBreakdown: 'news-parsed env amounts for diagnostics; V8.1 aggregated "受伤明细" summary lines are ignored (individual env lines remain); global is net of successful offset (global - offset); old engine offset=0 so unchanged',
      damageParts: 'optional V8.1 array [{kind,n,by?,offset?}] on record row / post unit; used as tick evidence and diagnostics (player/env/offset sums), not as the primary env proxy',
      globalInvolvedDeaths: 'envDamage > 0, an actual global-exhaustion tick for this unit this round (global/offset news or damageParts exhaust tick), and the unit did not fully offset the tick',
      globalOnlyDeaths: 'envOnly death with global involvement, no other env news/damage parts and no offset',
      offset: 'record.units[].offset (or post p.offset) preferred; fallback actual-result news lines containing offset+exhaustion; old engine = 0',
      healing: 'healActions/aidActions from history row.a; restoreHp = sum of post-resolve p.restore (includes stations/passive); effectiveHealHp = restore capped by missing hp before damage',
      finale: 'first round where g.finaleTurn/finaleCenter is present at loop top; aliveAtFinaleEntry = living at start of that round',
      finalePassable: 'actual passable cells inside g.finaleCells (or g.passable intersection when exposed as a collection); below14 and disconnected are per finale round; V8.1 numeric g.passable count is cross-checked (finalePassableMismatchRounds)',
      firstGlobalRound: 'first round where F.storm(g,r).global is truthy; if global is false/missing only an explicitly exhaustion-named phase counts (not generic finale/unstable); fallback to first global tick/news round',
      wading: 'post-resolve p.trace cells after the start cell whose round-start map tile is river/swell (water set)',
      prediction: 'aimed shoot (row.aim, excluding sentry/volley) at non-structure tile; hit when row.grade truthy; structure aims counted separately',
      stalledRound: 'resolved round with no HP/position/AP/shield/ammo change, no map change and no new lost cell',
      blockedPositionViolation: 'living unit on blocked/lost/missing map tile at loop top or at end',
      riftIllegal: 'rift cell on blocked/lost/missing tile, in fall warning, or outside g.passable when present',
      roundPercentiles: 'linear interpolation (PERCENTILE.INC); round buckets documented in roundDistribution',
      runtimeNote: 'local fixed-seed AI simulation only; not human win rate / UX validation',
    },
    overall,
    focus3p,
    groups,
    games: items.map((it) => it.record),
    issues: ISSUES,
  };

  const outPath = path.resolve(process.cwd(), args.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n');
  if (args.summary) {
    const sumPath = path.resolve(process.cwd(), args.summary);
    fs.mkdirSync(path.dirname(sumPath), { recursive: true });
    fs.writeFileSync(sumPath, renderMarkdown(report));
    console.log(`[sim81] summary -> ${sumPath}`);
  }

  const o = overall.summary;
  console.log(`[sim81] ${report.ok ? 'OK' : 'WARN'} ${o.games}/${o.attemptedGames} games state=end in ${(runtimeMs / 1000).toFixed(1)}s`);
  console.log(`[sim81] avgRounds=${fmt(o.avgRounds, 2)} median=${fmt(o.medianRounds, 2)} deaths=${o.deaths} envOnly=${o.envOnlyDeaths} envInvolved=${o.envInvolvedDeaths} globalInvolved=${o.globalInvolvedDeaths} globalOnly=${o.globalOnlyDeaths} offsets=${o.offsets}`);
  if (!args.quiet) {
    for (const g of groups) {
      const s = g.summary;
      console.log(`[sim81] ${g.id.padEnd(15)} n=${String(s.games).padStart(3)} avg=${fmt(s.avgRounds, 2).padStart(6)} med=${fmt(s.medianRounds, 2).padStart(6)} envOnly=${String(s.envOnlyDeaths).padStart(3)} globalOnly=${String(s.globalOnlyDeaths).padStart(3)} off=${String(s.offsets).padStart(2)}`);
    }
  }
  if (LAST_STORM_ERROR) console.warn(`[sim81] F.storm() error (first): ${LAST_STORM_ERROR}`);
  if (!report.ok) {
    const failed = items.filter((it) => !it.record.ended);
    console.warn(`[sim81] not all games ended: ${failed.length} incomplete; see report.games and report.issues`);
    for (const f of failed.slice(0, 8)) console.warn(`  - ${f.record.group}#${f.record.index} state=${f.record.state} failure=${f.record.failure} round=${f.record.rounds} ${f.record.error || ''}`);
  }
  if (ISSUES.length) console.log(`[sim81] issues logged: ${ISSUES.length}${ISSUES_OMITTED ? ` (+${ISSUES_OMITTED} omitted)` : ''}`);
  console.log(`[sim81] json -> ${outPath}`);
  process.exitCode = report.ok ? 0 : 1;
}

if (require.main === module) {
  try { main(); }
  catch (e) {
    console.error(`[sim81] fatal: ${errMsg(e)}\n${String(e && e.stack || '').split('\n').slice(0, 8).join('\n')}`);
    process.exitCode = 2;
  }
}

module.exports = { runGame, buildAggregate, CELL_DEFS, gameSeed };
