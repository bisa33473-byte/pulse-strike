# V8.1.0「绝境争锋」测试报告

最后更新：2026-12-19（Asia/Shanghai）。测试对象为最终 `script.js`（SHA-256 见 `tests/sim81-result.json` 的 `meta`；构建时工作树脚本 712,776 字节）。旧测试报告、旧模拟结果均保留作历史，不覆盖。

## 1. 测试范围与证据等级

| 类别 | 是否实际执行 | 说明 |
|---|---|---|
| Node 引擎/规则/地图/结算回归 | 是（本地） | 直接加载真实 `script.js` 的 Frontier；无网络。 |
| 固定种子 AI 模拟（300 局） | 是（本地） | 真实 Frontier + AI，旧/新同种子；不是真人对局。 |
| 本地无头 Chromium 浏览器回归 | 是（本地 file://） | 使用 Playwright 1.57 + 本机 Chrome；393×852、320×568、844×390、1280×800 等视口；不访问公网。 |
| 更新器 / Service Worker / 救援页 | 是（本地 HTTP + 假发布源） | 使用真实浏览器；不等于 Cloudflare 线上环境。 |
| 联机协议 / 实时 / 轮询 / 观战 / 房间聊天 | 是（本地 fake SDK/HTTP 后端） | 不连接真实 Firebase；真实公网延迟/丢包未做。 |
| 真实 Firebase / Cloudflare 公网 | **否** | 未部署、未推送 GitHub、未修改线上数据。 |
| 安卓真机安装/运行 | **否** | 已重建 APK、验签并核对资源哈希；没有真机安装/WebView/热点测试。 |
| iOS Safari / PWA 真机 | **否** | 仅保留原 PWA 逻辑，未做真机。 |

## 2. 新增回归与验收覆盖

### 2.1 `tests/maps81.cjs`（≥500 张地图压力 + P0 复现案例）

实际结果：

- **504 张不同地图**（2/3/4/6 人 × 快速/长局 × layout 1/2/3 × 21 个种子），504/504 地形签名唯一。
- 木桥：1 座 401 张，2 座 103 张；双桥均只在 radius≥5 地图，最小桥间距 3 格。浅河 3/4/5 格分别 97/313/94 张；两格相邻裂崖与 37 格终局均有覆盖。
- 初始可通行区、去除全部木桥后的区域连通；每个出生点 BFS 能到达全部可通行格和全部去桥格。
- 504 张地图全部跑完终局：**2,016 个塌陷波次、10,406 个预告塌陷格、2,436 次裂隙事件 / 5,678 个裂隙格**；非法裂隙格 **0**、终局每轮可通行 <14 **0**、断连 **0**、最小可通行/抗断桥可通行 **14/14**。每轮核对 `standing` / `passable` / `durable`、连通、预告合法性和唯一性。
- 多格提前震裂：3 个角色同时落在 3 个被提前震裂格，结算后各自恰好 1 点塌陷伤害、转移到不同合法可通行格，无重复伤害；剩余 2 个预告照常。
- 终局中全部木桥被毁：2 张样本（快速 6 人、长局 2 人）全员从断桥退位，四波全程连通，最终 16/14/14。
- **案例 A**（种子 821683147、4 人快速、layout=1、`1,0` 桥被提前破坏）：旧版 r24 物理剩余 16、仍需第 5 波（r26 实际可通行仅 13）；新版 r24 `standing/passable/durable=17/14/14`、`g.fall=null`、无第 5 波，四波全程连通。
- **案例 B**（种子 2824832794、6 人快速、layout=3）：旧版 `0,3` 桥被破坏后 r16 可通行区分为 **33+1**、连通=false；新版生成器不再自然在 `0,3` 放桥（自然结果为 `-1,-1 / 1,0`），自然局 18/16/14 全程通过；在相同种子新图把 `0,3` 注入为桥并提前破坏后，r16 37/34/32、全程连通，最终 19/16/14。
- 复现命令：`node tests/maps81.cjs`（约 4.5 秒；退出码 0）。

### 2.2 `tests/finale81.cjs`（结算 12B、时间表、裂隙时序、旧档兼容）

**34 passed, 0 failed**。覆盖：

- 时间表：自由快速 16 终局、25–29 失稳、30/32/34 tick、35+ 每轮、38 硬结束；长局 44/53–59/60、62、64/65+/70；分队保持 27/60 且不启用抵消；讨伐无全域衰竭；硬结束仍由 `finish` 保持。
- 进攻抵消：真实射击命中、完全防御、部分护盾后仍有伤害、闪避、走位落空、只打桥、疾行射击、预判命中、地刺命中、地刺被石头反弹、多目标分配、圈外+裂隙+衰竭同回合、过热/嗜血自伤、双方同时致命（同归于尽）、归光还魂、连续 3 轮不结转/不积攒；逐项核对 HP、`record.units[].offset`、`damageParts`、战报文本和 `restore`。
- 连疗负荷：r24 常规；r25 包扎（间隔 1/3 轮）基础 1、CD3；急救（间隔 4 轮）基础 1、CD4；间隔 5 轮恢复正常 2/CD3；首次急救；余光额外 +1；护盾费用、记录标记与战报。
- 裂隙时序：同状态克隆确定性；候选不足/全占用时减量或不出；预告格、提前震裂格、已塌格、裂崖、断桥、存活角色格均排除；真实金 2 预告格被多人提前震裂时 P1 只受 1 次塌陷伤害并转移到合法格、P2 只受 1 次裂隙、P3 不受；8 局真实 3/4 人快速/长局采样 ≥80 轮、≥60 个裂隙格、0 次非法落点。
- 断桥退位：第 30 轮、第 37 轮（终局最晚阶段仍保持 14/14 可通行）、第 10 轮非终局断桥后均在下一轮被移到合法连通格。
- 旧档兼容：V8.0.0.4 终局中段存档去掉新字段后，新版 `F.view` 能读取并用真实地形回退计算 `passable/durable`（≥14），不抛错。

复现命令：`node tests/finale81.cjs`（约 0.7 秒；退出码 0）。

### 2.3 `tests/finale-mobile.cjs`（真实浏览器 · 新终局实操）

实际通过：在 393×852 Chromium 中走通第 12 章 4 步（红 1 撤离 → 石工震裂 → 木桥/浅河疾行 → 命中 P2 抵消衰竭），验证 `#ftarget=2`、锁定、训练完成弹窗；刷新后验证文字教程包含「全域衰竭与『进攻抵消』」「实操 12　绝境争锋：塌陷、木桥与进攻抵消」、教程搜索和图鉴搜索；以真实引擎第 30 轮状态存为单机档，重载后验证 `.fPhaseTag=全域衰竭`、`.fExhaustWarn` 含「本回合全员损失1点生命／主动进攻可抵消」、`.tBrief` 含「可通行」；393×852、320×568、844×390、1280×800 均无横向溢出、无 pageerror。

### 2.4 `tests/sim81.cjs`（AI 对照实验）

- 300 局旧版 + 300 局新版，同固定种子；全部 `state='end'`；AI 异常 0、超时 0、未完成 0、无进展错误 0。详见 `BALANCE_REPORT-V8.1.md` 与 `tests/sim81-*.json/md`。
- 新版终局可通行最小 14、低于 14 轮 0、断连轮 0、非法裂隙 0、阻塞位置违规 0。

### 2.5 AI 适配重点验证（规则/模拟内）

- AI 读取 `storm` 的 phase/global/offset/strain，在失稳与衰竭阶段提高主动进攻；3–4 人残局优先处理 2 格内残血可见目标，2/6 人仍按距离选择；终局随机裂隙权重更高；`g.fall`/`g.rift` 当前所在格会优先离开。
- 木桥/裂崖/抢修/震裂沿旧规则；双桥/长河通过 `routes` 实际 AP 计算。模拟中：木桥被毁 230 次、抢修 84 次、主动震裂 367 次、涉水 270/300 局（90%）；无卡死/非法行动（模拟器检查 AI 异常/阻塞格/超时）。
- 未发现 AI 读取隐藏 order 的新增路径；保留 `visible`/`seen`/`known` 等旧约束。

### 2.6 教程 / 图鉴 / 离线指南

- 文字教程 **46 节**、图鉴 **114 项**、小测 **39 题**、实操 **12 章 65 步**；旧 44 节/110 项/32 题/11 章全部保留并保留旧章步骤。
- 修正旧版 27/60 回合、37→14、整回合全员扣血等旧文案；新增第 45 节全域衰竭/进攻抵消、第 46 节终局实操 12。
- `node tests/tutorial.cjs --write-guide` 已实际运行并重生成 `Pulse-Strike-V6.7-Guide.txt`（头部 V8.1.0，含图文/实操/文字教程全文）；随后 `node tests/tutorial.cjs` 通过。

## 3. 最终执行记录（全部 exit 0）

### Node 套件（`tests/final-run-node.log`）

| 命令 | 结果摘要 |
|---|---|
| `node tests/tutorial.cjs` | 46 sections, 114 entries, 39 questions, 65 steps OK；V8.1.0 release notes and guide OK |
| `node tests/finale81.cjs` | 34 passed, 0 failed |
| `node tests/maps81.cjs` | 504 maps；2016 waves；2436 rifts；All maps81 checks passed |
| `node tests/earthworks.cjs` | All earthworks checks passed（含 AI 石工微试验、预告加速/裂崖优先、终局地形保留） |
| `node tests/terrain8.cjs 20` | 160 局（8 格 ×20）：快速 31.05/33.00/33.75/36.15，长局 42.30/51.20/53.85/59.15；波形/可通行/裂隙/转移 OK |
| `node tests/network-unit.cjs` | 22 passed, 0 failed, 22 total（协议 88/89、旧房拒绝） |
| `node tests/mobility.cjs`、`raid.cjs`、`rooms.cjs`、`results.cjs` | 全部通过（旧核心规则回归） |
| `node tests/online.cjs`、`spectate.cjs`、`network-e2e.cjs` | 全部通过（本地 fake Firebase / REST 降级 / 观战 / 联机流程） |
| `node tests/devhub.cjs` | 全部通过（安全区 7 视口、模拟云端与本机反馈） |
| `node tests/update.cjs` | UPDATE TESTS OK（22 文件校验、续传、回滚、对局中延迟、安全切换） |
| `node tests/repair.cjs` | REPAIR / LEGACY UPGRADE TESTS OK（7.0.0 / 8.0.0.2 旧包救援） |
| `node tests/network-bench.cjs` | NETWORK BENCH OK（本地模拟 50/200/500/1000ms） |
| `node tests/sim8.cjs 20 60` | 160 基础局 + 60 机缘局全部结束；基础均值 45.1，环境单杀 149/451=33%，平局 5、同归于尽 16 |

### 浏览器套件（`tests/final-run-browser.log`；本地无头 Chromium）

| 命令 | 结果 |
|---|---|
| `node tests/mobile.cjs` | 6 视口布局 OK |
| `node tests/forge-mobile.cjs` | Forge workshop + finale UI OK |
| `node tests/earthworks-mobile.cjs` | Earthworks workshop / 石工菜单 / 响应式 / 图鉴 OK |
| `node tests/motion-mobile.cjs` | 新教程、组合顺序、撤回、AP/预判、响应式 OK |
| `node tests/raid-mobile.cjs` | 讨伐教程、手机布局、难度、标记、续玩 OK |
| `node tests/finale-mobile.cjs` | 终局实操 12、规则/阶段 UI、图鉴/教程、四视口 OK |

另外用单文件预览 `Pulse-Strike-V8.1.0-Preview.html` 重跑了 `finale-mobile.cjs` 和 `earthworks-mobile.cjs`，均通过（记录见 `tests/final-run-preview.log`）。

### APK / 预览

- `Pulse-Strike-LAN.apk` 已用 JDK 17 + build-tools 35.0.0 + android-35 重建：923,561 字节，SHA-256 `5193729ed76c4bb4709dcab25206a38ca85efecbef52748e5693dcc0c04f433f`，`versionName=8.1.0`、`versionCode=80100`、包名 `cn.pulsestrike.frontieralpha4`。
- `apksigner verify --verbose`：Verifies；v2=true、v3=true（v1/v3.1/v4=false）。嵌入的 `assets/script.js`、`style.css`、`version.json` 与项目文件 SHA-256 一致；`aapt dump badging` 已确认版本与包名。**未安装到真机**。
- 单文件预览：`C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0-Preview.html`，2,282,242 字符（2,458,156 字节）；已通过真实浏览器新终局和旧地脉实操测试。

## 4. 发现的问题与边界

- 规则/引擎缺陷：新增回归未再发现未修复的 P0/P1 缺陷；旧版复现的缺陷均有测试证据（见 maps81）。
- 平衡残余：快速 6 人平均 35.88（目标上限 33）、3/4 人 33.5/33.6（略高）；硬性平局 5/300（基线 0）；2 人长局 42.08（低于 45～60 参考区间）。原因与取舍见 `BALANCE_REPORT-V8.1.md`，未篡改统计口径。
- `record.units[].end` 在断桥后记录的是桥格，而玩家实际已被 `prepare` 移到安全格；测试分别断言 `end` 与 `p.pos`，回放显示需要知道这是结算落点、不是退位后的位置。
- 旧 `tests/sim8-result.json`、`sim8-alpha2-result.json`、`TEST_REPORT.md` 保留为历史；当前数据以本报告和 `BALANCE_REPORT-V8.1.md` 为准。
- 任何真实 Firebase、Cloudflare、公网延迟、iPhone/Android 真机、跨设备热点、安装覆盖旧 APK 的体验，均需真人验收；本次结果不能替代。
