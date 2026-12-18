# MERGE_GUIDE · V8.0.0.4 稳链更新

本文件面向「把本轮更新/网络改动合到另一条玩法分支」或「把别的玩法更新合到本轮」的维护者。本轮基线是 **8.0.0.3 山河易势**。若同时有另一 Agent 在改玩法/地图，请先各自保留分支，再按以下规则合并，**不要用整份 `script.js`/`index.html` 互相覆盖**。

## 1. 修改面

- 新增独立模块（合并时通常直接取本轮）：
  `updater.js`、`network.js`、`network-diagnostics.js`、`repair.html`、`update-manifest.json`、`tools/build-update-manifest.cjs`、`_headers`、`tests/update.cjs`、`tests/repair.cjs`、`tests/network-e2e.cjs`、`tests/network-bench.cjs`、`tests/network-unit.cjs`、`tests/support/*`、`tests/legacy/*` 与本组文档。
- 重写/大改（合并时取本轮或重新应用）：
  `sw.js`、`pwa.js`、`functions/api/hub.js`（只多一个前置 repair 分支）、`tests/online.cjs`、`tests/spectate.cjs`（迁移到 `frontier_v6` mock）。
- **易冲突的小改**（适用三方合并/逐块应用）：
  - `script.js`：`F.create` 协议 86/87；约在 `const F=Frontier` 后新增 `sync` 配置/状态/stopCloudWatch；`exchange` 云端分支；`poll` 只服务 LAN；`startCloudWatch`/`startSpectateCloud`；`enter` 成功后启动监听；`refresh` 重复/chatOnly/queued 分支；`spectateStop`/`spectateTick`；`visibilitychange`；`DEVLOG_SEED` 首条 `ai-8004-net`；版本 fallback。详见 `NETWORK_CHANGES.md` 第 2 节。
  - `index.html`：底部新增 `network.js`、`network-diagnostics.js`、`updater.js`（顺序见当前文件）；版本 `?v=` 与 `__PS_APP_VERSION__`。
  - `version.json`、`README.md`、`CHANGELOG-V8.md`、`devhub.html`、`DevHub-使用说明.md`、`account.js`、`social.js`、`MobileHost/*`：版本/日志。若玩法分支也是下一版本，需统一成**一个**版本号（不要一条 8.0.0.4、一条 8.0.0.5）。
  - `tests/tutorial.cjs`：可能被玩法分支新增教程/图鉴检查；保留双方断言。若只合本轮，无需改教程内容；本次运行过 `--write-guide` 使 `Pulse-Strike-V6.7-Guide.txt` 版本头为 8.0.0.4。

## 2. 版本号 / 协议号冲突处理

- 版本号：所有地方必须一致：`version.json`、`index.html` 内 `__PS_APP_VERSION__` 与所有 `?v=`、`sw.js` 的 `APP_VERSION`、`network.js` 的 `APP_VERSION`、`updater.js`/`pwa.js` fallback、`account.js`、`social.js`、`devhub.html`、`MobileHost/AndroidManifest.xml`、测试临时目标（`make-release.cjs` 自动递增最后一段）。
- 如果玩法分支占用了 8.0.0.4，请把本轮整体改到下一个空闲四段号（例如 8.0.0.5），然后重新生成清单；**不要保留任何旧版本字符串**。构建号/notes 同步。
- 协议号：本轮为 `86/87`。若玩法分支需要再升（例如 88/89），必须同步：
  `script.js` 的 `F.create` 与 `protocolFor`、`network.js` 的默认 expectedProtocol（以及测试期望）、`tests/earthworks.cjs` 的协议断言、`CHANGELOG`/README/HANDOFF。`network.js` 的 `expectedProtocol` 优先用 configure 的 `protocolFor(g)`，所以只要 `script.js` 同时改两处；建议搜索全部 `86`/`87`。
- `update-manifest.json`：**任何合并结果形成后必须重新生成**：`node tools/build-update-manifest.cjs`；不要用这个旧清单。合并后再跑 `tests/update.cjs`。

## 3. 推荐合并顺序

1. 以玩法分支为底（保留它对地图/数值/AI/教程的改动）；把本轮新增文件直接拷入。
2. 把 `sw.js`、`pwa.js`、`repair.html`、`updater.js`、`network.js`、`network-diagnostics.js`、`functions/api/hub.js`、`_headers` 用本轮版本（这些基本不碰玩法）。
3. 手工合并 `script.js` 的联网/刷新/协议/日志 hunk；务必保留玩法分支对 `F.apply`/地图/AI/教程等区域的修改。若使用 git：`git diff <alpha3-base> -- script.js` 只挑网络 hunk，不整文件覆盖。
4. 合并 `index.html`：保留玩法分支的 UI 结构；加入 3 个新 script 标签与版本号。
5. 合并 `devhub.html` 的 release 记录：保留双方历史条目，不能像本轮用全局字符串替换那样误改旧 release 版本（本轮已修正：8.0.0.4 条目与 8.0.0.3 历史条目都在）。
6. 统一版本号后：`node tools/stamp-devlog.cjs`（仅当新增了 null 时间条目）→ `node tests/tutorial.cjs --write-guide` → `node tests/tutorial.cjs` → `node tools/build-update-manifest.cjs`。
7. 若 APK 要随合并结果交付：重新构建（`MobileHost/assets.py` 已包含新模块）；版本/包名可用同一 Alpha4 包名（如果已有 Alpha4 测试包装机，升级同包名需同签名；不同签名需卸载旧包）。
8. 回归：`tests/update.cjs`、`tests/repair.cjs`、`tests/network-unit.cjs`、`tests/network-e2e.cjs`、`tests/online.cjs`、`tests/spectate.cjs`、`tests/earthworks.cjs`、`tests/terrain8.cjs 20`，再加玩法分支测试。真实 Firebase/Cloudflare 仍需按 `DEPLOYMENT.md` 预发验证。

## 4. 本轮交付的补丁 ZIP 用法

`Pulse-Strike-V8-Alpha4-NetworkPatch.zip` 是相对 Alpha3 的变更集（只含修改/新增文件，不含未改动的大资源与完整 APK 之外的东西）。应用前请以 Alpha3 完整目录为底并备份：

1. 解压补丁到 Alpha3 目录，覆盖同名文件（`index.html`、`script.js` 等为完整新文件；见 `PATCH_README.md` 文件清单）。
2. 如果目标分支还在 8.0.0.3：**不要直接覆盖目标分支的玩法改动**；先按第 3 节合并。
3. 之后运行 `node tools/build-update-manifest.cjs` 与上述测试。`Pulse-Strike-LAN.apk` 是完整包的一部分；补丁包会单独附带 APK 或说明从完整 zip 获取。

## 5. 合并不该做的事

- 不同时保留两套更新状态机（旧 pwa 的 `isCheckingUpdate`/`isForceUpdating` 与 updater 会重新造成竞态）。
- 不把 `network.js` 放到 `script.js` 后面（它会需要较晚访问全局；配置在 script 内执行；当前顺序 `network.js` 在 `script.js` 之前，并已显式传回调）。
- 不把 `frontier_v5` 重新接回云端主路径；新旧房间不互通是刻意隔离。
- 不把旧 `forceClearAndReload`/清理旧缓存按钮加回来；救援页只做安全升级。
- 不直接修改 `update-manifest.json` 的哈希；不要把它从部署中漏掉。
