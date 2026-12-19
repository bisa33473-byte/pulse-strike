# Pulse Strike V8.2.0 · 修改与新增文件清单

基线：V8.1.0（`Pulse-Strike-V8.1.0-baseline`，提交 `40eda3a`）。按内容 SHA-256 对比；仅 mtime 变化不算修改。最终发布包中的逐文件哈希、字节数见 `Pulse-Strike-V8.2.0-Release-Manifest.json`。

## 新增（功能/资产）

- `geology.js` — 地图模板、生成、连通性审计（UMD）。
- `boundary-ui.js`、`boundary-ui.css` — 河岸/浅滩/桥梁 SVG、热点、路径、提示与样式。
- `content-v82.js` — 图鉴/小测/第 13 章/教程新增与修订数据。
- `Pulse-Strike-V8.2.0.apk` — V8.2.0 Android 局域网宿主 APK（与 `Pulse-Strike-LAN.apk` 同字节）。
- `screenshots/82-map-split.png`、`82-map-triple.png`、`82-map-citadel.png`、`82-map-marsh.png`、`82-bridge-aim.png`、`82-bridge-repair.png`、`82-finale-river.png` — 实际运行截图。
- `screenshots/README.md` — 截图说明与复现方式。

## 新增（测试/工具/文档）

- `tests/geology82.cjs`、`tests/boundary-core82.cjs`、`tests/combat82.cjs`、`tests/boundary-ui82.cjs`、`tests/boundary-ui82-demo.svg`、`tests/content82.cjs`、`tests/sim82.cjs`、`tests/release82.cjs`、`tests/screenshots82.cjs`。
- `tests/sim82-result.json`、`tests/sim82-summary.md`、`tests/sim82-run.log`、`tests/sim82-edge-result.json` — 300 局综合与 60 局边界 AI 模拟证据。
- `tools/build-release.cjs` — 增量发布工具；`tools/release82.cmd`、`tools/release82.ps1` — 双击/PowerShell 启动器；`tools/PATCH-README.draft.md` — 模板草稿（发布默认排除）。
- `CHANGELOG-V8.2.md`、`RELEASE_NOTES-V8.2.md`、`TEST_REPORT-V8.2.md`、`BALANCE_REPORT-V8.2.md`、`MODIFIED_FILES-V8.2.md`、`HANDOFF-V8.2.md`、`PATCH-README.md`（后者由发布工具生成）。
- `V82_CONTRACT.md` — 契约与 §9 实现定稿补充（内部文档，发布默认排除）；`_task_doc.txt` 原始任务提取（内部，发布默认排除）。

## 修改（运行时代码/资产）

- `script.js` — 边界核心/API、天气水位、移动与水声、桥梁攻防/抢修、AI、终局/裂隙/撤离、view/watch 脱敏、`start` 地理生成、`geo` 规则、UI 边界层/热点/瞄准/抢修/长按/详情、训练迁移与第 13 章适配、图鉴/教程合并、Dev 日志 8.2.0 初稿（已 stamp）。
- `index.html` — 标题/版本/`__PS_APP_VERSION__`/资源 query、3 个新模块与 `boundary-ui.css` 引入。
- `network.js` — APP_VERSION 8.2.0；协议 fallback 90/91；头注。
- `updater.js`、`pwa.js`、`account.js`、`social.js`、`sw.js`、`network-diagnostics.js` — 版本 8.2.0。
- `devhub.html` — 项目版本 8.2.0、顶部新 release 条目。
- `README.md` — 新增 V8.2.0 章节（保留历史）。
- `version.json` — 8.2.0 / `20261219-33` / notes。
- `update-manifest.json` — 26 项资源（含新模块/CSS）大小/SHA-256。
- `tools/build-update-manifest.cjs` — 清单加入 3 个新 JS 与 `boundary-ui.css`。
- `Pulse-Strike-V6.7-Guide.txt` — 重新生成的离线指南（48 节 / 126 项 / 68 题 / 13 章 72 步）。
- `Pulse-Strike-LAN.apk` — 新构建 V8.2.0（1,050,802 字节；同名替换旧 V8.1.0 APK；包名/签名沿用）。
- `MobileHost/AndroidManifest.xml` — 8.2.0 / 80200 / label「焦土战线 · 山河 V8.2」。
- `MobileHost/assets.py` — 复制新模块与 CSS；`engine.html` 先载 `geology.js` 再载 `engine.js`。
- `MobileHost/README.md` — 更新到 V8.2.0（包体/资源/验证口径）。
- `tests/tutorial.cjs` — 第 13 章 7 节实测、72 步、earth 桥靶与 AP 断言、版本动态。
- `tests/network-unit.cjs` — 协议 90/91、版本 8.2.0、旧 88/89 拒绝。
- `tests/earthworks.cjs`、`tests/maps81.cjs`、`tests/finale81.cjs`、`tests/mobility.cjs` — 旧地形回归夹具显式 `geo:'legacy'`/`'none'`；新 `finaleCounts` 数值契约；移出新边界已取代的占格桥/裂崖断言。
- `tests/earthworks-mobile.cjs` — 按新桥靶/抢修热点/手册标题/查询词更新。
- `tools/PATCH-README.draft.md` 等（由 release agent 新增，见上）。

## 删除

- 无（基线无文件被删；旧 `PATCH_README.md` 下划线文件保留作 V8.1 历史文档）。

## 不计入交付/默认排除

- `_task_doc.txt`、`V82_CONTRACT.md`、`tools/PATCH-README.draft.md`、`_user_request.txt`（已删除）、临时 `_tmp-sim*`（已删除）、`.git`/缓存/密钥/旧发布 zip。
- `Pulse-Strike-V8.1.0-baseline` 位于同级 Downloads 目录，不是新项目文件。
