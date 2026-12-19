# V8.1.0「绝境争锋」交接文档

最后更新：2026-12-19（Asia/Shanghai）。状态：**已完成代码、教程/图鉴、离线指南、测试、平衡模拟、APK 构建与签名校验、单文件预览和本地压缩包；未推送 GitHub、未部署 Cloudflare/线上、未修改 Firebase 线上数据，未做真机验收**。

## 0. 基线与上游

- 已知基线：V8.0.0.4「稳链更新」，提交 `866a916e39914746739dfb8e1d38adbc052f22a3`；本次已查询 GitHub API，`main` 最新仍为该提交，无更新提交。工作区从 `Pulse-Strike-V8-Alpha4` 继续，没有覆盖旧 Alpha4 目录/旧 zip。
- 旧引擎冻结副本：`tests/baseline-v8.0.0.4.cjs`（与 V8.0.0.4 `script.js` 字节一致，SHA-256 `850548ef60c2c738333a2e4564cf6974d444083ea7246ef1d9d73d37d97472cf`）。
- 新版本：**8.1.0**，build `20261219-32`，notes「绝境争锋：终局连通、失稳衰竭与进攻抵消」。联机协议：自由/分队 **88**，合作 **89**（旧 86/87 与更早版本会被拒绝；`frontier_v6` 根不变）。
- 依赖：Node `v24.22.3`（`C:\Users\梅小正\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe` 或 PATH 中的 node）；Python/Playwright 路径见第 6 节。项目本身仍无 npm 依赖。

## 1. 已完成

### P0

- **风暴裂隙**：`makeRift` 只从当前实际可通行（`passableAt`/`effectiveTile`）、未塌、未进入当前/下批塌陷预告、未被提前震裂（`hasten`）、没有存活角色站立的有效格中抽取；排除裂崖、断桥、高山、深渊、石垒以外的阻挡、石工地块。候选不足按实际数量减少或返回 null；去重、排序、使用 `finaleSeed`，无 `Math.random`。`prepare` 顺序改为 `finaleShape`/地图重建 → `overlayWorks` → `fracture` → `makeRift`，所有客户端同状态一致。裂隙在结算中只按生成时有效格造成 1 点伤害，不与其他伤害重复；提前震裂/塌陷转移场景由测试固定。
- **断桥与终局连通**：`fracture` 以真实可通行、抗断桥持久格为准；每格先验证本批塌陷后 `connected(restDurable)`（≥14 且含所有木桥被毁场景）和 `connected(restOpen)` 才接受；不再用 `splice(indexOf(k),1)`，不会因 -1 误删。`evacuate` 用最大连通分量，避开剩余预告；转移只到安全可通行格，不留在原格；`overlayWorks` 先落实工事与断桥退位（优先圈内最大连通区、非预告、非涨水、非阻挡）。
- **14 格最低可通行**：四批收束，每批最多 6 格；每批目标按剩余持久格/剩余波次动态收敛，最低 `durable≥14`（额外保证木桥全被毁后仍 `passable≥14` 且连通）；物理地块可 >14。所有终局格保留河/桥/裂崖等地形差异。`g.standing`=物理结余、`g.passable`=实际可通行、`g.durable`=不含木桥的持久可通行；`view`/`watch`/UI 均区分。
- **P0 复现固定用例**：种子 821683147 案例 A 与 2824832794 案例 B 已写入 `tests/maps81.cjs`，旧版失败、新版通过（见 `TEST_REPORT-V8.1.md`）。

### P1

- **全域衰竭新时间表**：仅自由混战；快速 16 终局、25–29 战场失稳、30/32/34 每两轮全员 −1、35+ 每回合 −1、38 硬结束；长局 44/53–59/60、62、64/65+/70。圈外 `storm.loss` 时间表未动，和全域独立。分队沿用 27/60 旧节奏且不启用抵消；合作零值。
- **战场失稳**：裂隙出现概率 48%→78%、3 格概率 18%→36%（仅 25–29/53–59）。`连疗负荷`：从失稳起，若最近 4 轮内治疗过，再次治疗基础量 −1（最低 1，包扎仍回 1 血），冷却 +1；余光等额外恢复照常；超过 4 轮未治疗恢复。
- **进攻抵消**：`storm.offset` 只在自由混战衰竭 tick 为真；`resolve` 先完成所有单位的射击/护盾/林地/石垒结算并给实际造成至少 1 点生命伤害的攻击者置 `directHit`，再统一添加圈外/衰竭/裂隙，彻底消除座位顺序依赖。每回合最多免 1 点；完全防御/闪避/落空/只打地形/自伤/过热/反弹/环境不触发；地刺命中趴下或滑铲计入；多目标只一次；不回血、不溢出、不跨回合；先抵消再判定复活。`damageParts`、`record.units[].offset`、`受伤明细`、`主动进攻·抵消衰竭` 文案和回放/模拟统计已接好。
- **战报**：新增逐项受伤明细（射击/地刺/反伤带来源编号，环境按类型），抵消结果明确；R 行也标出「主动抵消衰竭」「连疗负荷」。
- **浅河/木桥**：`shapeRelief` 重写为四种布局：单桥河谷、双桥争夺（仅 radius≥5，桥间距≥3）、长河绕行、浅滩桥梁交错；最少 3 格浅河、1 座桥、2 格相邻裂崖；对六个出生点到最近桥的距离做均衡评分（500 图样本 spread 中位 2、82% ≤2、96% ≤4）。保留 2 耐久、过桥 1AP、2 发预判断桥、邻格抢修、无桥涉水连通；生成即校验全图去桥连通。
- **AI**：`pressure`/`hungry` 在失稳与衰竭期更主动射击、减少无意义后撤/滑铲；3–4 人残局优先补齐 2 格内残血可见目标；离开脚下 `fall`/`rift`；保持天气/迷雾/可见性约束。五种风格保留；双桥路线由 `routes` AP 计算；无反复修拆逻辑回归。
- **UI**：新增阶段标签（战场失稳/全域衰竭/最终决战）、顶部状态、战场内 `fExhaustWarn` 提示、阶段切换 toast、预报双计数、围圈图/提示更新；主目标从旧 27/60/14 文案全部改为规则函数/动态数值。
- **教程/图鉴**：46 节文字教程、114 项图鉴、39 题、12 章 65 步实操；新增第 12 章终局实操（4 步：红 1、震裂、木桥浅河、抵消衰竭）；第 45 节、第 46 节；图鉴改/增全域衰竭、进攻抵消、连疗负荷、河川布局等；旧 24/28/43 节重写；`--write-guide` 已重生成 `Pulse-Strike-V6.7-Guide.txt`。
- **工程**：版本/资源 query/离线缓存/账号反馈版本、`DEVLOG_SEED` 新 AI 初稿（已 stamp 一次，时间 2026-12-18T23:53:47.360Z）、README、CHANGELOG、`devhub.html` 新 release；更新清单重建并校验；协议 88/89；旧存档预览回退 passable/durable；保留 updater/network/diagnostics/repair 与低功耗架构。

### 交付物

- 完整项目：`C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0`（干净可运行副本）以及其压缩包 `C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0.zip`（顶层 `Pulse-Strike-V8.1.0/`）；工作目录 `Pulse-Strike-V8-Alpha4` 内容与之相同。已解压到临时目录复跑 `tutorial` / `finale81` / `maps81` 和清单校验通过。
- 单文件预览：`C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0-Preview.html`。
- APK：根目录 `Pulse-Strike-LAN.apk`，923,561 字节，SHA-256 `5193729ed76c4bb4709dcab25206a38ca85efecbef52748e5693dcc0c04f433f`；package `cn.pulsestrike.frontieralpha4`，versionName `8.1.0`，versionCode `80100`，label「焦土战线 · 绝境 V8.1」；v2/v3 验签通过，未真机安装。
- 报告：`TEST_REPORT-V8.1.md`、`BALANCE_REPORT-V8.1.md`、`RELEASE_NOTES-V8.1.md`、`MODIFIED_FILES-V8.1.md`、`V8.1-RULE-AUDIT.md`、本文件。
- 测试日志/数据：`tests/final-run-node.log`、`tests/final-run-browser.log`、`tests/final-sim8.log`、`tests/sim81-baseline.json`、`tests/sim81-result.json`、`tests/balance-rounds.json`。

## 2. 尚未完成 / 需要真人与真实环境

- 真实 Firebase 项目（安全规则、真实 `runTransaction`/监听断线）、Cloudflare Pages `/api/hub?repair=1` 与 `_headers`、真实公网延迟/丢包、iOS Safari/PWA 主屏幕、真实 Android 安装/WebView/热点/旧 Alpha4 覆盖升级均未验证；所有联机/更新测试仅为本地 fake SDK/HTTP。
- 真人对局平衡未验证：快速 6 人平均 35.88（>33 目标）、3/4 人 33.5/33.6 略高；硬平局 5/300（基线 0）；2 人长局 42.08（低于 45–60 参考）。需真人试玩决定是否继续收紧终局压迫。
- 手机 320 宽、平板、桌面、横屏在无头 Chromium 已过关，但触控手感、发热、低端 WebView 长局表现仍需真机。
- 旧版存档仅验证终局中段 `F.view` 回退；未在真实旧 Android WebView 内测跨版本存档迁移。
- 未推送 GitHub、未部署线上、未修改 Firebase 数据（按要求）；如需发布，先按 `DEPLOYMENT.md`/`MERGE_GUIDE.md` 预发验证，再更新版本/清单并全量回归。

## 3. 已修改/新增文件

详见 `MODIFIED_FILES-V8.1.md`。核心：

- 规则/界面：`script.js`、`style.css`
- 版本/发布：`version.json`、`index.html`、`sw.js`、`pwa.js`、`account.js`、`social.js`、`network.js`、`network-diagnostics.js`、`updater.js`、`devhub.html`、`update-manifest.json`
- 文档/指南：`README.md`、`CHANGELOG-V8.md`、`DEVELOPMENT_PLAN.md`、`DevHub-使用说明.md`、`Pulse-Strike-V6.7-Guide.txt`、6 个 V8.1 报告/公告 + 审计
- 安卓：`MobileHost/AndroidManifest.xml`、`MobileHost/README.md`、`Pulse-Strike-LAN.apk`
- 测试：更新 `tests/tutorial.cjs`、`earthworks.cjs`、`terrain8.cjs`、`network-unit.cjs`、`network-bench.cjs`、`network-bench-results.json`；新增 `tests/finale81.cjs`、`maps81.cjs`、`finale-mobile.cjs`、`sim81.cjs`、`sim81-baseline.json/md`、`sim81-result.json`、`sim81-new-summary.md`、`balance-rounds.json`、`baseline-v8.0.0.4.cjs`、最终日志。

## 4. 实际测试结果（全部 exit 0）

- `tests/tutorial.cjs --write-guide` → 46 节/114 项/39 题/65 步；`V8.1.0 release notes and guide OK`。
- `tests/finale81.cjs` 34 passed；`maps81.cjs` 504 图 / 2016 波 / 2436 裂隙事件 / 0 非法格、0 低于 14、0 断连；`earthworks.cjs`、`terrain8.cjs 20`（160 局）通过。
- `network-unit` 22/22；`update`、`repair`、`network-e2e`、`online`、`spectate`、`devhub`、`network-bench`、`mobility`、`raid`、`rooms`、`results` 全绿；`sim8.cjs 20 60` 结束且 160 基础局平均 45.1。
- 浏览器：`mobile`、`forge-mobile`、`earthworks-mobile`、`motion-mobile`、`raid-mobile`、新增 `finale-mobile` 全部通过；单文件预览也通过 `finale-mobile`、`earthworks-mobile`。
- 平衡：旧/新各 300 局同种子；旧 41.68 回合 / 48.4% 环境单杀 / 0 硬平局 → 新 43.28 / 32.9% / 5 硬平局；抵消 302 次；详表见 `BALANCE_REPORT-V8.1.md`。
- APK：v2/v3 验签、包名/版本、嵌入资源哈希一致（详见 `TEST_REPORT-V8.1.md`）。

## 5. 当前错误 / 已知边界

- 无未解决的阻塞性错误。
- 硬平局增加 5/300；快速 6 人超 33 约 2.9 回合；2 人长局低于 45；这些是设计取舍后的残余平衡风险。
- `record.units[].end` 是断桥结算时落点（桥格），不是下一轮 `p.pos` 退位后的位置；回放/测试需注意。
- 真实网络/真机项见第 2 节，均未验证。

## 6. 复跑与下一步

在项目根（PowerShell）：

```powershell
$node='C:\Users\梅小正\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$env:NODE_PATH="$env:TEMP\ps-pw2\node_modules"
$env:BROWSER_PATH='C:\Program Files\Google\Chrome\Application\chrome.exe'
& $node tests/tutorial.cjs
& $node tests/finale81.cjs
& $node tests/maps81.cjs
& $node tests/earthworks.cjs
& $node tests/terrain8.cjs 20
& $node tests/sim81.cjs --engine=script.js --runs=25 --extra=50 --out=tests/sim81-result.json --summary=tests/sim81-new-summary.md
& $node tests/sim81.cjs --engine=tests/baseline-v8.0.0.4.cjs --runs=25 --extra=50 --out=tests/sim81-baseline.json --summary=tests/sim81-baseline-summary.md
& $node tests/network-unit.cjs
& $node tests/update.cjs
& $node tests/repair.cjs
& $node tests/network-e2e.cjs
& $node tests/finale-mobile.cjs
```

重建发布物顺序（如需再改代码）：`node tests/tutorial.cjs --write-guide` → `node tools/build-update-manifest.cjs` → 重新构建 APK（见 `MobileHost/README.md`）→ `python tools/preview8.py ..\Pulse-Strike-V8.1.0-Preview.html` → 重新压缩包 → `node tests/update.cjs` 及全回归。

下一步建议（不阻塞交付）：(1) 在预发环境验证真实 Firebase/Cloudflare；(2) 真机安装 APK 并测热点/WebView/旧 Alpha4 覆盖；(3) 真人 3 人快速与长局试玩，判断 6 人快速 35.9 回合和 5 局硬平局是否需再调；(4) 若调平衡，优先在「最终决战」增加可控压力，保持 14 格/时间表/证据口径不变。

**已构建、已验签、已打包本地 zip/预览；未推送、未部署、未真机安装。**
