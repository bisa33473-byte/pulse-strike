# V8.0.0.4 稳链更新 · 改动清单

本轮只改「自动更新 / Service Worker / 联机传输 / 诊断 / 救援」及其测试与文档。
**未改动** 玩法数值、地图生成与规则、战斗结算、`F.apply` / `F.view` / `F.watch` 的权威逻辑、AI、教程内容或美术风格。`script.js` 只替换网络运输接线与少量刷新分支；`Frontier` 引擎仍是唯一结算与视野脱敏层。

## 1. 文件级改动

| 文件 | 类型 | 说明 |
|---|---|---|
| `network.js` | 新增（独立模块） | `window.PSSync` 实时/降级传输层：`frontier_v6` 房间、gzip+base64 状态编码、独立聊天、Firebase SDK 实时监听与事务、REST ETag 事务/轮询降级、诊断计数。 |
| `network-diagnostics.js` | 新增（独立模块） | 诊断浮窗（Shadow DOM，不污染游戏样式）；自动避让主要按钮，应用层 RTT 明确标注“非 Ping”。 |
| `updater.js` | 新增（独立模块） | 唯一更新状态机、真实进度读取、安全切换、重载防循环、更新面板与失败重试条。 |
| `sw.js` | 重写 | 逐文件下载→写入→读回 SHA-256 校验；失败保留旧版与已完成文件；安装提交标记；迁移旧 updater；版本隔离 fetch。 |
| `pwa.js` | 重写/精简 | 只保留启动加载、离线提示、安装提示、存档备份/迁移与管理弹窗；更新完全委托 `PulseUpdater`。 |
| `repair.html` | 新增 | 零游戏依赖救援页：检查本游戏 SW/缓存、触发新版安装、等待校验与接管、自动跳回最新版；保留 localStorage。 |
| `update-manifest.json` | 新增（生成物） | 版本、构建、说明、22 个离线文件的 `url/size/sha256`。 |
| `tools/build-update-manifest.cjs` | 新增 | 生成/校验清单（`--check`）。 |
| `tools/preview8.py` | 小改 | 内联脚本匹配支持带连字符的 `network-diagnostics.js`。 |
| `functions/api/hub.js` | 小改 | 在 HUB/密钥检查**之前**处理 `GET /api/hub?repair=1`，用 `env.ASSETS` 返回 `repair.html` 本体（不 302）。 |
| `_headers` | 新增 | Cloudflare Pages：`version.json`、`update-manifest.json`、`sw.js`、`repair.html`、`/api/hub*` 不强缓存。GitHub Pages 不支持自定义头。 |
| `index.html` | 小改 | 版本 8.0.0.4、标题“稳链更新”；defer 顺序加入 network / network-diagnostics / updater；其余 UI 不变。 |
| `script.js` | 小改（函数级见下） | 仅网络/观战/刷新接线、协议号、开发日志、版本 fallback。 |
| `MobileHost/assets.py` / `AndroidManifest.xml` | 小改 | APK 内置新模块；包名/标签/版本切到 Alpha4（`cn.pulsestrike.frontieralpha4` / 8.0.0.4 / 80004）。 |
| `tests/*` + `tests/support/*` | 新增/调整 | 更新器、救援、实时/降级、旧版升级与网络单测；原 `online.cjs` 改用新协议 mock。 |

## 2. `script.js` 函数级改动

全部位于 UI/传输接线区，不触及 `Frontier` 内的规则函数：

- `F.create`：协议由 `84/85` 升为 `86/87`（free/team = 86，coop = 87）。旧房间被拒，需同版本新建。
- 配置：`PSSync.configure({databaseURL, root:'frontier_v6', protocolFor, create:F.create, apply:F.apply, view:F.view, watch:F.watch})`；`onStatus` 同步底部连接文字。
- `exchange(id,secret,c)`：LAN 分支保持 `POST /frontier` 不变；云端改调 `PSSync.request`。旧 `frontier_v5` REST/CAS 分支移除（已迁入 `network.js` 的 `frontier_v6` 实现）。
- `poll(delay)`：只服务 LAN；云端改由实时监听/内置轮询降级驱动，不再在页面层固定 1.35 秒空转。
- 新增 `startCloudWatch()` / `stopCloudWatch()`：进入房间和房号恢复后启动；`onError` 仅接收致命错误（房间不存在/被解散/已离开/协议不兼容），此时清 resume、回首页并提示；网络抖动由 `PSSync` 重连/降级并更新 `linkStatus`。
- `enter()`：成功后启动云端监听；LAN 仍走原轮询。
- `refresh(data,finished)`：
  - 同一 `version+chatSeq` 的重复快照直接丢弃（请求响应与实时推送可能同时到达）。
  - 允许同 `version`、更高 `chatSeq` 的聊天更新：只更新聊天，不重绘棋盘/选择/输入焦点。
  - 动画队列 `queued` 可被同版本的更新聊天覆盖，避免动画期间丢聊天。
  - 原 LAN 的“版本差=聊天差”分支保留。
- `spectateStop()` / `spectateTick()` / 新增 `startSpectateCloud()`：云端观战改用 `PSSync.watch({spectate:true})` 实时只读视图；LAN 保持原 `exchange` 轮询。`F.watch` 脱敏不变。
- `visibilitychange`：云端回前台调用 `PSSync.retry()` 立即补拉；LAN 仍 `poll(0)` / `spectateTick()`。
- `DEVLOG_SEED` 顶部新增 `ai-8004-net`（由 `tools/stamp-devlog.cjs` 写入实际生成时间）。
- `window.__PS_APP_VERSION__` fallback 同步 8.0.0.4。

## 3. 云端存储与协议（`frontier_v6`）

与旧 `frontier_v5` 完全隔离，避免新旧客户端互读半成品或混用聊天：

```
/frontier_v6/<六位房号>/s  = "PSGZ1:" + base64(fflate.gzip(utf8(JSON(g 去掉 chat/chatSeq))))
/frontier_v6/<六位房号>/c  = { <pushKey>: {key, seat, name, body, ts} }
```

- `s` 仍由 `F.create` / `F.apply` 生成，只是去掉聊天并压缩；`F.view` / `F.watch` 仍由引擎生成，传输层最后把最近 40 条聊天按 push key 合并进 `view.chat` 并给出只增的虚拟 `chatSeq`。
- 无 fflate 时读写兼容 `PSRAW1:` 明文；防御最大编码长度/JSON 大小/非法结构/超长聊天。
- **聊天不写 `s`、不走 `F.apply` 的 CAS**：发送前从最新 `s` 用 token 找当前玩家，作者 seat/name 由服务器端状态决定；同 `key+seat` 去重；文字上限 80；房主解散/新房清空 `c`。
- **并发**：初始进入/加入/建房的读写仍走 REST ETag CAS（412 重试）；实时监听健康时普通指令使用 Firebase `runTransaction` 对 `s` 原子读改写。两者共用同一协议和 `F.apply` 幂等/回合/锁定校验；聊天与状态写互不阻塞。
- 进出房：`leave` 归还同一语义（房主返回 null 删除 `s` 并清 `c`）；其余玩家/观战者由监听收到更新或致命错误。

## 4. 自动更新器状态机（`updater.js`）

`idle → checking → downloading → writing → verifying → activating → completed / failed`，任何时刻只有一个 `activeTask`；按钮锁定由 phase 派生，失败一定释放并允许重试。

- **检查时机**：启动、回前台、联网恢复、`pageshow`、回首页/非对局画面切换。没有 5 分钟冷却；只有 1.5s 防抖。
- **版本**：支持 1–4 段数字；只升不降；远端非法/更旧版本被忽略；等于当前则安静结束。
- **真实进度**：进度来自 `sw.js` 写入的 `__ps_progress__` 与 `PS_UPDATE` 消息；只有「响应正文读取 + 大小/哈希 + cache.put + 读回校验」全部完成的文件才计入 `verified/total`，不会出现 19/19 后永久等待。
- **续传**：SW 失败时保留本版缓存与已校验文件；重试/刷新/重新打开后先校验复用（`reused` 计数），旧版缓存与旧版页面不动。
- **安全切换**：安装完成后若 `__psGetFrontierState()` 表明在对局/房间/训练中，只把状态停在 `activating`（等待本局结束）；轮到安全状态或返回首页后由 `ps:screen-change`/1s 安全轮询触发 `SKIP_WAITING` 并重载。对局中绝不刷新。
- **防循环**：`sessionStorage` reload guard；同一目标 2 分钟内若反复仍停在旧版，停止自动切换、显示可重试/救援入口；成功新页面启动时清除 guard 并提示“已更新”。
- **重试**：`reg.update()` 未启动安装时，自动尝试带时间戳的新 `sw.js?r=` 注册以强制新安装；仍失败则给出 `sw_not_started` 明确错误。
- **UI**：正常自动更新只更新工具栏徽标与（打开管理弹窗时的）真实进度，不打断首页/对局；失败时在非对局画面显示底部重试条；管理弹窗展示当前/最新版本、更新说明、阶段、真实文件进度、网络状态、错误码、失败原因、重试、救援页链接。旧的“检查中/清理中”双状态与“强制清理旧缓存”按钮已删除。
- **不支持的场景**（file://、LAN 模式下 `data-front-lan=1`、非 HTTPS）：不显示失败条、不尝试注册。

## 5. `sw.js` 安装/激活/抓取

- 安装先从网络读取 `update-manifest.json?t=`（校验版本必须等于自身 `APP_VERSION`、文件 URL 不越界、去重、大小/哈希合法）。
- 每个文件：先尝试复用本版缓存并读回哈希 → 否则 2 并发下载（AbortController 覆盖 **响应正文**，默认 18s；同一文件重试 2 次）→ 校验大小+SHA-256 → 带超时写入 cache → 再次读回校验；成功后计数。404 不重试（4xx 除 408/429），保留已完成。
- 全部文件通过后写 `__ps_meta__`（含 `manifestDigest`、`verified`、`committed:true`、`legacyMigration`）并读回确认；失败写 `__ps_progress__` 的 `failed/error`，不清本版缓存。
- **旧版迁移**：若现有旧 cache 中没有 `updater.js`，安装完成后自动 `skipWaiting()`（fire-and-forget + 250ms 重试；**不 await**，避免激活等待安装完成而死锁）让旧版 pwa 的 `controllerchange` 在首页自动重载。新版之间的更新不会自动跳过，须由 updater 在安全时机发送 `SKIP_WAITING`。
- **激活**：只清理旧 `pulse-strike-v*` / 阶段缓存，保留当前版；`clients.claim()`。
- **抓取**：`version.json`/`update-manifest.json` 永远网络直通；`/api/hub`、`repair.html`、`sw.js` 不拦截；导航仅对根或 `index.html` 且存在已提交 meta 时返回本版缓存 `index.html`，未知导航不再被首页顶替；带 `?v=` 且不等于本版、或 cache 未提交时绝不混用旧资源。
- 旧版 `PS_CACHE_PROGRESS` 仍广播（`loaded`=已校验写入数），便于旧 pwa 界面理解；新版使用 `PS_UPDATE`。

## 6. 救援页与访问方式

- `/repair.html`：新版 SW 下直接访问正常；它只读/触发本游戏的注册与 `pulse-strike-v*` 缓存，不碰 localStorage / IndexedDB / 云端。
- **旧版 SW 会拦截 `/repair.html` 导航**（已用真实 V7.0.0 / V8.0.0.2 SW 验证）。旧 SW 明确放行 `/api/hub`，因此 Cloudflare Pages 上访问 **`/api/hub?repair=1`**：`functions/api/hub.js` 在 HUB/密钥检查之前直接返回 `repair.html` HTML 本体。已实测两个旧版均可经此入口修复并跳转至 8.0.0.4。
- GitHub Pages 不能运行 Functions，纯同域无法可靠绕过旧 SW 的导航缓存；限制与可操作方案（Cloudflare Pages 镜像救援入口；手工仅清本站点数据并先备份）见 `REPAIR_GUIDE.md`。
- 救援完成前不删旧缓存/不注销其它注册；由新版 SW 安装成功并激活后再清理旧缓存；失败保留旧版并显示原因与重试。

## 7. 联机实时/降级与诊断

- 实时优先：懒加载 Firebase compat SDK；根节点 `on('value')`；`.info/connected`；指令 `s` 事务；聊天 `c` push；`ServerValue.TIMESTAMP`。
- 自动降级：SDK 加载失败/超时（默认 5s）、实时首帧超时（默认 6s）、监听 error/cancel、info 断开宽限期等 → REST：根轮询默认 1350ms（错误 2.7→5.4s 上限，成功复位）、`visibilitychange`/`online` 立即拉取、`s.json` ETag/if-match CAS（最多 5 次）、聊天 POST `c.json`（`.sv` 时间戳）。`retry()` 可重新尝试实时。
- 诊断字段见 `network-diagnostics.js` 面板：模式、连接方式（实时/轮询降级/无）、最近应用请求耗时（真实 `performance.now` 包裹的应用层读写，不叫 Ping）、最近同步时间、最近错误、重连次数、轮询降级、房间；重连按钮调用 `PSSync.retry()`。阈值：600ms 黄、2000ms 红；轮询降级黄；离线/未联机灰；实时正常绿。
- 局域网/单机：诊断显示本地/局域网横幅，不伪造联网数据；LAN 传输仍为 `POST /frontier`。

## 8. 已知残留风险（明确未验证）

1. 未连接真实 Firebase 项目/真实公网：本轮用 Firebase compat API 形状的 fake SDK + 共享后端 + REST mock 验证；真实 RTDB 安全规则、`.info/connected`、`ServerValue`、真实事务冲突、`X-Firebase-ETag`（空节点）需部署后真机确认。未修改线上规则/数据。
2. 事务超时后发出的写可能仍到达服务器；传输层不会自动重试“结果不明”的写（由用户重试与 `F.apply` 锁定校验兜底）。
3. 同一房号被重建后 `g.version` 回退，旧监听不会切换，需要重新进入（与旧版相同）。
4. `c` 节点服务端不裁剪，客户端只渲染最近 40 条；超长房间聊天节点会增长。
5. 初次进入仍先走 REST（为了不依赖 WebSocket 可用性）；若网络只允许 WebSocket 不允许 REST，则初次进房不可用。
6. 旧版迁移自动 `skipWaiting()` 期间若玩家恰好在对局：新 SW 会接管静态资源，但旧 pwa 的 `controllerchange` 处理仍按旧版逻辑避免对局中刷新；新版 updater 的 defer 机制只对 8.0.0.4+ 生效。
7. 真实中国移动网络、iOS 真机尚未验证；本地模拟结果与真机差异见 `NETWORK_TEST_REPORT.md`。
