/*!
 * Pulse Strike V8.2.0「山河为界」· 内容模块 content-v82.js
 * 独立 UMD：Node `require('./content-v82.js')` → module.exports；浏览器 → globalThis.PSContentV82。
 * 本文件不读写游戏状态、不依赖 DOM。**浏览器须排在 script.js 之前**（script.js 初始化时读取 globalThis.PSContentV82
 * 做图鉴/题/教程合并与第 13 章注册）；Node 端 script.js 会自行 require 本模块。
 *
 * 导出：
 *   archive           新增/替换的图鉴条目。与 script.js 的 archive 同形：
 *                     [id, name, tag, rule, example, tip, links, group, '', more?]
 *                     前 8 项全部非空；links 为空格分隔的图鉴 id。
 *   checks            [question, options[], answerIndex, why, archiveId]
 *   chapter13         第 13 章「河桥七练」自包含数据（7 节、固定演武河段、固定教官订单、断言）。
 *   manualAdditions   文字教程新增 2 节：47 规则总览、48 实操 13。追加到 manual 末尾（编号 47、48）。
 *   manualFixes       旧文字教程 24/43 两节的替换稿（保留编号，不新增节；建议在 V82 块里原地替换）。
 *   referenceNotesFixes 旧 referenceNotes 的 riverLayout 补充文案（改掉「四种河川布局」旧描述）。
 *   tips              局内提示 / 战报文案 / UI 短标签：{labels, hints, log}。
 *   maps              5 个地理模板的玩家向说明：plain / split / triple / citadel / marsh。
 *   overrideIds       必须原地替换（不能直接追加）的旧图鉴 id。
 *   mergeArchive(oldArchive) 纯函数：原地替换 + 追加新条目，保留旧顺序；对已合并的数组幂等。
 *
 * 建议合并顺序（script.js 内，archive 构建完、checks 现有内容 push 之后、manual 旧章节之后）：
 *   const V82 = globalThis.PSContentV82;
 *   if (V82) {
 *     archive.splice(0, archive.length, ...V82.mergeArchive(archive));
 *     checks.push(...V82.checks);
 *     manual.push(...V82.manualAdditions);           // 必须最后追加，保持 47/48 编号
 *     for(const f of V82.manualFixes||[]){const i=manual.findIndex(m=>m[0].startsWith(f.prefix));if(i>=0)manual[i]=f.section}
 *     tips = Object.assign(tips || {}, V82.tips);     // 视现有命名接入
 *     workshops.river = {number: 13, title: V82.chapter13.title,
 *       steps: V82.chapter13.stages.flatMap(st => st.steps)};
 *   }
 *   Object.assign(referenceNotes, (V82&&V82.referenceNotesFixes)||{});  // 在 referenceNotes 声明之后
 * 注意：`archive` 若为 const，可用 splice 原地替换；`overrideIds` 里的旧 ID 不能被追加成重复条目。
 *
 * ── chapter13 数据形状（供 riverStage / riverTurn 适配器）─────────────────────
 * chapter13 = {id, number:13, title, summary, intro, fixed, rules, reset, unitDefaults, stages:[7]}
 * stage = {
 *   id, section, title, goal, round,
 *   setup: { map, edges, bridgeHp, units:{player,coach}, revealAll, weather, seasons, water },
 *   steps:  [ [a, to, title, tip, why, limit] ],   // 一轮一步、正好 7 条；可直接拼成 workshops.river.steps
 *   orders: [ order ],                              // 学员本轮唯一合法订单（引擎字段：a/to/n/aim/work/edge）
 *   coach:  [ {a, to} ],                            // 同轮教官固定订单（按顺序交给 F.apply(g,'coach',...)）
 *   expectBefore: [assertion],                      // F.prepare 之后、下订单之前
 *   expect:       [assertion]                       // F.apply 结算完（进入下一轮 prepare）之后
 * }
 * 适配器把 `setup` 全部铺好后：F.prepare(g) → 校验 expectBefore → F.check → 先交 coach 订单、再交学员订单
 * → 校验 expect → 再装载下一节。`expect` 必须在调用 riverStage(next) 之前校验（第 6 节结算后水位为 high）。
 *
 * assertion.type：
 *   unit   {unit:'player'|'coach', field, eq}     field=pos/ap/ammo/hp/shield/predictAt/crossedShoal
 *   edge   {id, field, eq}                         field=kind/hp/maxHp/passable/broken/damaged/cost/reason/flood
 *   bridgeHp {id, eq}                              （按 edgeInfo.hp / g.bridgeHp）
 *   entry  {from, to, eq}                          F.entry(g, 学员, from, to)
 *   melee  {a, b, eq}                              F.meleeConnected(g, a, b)
 *   water  {field:'level'|'next'|'weather'|'nextWeather', eq}
 *   round  {eq}
 *   crossed {unit, id, kind}                       p.crossedEdges 含该条
 *   routeCost {path:[...], eq}                     F.entry 沿 path 求和
 *   repairCost {id, eq}                            F.edgeRepairCost(g, id)
 *   history {field, id?, unit?, eq}                g.history.at(-1)：edgeHp[id] / unit 的 edge、edgeHit
 * `chapter13.evaluateExpect(g, F, list)`（同时导出为顶层 `evaluateExpect`）会返回失败列表（空数组为通过）。
 * 注意：阻断边界的 `entry` / `edge.cost` 断言在数据里写作字符串 'Infinity'（JSON 可无损保存）；
 * 求值器会把它（以及 Infinity / null）按 Infinity 处理。建议直接读模块对象，或统一走 evaluateExpect。
 * 单位位置：学员 = token 'student'（P1），教官 = token 'coach'（P2）。
 * 所有数字都按 V82_CONTRACT.md 与 2026-12-19 确认口径：浅滩/主河均不可地刺；桥/普通边界可。
 */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PSContentV82 = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = '8.2.0';
  const RIVER_GROUP = '河流与桥梁';
  const GEO_GROUP = '山河地图';

  // ───────────────────────────── 图鉴 ─────────────────────────────
  // 每条：[id, name, tag, rule, example, tip, links, group, '', more?]
  // 前 8 项必填；第 9 项沿用旧数据的空字符串，第 10 项可放 [[标题, 说明], ...]（本版暂无人格化升级）。
  const archive = [
    [
      'river', '河流', '沿六边形边界流动 · 不占整格 · 过河才另收费',
      '河流是相邻两块地之间的一条边界，不占整格：格子仍可以是草甸、松林或废墟，只是跨过这条边要另算费用。河流分主河道（不能直接过）、浅滩（可以涉水，多付 AP）和桥梁（不另收费，但可能被打断）；普通边界没有附加费。沿河岸在同一侧走动不算过河，不收费；要过河，就找桥、浅滩，或绕到河道尽头。',
      '你和教官都站在草甸，中间隔一条主河道。步数上只差 1 格，却不能直接走过去；沿河岸从 0,0 走到 0,1 仍然只花 1 AP。若绕到浅滩过河，就要在目标格地形费外再付涉水费。',
      '六边形相邻不等于能走过去，也不等于能地刺。普通射击、预判、投石和侦察不受河流阻挡；地刺只能打同格，或隔普通边界、完好的木桥/石桥。滑铲不能过浅滩、主河和断桥。',
      'main-river shoal swell bridge stone-bridge broken cross-river-attack bank-sneak riverLayout', RIVER_GROUP, ''
    ],
    [
      'main-river', '主河道', '不可通行 · 不挡视线与普通射击',
      '主河道是河流边界里不能直接穿越的一种。想从它两侧往来，只能改走桥梁、浅滩，或沿河岸绕到河道尽头。主河道没有「过河费」可付，因为它根本过不去；但它不挡视线，也不挡普通射击、预判、投石和侦察。',
      'P1 在 0,0，P2 在 1,0，中间是主河道。P1 仍看得见 2 格内的 P2，可以用 1 发普通射击打他；却不能走到 1,0，也不能隔河用地刺扎他。',
      '隔河相邻也不能近身：地刺要同格，或隔普通边界、完好木桥/石桥。疾行和滑铲都跳不过主河。跨河射击照常看射程、视野、雾和掩体，河流本身不加减伤。',
      'river shoal bridge stone-bridge cross-river-attack bank-sneak', RIVER_GROUP, ''
    ],
    [
      'shoal', '浅滩', '可涉水 · 正常 +2 AP · 暴雨 +3 / 风暴 +4',
      '浅滩是河流边界中可以涉水通过的一种。费用加在目标格地形费上：正常水位 +2 AP，暴雨 +3 AP，灵能风暴 +4 AP。例如从草甸经浅滩走进草甸要 3 AP（1+2），走进松林要 4 AP（2+2）。浅滩不挡视线和普通射击，但不能隔浅滩地刺。',
      '你有 5 AP，站在草甸 0,0。沿 0,0→1,0→2,0 走两格：过浅滩进草甸花 3 AP，再走一格草甸花 1 AP，合计 4 AP，结算后剩 2 AP。若不上浅滩，沿北岸绕到 2,0 要 6 AP。',
      '标着「涨水关闭」的浅滩在暴雨或灵能风暴时暂不可通行，其余浅滩涨水时仍可过但更贵，天气结束自动恢复。滑铲不能过浅滩，潜行可以过但会留下水声。所有带河的地图都保留常开浅滩：全部桥断、涨水浅滩关闭时仍能全图连通。',
      'river swell bridge cross-river-attack bank-sneak slide', RIVER_GROUP, ''
    ],
    [
      'swell', '涨水', '暴雨 / 灵能风暴 · 会涨水关闭的浅滩暂停 · 桥费不变',
      '暴雨或灵能风暴来临时，水位进入「涨水」：标着「涨水关闭」的浅滩暂时不能走，其余浅滩的附加费涨到 3 AP（暴雨）或 4 AP（灵能风暴）。木桥和石桥不受水位影响，照常通行；雨停或风暴结束，浅滩自动恢复原价和通行。每轮准备阶段都会公开本轮水位与下一轮预报。',
      '第 6 轮还是正常水位，预报说下一轮暴雨。0,1 与 1,0 之间是会涨水关闭的浅滩：这一轮过河只需 3 AP；第 7 轮就会显示「涨水」，这条浅滩变成不可通行。若改走木桥，无论水位如何都只按目标格地形费收费。',
      '涨水只影响浅滩，不封桥、不挡视线、不改变主河道。所有河网地图都保证：即使所有桥都断、会涨水的浅滩全关，仍能靠常开浅滩连通全图，所以水位不会把人永久困死。看到「下一轮涨水」时，要在锁定前把落点和路线算进本轮行动。',
      'shoal bridge stone-bridge rain storm finale-river', RIVER_GROUP, ''
    ],
    [
      'bridge', '木桥', '耐久 2 · 不另收过路费 · 可被预判破坏',
      '木桥是跨在河道上的边界，完好时可以像普通边界一样通过：不收额外 AP，只付目标格的地形费（从草甸过桥到草甸花 1 AP，走到对岸松林花 2 AP）。木桥初始耐久 2；每发专门瞄准桥的预判命中扣 1 点，扣到 0 就变成断桥。',
      '木桥 0,0|1,0 耐久 2。你站在 0,0，用预判瞄准木桥打 2 发：本轮移动照旧，移动后结算，耐久从 2 变 0，下一轮起不能通行。桥断了以后，可站在任一端点用石头→抢修，木桥只花 1 AP。',
      '只有普通单点预判能选桥：警戒、分配弹药、疾行组合、施放都不行；瞄准地块不会顺带打桥。打桥不享受加伤，也不会伤到或吸血于任何人；与预判共用冷却和弹药。桥完好时可以隔桥近身地刺。断桥不能当攻击目标，但可以被抢修。',
      'stone-bridge broken bridge-attack bridge-repair shoal cross-river-attack', RIVER_GROUP, ''
    ],
    [
      'stone-bridge', '石桥', '耐久 4 · 不另收过路费 · 抢修 2 AP',
      '石桥和木桥一样跨在河道边界上，完好时通行不另收 AP，只付目标格地形费。区别是更结实：石桥初始耐久 4，要累计瞄准命中 4 发才会断；数量比木桥少，通常放在孤城内城、三河洲要道这类关键位置。',
      '石桥 0,0|1,0 被 3 发预判命中后还剩 1 点耐久，依然可以正常走过；补第 4 发才会在下一轮变成断桥。站在桥头用石头→抢修，石桥要花 2 AP，结算后下轮恢复为 4 耐久。',
      '石桥同样不受涨水影响，也可以隔桥近身地刺。它和木桥一样会被专门瞄准的预判打掉；打桥的人不会伤到人，也不触发进攻抵消。石桥抢修比木桥贵 1 AP（2 AP 对 1 AP），但石头照常回 3 AP。',
      'bridge broken bridge-attack bridge-repair geo-citadel geo-triple', RIVER_GROUP, ''
    ],
    [
      'broken', '断桥', '耐久 0 · 不可通行 · 站在端点抢修',
      '桥梁耐久降到 0 就成了断桥：不能通过，也不能再被选作预判目标。想恢复它，要站在桥的任意一个端点，选「石头」→「抢修」，再点断桥（或选中桥边），原地锁定。木桥花 1 AP，石桥花 2 AP，石头仍回 3 AP；下轮才会恢复满耐久并重新可通行。',
      '断掉的木桥 0,0|1,0 在你脚边。你有 4 AP，站在 0,0，选石头→抢修→点木桥：花 1 AP，再回 3 AP，结算后 6 AP（上限 6），下轮木桥满耐久 2。若是石桥，则付 2 AP、回 3 AP，结算后 5 AP。',
      '要站在桥的端点，不是隔着河岸伸手，也不是站在旁边的浅滩上。桥本轮将塌或端点已塌时不能修；满耐久的桥不用修。同轮多人修同一座桥：每人付 AP，只恢复一次。同轮又修又打：先按修满算，再扣本轮所有对桥伤害（断木桥被修 1 次又挨 1 发，下轮为 1/2，可通行）。断桥不影响视线和射击，也不占终局可通行格。',
      'bridge stone-bridge bridge-repair stonework bridge-attack finale-river', RIVER_GROUP, ''
    ],
    [
      'cross-river-attack', '跨河攻击', '射击 / 预判 / 投石 / 侦察不受河阻挡 · 地刺例外',
      '隔着主河道或浅滩，普通射击、预判射击、投石问路和侦察都照常可用，只看原有射程、视野、雾和地形遮挡，河不会让子弹停下或减伤。近身地刺是例外：只能打同格，或隔普通边界和完好木桥/石桥的相邻格；隔主河、断桥或浅滩都不能刺。',
      '你和 P2 隔一格主河道相邻，几何距离只有 1 格。你能选他打普通射击，也能预判他下一轮可能停的对岸格；但点地刺选不到他。如果你们之间是完好木桥，就可以隔桥地刺。',
      '跨河预判本身没有额外加伤，仍按中心、邻格、路径拦截的原有规则结算。普通射击仍限 2 格，预判中心最远 3 格；森林、浓烟等遮挡照旧。滑铲不能过河；疾行、潜行、包扎等带移动的行动都要按边界付过河费。',
      'main-river shoal bridge shoot predict spike toss scan', RIVER_GROUP, ''
    ],
    [
      'bridge-attack', '桥梁破坏', '预判界面点桥 · 每发 1 耐久 · 共用预判冷却',
      '进「射击」→「预判」后，在合法射程内点一下可见或已探明的桥，就改成瞄准桥梁：确认框会标明这是桥梁目标、耗弹和预计耐久。射程按桥任一端点到移动后落点的距离算（默认 3 格）。每发命中造成 1 点桥梁耐久，木桥 2 点、石桥 4 点，扣到 0 即断；不享受任何加伤，也不会同时伤害人物。桥梁目标只能用普通单点预判，警戒、分配弹药、疾行组合和施放都不能选桥。',
      '第 4 轮你原地用预判瞄准木桥打 2 发：界面显示「桥梁目标」，锁定时共用预判冷却。移动后结算，木桥 2→0，下轮变断桥；你的第 5、6 轮不能再预判，第 7 轮恢复。',
      '打桥和预判共用弹药与冷却：本轮用过后，接下来两轮不能再预判，第 3 轮恢复（第 5 轮打桥，第 6、7 轮禁用，第 8 轮恢复）。伤害在移动之后统一结算，本轮已经过桥的人不退回、不扣血；断桥从下一轮起挡路。只记得、当前看不见的桥不显示实时耐久，但仍可瞄准，结算按真实值。打桥不触发吸血、击杀、回收、进攻抵消衰竭、回血或借机；桥端本轮将塌、已塌或已断的桥不能瞄。',
      'shoot predict cooldown bridge stone-bridge broken bridge-repair offset', RIVER_GROUP, ''
    ],
    [
      'bridge-repair', '桥梁抢修', '石头→抢修 · 站在桥端点 · 木 1 AP / 石 2 AP',
      '选「石头」，切到「抢修」，点你站着的桥端点旁那座受损或断掉的桥，再原地锁定。木桥花 1 AP，石桥花 2 AP；石头照常回 3 AP，所以木桥净回 2 AP、石桥净回 1 AP（不超过上限 6）。修复在移动后结算，下一轮起恢复满耐久并可以通行。',
      '断掉的石桥 0,0|1,0 在你脚边。第 5 轮你站在 0,0，有 4 AP，选石头→抢修→点石桥：先付 2 AP，再回 3 AP，结算后 5 AP；下轮石桥恢复 4 耐久。旁边同样断掉的木桥若改为修它，只花 1 AP，下轮恢复 2 耐久。',
      '必须站在桥的任一端点；满耐久、端点已塌或本轮将塌的桥不能修。同轮多人修同一桥：每人付 AP，只生效一次。同轮又修又打：先按满耐久为基准，再扣本轮全部伤害（木桥 2 耐久、挨 1 发＝下轮 1/2 可通行；挨 2 发＝仍为断桥 0/2）。断桥不可作为攻击目标。',
      'stonework stone broken bridge stone-bridge bridge-attack', RIVER_GROUP, ''
    ],
    [
      'bank-sneak', '河岸潜行与水声', '沿河岸不收费 · 涉水必出水声 · 不给精确坐标',
      '在同一条河岸上走动不用跨边界，按地形正常收费，这不叫渡河，也不会发出水声。只有跨过浅滩边界时，水声会出现：附近敌人会得到一条「水声」线索，只知道大致方向和模糊距离，不会直接得到你的精确落点。潜行可以过桥和浅滩，但涉过浅滩仍会出水声；走桥、走普通边界则不额外发出水声。长局对战涨水时，走桥有独立的桥响，潜行可避免。',
      '你在长局里选潜行，从 0,0 涉过浅滩到 1,0。即使潜行，附近敌人仍会收到「水声」线索；如果你改走旁边的木桥，潜行就能安静过河。沿河岸从 0,0 走到 0,1 只是普通行走，不渡河，也不触发水声。',
      '水声线索沿用现有听觉、声音与战争迷雾规则，不给精确坐标，也不会直接揭开你的位置。任何跨浅滩的移动都会出水声，不只是潜行；潜行跨浅滩仍要付 2/3/4 AP 的涉水费。滑铲不能过浅滩；断桥和主河道也过不去。',
      'sneak sound tracks vision shoal river bridge', RIVER_GROUP, ''
    ],
    [
      'finale-river', '终局中的河流规则', '河桥保留 · 最坏连通 ≥14 格 · 端点塌陷即失效',
      '终局圈只会塌陷地格，不会清空河道或桥梁：河与桥是地块之间的边界，卡在原地形上继续生效。终局同时数三样：余下的物理格、当前能走到的可通行格，以及「所有桥都失效、会涨水的浅滩全关」时仍连通的耐久格；后两者都要保持连通且不少于 14 格。只要桥的任一端点已经塌陷，这条边就不能走、不能修，也不能再瞄。',
      '快速局第 18 轮，圈内只剩 15 格能走。你炸掉通往中心区的木桥，系统会按最坏情况重新检查：如果还得靠常开浅滩连成一片、且耐久格不少于 14，才允许这批塌陷。本轮已经过桥的人不会被弹回；被塌陷削掉端点的桥只能弃用。',
      '每次坍塌都会同时验证当前连通和「全桥断＋涨水关浅滩」的最坏连通；不够 14 格或不再连通，本批就少塌或停下。炸桥不能制造永久安全区，也不能把圈内可通行格拖到 14 以下。撤离会沿当前边界连通寻找安全格；裂隙只抽当前真正可通行、无人的地格。河与桥是边界，不占 14 格名额，也不被当作耐久的唯一生命线。',
      'finale chasm river shoal bridge broken swell stone-bridge', RIVER_GROUP, ''
    ],
    [
      'geo-split', '断流双岸', '新增地图 · 一条主河分两岸 · 2 座木桥 · 常开浅滩',
      '断流双岸用一条连续的主河道把战场分成两岸：一岸多松林，另一岸多荒芜废墟与高地。河上共有 2 座木桥，至少还有 1 处常开浅滩，必要时另设 1 处会涨水关闭的浅滩。桥与浅滩分在不同侧，出生点和资源也分居两岸，所以从哪边出发都要考虑渡河。',
      '你出生在林岸。最近的木桥在右上方，常开浅滩在左下方。可以过桥直走，也可以涉浅滩抄近路，代价是更高的 AP 和水声。暴雨来时，会涨水关闭的浅滩先关，常开浅滩仍能过，木桥仍可通行，涨水时普通过桥会有桥响。',
      '断流双岸只有一条连续主河，不是三条支流。所有路线都检查过连通：即使两座木桥都被毁、会涨水的浅滩也关闭，仍能靠常开浅滩从一岸走到另一岸。桥与浅滩都是边界、不占格，也不占出生点。',
      'river shoal bridge wood rock geo-triple geo-citadel riverLayout', GEO_GROUP, ''
    ],
    [
      'geo-triple', '三河洲', '新增地图 · 三条支流汇合 · 三洲各有活路',
      '三河洲由三条支流在中间汇合，把地图分成三块洲地。每块洲地都有自己的出生位置和资源，也至少有两套对外路线：每条通向外面的边界臂上至少配 1 座桥和 1 处常开浅滩。石桥数量少于木桥，更多用木桥连通各洲。',
      '你在其中一洲。去相邻洲可以走木桥，也可以绕常开浅滩；另一侧还有桥和浅滩。若对手炸掉你脚下这洲的一侧木桥，你仍能从另一侧桥或常开浅滩换路，不会被锁死在自己的洲上。',
      '三条支流会在内部汇合，不是三条互不相干的直河。即使所有桥都断、会涨水的浅滩也关，每块洲地仍可通过常开浅滩与其他区域相连。石桥耐久 4、抢修 2 AP；木桥耐久 2、抢修 1 AP。',
      'river shoal bridge stone-bridge wood geo-split geo-citadel', GEO_GROUP, ''
    ],
    [
      'geo-citadel', '孤城', '新增地图 · 环形河围内城 · 3–4 座桥 + 常开浅滩',
      '孤城的中心约 7 格是内城，被一圈环形河围住；内城布置了生命之泉、观星塔、断脊高地等高价值地形，外围是松林和废墟。环河上有 3–4 座桥，另有至少 1 处常开浅滩。内城不是只有一座桥：桥、浅滩与绕行方向不止一个。',
      '对手守住了两座桥，你还可以从常开浅滩或另一侧桥进内城。有人把环河上的桥全炸了，内城仍能靠常开浅滩和地图其余部分连通；想靠炸桥把内城变成永久安全区是做不到的。',
      '孤城不是无路可进的铁桶：环形河只是边界，内城仍是地格。终局检查按「所有桥都断且涨水浅滩关闭」的最坏情况，仍须连通且不少于 14 格；桥端随终局塌陷后，那条桥不能走也不能修。内城地形价值更高，也更容易成为集火目标。',
      'river shoal stone-bridge bridge geo-split geo-marsh finale-river well star altar ridge', GEO_GROUP, ''
    ],
    [
      'geo-marsh', '千岛水乡', '新增地图 · 四区四支流 · 多桥多浅滩多绕行',
      '千岛水乡由 4 条支流把战场分成 4 个区域，河道和可绕行的方向更多。相比其他地图，这里的桥和浅滩更密：每个区域都有不止一处渡口，所以一条路被堵或被炸，通常还有两三条替代路线。',
      '你在水乡西区：左侧木桥完好，右侧浅滩常开，远处还有石桥。想快过可走桥；想避开桥头视线可绕浅滩，代价是更多 AP 和水声。对手炸掉一座桥，也堵不住所有方向。',
      '千岛水乡在半径 5 以上的地图更常被随机抽到，但主动指定它时，较小的地图也能生成。无论支流怎么绕，连同断桥、涨水关闭浅滩的最坏情况都仍保持全图连通，不会有人被水困死。',
      'river shoal bridge stone-bridge wood bank-sneak geo-triple geo-split', GEO_GROUP, ''
    ],
    [
      'riverLayout', '河网地图总览', '5 种地理模板 · 随机保留无河 · 最坏情况仍连通',
      '自由混战现在有 5 种地理模板：旷野无河、断流双岸、三河洲、孤城、千岛水乡。开局选「随机」会按人数和地图大小抽取，并始终保留无河地图；也可以直接点选某个模板，即使人数或大小不典型也会尽量按它生成。地形仍由原来的战场生成器铺底，模板只在其上铺设边界与主题分布，不覆盖原有特殊地形和中心。',
      '6 人长局选随机，可能抽到千岛水乡或孤城，也可能还是无河旷野。想专门练河岸，就直接指定断流双岸。',
      '无论哪种模板，生成时都会自检：出生点可通行、初始全图连通、全部桥断仍连通、全部桥断且涨水关闭浅滩仍连通、涨水且桥完好也连通。河与桥是边界，不占出生点；平原有自己的随机地貌，不会因为加入河网就失去无河选项。',
      'geo-split geo-triple geo-citadel geo-marsh plain river bridge shoal', GEO_GROUP, ''
    ],
    // ── 以下为原地替换的旧条目：同 ID 覆盖旧文案，避免与边界系统矛盾 ──
    [
      'stonework', '石工子菜单', '自由混战 · 石头动作的四种模式',
      '自由混战选「石头」后，动作栏会出现「自动 / 筑垒 / 抢修 / 震裂」。自动模式下，点相邻裂崖或金 2 预告格会改为震裂，点草甸仍可筑垒，其他情况照旧用石头。抢修和震裂必须原地；抢修碎石地仍花 1 AP，抢修桥梁则要站在桥的任一端点，木桥 1 AP、石桥 2 AP。',
      '你站在 0,0，脚边石桥 0,0|1,0 断了、木桥 0,0|1,-1 也断了。这轮选石头→抢修→点石桥：花 2 AP，石头再回 3 AP，下轮石桥恢复 4 耐久。若改修木桥，只花 1 AP。',
      '「自动」不会越过你的选择：只有点到裂崖或金 2 预告格才改震裂。抢修、震裂每轮仍只占一个主要动作，不能与疾行、预判组合。满耐久、桥端已塌或本轮将塌的桥不能修；断桥也不能当作预判靶。同轮修桥再挨打，先按修满算再扣全部伤害；多人同轮修同一桥只恢复一次，但每人照付 AP。',
      'stone cliff ruins bridge broken bridge-repair chasm finale-river', '地图与地形', ''
    ],
    [
      'stone', '石头', '原地 · 回 3 行动点',
      '原地用石头，若对手对你用地刺且命中判定成立，使用地刺的人通常掉 1 血。石头还能散热 2 点，避开镜海的定期交换。自由混战选石头后还会出现「自动 / 筑垒 / 抢修 / 震裂」子菜单：自动在点相邻裂崖或金 2 预告格时改按震裂处理，其余照旧；抢修可处理身边的碎石地或桥梁，站在桥端点可修桥，木桥花 1 AP、石桥花 2 AP；震裂让裂崖或金 2 预告格提前坍塌。施工原地另付费用，仍会按石头回 3 AP。',
      '在废墟里出石头，除了回行动点，还能多存 1 盾。长局在松林或废墟用它，还能清掉附近自己的旧痕迹。你站在断掉的石桥端点，选石头→抢修→点石桥：先付 2 AP、再回 3 AP，下轮石桥恢复 4 耐久。',
      '石头挡不住射击。想把声音引向别处，要在侦察里选「投石」。石头工事只作用于自由混战，不能和疾行、预判组合，每轮只能处理身边一格。抢修时木桥 1 AP、石桥 2 AP；满耐久、桥端已塌或本轮将塌的桥不能修。',
      'toss rock mirror stonework fort ruins cliff bridge broken', '基础动作', ''
    ],
    [
      'finale', '终局地貌', '37 格 → 至少 14 格可通行',
      '快速局约第 16 回合、长局约第 44 回合进入半径 3 的终局圈。圈内 37 个物理格会被改造成对称的断脊、废墟、松林与开阔地，圈心锁定；河流与桥梁保留在边界上，不再被终局改地形抹掉。系统会同时记录物理余格、当前实际可通行格，以及「所有桥失效＋涨水浅滩关闭」的最坏耐久格。',
      '终局圈出现后，你可以提前占断脊或躲进废墟；但每批塌陷前，系统都会验算当前连通和「全桥断＋涨水关浅滩」的最坏连通，两样都至少 14 格才会落子。',
      '每批最多塌 6 格、分四批收束，每批预告两轮：金 2 下轮末塌，红 1 本轮末塌。端点已塌的桥不能走也不能修；断桥、裂崖、高山、深渊、塌陷格不算进 14 格。滞留扣 1 血并转到边界连通的近安全格。仅自由混战生效；分队与合作保持原规则。',
      'chasm ridge rift exhaust finale-river river bridge', '终局规则', ''
    ],
    [
      'chasm', '断层', '金 2 预告 / 红 1 塌陷 · 不可通行',
      '金 2 预告，红 1 在本轮末塌陷，之后标记深色叉号。每次最多塌 6 格，四批收束；最低保留 14 格实际可通行，物理格可多于 14。',
      '在红 1 上滑铲到完好格，可以免去塌陷伤害。每批塌陷后，圈内可通行地块仍连通；若原本要落的格会使可通行低于 14，系统会缩小或停止本批。',
      '滞留扣 1 血并被转移到边界连通的最近安全格；断层不挡视线，也不占 14 格可通行配额。计算耐久时把所有桥都当作已断、把会涨水的浅滩当作已关，仍须保留至少 14 格连通。',
      'finale rift exhaust finale-river', '终局规则', ''
    ],
    [
      'rift', '风暴眼裂隙', '终局圈 · 高概率危险地格',
      '终局圈形成后，每轮有概率在圈内喷发 2～3 格风暴裂隙。它只落在当前实际可通行、未进入塌陷预告、未被提前震裂、也没有存活角色站立的空格；裂崖、高山、深渊、已塌陷格和刚被石工改出的地形都不会被选中。候选不足时减少数量甚至不出现。战场失稳阶段出现概率由约 48% 提高到 78%，出现 3 格的机会由 18% 提高到 36%。',
      '本轮地面出现橙色裂缝，你计划停在裂缝上。结算时生命 −1，战报的受伤明细会记录风暴裂隙；护盾挡不住。',
      '裂隙是环境伤害；离开即可避免，林地、废墟和断脊都不能抵挡，也不受「进攻抵消」保护。它提前公开并随每轮状态重算，所有客户端使用同一份地形与顺序。河流与桥梁都是边界、不占地格，裂隙只从真正可通行的地格中抽。',
      'finale ridge exhaust offset chasm finale-river', '终局规则', ''
    ]
  ];

  // 需要原地替换的旧图鉴 ID（这些 ID 在旧 archive 中已存在，直接追加会产生重复 ID）。
  const overrideIds = ['river', 'swell', 'bridge', 'broken', 'riverLayout', 'stonework', 'stone', 'finale', 'chasm', 'rift'];

  // ───────────────────────────── 练习题 ─────────────────────────────
  // [问题, 选项数组, 正确选项下标, 解析, 关联图鉴 id]
  const checks = [
    ['沿河岸从 0,0 走到 0,1（草甸→草甸，中间没有河道边界），要付多少 AP？', ['1 AP', '3 AP', '4 AP'], 0, '沿河岸不算过河；普通边界只付目标格草甸的 1 AP。', 'river'],
    ['P1 在 0,0，P2 在 1,0，中间是主河道。P1 想从 0,0 走到 1,0，哪种说法对？', ['走过去只花 1 AP', '不能直接过去，要绕桥或浅滩', '必须花 2 AP 涉水'], 1, '主河道不能直接通行；六边形相邻不代表能过河。', 'main-river'],
    ['正常水位，从草甸经浅滩走进松林，要多少 AP？', ['2 AP', '3 AP', '4 AP'], 2, '目标松林 2 AP + 浅滩附加 2 AP = 4 AP。', 'shoal'],
    ['暴雨时，标着「涨水关闭」的浅滩会怎样？', ['仍可通行，只多花 3 AP', '暂时不能通行，雨停自动恢复', '和木桥一起断掉'], 1, '涨水时只有标了会涨水关闭的浅滩暂停；其余浅滩变贵，桥梁通行费不变。', 'swell'],
    ['灵能风暴涨水时，从草甸经一处仍开放的浅滩走进草甸，共花多少 AP？', ['3 AP', '4 AP', '5 AP'], 2, '草甸 1 AP + 风暴涉水 4 AP = 5 AP。', 'swell'],
    ['从满耐久的木桥把它打成断桥，至少要几发专门瞄准桥梁的预判命中？', ['1 发', '2 发', '4 发'], 1, '木桥耐久 2，每发命中扣 1 点。', 'bridge'],
    ['关于石桥，下面哪项符合 V8.2 规则？', ['耐久 2，抢修 1 AP', '耐久 4，抢修 2 AP，数量少于木桥', '免疫预判，不能被打断'], 1, '石桥耐久 4、抢修 2 AP，数量少于木桥，多放在关键要道。', 'stone-bridge'],
    ['石桥断掉后，站在它的端点用石头抢修要多少 AP？', ['1 AP', '2 AP', '3 AP'], 1, '石桥抢修 2 AP；木桥 1 AP，石头照常回 3 AP。', 'bridge-repair'],
    ['你和对手隔一条未涨水的浅滩相邻（几何距离 1 格）。能直接对他用地刺吗？', ['能，浅滩能涉水就能刺', '不能，浅滩不允许近身地刺', '能，但要多付 2 AP'], 1, '主河和浅滩都不能跨边界地刺；同格、普通边界、完好木桥/石桥才可以。', 'cross-river-attack'],
    ['对手在 2 格内，中间隔着主河道，视线通畅。你能用普通射击打他吗？', ['能，河不挡普通射击', '不能，主河挡子弹', '只能预判，不能选人射击'], 0, '普通射击、预判、投石、侦察都不受河流阻挡，仍看射程、视野和遮挡。', 'cross-river-attack'],
    ['滑铲能跨过浅滩吗？', ['能，但要多付 3 AP', '不能，只能过普通边界和完好桥梁', '能，只是会发出水声'], 1, '滑铲不能过浅滩、主河和断桥。', 'shoal'],
    ['你潜行涉过浅滩，附近敌人会知道你的精确位置吗？', ['会，直接显示你的格坐标', '不会，只得到带方向和模糊距离的水声线索', '不会，潜行涉水完全没有声音'], 1, '潜行能过浅滩，但仍会留下水声线索；线索遵循听觉与迷雾规则，不给精确坐标。', 'bank-sneak'],
    ['以下哪种操作可以瞄准桥梁？', ['疾行射击时点桥', '普通单点预判时点桥', '警戒射击时点桥'], 1, '只有普通单点预判能选桥；不能搭配疾行、警戒、分配弹药、施放。', 'bridge-attack'],
    ['用 2 发单点预判专门打满耐久木桥，下面哪项正确？', ['木桥掉 2 点耐久，桥头的人也被打 2 伤', '木桥掉 2 点耐久，不伤人物，也没有加伤', '木桥掉 4 点耐久，并触发进攻抵消'], 1, '每发扣 1 点桥耐久，不享受加伤，不伤人物，也不触发进攻抵消等对人收益。', 'bridge-attack'],
    ['第 5 轮你用预判打了桥（无论是否打掉）。最早第几轮可以再次预判？', ['第 6 轮', '第 7 轮', '第 8 轮'], 2, '打桥和预判共用冷却：第 6、7 轮不能再预判，第 8 轮恢复。', 'bridge-attack'],
    ['第 8 轮你从木桥走到对岸，同轮木桥被对方打碎。你会怎样？', ['被弹回原岸并扣 1 血', '留在对岸，不退回也不扣血', '掉进河里并停下'], 1, '移动先按本轮开始时的状态完成；桥伤在移动后结算，新断桥从下一轮起影响通行。', 'bridge-attack'],
    ['断掉的木桥（2 耐久）本轮被修 1 次、又被打中 1 发。下轮它是什么状态？', ['仍断，0 耐久', '受损，1 耐久，可通行', '满耐久 2'], 1, '同轮先按修满算再扣所有伤害：max(0, 2−1）=1，下轮为 1/2、可通行。', 'bridge-repair'],
    ['断桥就在对岸，你站在河这边的岸上（不是桥的端点）。能抢修吗？', ['能，只要相邻一格', '不能，必须站在桥的任一端点', '只能修木桥，不能修石桥'], 1, '抢修桥梁要站在桥两端之一；旧版「相邻一格就能修」已不再适用。', 'bridge-repair'],
    ['断桥还能被专门瞄准的预判攻击吗？', ['能，只是耐久为 0', '不能，要先修到有耐久', '能，而且会一次扣 2 点'], 1, '断桥不可作为瞄准目标；受损但未断的桥仍可被攻击。', 'broken'],
    ['终局里一座桥的一个端点已经塌陷，另一个端点还在。下面哪项正确？', ['还能从另一端点走过去', '不能通行，也不能抢修', '可以当桥靶继续攻击'], 1, '任一端点已塌陷，这条边就不可走、不可修、不可瞄；原记录保留但不再生效。', 'finale-river'],
    ['终局验算「耐久格」时，按哪种情况计算？', ['所有桥完好、正常水位', '所有桥失效，且涨水关闭浅滩', '只算木桥失效'], 1, '最坏情况把所有桥当断、把会涨水关闭的浅滩当关；仍须连通且至少 14 格。', 'finale-river'],
    ['哪张地图用一条连续主河分成两岸，并有 2 座木桥和至少 1 处常开浅滩？', ['孤城', '断流双岸', '三河洲'], 1, '断流双岸：一条连续主河、2 座木桥、至少 1 处常开浅滩。', 'geo-split'],
    ['三河洲的每块洲地，至少要有怎样的对外路线？', ['只有一座木桥', '至少 1 座桥 + 1 处常开浅滩的对外路线', '只能靠浅滩涉水'], 1, '三条支流汇成三洲，每条边界臂至少配 1 桥 + 1 常开浅滩。', 'geo-triple'],
    ['哪张地图的中心约 7 格内城被环形河围住，有 3–4 座桥和至少 1 处常开浅滩？', ['孤城', '千岛水乡', '三河洲'], 0, '孤城：环形河围内城，3–4 座桥 + 常开浅滩；内城有高价值地形。', 'geo-citadel'],
    ['千岛水乡的地形特点是什么？', ['一条环形河围住中心', '4 条支流、4 个区域，多桥多浅滩多绕行', '完全没有河流'], 1, '千岛水乡：4 条支流、4 个区域，桥和浅滩更密，替代路线更多。', 'geo-marsh'],
    ['开局选「随机」地理模板，还会抽到无河地图吗？', ['不会，新版每局必有河', '会，无河旷野仍在随机池里', '只有快速局能抽到'], 1, '随机池保留旷野无河；主动指定模板时则尽量按该模板生成。', 'riverLayout'],
    ['你在全域衰竭回合只打桥，能触发「进攻抵消」吗？', ['能，桥也算有效目标', '不能，只打桥不造成人物伤害', '能，每发桥伤抵 1 点衰竭'], 1, '进攻抵消需要造成实际生命伤害；只打桥、崖、垒、废墟都不触发。', 'bridge-attack'],
    ['轮到你抢修，石桥和木桥都断着。下面哪项正确？', ['两座都只能花 1 AP', '木桥 1 AP、石桥 2 AP，且都要站在桥端点', '石桥 1 AP、木桥 2 AP，站旁边一格就行'], 1, '抢修要站在桥的任一端点：木桥 1 AP、石桥 2 AP；石头照常回 3 AP。', 'stonework'],
    ['从草甸经一座完好的木桥走进对岸草甸，要多少 AP？', ['1 AP', '2 AP', '3 AP'], 0, '过桥不另收附加费，只付目标格草甸的 1 AP。', 'bridge']
  ];

  // ───────────────────────────── 地理模板（玩家向说明）─────────────────────────────
  const maps = {
    plain: {
      id: 'plain', name: '旷野无河', tag: '保留原有随机地貌', hasRiver: false,
      summary: '没有主河道、浅滩或桥梁；仍按原来的战场模板生成松林、废墟、特殊建筑与终局地貌。',
      features: ['没有河道边界，所有相邻地格都按普通边界处理', '随机抽取时始终保留无河地图'],
      tip: '想练基础动作或不喜欢河战，可以选它；没有河并不等于没有终局压力。'
    },
    split: {
      id: 'split', name: '断流双岸', tag: '一河分两岸 · 2 木桥 · 常开浅滩', hasRiver: true,
      summary: '一条连续主河把战场分成林岸与废墟/高地岸；2 座木桥，至少 1 处常开浅滩，必要时另设 1 处涨水关闭浅滩。',
      features: ['一岸偏松林，另一岸偏荒芜废墟与高地', '桥与浅滩分在不同侧，出生点和资源跨两岸', '所有桥断且涨水浅滩关闭时，仍能靠常开浅滩连通两岸'],
      tip: '想过河先看桥与浅滩在哪一侧；别把撤退路线压在唯一一座木桥上。'
    },
    triple: {
      id: 'triple', name: '三河洲', tag: '三条支流汇合 · 三洲各有活路', hasRiver: true,
      summary: '三条支流在内部汇合，把地图分成三块洲地；每块洲地都有出生位、资源，以及至少 1 桥 + 1 常开浅滩的对外路线。',
      features: ['3 个区域，每条边界臂至少 1 桥 + 1 常开浅滩', '石桥少于木桥，木桥承担更多连通', '三条支流在内部汇合，不是三条独立直河'],
      tip: '每个洲都至少有两套对外路线；炸掉一侧桥也锁不死别人，别把注意力只盯在一座桥上。'
    },
    citadel: {
      id: 'citadel', name: '孤城', tag: '环形河围内城 · 3–4 桥 + 常开浅滩', hasRiver: true,
      summary: '中心约 7 格的内城被环形河围住，内城有生命之泉、观星塔、断脊等高价地形，外围是松林与废墟；环河上 3–4 座桥，至少 1 处常开浅滩。',
      features: ['环形河围出约 7 格内城，内城高价值地形集中', '3–4 座桥 + 至少 1 处常开浅滩，入城路线不止一条', '炸桥不能把内城变成永久安全区'],
      tip: '入城不只走桥：常开浅滩与另一侧桥都要算进路线；内城价值高，也更容易被集火。'
    },
    marsh: {
      id: 'marsh', name: '千岛水乡', tag: '四区四支流 · 多桥多浅滩多绕行', hasRiver: true,
      summary: '4 条支流把战场分成 4 个区域；桥梁和浅滩更密，每个区域都有不止一处渡口，替代路线更多。',
      features: ['4 个区域、4 条支流构成水网', '桥与浅滩相对更多，多方向绕行', '半径 5 以上更常被抽到，主动指定时小图也能生成'],
      tip: '一条路被炸或堵住，通常还有两三条替代路线；善用浅滩绕开桥头视线，但要付 AP 并接受水声。'
    }
  };

  // ───────────────────────────── 局内提示 / 标签 / 战报文案 ─────────────────────────────
  const tips = {
    labels: {
      river: '主河道', shoal: '浅滩', shoalFlood: '浅滩 · 涨水关闭', woodBridge: '木桥', stoneBridge: '石桥',
      brokenBridge: '断桥', bridgeTarget: '桥梁目标', bridgeUnknown: '耐久未知', repair: '抢修',
      waterSound: '水声', waterNormal: '正常水位', waterHigh: '涨水', waterForecastHigh: '下一轮涨水',
      waterForecastNormal: '下一轮正常水位', meleeBlocked: '隔河或浅滩不能近身地刺'
    },
    hints: {
      riverEdge: '河在格与格之间，不占整格。沿河岸走不收费；跨过浅滩或桥才按边界结算。',
      mainRiver: '主河道不能通过，也不挡普通射击、预判与侦察；隔河不能地刺。',
      alongBank: '沿河岸走不算过河，不另收附加费；只有跨过主河、浅滩或桥边界才结算。',
      shoalCost: '正常水位过浅滩 +2 AP（目标格地形费另算）；暴雨 +3，灵能风暴 +4。',
      shoalSound: '跨过浅滩会发出水声：附近敌人只知大致方向与模糊距离。潜行涉水也会出声。',
      floodForecast: '看预报：下一轮暴雨或灵能风暴会涨水。会涨水关闭的浅滩下轮走不了，其余浅滩更贵。',
      bridgeCross: '过完好木桥/石桥只付目标格地形费；桥完好时可以隔桥近身地刺。',
      bridgeAttack: '预判界面点桥：每发 1 点耐久，与预判共用弹药和冷却，不伤人也不触发进攻抵消。',
      bridgeRepair: '站在桥的任一端点选石头→抢修：木桥 1 AP、石桥 2 AP，下轮恢复满耐久。',
      bridgeBroken: '断桥不能通行，也不能当预判目标；站在端点可以抢修。',
      bridgeMemory: '只记得、眼前看不见的桥不显示实时耐久，但仍可以预判瞄准。',
      waterSoundClue: '水声线索只给方向和模糊距离，不会暴露你的精确格。',
      finaleWorst: '终局按「所有桥断＋涨水浅滩关闭」的最坏情况保持至少 14 格连通。',
      finaleEndpoint: '桥的任一端点塌陷后，这条桥不能再走、不能再修，也不能再瞄准。',
      slideShoal: '滑铲只能过普通边界和完好桥梁，不能过浅滩、主河和断桥。',
      riverShot: '隔主河、隔浅滩的普通射击、预判、投石和侦察照常，只看射程、视野与遮挡。'
    },
    // 花括号占位名：{kind}{before}{after}{max}{n}{ap}{hp}{next}{to}{extra}{dir}{range}
    log: {
      bridgeHit: '预判射击 · {kind}耐久 −{n}（{before}→{after}/{max}）',
      bridgeDestroyed: '预判射击 · {kind}破坏（{before}→0，下轮起不可通行）',
      bridgeRepair: '抢修 · {kind}将在下轮恢复满耐久（{ap} AP，当前 {hp}/{max}）',
      bridgeRepairDamaged: '同轮抢修后受击 · {kind}下轮 {next}/{max}',
      shoalCross: '涉水 · 经浅滩进入 {to}，附加 {extra} AP',
      waterSound: '水声 · {dir} 方向，约 {range} 格外',
      waterForecast: '水位预报 · 下一轮{next}',
      bridgeTargetBad: '断桥不可作为预判目标'
    }
  };

  // ───────────────────────────── 第 13 章 · 河桥七练 ─────────────────────────────
  // 固定演武河段：一条由 8 条边界组成的连续河链，位于 q=0 与 q=1 两列之间。
  // 北端（r=-2）与南端（r=3 外侧）各留一个可绕行的普通路口；第 3 节用「涉水 4 AP / 绕行 6 AP」来比较。
  const RIVER_CHAIN = [
    '0,-1|1,-2', '0,-1|1,-1', '0,0|1,-1', '0,0|1,0',
    '0,1|1,0', '0,1|1,1', '0,2|1,1', '0,2|1,2'
  ];
  const ROUNDS = [1, 2, 3, 4, 5, 6, 7];
  const SEED = 820013;

  function riverEdges(overrides) {
    const out = {};
    for (const id of RIVER_CHAIN) out[id] = overrides && overrides[id] ? Object.assign({}, overrides[id]) : { type: 'river' };
    return out;
  }
  function unit(pos, extra) {
    return Object.assign({ pos: pos, hp: 8, max: 8, ap: 4, ammo: 0, shield: 0, seen: 'all' }, extra || {});
  }
  function water(level, next, weather, nextWeather) {
    return { level: level, next: next, weather: weather || '', nextWeather: nextWeather || '' };
  }
  function edge(id, field, eq) { return { type: 'edge', id: id, field: field, eq: eq }; }
  function u(unitName, field, eq) { return { type: 'unit', unit: unitName, field: field, eq: eq }; }
  function melee(a, b, eq) { return { type: 'melee', a: a, b: b, eq: eq }; }
  function entry(from, to, eq) { return { type: 'entry', from: from, to: to, eq: eq }; }
  function routeCost(path, eq) { return { type: 'routeCost', path: path, eq: eq }; }
  function wat(field, eq) { return { type: 'water', field: field, eq: eq }; }
  function hist(field, eq, extra) { return Object.assign({ type: 'history', field: field, eq: eq }, extra || {}); }

  const stages = [
    // ── 第 1 节：认识河流与沿岸移动 ──
    {
      id: 'bank', section: 1, round: 1,
      title: '认识河流，沿河岸移动',
      goal: '河在格与格之间，不在格子里；沿河岸走不算过河。',
      setup: {
        map: {}, edges: riverEdges(), bridgeHp: {},
        units: { player: unit('0,0'), coach: unit('1,0') },
        revealAll: true, weather: '', seasons: [],
        water: water('normal', 'normal', '', '')
      },
      steps: [[
        'guard', '0,1', '沿岸走一步',
        '点「防御」，再点右边的 0,1 并锁定。',
        '0,0 与 0,1 之间是普通边界，沿河岸走只付草甸的 1 AP；防御还会加 1 盾。',
        '别点 1,0：你和教官之间是主河道，虽然只差 1 格，却不能直接走过去，也不能隔河地刺。'
      ]],
      orders: [{ a: 'guard', to: '0,1' }],
      coach: [{ a: 'reload', to: '1,0' }],
      expectBefore: [
        u('player', 'pos', '0,0'), u('player', 'ap', 4),
        edge('0,0|1,0', 'kind', 'river'), edge('0,0|1,0', 'passable', false),
        edge('0,0|0,1', 'kind', 'normal'), edge('0,0|0,1', 'cost', 0),
        melee('0,0', '1,0', false), melee('0,0', '0,1', true),
        entry('0,0', '0,1', 1), entry('0,0', '1,0', 'Infinity')
      ],
      expect: [
        u('player', 'pos', '0,1'), u('player', 'ap', 4), u('player', 'shield', 1), u('player', 'ammo', 0),
        u('coach', 'pos', '1,0'), u('coach', 'ammo', 1), u('coach', 'ap', 6),
        melee('0,1', '1,0', false), edge('0,1|1,0', 'passable', false)
      ]
    },
    // ── 第 2 节：通过桥梁抵达对岸 ──
    {
      id: 'bridge', section: 2, round: 2,
      title: '过木桥抵达对岸',
      goal: '完好木桥不另收过路费；桥完好时，隔桥相邻可以近身地刺。',
      setup: {
        map: {}, edges: riverEdges({ '0,0|1,0': { type: 'wood' } }), bridgeHp: {},
        units: { player: unit('0,0'), coach: unit('2,0') },
        revealAll: true, weather: '', seasons: [],
        water: water('normal', 'normal', '', '')
      },
      steps: [[
        'guard', '1,0', '过木桥到对岸',
        '选「防御」，点右边的 1,0（木桥对岸）并锁定。',
        '从草甸过木桥进草甸：目标格 1 AP + 桥 0 AP = 1 AP；防御再加 1 盾。桥完好，你与桥头相邻就能隔桥近身。',
        '木桥耐久 2。若桥本轮被打断，本轮已经过桥的你不会被退回，也不扣血；断桥从下一轮才挡路。'
      ]],
      orders: [{ a: 'guard', to: '1,0' }],
      coach: [{ a: 'reload', to: '2,0' }],
      expectBefore: [
        edge('0,0|1,0', 'kind', 'wood'), edge('0,0|1,0', 'hp', 2), edge('0,0|1,0', 'passable', true),
        edge('0,0|1,0', 'cost', 0), entry('0,0', '1,0', 1), melee('0,0', '1,0', true),
        edge('0,1|1,0', 'passable', false)
      ],
      expect: [
        u('player', 'pos', '1,0'), u('player', 'ap', 4), u('player', 'shield', 1), u('player', 'crossedShoal', false),
        { type: 'crossed', unit: 'player', id: '0,0|1,0', kind: 'wood' },
        u('coach', 'pos', '2,0'), u('coach', 'ammo', 1), u('coach', 'ap', 6),
        edge('0,0|1,0', 'hp', 2), edge('0,0|1,0', 'kind', 'wood'), entry('1,0', '2,0', 1)
      ]
    },
    // ── 第 3 节：比较涉水与绕行的行动点消耗 ──
    {
      id: 'shoal', section: 3, round: 3,
      title: '涉水与绕行：算清行动点',
      goal: '涉水直达 2,0 花 4 AP；不涉水绕北岸要 6 AP，而且一轮疾行最多 4 格。',
      setup: {
        map: {}, edges: riverEdges({ '0,0|1,0': { type: 'shoal', flood: false } }), bridgeHp: {},
        units: { player: unit('0,0', { ap: 5 }), coach: unit('-2,0') },
        revealAll: true, weather: '', seasons: [],
        water: water('normal', 'normal', '', '')
      },
      steps: [[
        'dash', '2,0', '涉水直达 2,0',
        '选「疾行」，点右边两格外的 2,0 并锁定。',
        '0,0→1,0 过浅滩进草甸花 1+2=3 AP，1,0→2,0 再花 1 AP；合计 4 AP，结算后剩 2 AP。',
        '不上浅滩，沿北岸绕到 2,0 要 6 AP（一轮疾行最多 4 格，得走两轮）。涉水会留下水声线索，且隔浅滩不能地刺。'
      ]],
      orders: [{ a: 'dash', to: '2,0' }],
      coach: [{ a: 'reload', to: '-2,0' }],
      expectBefore: [
        edge('0,0|1,0', 'kind', 'shoal'), edge('0,0|1,0', 'cost', 2), edge('0,0|1,0', 'passable', true),
        edge('0,0|1,0', 'flood', false), entry('0,0', '1,0', 3), entry('1,0', '2,0', 1),
        routeCost(['0,0', '1,0', '2,0'], 4),
        routeCost(['0,0', '0,-1', '0,-2', '1,-2', '1,-1', '1,0', '2,0'], 6),
        melee('0,0', '1,0', false), u('player', 'ap', 5)
      ],
      expect: [
        u('player', 'pos', '2,0'), u('player', 'ap', 2), u('player', 'crossedShoal', true), u('player', 'ammo', 0),
        { type: 'crossed', unit: 'player', id: '0,0|1,0', kind: 'shoal' },
        u('coach', 'pos', '-2,0'), u('coach', 'ammo', 1),
        edge('0,0|1,0', 'kind', 'shoal'), edge('0,0|1,0', 'cost', 2), melee('0,0', '1,0', false)
      ]
    },
    // ── 第 4 节：炸桥阻挡教官追击 ──
    {
      id: 'demolish', section: 4, round: 4,
      title: '炸桥阻挡教官追击',
      goal: '预判界面点桥：2 发打掉 2 耐久木桥，教官本轮只走到桥头，下轮无桥可过。',
      setup: {
        map: {}, edges: riverEdges({ '0,0|1,0': { type: 'wood' } }), bridgeHp: {},
        units: { player: unit('0,0', { ammo: 3 }), coach: unit('2,0') },
        revealAll: true, weather: '', seasons: [],
        water: water('normal', 'normal', '', '')
      },
      steps: [[
        'shoot', '0,0', '瞄桥，而不是瞄格',
        '选「射击」→「预判」，点正右方的木桥 0,0|1,0，弹量 2 发，再锁定。',
        '木桥耐久 2，每发命中扣 1 点。桥伤在移动后结算；本轮教官从 2,0 走到桥头 1,0，下轮木桥已断，他过不来。',
        '只有普通单点预判能选桥；打桥不伤人物、不加伤、不触发进攻抵消。它和预判共用冷却：本轮打桥后，第 5、6 轮不能再预判，第 7 轮恢复。'
      ]],
      orders: [{ a: 'shoot', to: '0,0', edge: '0,0|1,0', n: 2 }],
      coach: [{ a: 'guard', to: '1,0' }],
      expectBefore: [
        edge('0,0|1,0', 'kind', 'wood'), edge('0,0|1,0', 'hp', 2), edge('0,0|1,0', 'passable', true),
        u('player', 'ammo', 3), u('player', 'ap', 4), u('coach', 'pos', '2,0'),
        entry('2,0', '1,0', 1)
      ],
      expect: [
        u('player', 'pos', '0,0'), u('player', 'ap', 6), u('player', 'ammo', 1), u('player', 'predictAt', 7),
        u('coach', 'pos', '1,0'), u('coach', 'shield', 1), u('coach', 'ap', 4),
        edge('0,0|1,0', 'kind', 'broken'), edge('0,0|1,0', 'hp', 0), edge('0,0|1,0', 'broken', true),
        edge('0,0|1,0', 'passable', false), edge('0,0|1,0', 'reason', 'broken'), edge('0,0|1,0', 'cost', 'Infinity'),
        entry('1,0', '0,0', 'Infinity'), melee('1,0', '0,0', false),
        hist('edgeHp', 2, { id: '0,0|1,0' }), hist('edge', '0,0|1,0', { unit: 'player' }), hist('edgeHit', 2, { unit: 'player' })
      ]
    },
    // ── 第 5 节：抢修断桥 ──
    {
      id: 'repair', section: 5, round: 5,
      title: '站在端点抢修断桥',
      goal: '两座断桥都在脚边：石桥抢修 2 AP、木桥 1 AP；站在端点，原地选石头→抢修。',
      setup: {
        map: {},
        edges: riverEdges({ '0,0|1,0': { type: 'stone' }, '0,0|1,-1': { type: 'wood' } }),
        bridgeHp: { '0,0|1,0': 0, '0,0|1,-1': 0 },
        units: { player: unit('0,0'), coach: unit('2,0') },
        revealAll: true, weather: '', seasons: [],
        water: water('normal', 'normal', '', '')
      },
      steps: [[
        'stone', '0,0', '先修脚边的石桥',
        '两座桥都断了：点右边 0,0|1,0 的石桥。选「石头」→「抢修」，点石桥再锁定。',
        '石桥抢修花 2 AP，石头照常回 3 AP：4−2+3=5 AP；结算后石桥回满 4 耐久，下轮可通行。',
        '必须站在桥的任一端点。右上方 0,0|1,-1 的木桥若改修只花 1 AP。同轮多人修同一桥只恢复一次；同轮又修又打，先按修满算再扣全部桥伤。'
      ]],
      orders: [{ a: 'stone', to: '0,0', work: 'repair', aim: '0,0|1,0' }],
      coach: [{ a: 'reload', to: '2,0' }],
      expectBefore: [
        edge('0,0|1,0', 'kind', 'broken'), edge('0,0|1,0', 'hp', 0), edge('0,0|1,0', 'broken', true),
        edge('0,0|1,0', 'passable', false), edge('0,0|1,-1', 'kind', 'broken'), edge('0,0|1,-1', 'hp', 0),
        { type: 'repairCost', id: '0,0|1,0', eq: 2 }, { type: 'repairCost', id: '0,0|1,-1', eq: 1 },
        u('player', 'ap', 4)
      ],
      expect: [
        u('player', 'pos', '0,0'), u('player', 'ap', 5), u('player', 'shield', 0),
        edge('0,0|1,0', 'kind', 'stone'), edge('0,0|1,0', 'hp', 4), edge('0,0|1,0', 'broken', false),
        edge('0,0|1,0', 'passable', true), edge('0,0|1,-1', 'kind', 'broken'), edge('0,0|1,-1', 'hp', 0),
        melee('0,0', '1,0', true), melee('0,0', '1,-1', false),
        u('coach', 'pos', '2,0'), u('coach', 'ammo', 1),
        hist('edgeHp', 0, { id: '0,0|1,0' })
      ]
    },
    // ── 第 6 节：根据涨水预报提前撤离 ──
    {
      id: 'flood', section: 6, round: 6,
      title: '看涨水预报，提前撤离',
      goal: '预报下一轮暴雨：趁 0,1|1,0 的浅滩还开着，花 4 AP 撤到东岸 2,0。',
      setup: {
        map: {}, edges: riverEdges({ '0,1|1,0': { type: 'shoal', flood: true } }), bridgeHp: {},
        units: { player: unit('0,1', { ap: 5 }), coach: unit('3,0') },
        revealAll: true, weather: '', seasons: [{ name: 'rain', r: 7, len: 1 }],
        water: water('normal', 'high', '', 'rain')
      },
      steps: [[
        'dash', '2,0', '趁浅滩还开着，撤到 2,0',
        '先看预报：下一轮暴雨涨水。选「疾行」，点 2,0 并锁定。',
        '0,1→1,0 过浅滩进草甸花 3 AP，1,0→2,0 再花 1 AP，共 4 AP；你从 5 AP 出发，结算后剩 2 AP。',
        '下一轮水位变为「涨水」，0,1|1,0 这处会涨水关闭的浅滩立刻关闭；你已经到了对岸。若这轮不撤，下轮只能绕路或等雨停。桥不受涨水影响。'
      ]],
      orders: [{ a: 'dash', to: '2,0' }],
      coach: [{ a: 'reload', to: '3,0' }],
      expectBefore: [
        wat('level', 'normal'), wat('next', 'high'), wat('nextWeather', 'rain'), wat('weather', ''),
        edge('0,1|1,0', 'kind', 'shoal'), edge('0,1|1,0', 'flood', true), edge('0,1|1,0', 'passable', true),
        edge('0,1|1,0', 'cost', 2), entry('0,1', '1,0', 3), routeCost(['0,1', '1,0', '2,0'], 4),
        melee('0,1', '1,0', false), u('player', 'pos', '0,1'), u('player', 'ap', 5)
      ],
      expect: [
        { type: 'round', eq: 7 },
        u('player', 'pos', '2,0'), u('player', 'ap', 2), u('player', 'crossedShoal', true),
        { type: 'crossed', unit: 'player', id: '0,1|1,0', kind: 'shoal' },
        wat('level', 'high'), wat('next', 'normal'), wat('weather', 'rain'), wat('nextWeather', ''),
        edge('0,1|1,0', 'kind', 'shoal'), edge('0,1|1,0', 'passable', false),
        edge('0,1|1,0', 'reason', 'highwater'), edge('0,1|1,0', 'cost', 'Infinity'),
        entry('0,1', '1,0', 'Infinity'), entry('1,0', '0,1', 'Infinity'), melee('0,1', '1,0', false),
        u('coach', 'pos', '3,0'), u('coach', 'ammo', 1)
      ]
    },
    // ── 第 7 节：利用桥头进行预判射击 ──
    {
      id: 'head', section: 7, round: 7,
      title: '桥头预判：猜准教官的落点',
      goal: '雨还没停、浅滩仍关，木桥照常通行。教官会疾行穿过木桥停在 0,0；预判 0,0，2 发打 3 血。',
      setup: {
        map: {},
        edges: riverEdges({ '0,0|1,0': { type: 'wood' }, '0,1|1,0': { type: 'shoal', flood: true } }),
        bridgeHp: {},
        units: { player: unit('-1,0', { ammo: 2 }), coach: unit('2,0') },
        revealAll: true, weather: '', seasons: [{ name: 'rain', r: 7, len: 1 }],
        water: water('high', 'normal', 'rain', '')
      },
      steps: [[
        'shoot', '-1,0', '预判教官会停的桥头 0,0',
        '雨还没停，浅滩关闭，木桥照常通行。选「射击」→「预判」，中心点 0,0，弹量 2 发，再锁定。',
        '教官会疾行穿过木桥 2,0→1,0→0,0，停在桥头。你在 -1,0 不动，预判中心命中：2 发 + 中心奖励 1 点，共打掉 3 血。',
        '预判落空也会扣弹并进入冷却。本轮后你的预判要到第 10 轮才恢复；你从 4 AP 原地射击回到 6 AP，2 发弹药恰好打完。'
      ]],
      orders: [{ a: 'shoot', to: '-1,0', aim: '0,0', n: 2 }],
      coach: [{ a: 'dash', to: '0,0' }],
      expectBefore: [
        wat('level', 'high'), wat('next', 'normal'), wat('weather', 'rain'),
        edge('0,1|1,0', 'passable', false), edge('0,1|1,0', 'reason', 'highwater'),
        edge('0,0|1,0', 'kind', 'wood'), edge('0,0|1,0', 'hp', 2), edge('0,0|1,0', 'passable', true),
        entry('0,0', '1,0', 1), entry('1,0', '0,0', 1), melee('0,0', '1,0', true),
        u('player', 'pos', '-1,0'), u('player', 'ap', 4), u('player', 'ammo', 2),
        u('coach', 'pos', '2,0'), u('coach', 'hp', 8)
      ],
      expect: [
        { type: 'round', eq: 8 },
        wat('level', 'normal'), wat('next', 'normal'),
        u('player', 'pos', '-1,0'), u('player', 'ap', 6), u('player', 'ammo', 0), u('player', 'predictAt', 10),
        u('coach', 'pos', '0,0'), u('coach', 'hp', 5), u('coach', 'ap', 3), u('coach', 'shield', 0),
        edge('0,0|1,0', 'hp', 2), edge('0,0|1,0', 'kind', 'wood'), edge('0,0|1,0', 'passable', true),
        edge('0,1|1,0', 'passable', true), edge('0,1|1,0', 'kind', 'shoal'),
        entry('0,0', '1,0', 1), melee('0,0', '1,0', true)
      ]
    }
  ];

  const chapter13 = {
    id: 'river',
    number: 13,
    title: '河桥七练 · 渡河、拆桥、抢修与桥头预判',
    summary: '在固定演练河段上完成 7 节：沿岸走 → 过木桥 → 涉水比绕行 → 打桥阻追 → 抢修断桥 → 看涨水预报撤离 → 桥头预判。',
    intro: '第 13 章只用一条固定演练河段，教官每轮按写明的订单行动，没有随机事件。选错时可在锁定前撤回重选；按金圈提示走，七节都能稳定完成。',
    fixed: { seed: SEED, radius: 4, rounds: ROUNDS.slice(), chain: RIVER_CHAIN.slice() },
    // geo:'none' 很重要：start() 现在默认会生成随机河网；训练要在自己的固定地图/边界上进行，必须先关掉随机地理。
    rules: { pace: 'quick', scan: false, fog: false, core: 'off', woods: false, sky: false, geo: 'none' },
    // 适配器装载每一节前，可按此重置阶段字段（对象/数组请克隆后再赋给 g）。
    reset: {
      works: {}, lost: {}, burned: {}, history: [],
      fall: null, rift: null, hasten: [], readyAt: {}, prize: null, future: null, taken: null,
      fog: [], warn: [], outlook: [],
      finaleCenter: null, finaleName: null, finaleCells: null, finaleTurn: null, finaleMap: null,
      standing: null, passable: null, durable: null
    },
    // 每次装载阶段时，学员与教官共同套用的战斗字段默认值；之后再叠加 setup.units.player / .coach。
    unitDefaults: {
      hp: 8, max: 8, ap: 4, ammo: 0, shield: 0, cd: 0, lastHealRound: 0, heat: 0,
      hidden: false, veil: 0, silent: false, focused: false, dodged: false,
      order: null, last: '', revived: false, exhaustOffset: false, directHit: false,
      healStrain: false, damageParts: [], news: [], fx: {}, predictAt: 0, scan: 0,
      beam: null, track: [], trace: [], steps: 0
    },
    stages: stages
  };

  // 断言求值器：返回失败列表（空数组即通过）。只读 g/F，不改游戏状态。
  function evaluateExpect(g, F, list) {
    const fails = [];
    if (!Array.isArray(list)) return [{ message: 'expect 不是数组' }];
    const unitOf = name => {
      const token = name === 'coach' ? 'coach' : 'student';
      return (g.units || []).find(x => x.token === token) || (g.units || [])[name === 'coach' ? 1 : 0] || null;
    };
    const eq = (a, b) => Object.is(a, b);
    for (const a of list) {
      let actual, ok = false, note = '';
      try {
        // JSON 复制会把 Infinity 变成 null；对阻断边界的 entry / cost 断言把 null（或 'Infinity'）还原为 Infinity。
        const infField = a.type === 'entry' || a.type === 'routeCost' || a.type === 'repairCost' || (a.type === 'edge' && a.field === 'cost');
        const want = infField && (a.eq === null || a.eq === 'Infinity') ? Infinity : a.eq;
        if (a.type === 'unit') { const x = unitOf(a.unit); actual = x ? x[a.field] : undefined; ok = eq(actual, want); }
        else if (a.type === 'edge') { const e = F.edgeInfo(g, a.id); actual = e ? e[a.field] : undefined; ok = eq(actual, want); }
        else if (a.type === 'bridgeHp') {
          const h = g.bridgeHp && Number.isFinite(g.bridgeHp[a.id]) ? g.bridgeHp[a.id] : F.edgeInfo(g, a.id).hp;
          actual = h; ok = eq(h, want);
        } else if (a.type === 'entry') { actual = F.entry(g, unitOf('player'), a.from, a.to); ok = eq(actual, want); }
        else if (a.type === 'melee') { actual = F.meleeConnected(g, a.a, a.b); ok = eq(actual, want); }
        else if (a.type === 'water') { actual = F.waterInfo(g)[a.field]; ok = eq(actual, want); }
        else if (a.type === 'round') { actual = g.round; ok = eq(actual, want); }
        else if (a.type === 'crossed') {
          const x = unitOf(a.unit);
          actual = !!(x && Array.isArray(x.crossedEdges) && x.crossedEdges.some(e => e.id === a.id && (!a.kind || e.kind === a.kind)));
          ok = eq(actual, true);
        } else if (a.type === 'routeCost') {
          const p = unitOf('player'); let sum = 0;
          for (let i = 1; i < a.path.length; i++) sum += F.entry(g, p, a.path[i - 1], a.path[i]);
          actual = sum; ok = eq(actual, want);
        } else if (a.type === 'repairCost') { actual = F.edgeRepairCost(g, a.id); ok = eq(actual, want); }
        else if (a.type === 'history') {
          const rec = (g.history || [])[g.history.length - 1];
          if (a.unit) {
            const x = unitOf(a.unit), row = rec && rec.units ? rec.units.find(r => r.id === (x && x.id)) : null;
            actual = row ? row[a.field] : undefined; ok = eq(actual, want);
          } else if (a.id) {
            actual = rec && rec.edgeHp ? rec.edgeHp[a.id] : undefined; ok = eq(actual, want);
          } else { actual = rec ? rec[a.field] : undefined; ok = eq(actual, want); }
        } else { note = '未知断言类型 ' + a.type; }
      } catch (e) { note = String(e && e.message || e); }
      if (!ok) fails.push({ assertion: a, actual: actual, expected: a.eq, note: note });
    }
    return fails;
  }
  chapter13.evaluateExpect = evaluateExpect;

  // ───────────────────────────── 文字教程新增 2 节 ─────────────────────────────
  const manualAdditions = [];
  manualAdditions.push([
    '47　山河为界：河流、边界与水位',
    '从 V8.2 起，河流不再是一整格「浅河」。它变成两个相邻六边形之间的一条边界：格子本身还是草甸、松林或废墟，跨过这条边才另算费用。先分清三件事：六边形只隔 1 格，是几何相邻；能不能走过去，看边界；能不能用地刺近身，看是不是同格、普通边界或完好的木桥/石桥。',
    '边界分四类：主河道不能直接过；浅滩可以涉水，正常水位在目标格地形费外再付 2 AP；木桥和石桥完好时没有附加费，但分别只有 2 点和 4 点耐久；普通边界按原地形规则。沿河岸走不跨边界，不收费。滑铲只能过普通边界和完好桥梁，不能过浅滩、主河和断桥；疾行、潜行以及各种带移动的动作，都要按真实路线付过河费。',
    '水声：跨过浅滩（哪怕潜行）会让附近敌人得到一条「水声」线索，只知道大致方向和模糊距离，不知道精确格；走桥和普通边界没有额外水声。长局对战涨水时普通过桥另有桥响，潜行可避免。隔主河或浅滩仍然可以普通射击、预判、投石、侦察，只看原有射程、视野和遮挡；但地刺只能打同格，或隔普通边界、完好桥梁的相邻格，隔着主河或浅滩都不行。',
    '破坏桥梁：点「射击」→「预判」后，直接点射程内可见或已探明的桥，就选中「桥梁目标」。每发扣 1 点桥梁耐久，不享受加伤、不伤人物，也不触发吸血、击杀或进攻抵消；警戒、分配弹药、疾行组合、施放都不能选桥。打桥和预判共用弹药与冷却：本轮用过后，接下来两轮不能再预判，第 3 轮恢复（第 5 轮打桥，第 6、7 轮禁用，第 8 轮恢复）。桥伤在移动后结算：本轮已过桥的人不退回、不扣血，新断桥从下轮挡路。只记得的桥不显示实时耐久，但不影响瞄准。',
    '抢修：站在桥的任一端点，选「石头」→「抢修」，再点受损或断掉的桥并原地锁定。木桥 1 AP、石桥 2 AP，石头照常回 3 AP；下轮恢复满耐久。同轮多人修同一桥，每人付 AP、只生效一次；同轮又修又打，先按修满算，再扣本轮全部对桥伤害。断桥不能作为预判目标；端点已塌或本轮将塌的桥不能修。桥和断桥都只是边界，不占可通行格，也不会把已过桥的人弹回去。',
    '涨水：暴雨和灵能风暴时水位为「涨水」。标着「涨水关闭」的浅滩暂时不能走，其余浅滩附加费变成暴雨 3 AP、灵能风暴 4 AP；桥梁通行费不变，长局对战涨水时过桥会发出桥响，潜行可避免。天气结束后水位自动恢复。每轮都会公开本轮水位和下一轮预报。所有河网地图都保留常开浅滩：即使所有桥都断、会涨水的浅滩也关，仍能全图连通。',
    '地图：自由混战新增四种河网模板——断流双岸（一条主河分两岸、2 座木桥、至少 1 处常开浅滩）、三河洲（三条支流汇合成三洲，每洲至少 1 桥 + 1 常开浅滩）、孤城（约 7 格内城被环形河围住，3–4 座桥 + 至少 1 处常开浅滩）、千岛水乡（4 条支流、4 个区域，多桥多浅滩多绕行）。随机池保留「旷野无河」，也可以直接指定模板。',
    '终局：塌陷只改地格，不会清空河与桥。数可通行格时会同时算当前状态和「所有桥失效＋涨水浅滩关闭」的最坏状态；两者都要保持连通且不少于 14 格。桥的一端塌了，这条边就不可走、不可修、也不可作为目标；河与桥是边界，不占 14 格名额，也不能被当作耐久的唯一生命线。',
    '下一节是第 13 章实操「河桥七练」：在固定演练河段上，依次练习沿岸走、过桥、涉水比绕行、打桥阻追、端点抢修、看涨水预报撤离和桥头预判。'
  ]);

  const practice48 = [
    '48　实操 13　河桥七练：渡河、拆桥、抢修与桥头预判',
    '本章共七节，每节一轮，都在同一条固定演练河段上完成。教官每轮只做订单写明的动作，没有随机事件；选错可在锁定前重选。'
  ];
  for (let i = 0; i < stages.length; i++) {
    const s = stages[i];
    for (let j = 0; j < s.steps.length; j++) {
      const t = s.steps[j];
      practice48.push('第 ' + (i + 1) + ' 节　' + t[2]);
      practice48.push(t[4]);
      practice48.push(t[5]);
      practice48.push(t[3]);
    }
  }
  manualAdditions.push(practice48);

  // ───────────────────────────── 旧文字教程补丁（可选，但建议应用）─────────────────────────────
  // 旧 manual 的 24 节与 43 节写的是 V8.1 的「浅河格 / 木桥/断桥占格 / 桥上强制退回」。
  // 用法（script.js 的 V82 块里，manual.push(...manualAdditions) 之后）：
  //   for (const f of V82.manualFixes || []) { const i = manual.findIndex(m => m[0].startsWith(f.prefix)); if (i >= 0) manual[i] = f.section; }
  //   Object.assign(referenceNotes, V82.referenceNotesFixes || {});   // referenceNotes 声明之后调用
  // 只替换指定节，不动编号（仍是 24、43），因此 47/48 与所有既有章节编号不变。
  // 44/46 两节是由 workshops.earth / workshops.finale 的 steps 自动生成的，workshop 迁到边界后会跟着更新。
  const manualFixes = [
    {
      prefix: '24　',
      section: [
        '24　终局地貌、最低14格可通行与风暴眼裂隙',
        '自由混战进入半径 3 的终局：快速局约第 16 回合、长局约第 44 回合。圈内 37 个物理地块会改造成「断脊盆地 / 残垣石阵 / 静默林谷」之一，圈心锁定；河流与桥梁是地块之间的边界，原样保留、不占格，裂崖也会保留；只有圈心格按模板改造。终局地貌公开给所有存活玩家，但不会公开敌人位置。',
        '终局分四批塌陷，每批预告两轮：金 2 表示下轮末塌陷，红 1 表示本轮末塌陷。金 2 格也能被相邻的石头「震裂」提前到本轮末塌陷。经过后离开无伤，停在塌陷格会扣 1 血，并被移到按当前边界仍连通的安全可通行格。深色叉号不可通行，断层不挡视线。',
        '新版最低保留 14 格实际可通行地块。主界面和战场预报会分别显示「余 X 格」（圈内尚未塌陷的物理地块）与「可通行 Y 格」（现在真正站得上去的地块）；裂崖、高山、深渊和已塌陷格不算进 14 格，河与桥是边界、不占名额。最终物理地块可能多于 14 格。每次选择塌陷格前，系统会验证：本批塌陷后圈内可通行区域仍连通，并且把全部桥都当作已断、把会涨水的浅滩都当作已关时，最坏情形下仍有至少 14 格可通行且连通（耐久格）。若继续塌陷会突破底线，本批会自动减少格数或停止。炸桥不能制造永久安全区，主动震裂和抢修也不能无限扩张。',
        '终局圈内每轮还会按概率出现 2～3 格风暴眼裂隙：本轮地面出现橙色裂缝，站在上面结束回合会直接再扣 1 点生命，护盾无效。裂隙只会出现在当前实际可通行、未进入塌陷预告、未被提前震裂、也没有存活角色站立的格子上；裂崖、已塌陷格和刚被石工改出的障碍都不会被选为裂隙，被河桥隔开的孤格也不会入选。新裂隙不会直接落在存活角色脚下，候选不足时减少数量甚至不出现。战场失稳阶段裂隙更活跃：出现概率约从 48% 提高到 78%，出现 3 格的机会从 18% 提高到 36%。',
        '终局地貌与信息分层只作用于自由混战；分队模式保持原有缩圈和 19 格终圈规则，合作模式保持原有讨伐规则。'
      ]
    },
    {
      prefix: '43　',
      section: [
        '43　裂崖、桥梁与边界速览',
        '裂崖　不能走上去，也挡住穿过它的视线。不在终局预告中时，你可以选射击→预判，把中心对准三格内的裂崖；中心累计 2 发后，下一轮它塌成碎石地，路和视线一起打开。也可以让相邻的玩家选石头→震裂，原地花 1 AP，提前让裂崖在下轮坍塌。普通选人射击、邻格散射、路径拦截和警戒不算破坏裂崖；裂崖本身不提供废墟的石头护盾。若裂崖已经被圈进金 2 或红 1 预告，以预告为准：它不会再变碎石地；金 2 可被相邻震裂提前到本轮末塌成断层，红 1 不能再震裂，对它预判也不会改变塌陷时刻。',
        '河流、浅滩与桥梁　河流现在是地块之间的边界，不占整格：主河道不能直接通过，也不挡视线、普通射击、预判、投石和侦察；浅滩正常水位涉水 +2 AP，暴雨 +3 AP，灵能风暴 +4 AP，标着「涨水关闭」的浅滩在涨水时暂时关闭，其余浅滩仍可过但更贵；木桥耐久 2、石桥耐久 4，完好时不另收过路费，也不受涨水影响。沿河岸走不收费；滑铲不能过浅滩、主河和断桥；经过浅滩会留下水声线索，潜行涉水也一样。完整规则见第 47 节与图鉴「河流与桥梁」。',
        '拆桥与抢修　进「射击」→「预判」后点射程内可见或已探明的桥，就选中桥梁目标：每发 1 点耐久，不享受加伤、不伤人物，也不触发进攻抵消等对人收益；警戒、分配弹药、疾行组合和施放都不能选桥。打桥和预判共用弹药与冷却：本轮用过后，接下来两轮不能再预判，第 3 轮恢复。桥伤在移动后结算，本轮已经过桥的人不退回、不扣血；断桥从下一轮起挡路。断桥不能当预判目标；站在桥的任一端点选石头→抢修，木桥 1 AP、石桥 2 AP，石头照常回 3 AP，下轮恢复满耐久。同轮又修又打，先按修满算再扣全部桥伤；多人同轮修同一桥只恢复一次。',
        '石头工事　选择石头后，动作栏会出现「自动 / 筑垒 / 抢修 / 震裂」。自动模式会先看你点的格子：点相邻裂崖或金 2 预告格，就按震裂处理；点草甸仍可筑垒，其他情况照旧移动或用石头防守。要修身边的碎石地或桥，请切到「抢修」再点目标（修桥要站在桥端点）；要震裂，请切到「震裂」再点相邻一格（不能点自己脚下）。施工必须原地，碎石地/裂崖 1 AP，木桥 1 AP、石桥 2 AP，石头照常回 3 AP。每轮只能用一个主要动作，不能与疾行或预判组合。',
        '提前塌陷　终局预告里，金 2 表示下轮末会塌，红 1 表示本轮末会塌。只有金 2 的格子能被震裂提前：让相邻玩家对它用石头→震裂，本轮结算时它立即塌陷，站在上面的人照常扣 1 血并被转到安全格；这些格子从本批预告中移除，其余预告照旧。若这个金 2 格同时是裂崖，也按预告处理，直接在本轮末变断层，不会先变碎石地。同一轮多人选同一格时，只塌一次，参与者各自付 1 AP；裂崖也只能被震裂一次。',
        '终局里的河桥　终局只塌地格，不会清空河和桥；河道与桥梁卡在原地形上继续生效。只要桥的任一端点塌陷，这条边就不能走、不能修、也不能再瞄。终局同时数当前可通行格和「所有桥失效＋涨水关浅滩」的最坏耐久格，两者都要连通且不少于 14 格；桥不占名额，也不能被当作唯一生命线。',
        '反制　对手守着木桥时，预判拆桥能改道，自己也要准备绕浅滩；对手靠近你的裂崖时，留意他是否准备震开新路。被拆出的碎石地也能用抢修恢复成废墟，但下轮才生效，而且仍需再花 2 发预判才能拆掉。以上规则只作用于自由混战；分队和讨伐仍按原规则。'
      ]
    }
  ];

  // `referenceNotes` 是图鉴详情里的「适用条件与时机」补充；旧 riverLayout 还在讲四种旧布局，需要一起换掉。
  const referenceNotesFixes = {
    riverLayout: '五种地理模板由随机或指定决定：旷野无河、断流双岸、三河洲、孤城、千岛水乡。随机池始终保留无河地图；主动指定模板时尽量按模板生成；所有河网模板都验证过全部桥断且涨水关闭浅滩仍全图连通。'
  };

  // 合并助手：旧数组里已有同 ID 的条目原地替换；新 ID 追加（保持旧顺序，幂等）。
  function mergeArchive(oldArchive) {
    const list = Array.isArray(oldArchive) ? oldArchive : [];
    const mine = new Map(archive.map(e => [e[0], e]));
    const out = list.map(e => mine.get(e[0]) || e);
    const have = new Set(list.map(e => e[0]));
    for (const e of archive) if (!have.has(e[0])) out.push(e);
    return out;
  }

  return {
    version: VERSION,
    archive: archive,
    checks: checks,
    chapter13: chapter13,
    manualAdditions: manualAdditions,
    tips: tips,
    maps: maps,
    overrideIds: overrideIds,
    manualFixes: manualFixes,
    referenceNotesFixes: referenceNotesFixes,
    mergeArchive: mergeArchive,
    evaluateExpect: evaluateExpect
  };
});
