# Pulse Strike V8.2.0「山河为界」测试、模拟与验收报告

生成日期：2026-12-19（Asia/Shanghai）  
环境：Windows，Node v24.22.3；Playwright + 本机 Chrome（`C:\Program Files\Google\Chrome\Application\chrome.exe`）；无真实 Android 设备、无公网/真实 Firebase/Cloudflare。

## 0. 结论

- 新边界核心、战斗、地图生成、内容、UI、更新/缓存、联机传输、旧规则兼容均通过本地自动化与本地 Chrome 模拟。
- 300 局 AI 综合模拟全部正常结束（300/300），AI 异常 0、setup 异常 0、无进展 0、超时 0；60 局边界 AI 专项中 24 局主动拆桥、10 局抢修、0 异常。
- 7 张要求中的截图全部由真实 `index.html` + 真实引擎状态经 Playwright 在 Chrome 中渲染；未使用概念图。
- **未做**：真实 Firebase/Cloudflare 预发、公网跨网络、真实 Android 手机安装/覆盖升级/热点/长时低功耗、真机触摸手感与真人平衡复测；本版本未推送、未部署、未改线上数据。

## 1. 自动化测试结果

### 1.1 新增 V8.2 测试

| 命令 | 结果 | 覆盖 |
| --- | --- | --- |
| `node tests/geology82.cjs` | 通过：1118 张地图，0 失败；1118 次 `plan()` 约 6.4s | 5 模板 × 2/3/4/6 人 × 快速/长局 × 主题 1–3 × 半径 4–7；独立 BFS/几何/区域/出生点/连通性/终局 7 圈审计；确定性；性能 |
| `node tests/boundary-core82.cjs` | 通过：47 passed，0 failed | `edgeId` 规范/无向/非法；`edgeInfo` 全状态；费用 2/3/4；`entry`/`routes`/`walk` 与滑铲/潜行/疾行/治疗；浅滩近身与跨河射击；水声（hear/listen）；view/watch 脱敏与记忆；旧存档兼容；90/91 与旧 88/89 拒绝；终局/裂隙/撤离 |
| `node tests/combat82.cjs` | 通过：14 passed，0 failed | 打桥每发 1 点、弹药+共享冷却、非法组合拒绝、已知但不可见目标真实结算、多人伤害相加、木/石桥抢修、多人抢修、同轮修+打公式与顺序无关、过桥后炸桥不退回、无人物收益、record `edge/edgeHit/repairEdge/edgeHp` |
| `node tests/boundary-ui82.cjs` | 通过：74 checks，约 250ms；输出 `tests/boundary-ui82-demo.svg` | 河岸曲线/浅滩/木石桥/受损/断桥/封滩状态、SVG 合法性、确定性、热点 ≥56px CSS 等效、`layerKeys` 分层缓存、minimap、路径徽标、提示框 |
| `node tests/content82.cjs` | 通过：3109 assertions | 22 图鉴、29 题、48 节/72 步文本、旧 archive 链接、第 13 章 7 节真实引擎 `expectBefore/expect` 与 `F.view`、浅滩 melee 统一 false、`manualFixes`、`referenceNotesFixes` |
| `node tests/sim82.cjs` | 通过：60/60 正常结束，0 异常；24 局拆桥（33 次/66 发/22 桥被毁），10 局抢修（11 次） | 4 模板 × 2/3/4 人 × 快/长 × 5；真实 AI；从公开 history 统计 `edge/edgeHit/repairEdge` |
| `node tests/release82.cjs` | 通过：41 tests | 新增/修改/删除/重命名内容哈希、mtime 忽略、排除、Full/Patch 往返验证、100 文件告警、增量 README、更新清单预检、启动器 |
| `node tests/screenshots82.cjs` | 通过：7 张截图；无页面异常 | 真实保存->浏览器恢复->渲染；四模板全图、桥头瞄准、断桥抢修、终局河桥 |

### 1.2 旧规则与回归（Node）

以下全部通过：

- `node tests/tutorial.cjs`：**48 sections, 126 entries, 68 questions, 72 steps OK**；`V8.2.0 release notes and guide OK`。已用 `--write-guide` 重新生成离线指南。
- `node tests/network-unit.cjs`：22 passed，0 failed（协议 90/91、版本 8.2.0、旧 88/89 拒绝）。
- `node tests/finale81.cjs`：34 passed，0 failed（旧存档/旧规则夹具使用 `geo:'none'` + 无边界表旧地形模式；保留旧占格桥退位兼容与 V8.1 终局/裂隙回归）。
- `node tests/earthworks.cjs`：All earthworks checks passed（夹具显式 `geo:'legacy'`，验证旧规则/旧占格桥/裂崖/石工）。
- `node tests/maps81.cjs`：All maps81 checks passed（504 张旧河川地图 + 固定复现，`geo:'legacy'`；按新 `finaleCounts` 数值契约更新旧测试 5 处断言）。
- `node tests/mobility.cjs`：通过（夹具 `geo:'none'`）。
- `node tests/terrain8.cjs`、`tests/raid.cjs`、`tests/rooms.cjs`：通过。
- `node tests/sim81.cjs --runs=25 --extra=50`：**300/300 局正常结束，0 AI 异常**；结果存 `tests/sim82-result.json`、`tests/sim82-summary.md`。

说明：`maps81`/`earthworks` 的旧形状测试原本假设河桥占整格；V8.2 的默认地图改为边界后，这些测试显式使用内部兼容开关 `geo:'legacy'` 验证旧规则与旧存档行为，不把它们当作新地图验证。`finale81` 中依赖「占格裂崖/断桥」的 2 处旧地图断言与 3 处强制退位断言不再适用于新边界；强制退位已由 `combat82` 覆盖为新规则（过桥后炸桥不退回、不扣血），旧占格桥兼容仍由 `earthworks`/`finale81` 的旧模式覆盖。`sim81` 的「木桥毁/涉水」旧计数器只识别占格河桥（新地图为 0）；新边界的 AI 拆桥/抢修由 `sim82.cjs` 与 history 字段统计，涉水/过桥/费用由 `boundary-core82` 与 `content82` 精确断言覆盖。

### 1.3 本地浏览器（Playwright + Chrome；`NODE_PATH=<playwright>`、`BROWSER_PATH=...chrome.exe`）

以下全部通过（exit 0）：

| 测试 | 内容 |
| --- | --- |
| `tests/mobile.cjs` | 390×844、320×568、844×390、667×320、360×300、1280×800 基础布局 |
| `tests/earthworks-mobile.cjs` | 新版第 11 章：震裂→过新路→**点桥瞄准**→涉浅滩→**点断桥抢修**（真实 56px 热点坐标点击）；响应式、图鉴/手册 |
| `tests/finale-mobile.cjs` | 第 12 章终局实操迁移版、规则 UI、图鉴、四视口 |
| `tests/forge-mobile.cjs` | 石垒/拆墙/林火与终局 UI |
| `tests/motion-mobile.cjs` | 机动训练、组合、撤回、AP；定位到第二段夹具未设 `geo:'none'`，随机边界偶尔挡住测试落点；夹具已显式 `geo:'none'`（默认等待也放宽到 6.5s），复跑通过 |
| `tests/raid-mobile.cjs` | 讨伐训练与手机布局 |
| `tests/results.cjs` | 结算与四布局 |
| `tests/update.cjs` | 清单校验安装、升级、失败保留旧版、断点续传、对局中延迟升级、缓存清理（26 文件） |
| `tests/repair.cjs` | 旧 7.0.0 / 8.0.0.2 缓存修复、旧 updater 迁移到 8.2.0 |
| `tests/network-e2e.cjs` | 真实传输模拟：实时/轮询、断线恢复、聊天、诊断 |
| `tests/online.cjs` | 双浏览器邀请、重连、聊天、CAS 冲突、锁撤回、各布局 |
| `tests/spectate.cjs` | 观战、退场、切换、好友入口、关闭房间 |
| `tests/devhub.cjs` | DevHub 安全区、模拟云端/本地反馈 |
| `tests/screenshots82.cjs` | 7 张实际运行截图 |

注：`tests/screenshots82.cjs` 与 `earthworks-mobile`/`finale-mobile` 等的浏览器断言使用真实 `F.create/F.apply/F.prepare/F.view` 状态和真实 UI 点击；没有真实 Firebase 请求或线上账号。

## 2. 新 V8.2 功能专项核验

### 2.1 地图与连通性

- `geology82`：1118 张独立审计 0 失败；全部 7 个半径 3 终局候选圈在「全桥失效 + 封滩」下 37/37 连通；随机模板、显式模板、旧基地形保留、保留格保护、非 plain 不覆写、出生点同步均通过。
- 模板实测（R5 示例）：split 21 边（2 木 + 2 常开 + 1 封滩浅滩）；triple 31 边（4 木 + 2 石 + 4 浅滩）；citadel 18 边环（3 木 + 1 石 + 4 浅滩）；marsh 41 边（5 木 + 2 石 + 7 浅滩）。
- 60 局边界专项与 300 局综合模拟均无过期边界、非法裂隙、阻塞位置或未结束异常；终局 `g.passable` 最小 14。
- 补充：geology 的 80 次真实 finale 演练（5 模板 × 2/3/4/6 人 × 快/长 × 2）通过 prepare/fracture 后均 ≥14，无失败。

### 2.2 桥梁与水位规则演练（第 13 章 + core/combat）

- 7 节全部真实通过：沿河岸 1 AP；过木桥 1 AP；浅滩（草甸 1 + 2）= 3 AP/步，疾行涉水总 4 AP；木桥 2 发打空；石桥抢修 2 AP；第 6 节雨预报下正常水位撤离、结算后 `waterLevel=high`、涨水关闭浅滩 `reason=highwater`；第 7 节桥头中心预判命中 3 血、`predictAt=10`。
- 核心/战斗 61 项断言全部通过（47 + 14），包括同轮多攻/多修/修打公式、顺序无关、端点塌陷、隐藏耐久不泄露、`record` 回放字段、无人物收益等。

### 2.3 移动端与视觉

- 7 张截图：`screenshots/82-map-split.png`、`82-map-triple.png`、`82-map-citadel.png`、`82-map-marsh.png`、`82-bridge-aim.png`、`82-bridge-repair.png`、`82-finale-river.png`。
- 截图均 1440×900，桌面 Chrome 实际页面；四模板经「战场预报 → 全图（`#fAtlasFull`）」展示完整生成地图；瞄准/抢修来自第 13 章第 4/5 节真实交互；终局为 4 人孤城真实推进到第 20 轮（12 格已塌陷、6 格金 2 预告、河桥边界仍保留）。
- 真实手机视口自动化确认：`earthworks-mobile` 393×852 下可点桥中心完成 2 发瞄准，并在断桥上完成抢修 2 AP；`finale-mobile` 四视口、`mobile` 六视口无横向溢出；手机热点命中与桥边相邻格点击已做坐标仲裁（靠近格心优先地块）。
- 未进行真机触摸、iOS Safari、Android WebView 热点手感与低功耗实测；这是发布前待办，不是已通过项。

## 3. 模拟统计

### 3.1 综合 300 局（`tests/sim82-summary.md`、`sim82-result.json`）

- 300/300 正常结束；平均 42.68 回合，中位 37，P25 34，P75 55；终局进入 260 局（86.7%）；阵亡 757（2.52/局）。
- 玩家攻击致死 500（66.1%）；环境单独 257（33.9%）；全域参与 270（35.7%）、单独 220（29.1%）；同归于尽 24（8%）；硬平局 17（5.7%）；单胜 259。
- 预判尝试 1843 次、命中 1180 次（64.0%）；进攻抵消 310 次；治疗动作 1799；AI 异常 0、无进展 0、超时 0、未完成 0。
- 终局可通行最小 14，没有出现低于 14 的轮/局。**口径注意**：`sim81` harness 的「终局断连 1 轮」「与 g.passable 不一致 3 轮」是旧「几何邻接/占格」计算与 V8.1 字段假设造成的，不是新边界接口结果；新接口连通性由 `geology82`、`boundary-core82` 与 `combat82` 验证。`sim81` 的旧「木桥被毁/涉水」计数为 0，因它只认占格地形；边界统计见下。
- 详见 `BALANCE_REPORT-V8.2.md`。

### 3.2 边界 AI 专项 60 局（`tests/sim82.cjs`、`sim82-edge-result.json`）

- 60/60 正常结束，0 异常。
- 拆桥：33 次（66 发）发生在 24 局，22 座桥被毁（split 11 次/8 局；triple 6/6；citadel 8/5；marsh 8/5）。
- 抢修：11 次发生在 10 局（split 6/5；triple 1/1；citadel 3/3；marsh 1/1）。
- 说明：AI 只在看得见的桥上拆/修；AI 的修复偏好仍偏保守（0–2 次/15 局档），没有人类玩家可验证的「高频抢修」；若后续加强，应继续用 60 局专项与 300 局综合复测，避免拆修循环。

## 4. 版本、更新与 APK 核验

- `version.json` 8.2.0 / build 20261219-33；`index.html`、资源 query、`pwa.js`、`updater.js`、`network.js`、`sw.js`、`account.js`、`social.js`、`network-diagnostics.js`、`devhub.html` 全部 8.2.0；`update-manifest.json` 26 项。
- `node tests/update.cjs` 与 `node tests/repair.cjs` 通过：清单大小/SHA-256 校验、断点续传、失败保留旧版、旧 7.0.0/8.0.0.2 修复迁移。
- Dev 日志：`ai-820-river` 8.2.0，`createdAt=updatedAt=1797652933266`（2026-12-19T04:02:13.266Z，由 `tools/stamp-devlog.cjs` 写入一次）；旧条目保留。
- APK：`Pulse-Strike-LAN.apk` 与 `Pulse-Strike-V8.2.0.apk` 同字节，1,050,802 字节；package `cn.pulsestrike.frontieralpha4`，versionCode 80200，versionName 8.2.0，label「焦土战线 · 山河 V8.2」；`apksigner verify --verbose` v2/v3 通过；包内 `assets/script.js`、`geology.js`、`content-v82.js`、`boundary-ui.js`、`boundary-ui.css`、`style.css`、`version.json` 与项目逐字节一致；`engine.html` 先载入 `geology.js`；未在真机安装/覆盖升级验证。

## 5. 已修改/放宽的旧测试（透明记录）

1. `tests/finale81.cjs` / `earthworks.cjs` / `maps81.cjs`：旧占格河桥夹具改用内部 `geo:'legacy'` 或 `geo:'none'`（不再随机新地理干扰旧规则回归）；`finale81` 删除/放宽依赖新边界不再生成「占格裂崖/断桥」的 2 个旧断言，保留旧占格桥退位兼容代码与测试。
2. `tests/tutorial.cjs`：通用 workshop 循环排除 `river`，新增第 13 章 7 节真实 `workshopStart/workshopTurn/riverStage/riverTurn` 循环；总步数 65→72；旧 earth 桥靶改 `edge`；earth 过浅滩 AP 断言按真实 4 AP 更新；标题/指南版本动态到 8.2.0。
3. `tests/network-unit.cjs`：版本 8.2.0、协议 90/91；旧协议拒绝样本改为上一代 88/89。
4. `tests/earthworks-mobile.cjs`：第 11 章桥步骤改为真实点击 56px 热点；手册标题改为「裂崖、桥梁与边界速览」，查询词改「涨水」；旧地图视觉夹具 `geo:'none'`。
5. `tests/mobility.cjs`：夹具 `geo:'none'`，避免随机边界影响纯移动/数值回归。

未发现需要把失败测试篡改为通过的情况；核心难点均有独立新测试覆盖。

## 6. 未验证项与风险

- **真实 Firebase / Cloudflare**：未在线上/预发运行；本地 fake SDK/e2e 通过不能替代真实安全规则、实时事务/监听、配额与 `_headers`。
- **真实公网与跨网络**：仅本地 Playwright 双浏览器与模拟传输；50–1000 ms 延迟、断网、弱网、多端观战/聊天未实测。
- **真机 Android**：APK 仅静态签名/嵌入资产校验；未安装、未升级覆盖 Alpha4、未测热点/WebView/返回键/权限/省电/长局。
- **真人平衡**：无真人试玩；AI 300 局仅代理。快速 2 人平均 31.4 回合、3 人 33.6、4 人 34.3、6 人 36.6；长局 2 人 41.9、3 人 52.8、4 人 54.9、6 人 59.6；硬平局 17/300（5.7%）。3 人/4 人长局是否偏长、拆桥对真人节奏的影响需真人复测。
- **AI 边界修桥**：偏保守，尤其在敌人相邻或桥已断但绕行短时；未观察到拆修循环（同边 4 轮冷却 + 收益检查），但真实玩家可利用 AI 保守性。
- **旧版测试覆盖口径**：`maps81`/`earthworks` 旧模式与 `sim81` 旧字段不验证新边界地图；不要用它们的旧计数器解读 V8.2 新机制。
- **低功耗**：未做真机功耗测量；boundary-ui 图层无动画/帧循环，渲染有分层缓存键，但 `boundaryRender` 当前以 `keys.all` 整包缓存；实测 `renderBoard` 约 0.6–0.7ms/次，仍未替代真实设备测量。
- **公开上传**：本地发布包已生成；GitHub 上传受 100 文件限制，需按 `PATCH-README.md` 分批；本次未推送、未部署。
