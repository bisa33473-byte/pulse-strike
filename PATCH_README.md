# Pulse Strike · V8.0.0.4 稳链更新 补丁包说明

本补丁相对 **V8.0.0.3 山河易势**（`Pulse-Strike-V8-Alpha3` / 8.0.0.3）生成，只包含本轮新增/修改的文件，**必须覆盖到完整的 8.0.0.3 项目目录上**使用；不能当作独立可运行站点，也不包含未改动的地图/资源/引擎文件。

## 应用步骤（先备份 Alpha3）

1. 复制/备份原 `Pulse-Strike-V8-Alpha3` 目录（8.0.0.3，build 20261218-30）。
2. 将本补丁 zip 解压到该目录根，覆盖同名文件（目录结构一致）：
   - 核心新增：`updater.js`、`network.js`、`network-diagnostics.js`、`repair.html`、`update-manifest.json`、`_headers`、`vendor/fflate.min.js`
   - 重写/更新：`sw.js`、`pwa.js`、`script.js`、`index.html`、`version.json`、`devhub.html`、`account.js`、`social.js`、`README.md`、`CHANGELOG-V8.md`、`HANDOFF.md`、`DEVELOPMENT_PLAN.md`、`Pulse-Strike-LAN.apk`、`Pulse-Strike-V6.7-Guide.txt`
   - 工具/部署：`tools/build-update-manifest.cjs`、`tools/preview8.py`、`functions/api/hub.js`、`MobileHost/AndroidManifest.xml`、`MobileHost/assets.py`、`MobileHost/README.md`
   - 测试/文档：`tests/update.cjs`、`repair.cjs`、`network-unit.cjs`、`network-e2e.cjs`、`network-bench.cjs`、`network-bench-results.json`、`tests/online.cjs`、`tests/spectate.cjs`、`tests/earthworks.cjs`、`tests/support/*`、`tests/legacy/*`、`NETWORK_CHANGES.md`、`NETWORK_TEST_REPORT.md`、`REPAIR_GUIDE.md`、`DEPLOYMENT.md`、`MERGE_GUIDE.md`、`PATCH_README.md`。
3. 如目标目录已有别人的玩法改动：**不要整文件覆盖** `script.js`/`index.html`/`devhub.html`；按 `MERGE_GUIDE.md` 逐块合并，并统一版本号。
4. 合并完成后必须重新运行：
   ```powershell
   node tools/build-update-manifest.cjs
   node tools/build-update-manifest.cjs --check
   node tools/stamp-devlog.cjs   # 仅当新增了 createdAt:null 的条目
   node tests/tutorial.cjs
   ```
   `update-manifest.json` 的 22 个文件 `size/sha256` 必须对应最终文件，**不能直接保留补丁里的旧清单**（若只覆盖、未改任何文件，清单本身匹配）。
5. 按 `DEPLOYMENT.md` 部署。Cloudflare Pages 需要同时部署 `functions/api/hub.js`、`repair.html`、`_headers`；GitHub Pages 注意旧版救援限制（`REPAIR_GUIDE.md`）。
6. 验证（需 Node + Playwright + Chrome；见各测试文件顶部环境说明）：
   ```powershell
   $env:NODE_PATH="$env:TEMP\ps-pw2\node_modules"
   $env:BROWSER_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe"
   node tests/network-unit.cjs
   node tests/update.cjs
   node tests/repair.cjs
   node tests/network-e2e.cjs
   node tests/online.cjs
   node tests/spectate.cjs
   ```
   预期：`network-unit` 22/22、`update` 输出 `UPDATE TESTS OK`、`repair` 输出 `REPAIR / LEGACY UPGRADE TESTS OK`、`network-e2e` 输出 `NETWORK E2E TESTS OK`，online/spectate 通过。

## 包含的重要变更

- 自动更新：`updater.js` + 重写 `sw.js` + `update-manifest.json`（逐文件校验/续传/真实进度/对局中延迟切换/旧版迁移）。
- 联机：`frontier_v6` 实时监听 + 事务、gzip 状态、独立聊天、REST 自动降级；协议 86/87；旧房间需同版本新建。
- 救援：`repair.html` + Cloudflare `/api/hub?repair=1`。
- 诊断：`network-diagnostics.js`。
- 未改玩法数值/地图规则/战斗机制/美术；`script.js` 仅网络/刷新接线，详见 `NETWORK_CHANGES.md`。

## 不包含/未验证

- 真实 Firebase 规则/线上数据库、真实 Cloudflare Pages 部署、真实公网/真机结果不在补丁承诺内；`NETWORK_TEST_REPORT.md` 是本地 fake SDK/SW 的实测记录。
- 本地测试签名密钥（`D:\psbuild\keys`）不在补丁/完整包内；APK 已用本地测试密钥签名，安装需与旧测试包同签名或卸载旧包（包名 `cn.pulsestrike.frontieralpha4` 与 Alpha3 不同，可与 Alpha3 并存）。
- 补丁未推 GitHub、未部署；Alpha3 备份与 Alpha2/V7.1 备份保留在 Downloads。
