# 更新救援页使用说明（V8.0.0.4）

适用：旧版页面卡在「正在缓存 / 正在清理 / 更新中」、更新反复失败、或打开后仍是旧版。救援页不加载游戏脚本或旧更新器，不会清账号、单机存档、设置或聊天草稿。

## 1. 优先尝试：直接打开

新版本（8.0.0.4）已正常运行时，直接打开：

- `https://你的站点/repair.html`
- 或从「离线、安装与存档管理 → 版本更新 → 更新救援页」进入。

新版 Service Worker 明确不拦截 `repair.html`，因此总是取网络上的最新救援页。

## 2. 旧版卡住时的可靠入口：`/api/hub?repair=1`

旧版（V7.0.0 / V7.1.0 / V8.0.0.2 / V8.0.0.3）的 Service Worker 会拦截**普通页面导航**并返回旧缓存首页，所以旧版里直接打开 `/repair.html` 仍会看到旧首页（已用真实旧版 SW 验证）。但旧 SW 的 fetch 处理器明确对 `/api/hub` 直接放行：

```
https://你的站点/api/hub?repair=1
```

- **Cloudflare Pages 部署**：`functions/api/hub.js` 会在这个路径返回 `repair.html` 的 HTML 本体（不是 302 跳转，因为跳转到 `/repair.html` 会被旧 SW 再次拦截）。无需配置 HUB 数据库或密钥；救援分支在 HUB/密钥检查之前处理。
- 该入口必须在**与旧应用相同的域名（同源）**上运行；这是修复同一站点 SW/缓存的前提。
- 打开后页面会显示旧缓存版本、旧 SW 状态、目标版本；点「开始修复」即可。修复期间可看到真实的文件下载/写入/校验进度，完成后自动跳转到最新版。

### 如果你只在 GitHub Pages 部署

GitHub Pages 是纯静态托管，不能运行 `functions/api/hub.js`，同域内没有可靠的纯静态方式绕过旧 SW 的导航拦截。可操作方案（按推荐顺序）：

1. **Cloudflare Pages 救援镜像（推荐，免费）**：在 Cloudflare Pages 连接同一仓库（或上传同一份 V8.0.0.4 文件），构建目录留空/根目录。它会同时提供 `/api/hub?repair=1` 与同版本资源。注意：在**镜像域名**上修复的是镜像域名的旧缓存；如果用户旧应用装在 GitHub Pages 域名，Cloudflare 镜像的救援页不能跨域清 GitHub Pages 的 SW。
   - 因此，若希望用户未来有可靠救援入口，建议把主访问域名也迁到 Cloudflare Pages（GitHub Pages 可作为备份/镜像）。
   - 对于**已经卡在 GitHub Pages 旧版**的用户：请使用下面的手工方案，或先备份后清除该站点数据；清除后重新打开 GitHub Pages 最新地址即可。
2. **手工清除本站点数据（最后手段，会清除本机数据）**：
   - **iPhone / iPad Safari**：设置 → Safari → 高级 → 网站数据 → 搜索该 GitHub Pages 站点 → 左滑删除。若从主屏幕图标启动，请先长按删除该主屏幕图标，再删除网站数据。
   - **安卓 Chrome**：点击地址栏锁图标 → 网站设置 / 存储 → 清除并重置；或 Chrome 设置 → 网站设置 → 存储 → 找到该站点 → 删除。
   - **桌面 Chrome / Edge**：地址栏锁图标 → Cookie 和网站数据 → 管理设备上的网站数据 → 删除该站点数据；或 DevTools → Application → Storage → Clear site data（只针对当前 origin）。
   - ⚠️ 这会删除该站点在本机的 **localStorage 单机存档、设置、登录状态（账号密码不在本站，但登录令牌会被清）** 以及 SW/缓存。若旧版仍能打开管理面板，请先：首页右上角设置/离线管理 → 「导出备份文件」；清除网站数据后重新进入最新版 → 同一管理面板 → 导入备份。
   - 云端账号、云端反馈与好友数据不受影响；单机存档/设置只能靠备份恢复。
3. **换一个浏览器/主屏幕添加**：在另一个未注册旧 SW 的浏览器打开救援页可以加载，但**不能清除原浏览器的旧 SW/缓存**；仍需在原浏览器清除站点数据。不要把它当作修复方法，只能用于先导出可备份的数据（若可打开旧版）。

## 3. 救援页会做什么 / 不会做什么

会：

1. 读取当前 origin 的 Service Worker 注册与 `pulse-strike-v*` 缓存版本（只读检查）。
2. 联网获取 `version.json` 与 `update-manifest.json`，验证目标版本与清单一致。
3. 触发新版 `sw.js` 安装；新版逐文件下载、写入、读回 SHA-256 校验；页面显示真实进度。
4. 等待新版本完整安装并接管当前页面（必要时发送 `SKIP_WAITING`）；新 SW 激活后只清理旧的 `pulse-strike-v*` 缓存与阶段缓存。
5. 自动跳转到最新 `index.html`。

不会：

- 不调用 `localStorage.clear()`、不删除 IndexedDB、不修改账号/单机存档/设置。
- 不注销无关 Service Worker，不删除非 `pulse-strike-*` 缓存。
- 不在旧缓存尚未被新版替代前清空旧版；安装/校验失败会保留旧版并显示原因与「重试」。
- 不修改 Firebase 云端规则或数据。

## 4. 何时使用

- 更新长期停在「正在缓存 / 清理中」且返回首页仍是旧版。
- 更新条显示下载中断/校验失败，多次重试无效。
- 旧版没有新版更新器（V7.x / V8.0.0.2 / V8.0.0.3）且自动迁移失败。
- 新版本已经装好，但旧页面仍被旧 SW 缓存控制。

## 5. 运维自检

部署后在同一站点检查：

1. 浏览器直接访问 `/version.json` 与 `/update-manifest.json` 应返回 8.0.0.4 最新内容且 `Cache-Control: no-store`（Cloudflare Pages 可用 `_headers`；GitHub Pages 用带时间戳的查询绕过缓存）。
2. `/api/hub?repair=1` 应返回「更新救援」HTML；普通 `/api/hub` 的反馈功能仍正常（未带 `repair=1` 不会走救援分支）。
3. 在旧版页面控制台中执行 `navigator.serviceWorker.getRegistrations()` 应能看到旧 SW；上述 `/api/hub?repair=1` 入口应不受其拦截。
4. 救援完成后 `caches.keys()` 只应剩当前版本缓存；`localStorage` 中 `ps.front2.*` / `ps.front8.*` 应保留。

## 6. 本轮验证记录（本地真实 Chromium SW）

- 真实 **V7.0.0** 旧 `sw.js` + `pwa.js`：`/repair.html` 被旧 SW 拦截；`/api/hub?repair=1` 正常加载救援页 → 自动升级到 8.0.0.4；旧缓存被清理，`localStorage` 模拟存档/设置保留。
- 真实 **V8.0.0.2**：同上；且旧 `pwa.js` 自己的「检查更新」路径可通过新 SW 的 legacy auto-skip 完成迁移并自动重载。
- 注意：Cloudflare 的 `env.ASSETS` 返回 HTML 的分支由本地等价 route 模拟；真实 Cloudflare Pages Functions 的 ASSETS 绑定需部署后按第 5 节自检。详见 `NETWORK_TEST_REPORT.md`。
