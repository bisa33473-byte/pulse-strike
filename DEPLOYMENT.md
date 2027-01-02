# 部署与发布说明（V8.0.0.4）

本轮没有自动推送、部署或修改线上 Firebase 规则。以下为把 V8.0.0.4 上线及验证的操作清单，按风险从低到高排列。**发布前先备份线上版本；不要直接在旧版目录上覆盖到无法回退。**

## 1. 文件清单（必须一起部署）

除原本的静态站点文件外，V8.0.0.4 关键新增/替换：

- `sw.js`（必须，新更新器）
- `updater.js`（必须）
- `pwa.js`（必须，旧 pwa 的双状态机已移除）
- `repair.html`（必须）
- `network.js`、`network-diagnostics.js`（必须）
- `update-manifest.json`（必须；由 `node tools/build-update-manifest.cjs` 生成，不能手改）
- `_headers`（Cloudflare Pages 生效；GitHub Pages 忽略）
- `functions/api/hub.js`（Cloudflare Pages Functions；含 `/api/hub?repair=1` 救援入口）
- `_routes.json` 保持 `{"version":1,"include":["/api/hub"],"exclude":[]}`；普通静态资源不应走 Functions。
- `index.html`、`script.js`、`style.css`、`account.js`、`social.js`、`devhub.html`、`manifest.webmanifest`、`assets/*`、`vendor/*`（含 `vendor/fflate.min.js` 与 Firebase compat SDK）。

> **重要**：`update-manifest.json` 里每个文件的 `size/sha256` 必须与最终部署的文件逐字节一致。任何文件再改动（包括只改一个字节、压缩、构建后重新格式化）后都要重新运行 `node tools/build-update-manifest.cjs`，否则新版 SW 会正确拒绝写入并报 `资源大小与清单不符` / `资源校验失败`。发布前跑 `node tools/build-update-manifest.cjs --check`。

`update-manifest.json` 不包含 `sw.js`、`version.json`、`update-manifest.json`、`repair.html`、`functions/`。这些文件走网络直通，不进入离线缓存。

## 2. 版本与构建

1. 修改 `version.json`（`version` 四段数字、`build`、`notes`）。
2. 同步 `index.html` 的 `window.__PS_APP_VERSION__`、资源 `?v=`、`account.js`、`social.js`、`devhub.html`、`DevHub-使用说明.md`、`sw.js` 的 `APP_VERSION`、`network.js` 的 `APP_VERSION`、`updater.js`/`pwa.js` fallback、`MobileHost/AndroidManifest.xml` 版本。
3. 在 `script.js` 的 `DEVLOG_SEED` 最上面加新条目（`createdAt:null,updatedAt:null`），更新 `README.md`、`CHANGELOG-V8.md`、`devhub.html` 记录。
4. 运行一次 `node tools/stamp-devlog.cjs`（为初稿写入真实生成时间；不要手填）。
5. 运行 `node tests/tutorial.cjs --write-guide` 更新离线指南版本头；再 `node tests/tutorial.cjs`。
6. 确认 CSS 使用 LF，运行 `node tools/build-update-manifest.cjs`，再加 `--check` 验证工作区。旧 Windows 工作区即使显示干净也可能保留 CRLF，请按错误指明的路径保存为 LF 后重新生成。
   - 暂存全部发布文件后运行 `node tools/build-update-manifest.cjs --check-index`。提交后、推送前运行 `node tools/build-update-manifest.cjs --check-head`。两者均为只读，直接检查 Git 中的字节。若有差异，修正文件与清单，再核对相应快照。
   - GitHub Actions 启用后，`Verify offline manifest` 在推送和拉取请求上检查实际提交，失败会列出差异文件。此检查本身不控制部署。
   - 一次发布使用新的版本号。不要原地替换已发布版本的清单。旧更新器在新版本发布后可以直接更新至新版，无需删除存档。
7. 运行测试（见下）和 `tools/preview8.py` 生成 preview。
8. 打包 APK（见 `MobileHost/README.md` 与第 6 节），部署。

**不要把 `update-manifest.json` 从缓存/预构建中排除**，否则新版安装会 `manifest_http` 失败。

## 3. Cloudflare Pages（推荐；带救援入口）

1. 连接仓库或上传 V8.0.0.4 根目录（输出目录为根目录，不运行额外构建命令；若用构建，构建后必须包含 `update-manifest.json` 与上述全部文件）。
2. 确保 Functions 目录存在：`/functions/api/hub.js` 会随 Pages 自动部署；Pages 会自动提供 `env.ASSETS`，救援分支靠它返回 `repair.html`。
3. 部署后自检：
   - `GET https://站点/version.json` → 200、`Cache-Control: no-store`、版本 8.0.0.4。
   - `GET https://站点/update-manifest.json` → 200、`Cache-Control: no-store`。
   - `GET https://站点/sw.js` → 200、`Cache-Control: no-store`（`_headers` 生效）。
   - 浏览器打开 `https://站点/api/hub?repair=1` → 看到「更新救援」页（不是旧首页/不是跳转后的 URL）。
   - 普通反馈 `GET /api/hub` 无 `repair=1` 时仍返回原来的 HUB/密钥校验行为，不被救援分支影响。
   - 可点击「开始修复」：应在本地/线上云缓存界面显示真实进度并回到新版。
4. Cloudflare 缓存：`_headers` 已设 `version.json`、`update-manifest.json`、`sw.js`、`repair.html`、`/api/hub*` 为 `no-store`。若使用 Cloudflare Cache Rules/第三方 CDN，请再对这三类路径设 bypass cache；不要缓存 `sw.js`/清单。静态资源本身不依赖 HTTP 缓存（SW 有独立版本缓存），所以**不要**给 HTML/JS 设置 `immutable` 长缓存。
5. **自定义域名/子路径**：当前 Service Worker 以 `./` 为 scope，`update-manifest.json` 中 URL 也是 `./` 相对；若部署在子路径（如 `https://host/pulse/`），manifest 与 scope 会自动按站点根解析，需在真实地址确认 `/pulse/api/hub?repair=1` 能到 function（Functions 路由在项目根；子路径部署需自行验证）。`functions/api/hub.js` 已按请求 pathname 的 `/api/hub` 之前部分推导 `ROOT`。
6. 若仓库同时有 GitHub Pages 自动部署，两处都在同一 origin 时不要同时上线不同版本；SW 只认同 origin 上最新 `sw.js` 与清单。

### `/api/hub?repair=1` 的实现约束

`functions/api/hub.js` 在读取 `env.HUB` / 密钥**之前**处理：

- 只接受 `GET` 且 `repair=1`。
- `url.pathname.replace(/\/api\/hub\/?$/, '/') + 'repair.html'` 交给 `env.ASSETS.fetch`。
- 直接返回 HTML 200 与 `Cache-Control: no-store`、`X-PS-Repair: 1`；**不能 302 到 `/repair.html`**（旧 SW 会拦截跳转后的导航）。
- 若没有 `env.ASSETS`（非常规 Pages 配置），返回 503 说明，不影响普通反馈 API。

## 4. GitHub Pages（无 Functions）

GitHub Pages 可正常部署 V8.0.0.4 静态文件，但：

- `_headers` 不生效。GitHub Pages 默认对静态资源/HTML 有约 10 分钟 CDN 缓存（`Cache-Control: max-age=600`）；`sw.js` 注册用 `updateViaCache:'none'`，清单/版本读取都带时间戳 query 且 `cache:'no-store'`，`update-manifest.json` 自身的读取走 SW 网络直通；但托管层仍可能让刚发布的新 `sw.js`/manifest 在数分钟内不一致。**发布后等待 CDN 传播完成再验收**，或改用 Cloudflare Pages。
- 没有 `/api/hub?repair=1`：旧版卡住时同域无法纯静态绕过旧 SW 导航拦截。请按 `REPAIR_GUIDE.md`：推荐迁到 Cloudflare Pages；对已卡住的用户使用手工清除站点数据（先备份存档），或换用一个可运行 Functions 的镜像域名。
- 新版本正常后，`/repair.html` 可访问（新版 SW 不拦截），但仍无旧版绕过入口。
- `.nojekyll` 保持存在，避免下划线文件被处理；`functions/` 对 GitHub Pages 无害。
- 发布后请确认 GitHub Pages 提供了 `update-manifest.json` 与 `vendor/fflate.min.js`。

## 5. Firebase Realtime Database

**本轮未修改线上数据与规则**。上线前请确认：

1. 新根 `frontier_v6` 与旧 `frontier_v5` 并存（旧房不迁移，不自动删除；旧版用户需同版本新开）。
2. 现有规则若把读写路径限定在 `frontier_v5`，必须**在控制台把 `frontier_v6` 加入相同规则**，否则初次 REST 读写会 401/403，房间不可用。访问仍然只需与旧版相同的匿名/授权方式； **不要为了本更新而放开为公开可写**。
3. 新数据布局：
   - `frontier_v6/$room/s`：压缩后的房间状态字符串（约 3–10 KB，长局 R41 约 9.3 KB）。
   - `frontier_v6/$room/c`：聊天消息 map（push key）；**`s` 权限仍应只允许通过规则校验/或保持与旧版一致的最小权限**。由于聊天是独立路径，请确保规则允许当前客户端的 `c` 读取/写入（旧规则若用通配 `$room` 匹配整个房间，通常自动覆盖；若只针对旧字段 `chat` 在 s 内，则需专门检查）。
   - 事务对 `s` 是整串读改写；REST CAS 依赖 `ETag`/`If-Match`，Firebase RTDB 默认支持。
4. 建议先在测试项目或预发域名验证真实 SDK 的 `.info/connected`、`ServerValue.TIMESTAMP`、事务在断网/恢复时的行为；本轮只做了 fake SDK/REST mock 与真实 Chrome Service Worker/UI 测试。
5. 旧房间可保留供旧客户端使用；是否清理 `frontier_v5`/旧 `chat` 数据请在确认没有旧客户端后再由人工执行，不要在本轮自动删除。
6. 若线上项目使用了 App Check / 安全规则对数据库 URL 有域名白名单，请把新部署域名加入允许列表。

## 6. Android LAN 包（可选但建议同步）

`MobileHost/assets.py` 已加入 `network.js`、`network-diagnostics.js`、`updater.js`、`repair.html`。构建步骤（在 ASCII 路径下操作，`aapt` 不能处理中文路径）：

```bash
cd /path/to/ascii/Pulse-Strike-V8-Alpha4
export PYTHONUTF8=1
TOOLS=/path/to/android/build-tools/35.0.0 \
JAR=/path/to/android/android.jar \
KEY=/secure/test-signing.p12 \
PASSFILE=/secure/pass.txt \
bash MobileHost/build.sh "$PWD"
```

- 产物为根目录 `Pulse-Strike-LAN.apk`；`AndroidManifest.xml` 包名 `cn.pulsestrike.frontieralpha4`，版本名 8.0.0.4 / 版本码 80004，标签「焦土战线 · 稳链 Alpha4」，可与 Alpha3 并存。签名使用本地测试密钥，不随包分发。
- 校验：`apksigner verify --verbose Pulse-Strike-LAN.apk`；`aapt dump badging Pulse-Strike-LAN.apk`；`unzip -l` 核对 `assets/network.js`、`updater.js`、`repair.html` 等。
- APK 内 HTML 带 `data-front-lan="1"`，`updater.js` 与 `network.js` 会识别为 LAN：不注册在线更新、不连接 Firebase；LAN 房间仍走 `POST /frontier`。`network-diagnostics.js` 显示本地/局域网模式，不伪造数据。

## 7. 更新器发布流程（日常）

1. 新版本所有静态文件与 `sw.js` 中 `APP_VERSION`、`version.json` 同步。
2. `node tools/build-update-manifest.cjs`；`node tools/build-update-manifest.cjs --check`。
3. 上传全部文件（含清单、`repair.html`、`functions/`、`_headers`）。
4. Cloudflare：等几秒后验证 `version.json` 是无缓存的新内容；SW 会按用户启动/回前台/回首页检查。旧版（7.x / 8.0.0.2 / 8.0.0.3）通过自身检查或救援入口迁移。
5. 若发生问题：把 `version.json` 回退到旧版本号不会让已有 8.0.0.4 SW 自动降级（按设计拒绝降级）；需要发布一个更高的修复版本（例如 8.0.0.5）并重新生成清单。不要通过删除 `sw.js`/清单来“回滚”，那会让更新器报错而保留本地旧版。
6. 回滚到旧版本文件但版本号更高时，必须让清单/`sw.js`/页面版本一致；否则新版 SW 会拒绝安装（这是安全行为）。

## 8. 线上验收清单（最低）

- [ ] `/version.json` 与 `/update-manifest.json` 为 8.0.0.4 且无缓存。
- [ ] Chrome/Android 从 8.0.0.3 首页自动升级：旧缓存 → 新缓存，结束前不 99% 卡住；成功自动回到新版首页。
- [ ] 在联机房间/对局中触发更新：不刷新；结束/回首页后自动切换。
- [ ] 单文件 404 / 断网后重试：旧版仍可用，重试只补未完成文件。
- [ ] 旧版 V7.0.0/V8.0.0.2：Cloudflare `/api/hub?repair=1` 可打开救援页并升级；仅 GitHub Pages 时按手工方案可行。
- [ ] 新联机双人/三人：建房、邀请/加房、并发聊天、同时锁定、断线重连、观战正常。
- [ ] 网络诊断面板：实时绿 / 轮询黄 / 断线红 / 离线灰；标注“应用请求耗时，非 Ping”。
- [ ] 线上 Firebase 规则已覆盖 `frontier_v6`；不把旧 `frontier_v5` 新老混用。
- [ ] 真实手机（iOS Safari / Android Chrome）至少各做一次首次安装、升级、离线启动与一次联机；本轮本地模拟不能替代真机验收。
