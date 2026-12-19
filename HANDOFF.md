# V8.0.0.4 稳链更新 · Alpha 4 接力文档（当前）

> 历史文档：本文件记录 V8.0.0.4「稳链更新」阶段。当前交付版本为 V8.1.0「绝境争锋」，请优先阅读 `HANDOFF-V8.1.md`、`TEST_REPORT-V8.1.md` 与 `BALANCE_REPORT-V8.1.md`；文中 86/87、8.0.0.4 与 Alpha4 APK 描述保留为历史。

最后更新：2026-12-18（Asia/Shanghai）。状态：**已在本地完成并打包，尚未推送 GitHub、未部署上线**；本工作区 8.0.0.4 不应称为已发布。Alpha3 的 8.0.0.3 仍保存在 `Downloads\Pulse-Strike-V8-Alpha3` / zip，未被覆盖。

## A. 本轮目标与边界

用户要求继续优化：P0 自动更新/卡住/救援页，P1 Firebase 实时同步/断线重连/数据量，P2 诊断与 CDN。**不得改玩法数值、地图规则、战斗机制、美术风格**。本轮确实没有改 `Frontier` 引擎规则、地图生成、AI、教程内容或美术；`script.js` 只改网络运输接线和刷新边界（见 `NETWORK_CHANGES.md`）。

## B. 当前版本与交付物

- 版本 `8.0.0.4`，build `20261218-31`，notes「稳链更新：自动更新与实时联机」。
- 联机协议 **86/87**（free/team=86，coop=87），新根 `frontier_v6`；不能与 Alpha3 及更早版本混房。
- 交付（位于 `Downloads`，由工作区 `C:\Users\梅小正\Downloads\Pulse-Strike-V8-Alpha2` 生成）：
  - 完整项目 zip：`Pulse-Strike-V8-Alpha4.zip`
  - 相对 8.0.0.3 的网络/更新补丁 zip：`Pulse-Strike-V8-Alpha4-NetworkPatch.zip`（只含改动/新增文件 + 说明，需基于 Alpha3 应用；不能单覆盖 APK/存档）
  - 单文件预览：`Pulse-Strike-V8-Alpha4-Preview.html`（内联全部最新脚本/样式/资源/APK；不依赖 SW/网络更新）
  - 报告/指南：本工作区 `NETWORK_CHANGES.md`、`NETWORK_TEST_REPORT.md`、`REPAIR_GUIDE.md`、`DEPLOYMENT.md`、`TEST_REPORT.md`、`MERGE_GUIDE.md`。

## C. 做了什么

1. **自动更新系统重做**：新增 `updater.js`（单一状态机、真实进度、安全切换、重载防循环）+ 重写 `sw.js`（逐文件下载→写入→读回 SHA-256 校验；失败保留旧版和已完成文件可续传；`__ps_progress__`/`__ps_meta__` 日记；`frontier_v6` 无关的版本隔离抓取；旧缓存 `legacyMigration` 自动 skipWaiting 迁移）。新增 `update-manifest.json` 和 `tools/build-update-manifest.cjs`。
2. **PWA 精简**：`pwa.js` 只保留启动加载、离线提示、安装、存档迁移与管理弹窗；旧 `isCheckingUpdate`/`isForceUpdating`/`forceClearAndReload`/5 分钟冷却/固定后台轮询全部移除；更新按钮由 updater 统一派生。
3. **救援页**：新增独立 `repair.html`；Cloudflare Pages `functions/api/hub.js` 在 HUB/密钥检查前处理 `GET /api/hub?repair=1`，直接返回 HTML（不 302）。真实旧 V7.0.0/V8.0.0.2 SW 证明 `/repair.html` 会被旧 SW 拦截；`/api/hub?repair=1` 绕过并升级成功。GitHub Pages 限制与手工方案见 `REPAIR_GUIDE.md`。
4. **实时联机**：新增 `network.js`（`window.PSSync`）：初始 REST CAS，实时健康后 SDK `runTransaction`；根节点实时监听；聊天独立 `c` + push；gzip 状态 `PSGZ1:`；自动降级 REST 轮询/CAS/退避；`.info/connected`、`retry()`、诊断计数。`script.js` 的 `exchange/poll/enter/refresh/spectateStop/spectateTick/visibilitychange` 接线到 PSSync，LAN `POST /frontier` 不变。
5. **网络诊断**：新增 `network-diagnostics.js`（Shadow DOM 浮窗、自动避让、绿/黄/红/灰、应用请求耗时明确标注非 Ping、重试、房间/轮询/降级/错误信息）。
6. **CDN/部署**：新增 `_headers`；`version.json`/`update-manifest.json`/`sw.js`/`repair.html` no-store；带版本 query 的资源由 SW 版本缓存隔离；详见 `DEPLOYMENT.md`。`functions/api/hub.js` 与 `_routes.json` 保留反馈 API。
7. **APK**：`MobileHost` 加入新模块；包名 `cn.pulsestrike.frontieralpha4`、8.0.0.4 / 80004、标签「焦土战线 · 稳链 Alpha4」；新 `Pulse-Strike-LAN.apk` SHA-256 `91e2dd825a305732d7f1b366883187d67aac5c53bfb7eb8abdb01dfc4799a48b`；v2/v3 签名验证通过（本地测试密钥，不在包内；未真机安装）。

## D. 测试状态（真实执行，详见 `NETWORK_TEST_REPORT.md`）

- `tests/update.cjs`：首次安装 22 文件校验、离线 reload、升级 8.0.0.5、拒绝降级、404 7/22 续传 reused=7、正文挂起 timeout 21/22、对局中延迟、下载中 reload — **全部通过**。
- `tests/repair.cjs`：真实旧 V7.0.0 / V8.0.0.2 的 `/repair.html` 拦截、`/api/hub?repair=1` 修复、旧 pwa 自动迁移 — **全部通过**，localStorage 保留、旧缓存清理。
- `tests/network-unit.cjs`：**22/22**。
- `tests/network-e2e.cjs`：3 人实时加入/并发聊天/同时锁定（本地 73–78ms）/隐藏信息；SDK 失败自动降级；离线→在线补拉；诊断绿/黄 — **全部通过**。
- `tests/network-bench.cjs`：本地 50/200/500/1000ms 人为延迟下实时 vs 1350ms 轮询；结果与注意事项见报告（高延迟下 fake SDK 的 3× 放大，不能外推真 Firebase/公网）。
- 原回归 15 个脚本由 `TEST_REPORT.md` 记录；`online.cjs`/`spectate.cjs` 已迁移到 frontier_v6 mock（玩法断言保持）。
- **未验证**：真实 Firebase 项目/安全规则、真实 Cloudflare Pages Functions/`_headers`、真实公网延迟/丢包、iOS/安卓真机、旧主屏幕图标更新。不可把本地 fake SDK/本地 SW 结果当成线上已通。

## E. 下一步（给下一个接手者）

1. 按 `DEPLOYMENT.md` 在**预发**先部署 Cloudflare Pages（或临时测试项目）：确认 `/api/hub?repair=1` 返回 HTML、`/version.json` 无缓存、`env.ASSETS` 正常；真实 Firebase 项目为 `frontier_v6` 配置与 `frontier_v5` 相同的规则，先拿测试房验证 SDK 实时/事务/断线，再放量。
2. 按 `MERGE_GUIDE.md` 合并（若与玩法分支并行），重新 `node tools/build-update-manifest.cjs` 并重跑 `tests/update.cjs`、`tests/network-e2e.cjs`、`tests/online.cjs`。
3. 真机验收：iPhone Safari 主屏幕 PWA 首次安装/升级/后台挂起恢复；安卓 Chrome/旧 Alpha3 自动迁移；Cloudflare `api/hub?repair=1` 在旧版中实际打开；真实 2–3 人跨网络联机与观光。
4. 未做：真实公网丢包注入、真实 SDK 连接假死、旧 `frontier_v5` 数据清理策略、`c` 节点长期裁剪/TTL、跨域名存档引导（现有备份导入仍可用）。
5. 不要覆盖 `Downloads\Pulse-Strike-V8-Alpha3*` 或线上旧版本；若需回滚线上，发布更高修复版本（8.0.0.5）而不是删 sw/manifest（详见 `DEPLOYMENT.md` 第 7 节）。

---

# V8.0.0.3 山河易势 · Alpha 3 接力文档（历史，保留）

最后更新：2026-12-18（Asia/Shanghai）。状态：**已在本地完成并打包，尚未推送 GitHub、未部署线上**；请勿把本地 8.0.0.3 说成已发布。

## 1. 基线来源与继承关系

- 起始工作区为 `C:\Users\梅小正\Downloads\Pulse-Strike-V8-Alpha2`，与 `Pulse-Strike-V8-Alpha2.zip` 逐文件一致；GitHub `bisa33473-byte/pulse-strike` 的 `main` 当时为 `313280f0030b326a0ef75b4759863d39b4468382`（`8.0.0.2`，`Add files via upload`），文件 Blob 哈希与本地一致。
- 原始稳定基线是 `Pulse-Strike-V7.1.zip`，在 `Downloads\Pulse-Strike-V7.1` 完整保留，没有覆盖；Alpha1 / Alpha2 的成果（破碎终局、石垒、拆废墟、林火/浓烟）也全部保留。
- 本轮从 Alpha2 断点继续，不改写旧模式、不重写引擎。只扩展自由混战；分队和三人讨伐不生成新地形，保持旧规则。
- 本阶段版本：`8.0.0.3`，构建号 `20261218-30`。联机协议：自由/分队 `84`，合作 `85`；Alpha1/Alpha2 的 `82/83` 会被拒绝，必须全员同一 Alpha3 版本新建房间。单机存档继续使用 `ps.front8`，旧存档不删除；旧局地图没有新地形，新开一局才有。
- 本轮没有推送或部署。交付物在 `Downloads`：`Pulse-Strike-V8-Alpha3.zip`、`Pulse-Strike-V8-Alpha3-Preview.html`；包内 `Pulse-Strike-LAN.apk` 已重建。

## 2. 已完成阶段

- Alpha1：自由混战终局 37→31→25→19→14、两轮预警、连通塌陷与 AI 撤离。
- Alpha2：自由混战石垒、预判拆废墟/石垒、林火→浓烟→焦土与一次顺风蔓延、雨天消烟、石工耐久/视野记忆、第 10 章实操。
- **Alpha3（本轮）「地脉改道」**：
  - 每张自由混战地图在中心/出生点外生成一条 4 格浅河（其中 1 格为木桥）和两格相邻裂崖；保证可通行区域连通，去掉木桥后仍能沿浅河绕行；每局固定 1 桥、2 裂崖、至少 3 格浅河。分队/讨伐不生成。
  - 浅河：进入 2 AP、河中移动 1 AP；长局 `rain`/`storm` 天气改为涨水河，进入 3 AP、河中移动 2 AP，天气结束恢复。`eventName` 显示「涨水河」。
  - 木桥：进入 1 AP；预判中心累计 2 发 → 下轮断桥（不可通行）。断桥生效前把站在桥上的人退到近处可通行格（不扣血）。断桥可由相邻玩家用石头→抢修，原地另付 1 AP，下轮恢复木桥并回满 2 耐久。
  - 裂崖：不可通行且阻挡视线；预判中心累计 2 发或相邻玩家用石头→震裂（另付 1 AP）→ 下轮塌成碎石地，打通道路和视线。普通选人射击、邻格散射、路径拦截和警戒不计；裂崖不提供石头护盾。
  - 石头动作子菜单：选择「石头」后出现「自动 / 筑垒 / 抢修 / 震裂」，不增加第 11 个基础动作键。自动模式点相邻裂崖或金 2 预告格时震裂，其他情况保持旧行为；抢修处理身边一格碎石地和断桥；震裂处理身边一格裂崖或下轮将塌的预告格。施工需原地、另付 1 AP；石头仍回 3 AP，净回 2 AP；不能与疾行/预判组合。每轮每人只能做一次主要动作。
  - 预告加速：终局金 2（`fall.due===round+1`）可被相邻石头震裂，本轮末就塌，站上面的人照常扣 1 血并转移；该格从本批预告移除，其余按时；`g.standing` 同步。红 1 不能再加速。若该格同时是裂崖，**预告优先**：金 2 直接提前到本轮末成断层（不会先变碎石地），红 1 不可震裂；同一轮多人选同一格时只塌一次，但各自仍付 1 AP。普通非预告裂崖被同时震裂也只变一次碎石地。
  - AI：会按浅河/涨水河成本选路、避让裂崖/断桥、用石头震裂裂崖或预告格、抢修废墟/断桥；部分风格会用预判拆木桥或补刀残血裂崖（新增 `terrainPredictionAttempts` 指标）。AI 仍只使用可见/已知信息，不使用玩家指令。
  - 表现：裂隙/桥/水/山崖静态 SVG 美术；受损结构显示裂纹和剩余耐久；石工模式按钮、目标金框、状态提示、图鉴与长按说明；`buildings` 仅在视野内返回精确耐久。石工完成后的下一轮会自动清掉失效的旧目标/模式，避免停在不可用的「震裂/抢修」状态。
  - 教程与图鉴：44 节文字教程、110 项图鉴、32 道题、61 步实操；新增第 43 节「裂崖、木桥与浅河」与第 44 节「实操 11　裂崖开路、断桥与抢修」；图鉴新增石工子菜单、浅河、涨水河、木桥、断桥、裂崖，并更新石头条目；总览顺序按章节号排序。终局保留圈内新地形但圈心仍按模板改造；预告与裂崖重叠时以预告为准；暴雨时已见过的河格记忆同步为涨水河。
  - 联机/存档：协议 84/85；`view.buildings` 扩展到 `cliff`/`bridge`；历史快照加入 `work`、`sentry`、`workTarget` 便于回放和模拟；断桥退位在下一轮 `prepare` 的 `overlayWorks` 内完成；`view.water` 只带公开的涨水标记；所有客户端由同一引擎结算。
  - 安卓：用 JDK17 + Android build-tools 35.0.0 + platform android-35 重建 APK，新包名 `cn.pulsestrike.frontieralpha3`、标签「焦土战线 · 山河 Alpha3」，v2/v3 签名校验通过；新包名可与 V7.1 和 Alpha2 并存，但 8787 端口只能由一端占用。**密钥不在包内**，只放在本机 `D:\psbuild\keys`（不随包分发）；换签名后旧 Alpha3 测试包需卸载。未在真机安装，见第 6 节。
  - 单文件预览由 `tools/preview8.py` 生成：`Downloads\Pulse-Strike-V8-Alpha3-Preview.html`，内嵌最新脚本/样式/APK/资源，可直接离线打开。

## 3. 修改与新增文件

- 引擎/界面：`script.js`、`style.css`
- 版本/离线/服务：`version.json`、`index.html`、`sw.js`、`pwa.js`、`account.js`、`social.js`、`devhub.html`、`DevHub-使用说明.md`
- 文档：`README.md`、`CHANGELOG-V8.md`、`DEVELOPMENT_PLAN.md`、`TEST_REPORT.md`、`HANDOFF.md`、`Pulse-Strike-LAN-Guide.txt`、`Pulse-Strike-V6.7-Guide.txt`（`node tests/tutorial.cjs --write-guide` 重新生成）
- 安卓：`MobileHost/AndroidManifest.xml`、`MobileHost/build.sh`（UTF-8 兼容）、`MobileHost/README.md`、`Pulse-Strike-LAN.apk`
- 工具：`tools/preview8.py`（支持输出路径参数与显式 UTF-8）
- 测试：`tests/tutorial.cjs`（加入第 11 章实操检查）；新增 `tests/earthworks.cjs`、`tests/earthworks-mobile.cjs`、`tests/sim8.cjs`、`tests/sim8-result.json`、`tests/sim8-alpha2-result.json`
- 未改：`assets/`、`vendor/`、`functions/`、`MobileHost/Host.java`、`MobileHost/assets.py`、`MobileHost/engine.js`、稳定版 V7.1 目录。

## 4. 核心函数与数据结构

- `Frontier.terrains` 新 key：`river`、`swell`、`bridge`、`broken`、`cliff`。`blockedTile(t)` 把 `chasm/peak/cliff/broken` 视为不可通行；`effectiveTile(g,k)` 优先读 `g.works[k].type`（已安排下轮生效的地形），用于 `fracture` 与 `evacuate` 的连通判断。
- `shapeRelief(g)`：开局在自由混战地图上选地貌。保留 `0,0` 和按 `radius/4` 缩放的 6 个出生点，不占用 `g.base` 的中心/建筑；先找 4 格浅河直线/折线，再放桥；再枚举相邻可通行落点，要求删除两格后所有可通行格仍连通，才放裂崖。严格草甸不足时按「草甸→草甸/松林/废墟→更外圈含圣堂」逐级回退，保证每张自由地图确有 1 桥、2 相邻裂崖、≥3 浅河且连通。审查给出的失败种子 3012243919 与 500 张随机地图已复测通过；正式测试内也有 150 张随机图。`g.base` 保存 `river`/`bridge`/`cliff`。
- `prepare(g)`：本轮 `g.map={...g.base}` 后，自由混战遇 `rain`/`storm` 把 `river` 改 `swell`；终局改造与 `fracture` 之后调用 `overlayWorks`；新地形和旧林火/石垒一起走 `g.works` 覆盖。`entry` 给浅河 2（河内 1）、涨水河 3（河内 2）、木桥 1。循环末尾把已见的 `river`/`swell` 记忆同步为真实水面（仅当实际格仍为 river/swell），让 `view`、AI 和服务端 `routes` 的雨季 AP 一致。
- `check(g,p,o)`：订单新增 `o.work = ''|'repair'|'crack'` 与 `o.aim` 指向相邻目标（必须是已探索、距离≤1）。`workFee(o)` 固定 1 AP，`cost=dest.cost+1`；`to===p.pos`、要求 `o.a==='stone'`、不能疾行/警戒/分配。`workTarget(g,p,work,target)` 判定合法目标：`repair`→`ruins`/`broken`；`crack`→`cliff`（尚未计划成碎石地）或 `fall.due===round+1` 的预告格（相邻）。
- `fieldWork(g,all)`：石头 `work` 写 `w[target]`：修 `ruins→rock(hp2)`、修 `broken→bridge(hp2)`。裂地先看 `g.fall.cells`：金 2 只加入 `g.hasten`（本轮末变断层），红 1 不会通过校验；不在预告中的 `cliff→ruins`，同一目标已被另一人计划成 `ruins` 时第二次不产生效果（不落入预告分支）。预判射击统计 `shots[k]` 后对 `rock/fort/cliff/bridge` 扣 2 点耐久：`rock→ruins`、`cliff→ruins`、`bridge→broken`、`fort` 移除；已计划 `ruins`/`broken` 的不重复计。原有林火与顺风蔓延不变。
- `evacuate(g,all)`：合并 `g.fall` 到期格与 `g.hasten`；标记 `g.lost[k]=round`；被加速格从 `g.fall.cells` 移除；仅落到非塌陷、非阻挡、尽量不在剩余预告上的 `finaleCells`；每个滞留者 `damage++`、`hidden=false`、`fx.fall`；最后更新 `g.standing`。
- `fracture(g)`：按 `blockedTile(effectiveTile(g,k))` 过滤；候选格同时要求原预告集、可通行前集、全图可通行集仍连通；保持 37→31→25→19→14 的公开格数与两轮节奏。
- `overlayWorks(g)`：应用 `w[k]` 到 `g.map`；若断桥生效时有人还在 `bridge`，先退到近处可通行、非涨水、非预告的格（不扣血）并写战报。`view.buildings` 只返回 `vis` 内的 `fort/rock/cliff/bridge` 耐久。`finaleShape` 的 `set()` 会跳过圈心以外的新地形（`river/swell/bridge/broken/cliff`），圈心仍按终局模板改造；`fracture` 继续按 `blockedTile` 保证可通行格连通。
- 引擎导出新增：`blockedTile`、`workTarget`、`connected`、`resolve`、`fieldWork`、`overlayWorks`、`evacuate`，用于测试/独立模拟；联机仍只通过 `Frontier.apply` 接指令。
- 前端石工状态：`stoneOp`（auto/build/repair/crack）、`stoneTarget`、`stoneWork`；`order()` 生成 `work/aim/to`，`cell()` 处理自动识别和显式模式，`feedback()`/`meters()`/`board()` 负责提示与扣费预览；`p.order` 回显时恢复这三个状态，刷新/重连/撤回不丢；`board()` 在轮次推进后自动清掉已失效的施工目标并把 repair/crack 模式收回 auto。教学第 11 章 `workshops.earth` 定义在 `const workshops` 中，`lessonCue`、`tileMap` 的 `cue` 目标指向该步目标格。
- 历史快照：`snapshot()` 新增 `sentry:!!order.sentry`、`work:order.work||''`、`workTarget:work?order.aim:''`；`replay()` 会显示「震裂/抢修 + 目标格」。`g.history` 记录仍由 `snapshot` 与每轮 `changes` 组成，回放保持原格式兼容。
- 天气记忆与事件：`view.water` 只带公开的涨水标记，供 `eventName` 显示「涨水河」，不把 `g.base` 暴露给 UI。

## 5. 已验证（实际运行）

- **15 个自动回归文件全部通过**：`tutorial`、`mobility`、`raid`、`rooms`、`devhub`、`forge-mobile`、`earthworks-mobile`、`mobile`、`motion-mobile`、`online`、`raid-mobile`、`results`、`spectate`、`earthworks`、`terrain8`（详见 `TEST_REPORT.md`）。其中 13 个是 Alpha2 基线回归，2 个是本轮新增。
- 新 `earthworks.cjs` 覆盖：24 张自由地图（2 难度 ×4 人数 ×3 战场）+ 审查失败种子 + 150 张随机地图地貌/连通/无桥绕行；分队/讨伐隔离、协议、浅河/涨水河成本、已见河格的雨季记忆、裂崖视线与开路、木桥/断桥/抢修/桥上退位、碎石地修复、非法石工、预告加速扣血转移、预告与裂崖重叠（金 2 提前变断层/红 1 拒绝）、重复震裂、终局保留 40 局新地形且满足地貌下限、AI 石工（40+40 微试验，当前 25 次震裂/23 次抢修）、迷雾耐久过滤、复盘 `workTarget`。含 150 张随机图后整套约 2 秒。
- 新 `earthworks-mobile.cjs` 在 Chrome 393×852 上真实走通第 11 章 5 步（含石工子菜单、预判拆桥、断桥抢修），并在 393×852、320×568、844×390、1280×800 验证石工菜单、锁定键、无横向溢出；图鉴搜索「木桥」与文字教程搜索「涨水河」通过；没有 pageerror。
- `node tests/terrain8.cjs 20`（160 局固定种子 AI 自由混战）通过；结果见 `TEST_REPORT.md`。新版 `node tests/sim8.cjs 20 60`（160 局基础 + 60 局机缘）与 Alpha2 基线同脚本对照，结果见 `TEST_REPORT.md` 与 `tests/sim8-result.json`、`tests/sim8-alpha2-result.json`。
- APK：`D:\psbuild\work\signed.apk` 复制为包内 `Pulse-Strike-LAN.apk`（857,760 字节，SHA-256 `4b6057f7a6c5439f2fce96a7714ee2d82ba02263a36a152829ae24a85fd13a63`）；`apksigner verify --verbose --print-certs` 返回 `Verifies`，v2=true、v3=true；`aapt dump badging` 显示包名 `cn.pulsestrike.frontieralpha3`、versionName `8.0.0.3`、versionCode `80003`、label「焦土战线 · 山河 Alpha3」；解包对比 `assets/script.js`、`assets/style.css` 与项目区一致。**未在真实安卓设备安装/运行 APK**。
- 单文件预览：`Pulse-Strike-V8-Alpha3-Preview.html`（2,178,480 字节，SHA-256 `061e5a452e8188865b1249f530958d263a0dbf49ad9aab7e54f6afc13f048b12`）；已用 `earthworks-mobile.cjs` 与 `forge-mobile.cjs` 的 `PREVIEW_FILE` 路径在 Chrome 中验证，可离线直接打开；页面内嵌 APK 下载。
- 版本一致性：`version.json`、`index.html`、`sw.js`、`pwa.js`、`account.js`、`social.js`、`devhub.html`、`DevHub-使用说明.md`、`README.md`、`tests/tutorial.cjs` 的 8.0.0.3 检查通过；`DEVLOG_SEED` 新条目 `ai-8003-relief` 已按 `tools/stamp-devlog.cjs` 写入实际生成时间，旧条目原样保留。

## 6. 尚未验证 / 不能声称

- **没有真机**：未在真实安卓手机安装 APK，未测 Android WebView 对 CSS/SVG/触摸长按/双指缩放、低端机帧率和发热；未测私有热点、跨设备热点、Wi-Fi 隔离、iOS Safari、微信内置浏览器。
- 没有连真实 Firebase 云端或外网服务；`online.cjs` 使用本地模拟后端，只验证了协议、视野、聊天、重连、锁定/撤回等逻辑。没有做真实三机联机或断网重连实测。
- 没有做高负载性能/内存/网络吞吐专项剖析；只验证了测试中的手机视口、低功耗 CSS 禁用路径及轻量/丰富粒子选项仍存在，未以真机功耗计判断言。
- APK 未安装，不能保证系统兼容弹窗/权限/状态栏/长时间前台/端口被占的体验；仅验证构建、打包、资源哈希、v2/v3 签名。
- 未测 2/3/4/6 人**真人**平衡；所有平衡统计来自固定种子 AI 模拟，不能当作真人胜率。未测云端/局域网下的新地形跨客户端实际观战演出（仅复用引擎与 view 测试）。
- 同轮多人同时震裂同一格的引擎结果已补测试：都会付 1 AP，但只坍塌/成型一次；未在多人实时 UI 或真人试玩中确认这种重复选择的体验（大厅/房间聊天等真实多端尚未测试）。
- 没有对 Android 13+ 通知权限等做真机验证（本 APK 不发通知）。

## 7. 已知问题、边界与平衡观察

- **无已知阻塞性错误**；最新自动回归全绿。以下是需要人判读的观察，不是已确认 Bug：
  - 环境致死代理指标（`p.damage > 玩家来源合计`）最终一轮 Alpha3 为 224/457=49.0% 仅环境致死、284/457=62.1% 涉及环境；Alpha2 基线同脚本为 214/460=46.5% 仅环境、270/460=58.7% 涉及。Alpha3 比基线高约 2.5/3.4 个百分点（不是上一轮初测的“持平”），可能受终局保留新地形与 AI 行为变化影响，也可能有随机波动；基线本身比例已高，可能来自圈外/风暴/塌陷/裂隙对残血目标的收尾，需要真人试玩决定是否降低环境伤害或增强提示。
  - AI 模拟中石工动作使用率 1.4%（316/22,961 次行动：226 次震裂、90 次抢修）；160 局中拆桥 66 次、裂崖坍塌 179 次。AI 能使用新机制，但主动石工仍偏低；地形风格（style 4）较高，其他风格只偶尔尝试。真人可能更频繁；若希望 AI 对抗更有教学性，可调高 `ai()` 的 `crackChance/repairChance` 与结构预判概率。
  - 机缘模拟仅 60 局（3/4 人各半，随机选核心），每个机缘 19–30 个席位；胜率从 5.3% 到 54.5% 波动很大，不能据此断定强弱，也不要据此改数值。Alpha2 同条件对比见 `TEST_REPORT.md`。
  - `g.fall` 在被全部提前震裂后可能暂时保留 `cells:[]` 到下一个偶数轮；UI 已按 `cells` 处理，`fracture` 下个偶数轮重建，不影响流程。`g.fall` 仍包含 `lost` 格是原有实现，渲染/提示按 `lost` 过滤。
  - 结构耐久仅在本轮视野内通过 `view.buildings` 下发；记忆地形中的旧耐久不会更新。离开视野后看到的是记忆地形，直到再次进入视野；这是原有战争迷雾策略，已保留。
  - 木桥断桥生效时被退位是“最近安全格”，没有选择偏好/方向；沙盒式地形可能让退位落到浅河，涨水轮额外 AP 消耗需留意。引擎测试验证落点非阻挡且连通。
  - 旧 Alpha2 单机存档继续加载不会获得新地貌（旧 `g.base` 无这些格）；要体验 Alpha3 请新开自由混战。旧联机房间因协议 82/83 被拒绝，需全员 84/85 新建。

## 8. 尚未完成 / 下一步

- 第一阶段“动态决赛圈”、第二阶段“可破坏地形与建造”、第三阶段基础林火/浓烟/雨水/浅河联动已完成到 Alpha3 范围。尚未实现：天气潮汐的完整周期系统、地图机关（F4）、双层地下地图（F5）、终局底牌/战争遗迹时间轴（F6）。见 `DEVELOPMENT_PLAN.md`。
- 下一步建议：
  1. **先做真机验证**：安装 `Pulse-Strike-LAN.apk`（新包 `cn.pulsestrike.frontieralpha3`），确认与旧测试包并存；退出所有旧 8787 房主端；一台安卓开热点，两台手机浏览器扫码加入，开一局 3 人快速自由混战；试长局一次暴雨；检查新地形/石工菜单/第 11 章/长按说明/小地图。记录实际设备、系统、WebView 版本与问题。
  2. 让真人试玩后回填 `TEST_REPORT.md`，重点观察环境致死约 49% 是否偏高、AI 石工 1.4% 是否偏低、拆桥/抢修复用是否干扰节奏；若不合适调整数值。
  3. 之后再从 Alpha4（天气潮汐与战场机关）开始：需要重新设计手机操作入口（不新增基础动作键）、统一权威结算与迷雾线索，并补图鉴/教学/测试；不要直接在 Alpha3 存档上硬叠。
- 交接时优先读本文件、`AGENTS.md`、`DEVELOPMENT_PLAN.md`、`TEST_REPORT.md`，再读 `script.js` 的 `Frontier` 段（`shapeRelief`、`fieldWork`、`evacuate`、`ai`、`check` 与前端 `workshops.earth`/`stoneOp`）。

## 9. 构建、依赖与测试命令

本机实际使用环境（均未随包分发，仅记录）：

- Node `v24.22.0`（`README` 原要求 Node 20+）；Playwright 1.57.0 临时装在 `%TEMP%\ps-pw2\node_modules`，通过 `NODE_PATH` 使用；Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe`。
- 打包用 Python 3.12（DSH 自带；`PYTHONUTF8=1`，否则 Windows 默认编码会让 `assets.py`/`preview8.py` 读中文失败）。
- JDK 17：`D:\MCLDownload\ext\jre-v64-220420\jdk17`。
- Android build-tools 35.0.0 与 `android-35/android.jar`：已下载到 `D:\psbuild\sdk`（原始压缩包在 `%TEMP%\ps-android-sdk`）；测试签名 keystore：`D:\psbuild\keys\alpha3-test.p12`（密码文件 `D:\psbuild\keys\pass.txt`，**不随包分发**；生产/长期测试请换自己的 key）。

测试（在项目根执行）：

```powershell
$env:NODE_PATH="$env:TEMP\ps-pw2\node_modules"
$env:BROWSER_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe"
node tests/tutorial.cjs
node tests/mobility.cjs; node tests/raid.cjs; node tests/rooms.cjs
node tests/devhub.cjs; node tests/mobile.cjs; node tests/forge-mobile.cjs; node tests/earthworks-mobile.cjs
node tests/motion-mobile.cjs; node tests/online.cjs; node tests/raid-mobile.cjs; node tests/results.cjs; node tests/spectate.cjs
node tests/earthworks.cjs
node tests/terrain8.cjs 20
node tests/sim8.cjs 20 60   # 160 基础局 + 60 机缘局，约数十秒；固定种子
node tests/tutorial.cjs --write-guide   # 改教程文字/数值后再生离线指南，再跑 node tests/tutorial.cjs
```

- Playwright 未安装时：`npm install playwright`（或把 `playwright` 安装到任意 `node_modules` 并设 `NODE_PATH`），并设 `BROWSER_PATH` 指向 Chrome/Chromium 可执行文件。
- 单文件预览（在项目根）：`$env:PYTHONUTF8='1'; python tools/preview8.py ..\Pulse-Strike-V8-Alpha3-Preview.html`。可用 `PREVIEW_FILE=... node tests/earthworks-mobile.cjs` 验证预览。
- 版本更新：先改 `version.json`，同步 `index.html`、`sw.js`、`pwa.js`、`account.js`、`social.js`、`devhub.html`、`README.md` 与 `DEVLOG_SEED` 顶部；在 `DEVLOG_SEED` 新增 `createdAt:null,updatedAt:null` 的 AI 初稿，然后运行 `node tools/stamp-devlog.cjs` 一次；保留旧 `ai-8002` 等条目和旧版本记录。
- Android APK（Linux 参考）：`cd MobileHost && TOOLS=/abs/build-tools JAR=/abs/android.jar KEY=/abs/your.p12 PASSFILE=/abs/pass.txt bash build.sh ..`。本机无 `bash`，用等价步骤手工构建：`PYTHONUTF8=1 python assets.py <game> <work>/assets` → `javac -encoding UTF-8 -source 8 -target 8 -cp android.jar -d classes Host.java` → `d8 --lib android.jar --min-api 26 --output dex classes/.../Host.class` → `aapt package -f -M AndroidManifest.xml -S res -A assets -I android.jar -F app.apk` → 把 `classes.dex` 加入 APK → `zipalign -f 4` → 用 JDK17 的 `apksigner.jar sign`（v4 关闭）→ `apksigner verify --verbose --print-certs`。`aapt.exe` 无法处理含中文的路径，构建临时目录和 SDK 需放在纯 ASCII 路径（本机为 `D:\psbuild`）。APK 内含 `assets/engine.js`（Frontier 提取 + `MobileHost/engine.js` 包装）与 HTML/样式/图标；改 `script.js` 后必须重打 APK。
- 单文件预览与 APK 均在 `Downloads` 交付；`Pulse-Strike-V8-Alpha3.zip` 不应包含 `node_modules`、测试临时脚本或 `D:\psbuild` 的密钥。

## 10. 打包与下一模型接手

- `Downloads\Pulse-Strike-V8-Alpha3.zip` 是完整阶段包；推荐解压到全新目录（不要覆盖 Alpha2）后先读本文件与 `AGENTS.md`。`Pulse-Strike-V8-Alpha2.zip` 和 `Pulse-Strike-V7.1.zip` 保留用于回退；仓库当前远端仍是 Alpha2，未经用户明确要求不要推送或部署。
- 若后续继续：先跑 `node tests/tutorial.cjs`、`node tests/earthworks.cjs`、`node tests/earthworks-mobile.cjs` 确认环境；再按第 8 节从 Alpha4 开始，新的阶段结束后更新 `HANDOFF.md`、`DEVELOPMENT_PLAN.md`、`TEST_REPORT.md`、`CHANGELOG-V8.md`，并生成新阶段 zip/预览/APK；不要重复实现已验证的 Alpha3。
