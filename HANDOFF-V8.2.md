# Pulse Strike V8.2.0「山河为界」交接文档

最后更新：2026-12-19（Asia/Shanghai）。状态：**代码、教程/图鉴、离线指南、Node/Playwright 回归、AI 模拟、实际运行截图、本地 Full/Patch 发布包、APK 重建与静态验签均已完成；未推送 GitHub、未部署线上、未改 Firebase 线上数据；未做真实手机/公网/真人验收**。

## 0. 基线与版本

- 基线：V8.1.0「绝境争锋」，GitHub `main` 最新提交 `40eda3a063f9531e32ae7783e5653221859a3d3a`（查询于 2026-12-19；与用户给的 `40eda3a` 一致）；没有更新的上游提交可合并。
- 本地只读基线副本：`C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0-baseline`（121 个磁盘文件；发布工具自动排除内部文档后按 120 个比较）；工作目录 `Pulse-Strike-V8.1.0` 原地更新。
- 版本：`8.2.0`，build `20261219-33`，notes「山河为界：河桥边界、四类地理模板、桥梁攻防与潮汐终局」；旧 `Pulse-Strike-V8.1.0` 目录名保留，仅为工作路径；**不要把它当成版本号**。
- 协议：自由/分队 **90**，合作 **91**；`frontier_v6` 根不变；旧 88/89 与更早版本拒绝。`network.js` 的 `APP_VERSION`/fallback、`script.js` 的 `protocolFor`/`create` 已同步。
- Dev 日志：`DEVLOG_SEED[0] = ai-820-river`（8.2.0），由 `tools/stamp-devlog.cjs` 写入 `createdAt=updatedAt=1797652933266`（`2026-12-19T04:02:13.266Z`）；历史条目未改。**未上传云端**；不要再次 stamp（工具会保留已记录时间）。

## 1. 模块划分与文件清单

| 文件 | 作用 |
| --- | --- |
| `script.js` | 核心 `Frontier` 引擎（边界 API、天气水位、移动、桥梁攻防、AI、终局、view/watch、LAN 服务）、游戏 UI（`targetEdge`/热点命中/长按/瞄准与抢修面板/边界图层）、训练适配、教程/图鉴/Dev 日志种子 |
| `geology.js` | 新 UMD 地图生成模块：`chooseGeo`、`plan`、`analyzePlan`、`validatePlan`、几何与连通性工具；Node + `globalThis.PSGeology` |
| `boundary-ui.js` | 新 UMD 纯视觉模块：`renderBoard`（`under/mid/hotspotSvg`）、`renderMinimap`、`buildHotspots`、`hotspotsAt`、`routeInfo`、`bridgeSummary`、`edgeTooltipHTML`、`layerKeys`；无 DOM 查询/无动画 |
| `boundary-ui.css` | 热点、选中描边、路径徽标、`.psb-tip` 与 `.fBridgeTarget` 样式；由 `index.html` 加载 |
| `content-v82.js` | 22 条图鉴（替换 10 个旧 ID + 新增）、29 题、第 13 章 7 节数据、47/48 节文字、`manualFixes`、`referenceNotesFixes`、`mergeArchive`、`evaluateExpect` |
| `tests/geology82.cjs` | 1118 地图独立审计 + 几何/区域/出生点/终局 7 圈/性能 |
| `tests/boundary-core82.cjs` | 边界 API / 路由 / 水声 / 视野脱敏 / 终局 / 旧兼容的 47 项 QA |
| `tests/combat82.cjs` | 打桥/抢修/同轮公式/record 字段 14 项 QA |
| `tests/boundary-ui82.cjs` + `tests/boundary-ui82-demo.svg` | 边界 UI 74 项与演示样张 |
| `tests/content82.cjs` | 内容 3109 断言 + 第 13 章 7 节真实引擎演练 |
| `tests/sim82.cjs` + `tests/sim82-edge-result.json` | 60 局边界 AI 专项（拆桥/抢修统计，0 异常） |
| `tests/sim82-result.json` + `tests/sim82-summary.md` + `tests/sim82-run.log` | 300 局综合 AI 模拟（复用 `sim81.cjs` harness；0 异常、300/300 正常结束） |
| `tests/screenshots82.cjs` + `screenshots/` | 7 张真实运行截图及生成脚本 |
| `tests/release82.cjs` + `tools/build-release.cjs` + `tools/release82.cmd/.ps1` | 增量发布工具、测试、启动器 |
| `MobileHost/assets.py`、`AndroidManifest.xml`、`README.md` | APK 资源打包、8.2.0/80200、新模块与 `engine.html` 先载 geology |
| `RELEASE_NOTES-V8.2.md` / `CHANGELOG-V8.2.md` / `TEST_REPORT-V8.2.md` / `BALANCE_REPORT-V8.2.md` / `MODIFIED_FILES-V8.2.md` | 玩家公告、完整变更、测试/平衡报告、改动清单 |
| `PATCH-README.md` | 由 `tools/build-release.cjs --write-repo-readme` 生成的中文增量上传教程 |

模块加载顺序（`index.html`）：**`geology.js → content-v82.js → boundary-ui.js → script.js`**，并加 `boundary-ui.css`；Node 下 `script.js` 顶部会 `require('./content-v82.js')` 并设置 `globalThis.PSContentV82`；`script.js` 的 `Frontier` 内 `PSGeo` 在 Node 下 `require('./geology.js')`、浏览器取 `globalThis.PSGeology`。离线清单由 `tools/build-update-manifest.cjs` 生成（26 个资源，含 3 个新 JS 与 CSS）。

## 2. 边界核心（最重要）

### 2.1 数据

- `g.edges`: `{[canonicalEdgeId]: {type:'river'|'shoal'|'wood'|'stone', flood?:true}}`；只存非普通边界；不存反向/普通/`broken`。
- `g.bridgeHp`: `{[edgeId]: number}`，可缺省；缺省=最大耐久（木 2 / 石 4）；0=断桥。只在结算后更新，下一轮移动读取。`fieldWork` 统一写入。
- `g.lost`：塌陷格（值=轮次）；边任一端点在 `g.lost` 即 `endpointLost`，不可通行、不可修、不可瞄。
- `g.geo` / `g.geoName` / `g.geoPlan`：`geoPlan` 含 `{geo,geoName,edges,spawns,map,meta}`；`publicGeoPlan` 只输出 `{geo,geoName,meta}`（无 spawns/cells）。
- 旧存档兼容：`legacyTerrain(g)` 当 `g.edges == null` 或边界表空且旧 map 仍有 `river/swell/bridge/broken` 时为真；走 V8.1 旧地形语义并保留旧占格桥退位。`g.rules.geo='legacy'` 是隐藏的旧规则回归夹具开关（`start` 调 `shapeRelief` 并删除边界表），**不在 UI 规则选项/`apply` 允许值中**。

### 2.2 API 要点（均从 `Frontier` 导出）

- `edgeKey(a,b)` 宽松规范化任意两格；`edgeId(a,b)` 验证相邻与合法后返回排序 `q,r|q,r`；`edgeEnds` 接受规范/反向 ID 返回规范 `[a,b]`。
- `edgeInfo(g,idOrA,b?)` / `edgeAt(g,id,atRound?)`：`atRound` 可改变水位（用于预报/最坏/未来）；状态对象 `id,a,b,kind,baseType,hp,maxHp,damaged,broken,passable,cost,blocked,reason,flood,weather,waterLevel,endpointLost`。`kind` 对断桥=`broken`；`baseType` 保持 wood/stone；`reason` 取值 `river|broken|highwater|collapsed|invalid`。
- `meleeConnected`: 同格 true；相邻仅 `kind normal|wood|stone` 且 `passable` 为 true；`shoal`（即使未涨水）false；与 `V82_CONTRACT.md` 定稿补充一致。
- `entry`：先基础地形费，再加 `edgeInfo.cost`；不可通行 Infinity；同格 0。`edgeActionAllowed` 另处理 `slide` 禁浅滩。
- `routes`：客户端/AI 用 `p.knownMap + p.knownEdges + p.bridgeMemory` 构建临时视图；未知落点只在 dash 估算 1 AP，`walk` 用真实 g 逐步重算。`walk` 记录 `p.crossedEdges/p.crossedShoal/p.crossedShoalAt`；`hear`/`listen` 读取 `crossedShoal` 产生方向+模糊距离「水声」，不泄露坐标。
- `waterAt/weatherAt/waterInfo`：`waterInfo(view)` 无 seasons 时优先 `waterLevel/waterNext/waterState`；`waterInfo(g)` 的 labels 见实现（`normal/high/rain/storm/weather/nextWeather/level/next`）。`g.water` 仍为 high 布尔。
- `edgeComponents(g,cells,opts)`：默认当前；`opts.worst`=所有桥失效 + 所有 `flood:true` 浅滩关闭；`opts.round`=指定轮水位；`edgeConnected` 返回最大分量数组。**旧模式** `edgeComponents` 用几何连通；`worst` 时移除旧占格 `bridge` 格。
- `finaleCounts`：`durable`/`passable`/`standing` 是数值；`durableCells/open/live` 是数组。**旧 V8.1 测试/代码若访问 `c.durable.length` 必须改为 `c.durable` 或 `c.durableCells.length`**（`maps81` 已更新）。
- 隐私：`view` 中 `edges`=已知边（静态），`bridgeHp`=已知桥（当前可见取实际，否则 `p.bridgeMemory`，缺省最大）；`history[].edgeHp` **在玩家 view 中被删除**（防隐藏耐久通过回放泄露）；服务端 record / 全局 watch 可有 `edgeHp`。`watch` 限制视角按盟友/玩家已知格过滤 edges 与耐久记忆。

### 2.3 移动、打桥、修桥

- `check` 的桥目标字段：`o.edge`（canonical ID），`o.aim` 必须无值；`a:'shoot'`；`n` 1..burstLimit。范围按 `o.to`（移动落点）到任一桥端最小距离 ≤ `aimRange(g,'shoot')`。只有普通单点预测：`!sentry&&!volley&&!rush&&!cast&&!aim`；须已知（端点任一见过的 p.seen）且未断、端点未塌、非本轮 due 预告、不在冷却。
- `fieldWork`：bridge 逻辑放在 `if(g.mode!=='free')return` 之前，所以 team/coop 若有桥也可用（正常新地图 coop 无桥）；旧非桥石工仍只在 free。
- 打桥：每发 `n` 真实扣耐久；`p.edgeHit`、`p.edge`、`p.note`；不写 hitBy/directHit、不调用 prediction、不扣 charged/不触发人物收益；`record.units[].edge/edgeHit`、`record.edgeHp` 记录；`p.predictAt=round+3` 在 resolve 中设置。
- 修桥：`workTarget(g,p,'repair',eid)` 校验端点、受损/断、未塌、非 due/hasten；`workFee(g,o)` 木 1/石 2/旧碎石 1；`fieldWork` 汇总 `repairBy`/`edgeDamage`：`next=max(0,min(max,(repaired?max:before)-dmg))`，写 `g.bridgeHp[eid]`；每名抢修者各付自己的 `o.cost`。同轮多人修只一次；同轮修+打顺序无关；过桥后炸桥不回退。
- 旧占格桥逻辑仍保留在 `fieldWork` 的 `w` 分支和 `overlayWorks` 的 `legacyTerrain` 退位块；新边界不触碰 `g.map`。

## 3. 地图生成与开局

- `start(g)`：`g.map=generate(...)` → 非 coop 且 `geo!=='legacy'` 时 `PSGeo.chooseGeo/plan` → 写 `g.map/g.edges/g.bridgeHp/g.geo/g.geoName/g.geoPlan` → `establish(g,big,new Set(geoPos))`（避让出生点）→ hunt echo → `initTide` → 用 `geoPlan.spawns` 作为出生点（长度一致时；否则旧 fallback）。
- `rules.geo`：`random|none|plain|split|triple|citadel|marsh`（`none` 映射 `plain`；UI 只展示 random/none/split/triple/citadel/marsh）；`apply` 校验这些值；`defaults.geo='random'`。`legacy` 仅可测试直接赋值，不在允许列表。
- 所有训练/教学/旧演练开局都显式 `geo:'none'`，否则随机河界会破坏固定演练地图；`riverStage` 每节重铺 plain + 固定 edges/bridgeHp/units；`workshopStart('river')` 使用 `C13.rules`（已含 geo:none）。
- `finale` 7 个候选圈（中心 0,0 与 dist 2 的六个）由 geology 保证最坏连通；不要删中央/汇流处的常开浅滩。`finaleCenter` 仍由 `area()` 公开决定。

## 4. UI 接入点与坑

- `tileMap`：`boundaryRender(g,p,mini,paths)` 返回 UI 模块结果；主图 `land + b.under + over + cracks + path + b.mid + actors + ... + hits + b.hotspotSvg`；小地图 `land + over + b.svg + ...`。`boundaryRender` 当前以 `PSUI.layerKeys(input).all` 整包缓存（≤16 项）；若继续做低功耗优化可改用 `renderWaterLayer`/`renderBridgeLayer`/`renderOverlayLayer` 分层缓存与 mini 单独 key（见 boundary-ui 交付说明）。
- 输入：`edges:g.edges, bridgeHp:g.bridgeHp, waterLevel, weather, vis:g.vis, seen:Object.keys(g.map), lost:g.lost, center, shape, mode:'aim'|'repair'|'off', playerPos:p.pos, scale:boundaryScale(), selectedEdgeId, hotspotIds, preview, route`。
- `boundaryMode`：`shoot & cellAim & single & !recoil`→aim；`stone & (stoneOp repair|auto)`→repair；否则 off。`boundaryIds`：aim 过滤未断/未塌/非预告/已知/在 `dest` 射程内；repair 用 `F.workTarget`；inspect 全部已知桥。
- 热点 CSS 为 `pointer-events:none`（不要改回 all，否则 56px 圆会挡住桥边相邻格，Playwright/真人都无法点到格）。点击与长按统一走 `currentBridgeHits`（`getScreenCTM().inverse()` 世界坐标 + `buildHotspots/hotspotsAt`）；`handleBridgeClick` 和长按回调使用 `nearCellInsteadOfBridge`：**距最近格心 <12 或 格心距+10<桥中距 → 让给地块**，否则桥优先。这样既保 56px 命中区，又能点桥边相邻格。
- `targetEdge` 是新增全局状态；`clearAim`/`aimCell`/`stoneOp`/action 切换会清理；`order(g,p)` 输出 `edge`；`board()` 还原 `p.order.edge` 时 `cellAim=true`。`aimMode` 进入时 clear 会清 targetEdge；点桥热点或桥边由 `chooseBridgeEdge` 设置。点击普通格在 aim 模式调用 `aimCell` 会清 targetEdge。
- 预判面板：`bridgeAimBrief(g)` 产出「弹 ×n · 预计耐久 hp→after / max · 共享预判冷却」；`detail` 也有同样摘要。抢修面板 `.fstone` 小字显示「桥名 → 预计满耐久 · X AP」；`status` 锁按钮显示动态 `/1 AP` or `/2 AP`；`feedback` 也写动态 AP。
- 长按浏览器：`pointerdown` 先起 390ms（正常）或 410ms（aim/repair）`bridgeHoldTimer`；在 normal 模式下若最近格心更近，长按仍交给地块 `previewTile`；桥则 `showBridgeDetail`。多桥重叠 `bridgeChoiceDialog` + `bridgePick:i` 命令。
- 训练：`workshopStart('river')`、`riverStage`、`riverTurn`、`lessonCue` 的 river/earth 分支、`workshops.river` 注册、`results` 的 river 按钮。修改这些后必须重跑 `tests/tutorial.cjs` 与 `tests/content82.cjs`。`riverTurn` 校验 `want` 每个字段相等，再 `F.check`，然后依次 coach/student `F.apply`，**在切下一节前** `evaluateExpect`；第 7 节评估后置 end。
- `why/lessonTip/goal` 依赖 `workshops[training].steps`；注册 `workshops.river` 后自动生效；不要删。

## 5. 测试与命令

### 5.1 Node（无环境变量）

```powershell
$node='C:\Users\梅小正\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
& $node tests/tutorial.cjs
& $node tests/content82.cjs
& $node tests/geology82.cjs
& $node tests/boundary-core82.cjs
& $node tests/combat82.cjs
& $node tests/boundary-ui82.cjs
& $node tests/network-unit.cjs
& $node tests/finale81.cjs
& $node tests/earthworks.cjs
& $node tests/maps81.cjs
& $node tests/mobility.cjs
& $node tests/terrain8.cjs
& $node tests/raid.cjs
& $node tests/rooms.cjs
& $node tests/release82.cjs
& $node tests/sim82.cjs
& $node tests/sim81.cjs --runs=25 --extra=50 --out=tests/sim82-result.json --summary=tests/sim82-summary.md --label='V8.2.0 山河为界'
```

`tests/sim81.cjs` 的旧 `木桥毁/涉水/几何终局连通` 字段不识别边界；新边界使用 `tests/sim82.cjs` 与 `boundary-core82`/`content82`/`geology82`。`sim81` 的 300 局只作整体节奏/异常/AI 异常回归。

### 5.2 Playwright（本环境）

```powershell
$env:NODE_PATH='C:\Users\梅小正\AppData\Local\Temp\ps-pw2\node_modules'
$env:BROWSER_PATH='C:\Program Files\Google\Chrome\Application\chrome.exe'
& $node tests/mobile.cjs
& $node tests/earthworks-mobile.cjs
& $node tests/finale-mobile.cjs
& $node tests/forge-mobile.cjs
& $node tests/motion-mobile.cjs
& $node tests/raid-mobile.cjs
& $node tests/results.cjs
& $node tests/update.cjs
& $node tests/repair.cjs
& $node tests/network-e2e.cjs
& $node tests/online.cjs
& $node tests/spectate.cjs
& $node tests/devhub.cjs
& $node tests/screenshots82.cjs
```

- `tests/screenshots82.cjs` 生成 `screenshots/82-*.png`（1440×900）；它先 Node 端创建真实存档（`ps.front8.solo`）→ 浏览器恢复 → 交互/截图；四模板用「战场预报 → 全图」展示整图。
- 改动 `script.js` 后必须重跑 `node tools/build-update-manifest.cjs`，否则 `update.cjs`/`repair.cjs` 会因哈希不符失败。改动 index 资源/模块必须同步 `tools/build-update-manifest.cjs` 列表。
- Chrome 首次启动偶发时序失败（`motion-mobile` 曾一过一败）；单独重跑通过并纳入最终全量回归。不要在同端口并行跑多个浏览器测试。

### 5.3 已调整的旧测试（防止以后误以为代码坏了）

- V8.1 旧地图/终局夹具（`finale81`、`earthworks`、`maps81`）用 `geo:'legacy'` 或 `geo:'none'` 并删除边界表，走旧地形逻辑；新地图用 `geo` 模板/随机。
- `finale81` 中依赖旧「占格桥强制退位」「占格裂崖」的断言已按 V8.2 规则调整；旧占格桥退位兼容代码仍在 `overlayWorks` 且旧模式测试保留。
- `tutorial.cjs` 通用 workshop 循环排除 river，另加 7 节真实 loop；`earthworks-mobile` 改为真实桥热点与新的手册标题（43 节现为「裂崖、桥梁与边界速览」）；`mobility` 用 `geo:'none'`。
- `maps81` 的 `finaleCounts` 旧数组 `.durable.length` 已改为数值 `.durable` / `.durableCells`。

## 6. 发布、APK 与截图

### 6.1 发布工具

```powershell
cd C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0
& $node tools/build-release.cjs --write-repo-readme
```

- 自动基准：同级 `Pulse-Strike-V8.1.0-baseline`；输出到 `C:\Users\梅小正\Downloads`：`Pulse-Strike-V8.2.0-Full.zip`、`-Patch.zip`、`-Deleted-Files.txt`、`-Version-Notes.md`、`-Patch-README.md`、`-Release-Manifest.json`；并在仓库根生成 `PATCH-README.md`（会列入新增）。
- 工具按内容 SHA-256 比较（忽略 mtime），Full 包含顶层 `Pulse-Strike-V8.2.0/`（默认），Patch 无顶层目录、直接覆盖基准根；删除清单单独给出（Patch 不能表达删除；本次删除清单为空）。验证：Full 解压==当前项目，基准+删除+Patch==当前项目，基准未被修改。排除内部文档/基线/发布产物/临时缓存/密钥。>100 文件会警告（GitHub 网页上传限制）；本次 Full 约 130+ 文件，Patch 约 40 个文件；上传时请按 PATCH-README 分批或使用 git。
- `--dry-run` 可先预览；`--include-internal` 可把内部文档打进包（默认不打）。`tools/release82.cmd`/`.ps1` 是双击启动器。
- 发布物哈希以 `Pulse-Strike-V8.2.0-Release-Manifest.json` 和根 `PATCH-README.md` 为准（本 handoff 写就时打包尚未执行；最终数字以文件为准）。

### 6.2 APK

- 已生成：根 `Pulse-Strike-LAN.apk` 与 `Pulse-Strike-V8.2.0.apk`（同字节，1,050,802 字节）。
- 构建方式（本机）：`MobileHost/assets.py`（必须 `PYTHONUTF8=1`）→ `D:\psbuild\sdk\build-tools\aapt.exe package`（`MobileHost/AndroidManifest.xml` + `res/drawable/launcher.png` + `assets` + `D:\psbuild\sdk\android.jar`）→ Python zipfile 追加 `classes.dex`（复用 `D:\psbuild\work81\dex\classes.dex`，`Host.java` 未变）→ `zipalign -f 4` → `apksigner sign --ks D:\psbuild\keys\alpha3-test.p12 --ks-pass file:D:\psbuild\keys\pass.txt --v4-signing-enabled false` → 复制到根两个文件名。
- 验证：`aapt dump badging` 显示 package `cn.pulsestrike.frontieralpha4`, versionCode `80200`, versionName `8.2.0`, label「焦土战线 · 山河 V8.2」；`apksigner verify --verbose` v2/v3 true；包内 `assets/script.js`、`geology.js`、`content-v82.js`、`boundary-ui.js`、`boundary-ui.css`、`style.css`、`version.json` 与当前项目字节一致；`assets/engine.html` 先载 `geology.js` 再载 `engine.js`；`assets/engine.js` 为 LAN 宿主专用提取（含完整 Frontier 与 `MobileHost/engine.js` tail，不含 UI）。
- 未真机安装/升级/热点/长局测试；更改游戏代码后要重做上述步骤，且 `assets/script.js`/`engine.js` 哈希要重新核对。

### 6.3 截图

`screenshots/82-map-split.png`、`82-map-triple.png`、`82-map-citadel.png`、`82-map-marsh.png`、`82-bridge-aim.png`、`82-bridge-repair.png`、`82-finale-river.png`。均为 1440×900 真实 Chrome 渲染（`tests/screenshots82.cjs` 可重生成）。四模板是「全图」弹窗（已知全部 61 格）；瞄准/抢修是第 13 章第 4/5 节实际 UI；终局是孤城 4 人推进到 R20 的真实状态（12 已塌陷、6 金 2 预告、边界保留）。截图不是概念图。

## 7. 已知限制与后续工作

1. **真实线上/真机未验证**：Firebase 安全规则/事务、Cloudflare `_headers`/部署、APK 真机安装覆盖、公网延迟、热点、WebView 性能、iOS Safari 都需要真实验证；不得把本地模拟写成已通过。
2. **AI 抢修偏保守**（60 局 10 局）：可加收益权重，但每次改动必须复跑 `sim82`+300 局，观察拆修循环和非法指令；当前同边 4 轮冷却。
3. **`sim81` 旧指标**：新边界下其 `木桥毁/涉水` 永远 0，不要错误解读；后续若扩展模拟，可直接读取 `record.units[].edge/edgeHit/repairEdge`、`p.crossedEdges`。
4. **旧 V8.1 测试**：`maps81`/`earthworks` 使用 `geo:'legacy'`；`finale81` 保留旧兼容但已按新规则调整少量断言；它们验证的是旧存档/旧规则，不替代新地图/新边界测试。
5. **低功耗**：未真机测耗电；`boundaryRender` 整包缓存可按 `layerKeys` 分层进一步优化；`boundary-ui` 无动画/帧循环。
6. **文档/版本**：`V82_CONTRACT.md` 是内部契约（已补 §9 实现定稿），发布默认排除；`PATCH_README.md`（下划线）是旧 V8.1 文件，`PATCH-README.md`（连字符）是本次发布指引；不要混用。
7. **上传**：本次未 push；发布工具输出的是本地 zip。GitHub 网页上传有 100 文件限制，Full 包需分批或 git；Patch 若仍超限可按清单拆分，必须保留删除清单（本次为空）。

## 8. 交接检查清单

- [x] `node --check`：`script.js`、`geology.js`、`boundary-ui.js`、`content-v82.js`、`network.js` 等语法。
- [x] `index.html` 加载 3 个新模块 + CSS；`update-manifest.json` 已重建并 `--check` 一致。
- [x] `tests/tutorial.cjs`、`content82`、`geology82`、`boundary-core82`、`combat82`、`boundary-ui82`、`network-unit`、`finale81`、`earthworks`、`maps81`、`mobility`、`terrain8`、`raid`、`rooms`、`release82`、`sim82`、300 局 `sim81` 通过。
- [x] Playwright：`mobile`、`earthworks-mobile`、`finale-mobile`、`forge-mobile`、`motion-mobile`、`raid-mobile`、`results`、`update`、`repair`、`network-e2e`、`online`、`spectate`、`devhub`、`screenshots82` 通过。
- [x] `DEVLOG_SEED` 8.2.0 已 stamp；`version.json` 8.2.0/33；协议 90/91；离线指南 V8.2.0 已重生成。
- [x] APK 静态验签与嵌入资产一致。
- [x] 实际运行截图 7 张。
- [ ] 真实 Firebase/Cloudflare 预发、公网、多真机、真人试玩（需真实环境）。
- [ ] 推送 GitHub / 部署生产（未经用户授权不做）。
