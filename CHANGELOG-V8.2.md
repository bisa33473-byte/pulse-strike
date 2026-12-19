# Pulse Strike V8.2.0「山河为界」更新日志

- 版本：`8.2.0`；build：`20261219-33`；基线：V8.1.0 / `40eda3a`。
- 联机协议：自由/分队 **90**，合作 **91**；`frontier_v6` 根不变，旧 88/89 房间拒绝。
- 发布状态：本地完整项目、增量包、APK 与截图已生成并校验；**未推送 GitHub、未部署线上、未改 Firebase 数据**。

面向玩家的简明公告见 `RELEASE_NOTES-V8.2.md`。本文记录完整工程变更。

## 一、边界数据模型与核心 API

- 新增独立的六边形公共边界层：`g.edges` 只存非普通边界（`river` / `shoal` / `wood` / `stone`，浅滩可带 `flood:true`）；`g.bridgeHp` 存动态耐久，缺省满耐久；`g.geo` / `g.geoName` / `g.geoPlan` 存地理模板与生成统计。
- 新增统一边界接口并从 `Frontier` 导出：
  - `edgeId` / `edgeKey` / `boundaryId`、`edgeEnds`；
  - `edgeInfo` / `edgeState` / `boundaryAt`、`edgeAt`、`edgesAt`；
  - `edgePassable`、`entryEdgeCost`、`meleeEdge` / `meleeConnected` / `canMeleeEdge`；
  - `edgeRepairCost`、`bridgeInfo`、`waterInfo`、`weatherAt`、`waterAt`；
  - `edgeConnected`、`edgeComponents`、`edgeRouteInfo`、`knownEdgeMap`、`playerEdges`、`playerBridgeHp`、`publicGeoPlan`、`edgeStats`、`bridgeMaxFor`、`bridgeHpAt`。
- 稳定 ID：把两个相邻格的 `q,r` 按字符串字典序排序后以 `|` 连接；非法、非相邻返回空；方向无关；不存反向、不存普通边界、不存 `broken`（由动态耐久推导）。
- `edgeInfo` 输出 `{id,a,b,kind,baseType,hp,maxHp,damaged,broken,passable,cost,blocked,reason,flood,weather,waterLevel,endpointLost}`；`reason` 覆盖 `river` / `broken` / `highwater` / `collapsed` / `invalid`。`kind` 对断桥为 `broken`，受损未断仍为 `wood` / `stone`。
- **近身规则定稿**：同格、普通边界、未断木桥/石桥为 true；主河、浅滩（含未涨水浅滩）、断桥、塌陷端点、未知为 false（已同步修订 `V82_CONTRACT.md` 的冲突句）。
- 旧存档兼容：`g.edges` 缺失（或旧回放仍有整格 `river/swell/bridge/broken` 且边界表为空）走 V8.1 旧地形逻辑，旧占格桥仅在该旧模式保留退位；新地图/新对局没有占用整格的河桥。`geo:'legacy'` 仅作为旧规则回归夹具的内部开关，不在规则界面暴露。

## 二、移动、费用与天气

- `entry(g,p,a,b)`：基础地形费（保留松林、机缘、觉醒、移动减免等原逻辑）+ 边界附加费；不可通行 `Infinity`；同格 `0`。
- `routes` 全部按真实边界：`slide` 仅普通边界与完好桥梁（`shoal` / `river` / `broken` 禁用）；`sneak` 可过桥与浅滩并付费；`dash`、`rush`、带移动的装弹/防御/射击/治疗/急救/侦察均同；未知目的地仍只用于疾行估算，`walk` 以真实状态逐步复核并停在该步前。
- `walk` 记录 `p.crossedEdges`、`p.crossedShoal`、`p.crossedShoalAt`；`entry` 在每步重新计算 AP，`p.ap` 不足或边界失效即停。
- 滑铲不能过浅滩；浅滩不可近身地刺；普通/预判/投石/侦察跨河不受阻。
- **水声**：经过浅滩（含潜行、疾行、治疗等任何实际移动动作）的玩家，会被附近看不见他的敌人以「水声」感知；只给方向与近/中/远，不给精确格；`hear`（长局）与 `listen`（快速局）均接入，受 `focused`、`listen`、长夜/暴雨等既有修正影响。
- 水位：`weatherAt` / `waterAt` / `waterInfo`；暴雨或灵能风暴为 `high`；`g.waterLevel` / `g.waterNext` / `g.waterState` 每轮公开，`g.water` 保留布尔兼容。`view` 无 `seasons` 时 `waterInfo(view)` 优先读取 `waterLevel/waterNext/waterState`，与 `view` 字段一致。
- 浅滩费用：正常 2；暴雨 3；灵能风暴 4；`flood:true` 在 high 时 `passable:false, reason:'highwater'`；桥梁恒 0 且不受涨水影响。

## 三、桥梁攻击与抢修

- 预判界面点桥：`order.edge`，`a:'shoot'`，`n` 发，`to` 可原地或移动后落点；仅普通单点预判，拒绝 `sentry/volley/rush/cast/aim` 混用；目标须已知且未断、桥端未塌、不在本轮将塌、在射程内；打桥与人物预判共用 `recoil`（`predictAt=round+3`）与弹药。
- 每发真实扣 1 点耐久；无加伤、无人物伤害、无 `hitBy`、无 `directHit`；不触发击杀/吸血/回血/借机/进攻抵消；不伤区域人物。`record.units[]` 增 `edge` / `edgeHit` / `repairEdge`；record 顶层增 `edgeHp`（轮初耐久）与 `waterLevel`；`view` 顶层增 `edges` / `bridgeHp`；玩家 history 不发送 `edgeHp`，防止隐藏桥耐久经回放泄露。
- 抢修：`a:'stone',work:'repair',aim:edgeId,to:p.pos`；目标可为桥或旧碎石地/断桥；桥须站在端点（`p.pos==a||b`）、受损或已断、两端未塌且本轮不塌；木桥 1 AP、石桥 2 AP（`workFee` 动态），石头照常回 3 AP。
- 同轮多人抢修：每人付 AP，修复只生效一次；同轮抢修+攻击：`next=max(0,maxHp-总伤害)`；无抢修：`next=max(0,current-总伤害)`；跨轮顺序无关。
- 桥伤在移动后统一结算；同轮先过桥再炸桥不退回、不扣血；新断桥下轮才挡路。移除新边界桥的强制转移；仅旧占格桥存档保留旧退位兼容。

## 四、地图生成 `geology.js`

- 新 UMD 模块，Node `require('./geology.js')`，浏览器 `globalThis.PSGeology`；`start()` 在 `generate()` 后调用 `chooseGeo` + `plan`，`establish` 避让所有出生点。
- `chooseGeo({players,radius,seed,requested}) → id`；`none → plain`；显式模板总是允许；`random` 按人数/半径加权并保留无河地图；`plan({radius,seed,geo,players,map,reserved,field}) → {geo,geoName,edges,spawns,map,meta}`。
- 五模板：`plain` / `split`（断流双岸）/ `triple`（三河洲）/ `citadel`（孤城）/ `marsh`（千岛水乡）。仅覆写基础 `plain` 格；保留既有非 plain 地形、中心与保留格；不生成占格河桥。
- 生成不变量：边界规范、相邻、无重复/反向；跨区域邻接均有渡口；每臂至少 1 桥 + 1 常开浅滩；石桥恒少于木桥；全部模板在初始、全桥失效正常水位、全桥失效+高水位封滩、高水位有桥四种连通性均成立；全部 7 个终局半径 3 中心在最坏情形下 37/37 连通；出生点配额差≤1、间距≥3、同区至少 2 个。
- `meta` 只含聚合统计（地区/臂/渡口计数、主题占比、连通性、终局检查、出生点距离等），通过 `publicGeoPlan()` 脱敏后发给客户端，不泄露未探索边的位置。
- 1118 张地图独立审计（5 模板 × 2/3/4/6 人 × 快速/长局 × 地形主题 1–3 × 半径 4–7 + 随机模板扫描），0 失败，约 6.4s。

## 五、终局、裂隙与撤离

- `finaleCounts(g)`：`live` / `open` / `durableCells` 为数组，`standing` / `passable` / `durable` 为数值（另有兼容别名 `durableCount`）；新边界地图的 `passable` 为当前最大连通可通行分量，`durable` 为「全桥失效 + 封滩」最坏连通分量。旧地形模式沿用 V8.1 的 open 全数/去占格桥语义。
- `fracture`：四批、每批 ≤6；候选来自最坏连通主分量；每删一格都验证当前与最坏连通、补上 pending `g.fall`/`g.hasten` 后仍全连通且 ≥14；同轮重复 `prepare` 幂等，不再合并旧预告导致超 6；保持 14 底线。
- `evacuate`：按真实边界分量、避开剩余预告选最大安全区；尽量给多名转移者分配不同落点；不丢单位、不重复、保留 1 点塌陷伤害。
- `makeRift`：只从当前实际主连通、可通行、未预告/震裂/占用/塌陷的格抽取；新地图使用真实边界/水位；旧模式沿用旧 pool。
- 终局地貌不清空河流/桥梁；边记录、耐久、塌陷端点一直保留；`finaleShape` 只改地格。

## 六、AI

- 路线/绕行/桥费全部走统一 `routes/entry`；相邻跨河/跨浅滩不触发地刺；`spike` 目标与预判均校验 `meleeConnected`。
- 根据水位预报：下一轮将涨水且自己会被封滩隔在较小分量时，优先过桥/移到安全分量。
- 拆桥：只在当前可见、可一发/本轮弹药打空、将实际增加敌人到自己的绕行距离、且自己仍有安全退路时选择单点预判；按风格/危险度概率；同边 4 轮冷却，不反复拆修。
- 抢修：站在桥端、确认端点未塌、目标不是本轮将塌、避开自断退路，并比较修复前后到目标/安全区的实际路径收益；断桥/受损桥均会评估；同边 4 轮冷却。
- 隐藏桥耐久只读 `bridgeMemory`，且拆/修动作只对当前可见桥执行，避免以记忆中的旧耐久提交非法指令；60 局专项边界模拟 24 局拆桥、10 局抢修、0 异常；300 局综合模拟 0 AI 异常、0 未完成。

## 七、画面、小地图与交互

- 新 `boundary-ui.js`（~2260 行 UMD 纯函数）与 `boundary-ui.css`。输入为 view 的 `edges` / `bridgeHp` / `waterLevel` / `weather` / `vis` / `seen` / `lost` + 世界坐标中心；输出 `under`（河岸/浅滩/桥）、`mid`（路径跨河徽标/选中描边/耐久预告）、`hotspotSvg`（瞄准/抢修/查看热点），并提供 `renderMinimap`、`layerKeys` 分层缓存键、`routeInfo`、`bridgeSummary` / `edgeTooltipHTML`。
- 河岸沿六边形公共边弯曲绘制，浅滩有踏石/水纹，木桥/石桥有材质、护栏、受损裂纹、断桥残板；涨水有更高水线/封滩标记；记忆桥降透明度并隐藏实时耐久。
- 主图 `land + under + over ... + mid + actors ... + hotspots`；小地图在 `over` 后插入 `renderMinimap`，按已知格显示所有已知边界。
- 交互：预判/抢修模式生成 56px 等效热点但 `pointer-events:none`，由坐标命中与格心距离仲裁；已通过真实手机视口自动化（桥边相邻格可正常点、桥心可瞄准、抢修 2 AP）。
- 预判面板在选中桥梁时明确显示「桥梁目标 · 木桥/石桥 当前耐久 → 预计耐久 / 最大耐久 · 共享预判冷却」；抢修面板显示桥名/现状/预计满耐久/AP；锁按钮动态显示 1/2 AP。长按桥梁弹出详情（状态、耐久是否当前可见/记忆、通行、抢修条件）；重叠多桥时弹二次选择。
- 状态显示：战场简报/预报加入本轮与下轮水位、涨水浅滩费用；小地图/终局简报同步显示「涨水/下轮涨水」；小地图/全图/终局说明沿用已知格脱敏。

## 八、教程、图鉴与内容

- `content-v82.js`：22 条新增/替换图鉴（16 个必需主题 + 地图总览 + 石工/石头/终局/断层/裂隙更新），合并后共 126 条；29 道新小测（总计 68 道）；文字教程 48 节（新增 47 规则总览、48 第 13 章实操）；`manualFixes` 更新旧 24/43 节；`referenceNotesFixes` 更新 `riverLayout` 适用条件；`mergeArchive` 幂等且保留旧条目顺序。
- 第 13 章「河桥七练」7 节：固定 8 边河链、固定种子 820013、7 个固定局面与 `orders/coach/expectBefore/expect`；通过 `riverStage`/`riverTurn` 接入 `workshopStart/workshopTurn`，轮到第 13 章会自动出现在训练目录；实测 7 节所有断言通过，末态 `state='end'`、`result` 含「河桥七练」。
- 旧 11 章（earth）与 12 章（finale）实操迁移到边界：earth 的桥改为 `2,0|3,0` 边、浅滩 `1,0|2,0`、抢修木桥 1 AP；finale 的疾行步用 `1,0|2,0` 木桥 + `2,0|3,0` 浅滩 5 AP。旧 44/46 节文字教程自动跟随步骤更新。
- 离线指南 `Pulse-Strike-V6.7-Guide.txt` 重新生成：48 节 / 126 项 / 68 题 / 13 章 72 步。

## 九、协议、版本、缓存与发布

- 协议：`create`、`protocolFor`、`network.js` fallback 同步为自由/分队 90、合作 91；`tests/network-unit.cjs` 覆盖 90/91 与 88/89 拒绝。
- 版本：`version.json` 8.2.0 / build 20261219-33 / notes「山河为界…」；`index.html` 标题、`__PS_APP_VERSION__`、资源 query；`pwa.js`、`updater.js`、`network.js`、`account.js`、`social.js`、`sw.js`、`network-diagnostics.js`、`devhub.html`、`README.md`、`update-manifest.json` 同步。
- `DEVLOG_SEED` 顶部新增唯一条目 `ai-820-river`（8.2.0），先以 `createdAt:null,updatedAt:null` 占位，再运行 `tools/stamp-devlog.cjs` 写入实际生成时刻 `2026-12-19T04:02:13.266Z`；历史条目未改。未上传云端。
- `index.html` 加载顺序：`geology.js → content-v82.js → boundary-ui.js → script.js`，并加 `boundary-ui.css`；`update-manifest.json` 26 个资源含 3 个新模块与 CSS；SW 继续按清单逐文件校验缓存。
- 增量发布工具 `tools/build-release.cjs`：零依赖 Node、按内容 SHA-256 差异（忽略 mtime）、目录或（可选）git 基线、Full/Patch zip、删除清单、验证清单、中文 `PATCH-README.md`、超过 100 文件告警、完整-基准往返字节验证；Windows 启动器 `tools/release82.cmd` / `.ps1`；测试 `tests/release82.cjs` 41 项。
- Android：`MobileHost/assets.py` 纳入新模块与边界 CSS；`engine.html` 先加载 `geology.js` 再加载 `engine.js`，LAN 宿主服务端与前端共享同一地图/边界引擎；`AndroidManifest.xml` 8.2.0 / versionCode 80200 / label「焦土战线 · 山河 V8.2」；APK 沿用 `cn.pulsestrike.frontieralpha4` 与既有测试签名，生成 `Pulse-Strike-LAN.apk` 与交付副本 `Pulse-Strike-V8.2.0.apk`，静态验签与嵌入资产哈希通过；未真机安装。

## 十、测试与遗留

- 新增：`tests/geology82.cjs`（1118 地图）、`tests/boundary-core82.cjs`（47 项）、`tests/combat82.cjs`（14 项）、`tests/boundary-ui82.cjs`（74 检查）、`tests/content82.cjs`（3109 断言）、`tests/sim82.cjs`（60 局边界 AI）、`tests/release82.cjs`（41 项）、`tests/screenshots82.cjs`（实际截图，7 张）。
- 扩展：`tests/tutorial.cjs` 加入第 13 章 7 节与 48 节/72 步校验；`tests/network-unit.cjs` 改 90/91 与 8.2.0；V8.1 旧规则夹具显式 `geo:'legacy'`/`'none'` 以隔离新随机地理；`finale81` 移除被新规则取代的占格桥强制退位/占格裂崖依赖，保留旧存档兼容测试。
- 300 局综合模拟、60 局边界 AI 模拟、全部 Node/Playwright 回归结果见 `TEST_REPORT-V8.2.md` 与 `BALANCE_REPORT-V8.2.md`。
- 已知限制见 `TEST_REPORT-V8.2.md`：无真实 Firebase/公网/真机验证；`sim81` 旧「木桥毁/涉水」字段只认占格地形，新边界数据由 `edge`/`edgeHit`/`repairEdge` 与 `sim82` 统计；AI 边界修桥在部分对局仍偏保守；真实玩家平衡与移动端热点手感需要真人复测。
