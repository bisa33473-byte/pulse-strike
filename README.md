# 圣魔机缘 · 焦土战线（Pulse Strike）

纯静态架构的六角战棋与战术心理博弈网页游戏，已内置完整 PWA 离线支持、非阻塞后台更新、首屏资源优化与跨域名存档迁移。

## 部署方式（零构建、全静态）

本项目所有静态路径均使用相对路径（`./`），**同时兼容子路径与根目录部署**，无需任何打包或后端依赖：

1. **GitHub Pages（子路径 `/pulse-strike/`）**
   - 将仓库根目录全部文件上传至 `main` 分支（保留 `.nojekyll`）。
   - 在仓库 `Settings -> Pages` 中选择 `Deploy from a branch` -> `main` -> `/ (root)`。
2. **Cloudflare Pages（根目录 `/`）**
   - 连接该 GitHub 仓库或直接上传项目文件夹。
   - `Build command` 留空，`Build output directory` 填 `/`（或 `.`）。
3. **EdgeOne Pages / EdgeOne Makers（根目录 `/`）**
   - 导入仓库或上传静态文件包，输出目录选择根目录即可。
4. **局域网联机（Node.js）**
   - 在项目根目录运行 `node script.js`，同一 Wi-Fi 下打开终端提示的局域网地址即可。

## 发布新版本步骤（防止新旧文件混用）

每次更新代码准备上线时，只需同步修改以下 **3 处版本号**（例如从 `5.0.1` 改为 `5.0.2`）：

1. `version.json`：更新 `"version"`、`build` 与 `"notes"`。
2. `sw.js`：修改顶部 `const APP_VERSION = '5.0.2';`（如果新增了静态文件，一并加入 `PRECACHE_PATHS`）。
3. `index.html`：将 `window.__PS_APP_VERSION__` 以及 `style.css?v=`、`script.js?v=`、`pwa.js?v=` 的版本号同步改为 `5.0.2`。

上传后，老玩家打开游戏仍会从本地缓存秒开；后台静默下载完整新版资源后，将在**非对局界面**弹出「发现新版本 · 已就绪」提示，点击「立即更新」后原子切换并自动清理旧缓存。对局进行中绝不会强制刷新。

## 跨域名存档迁移

若需在 GitHub Pages、Cloudflare Pages、EdgeOne 等不同网址间迁移进度，请点击标题页右上角「离线、安装与存档管理」图标（或「设置与手册 -> 离线、安装与存档迁移」），使用「导出备份文件 (.json)」或「复制迁移文本」，在新网址中校验并导入即可。
