# V8.1.0 修改文件清单

基线：V8.0.0.4 `866a916e39914746739dfb8e1d38adbc052f22a3`。以下按用途分组；历史报告和旧版本包没有被覆盖。

## 规则与界面

- `script.js` — 风暴裂隙、终局波次/连通/最低 14 格、断桥退位、全域衰竭时间表、战场失稳/连疗负荷、进攻抵消与受伤明细、AI、河川四布局/双桥、阶段提示/预报/图鉴/教程/新终局实操、协议 88/89、DEVLOG 新条目、旧档回退。
- `style.css` — 终局阶段标签 `.fPhaseTag`、衰竭提示 `.fExhaustWarn`。

## 版本、更新、联机与站点

- `version.json` — 8.1.0 / build `20261219-32` / notes。
- `index.html` — 标题、资源 query 与 `window.__PS_APP_VERSION__` 更新为 8.1.0。
- `sw.js`、`update-manifest.json` — 版本/缓存与重建的 22 文件哈希清单（历史 8.0.0.4 升级门槛保留）。
- `pwa.js`、`account.js`、`social.js`、`network.js`、`network-diagnostics.js`、`updater.js` — 版本 8.1.0、网络协议 fallback 88/89、模块注释。
- `devhub.html` — seed 版本 8.1.0 与 V8.1.0 release 记录（旧记录保留）。
- `Pulse-Strike-V6.7-Guide.txt` — 由 `tests/tutorial.cjs --write-guide` 从最终教程/图鉴/小测重生成。

## 文档/报告

- 更新：`README.md`（V8.1.0 更新说明置顶）、`CHANGELOG-V8.md`（V8.1.0 条目）、`DEVELOPMENT_PLAN.md`（当前路线与残余风险）、`DevHub-使用说明.md`（8.1.0 标题）。
- 新增：`BALANCE_REPORT-V8.1.md`、`TEST_REPORT-V8.1.md`、`RELEASE_NOTES-V8.1.md`、`HANDOFF-V8.1.md`、`MODIFIED_FILES-V8.1.md`、`V8.1-RULE-AUDIT.md`；`REQUIREMENTS-V8.1.txt` 为任务文档文本提取（保留供核对）。

## 安卓与交付

- `MobileHost/AndroidManifest.xml` — versionName 8.1.0 / versionCode 80100 / label「焦土战线 · 绝境 V8.1」，包名保持 `cn.pulsestrike.frontieralpha4`。
- `MobileHost/README.md` — V8.1 构建说明、嵌入资源、APK 大小/SHA-256 与未真机声明。
- `Pulse-Strike-LAN.apk` — 重建并验签的 V8.1 APK（923,561 字节，SHA-256 `5193729ed76c4bb4709dcab25206a38ca85efecbef52748e5693dcc0c04f433f`）。
- `C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0-Preview.html` — 单文件离线预览（不在项目 zip 内）。
- `C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0\` — 干净可运行项目副本；`C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0.zip` — 对应压缩包（顶层目录 `Pulse-Strike-V8.1.0/`）。

## 测试（修改）

- `tests/tutorial.cjs` — 新终局章 + 旧档/新章支持、新图鉴/小测、46 节/65 步。
- `tests/earthworks.cjs` — 新地图桥数 1～2、双桥只在大图且间距≥3、协议 88/89。
- `tests/terrain8.cjs` — 重写为实际可通行/持久格/波次/裂隙合法性/无额外波次的不变量断言。
- `tests/network-unit.cjs`、`tests/network-bench.cjs`、`tests/network-bench-results.json` — 版本 8.1.0 与协议 88/89/旧 86-87 拒绝。

## 测试（新增）

- `tests/maps81.cjs` — 504 地图压力、四波终局、裂隙合法性、多格提前震裂、全桥被毁；案例 A/B 旧版 vs 新版。
- `tests/finale81.cjs` — 34 项时间表/抵消边界/连疗/裂隙时序/断桥退位/旧档兼容。
- `tests/finale-mobile.cjs` — 真实 Chromium 终局实操 12、规则/阶段 UI、图鉴/教程、四视口。
- `tests/sim81.cjs` — 参数化旧/新同种子 300 局 AI 模拟与指标；`tests/sim81-baseline.json`、`tests/sim81-baseline-summary.md`、`tests/sim81-result.json`、`tests/sim81-new-summary.md`、`tests/balance-rounds.json`。
- `tests/baseline-v8.0.0.4.cjs` — 冻结的旧引擎对照副本。
- `tests/final-run-node.log`、`tests/final-run-browser.log`、`tests/final-run-preview.log`、`tests/final-sim8.log` — 最终实际运行日志。

## 未改动但保留

- 团队/合作既有独立规则、旧 `tests/sim8.cjs`、旧 `tests/sim8-*.json`、旧 `TEST_REPORT.md`/`NETWORK_*`/`HANDOFF.md` 历史记录、`assets/`、`vendor/`、`functions/`、Firebase 配置、`MobileHost/Host.java`、`MobileHost/assets.py`、`MobileHost/engine.js`。
- 未推送 GitHub、未部署线上、未修改 Firebase 线上数据。
