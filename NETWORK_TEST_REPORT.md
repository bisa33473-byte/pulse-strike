# V8.0.0.4 稳链更新 · 网络 / 自动更新测试报告

日期：2026-12-18（Asia/Shanghai）。**本报告只记录实际执行过的测试。** 环境为 Windows + Node `v24.22.0` + Playwright 1.57.0 + 本机 Chrome（无头），localhost 静态服务器 / 本地模拟后端 / fake Firebase compat SDK。**没有连接真实 Firebase、没有访问公网 CDN、没有 Cloudflare 实际部署、没有 iOS/Android 真机测试。** 本地数字不能当成真实公网或真机成绩。

## 1. 结论摘要

- 自动更新真实 Chromium Service Worker 测试（`tests/update.cjs`，7 个场景）**全部通过**：22 个文件首次安装逐文件哈希校验、离线启动、从 8.0.0.4 升级到临时构建 8.0.0.5、拒绝降级、单文件 404 后续传、响应正文挂起超时、对局中延迟切换、下载中刷新恢复。并发触发只产生 **1 次 reload**。
- 旧版救援/迁移（`tests/repair.cjs`）**全部通过**：真实 V7.0.0、V8.0.0.2 旧 `pwa.js` + `sw.js` 下，直接 `/repair.html` 被旧 SW 吞掉；`/api/hub?repair=1` 可打开救援页并升级到 8.0.0.4；旧 V8.0.0.2 自己的更新路径也可自动迁移。localStorage 模拟存档/设置保留，旧缓存仅在新版接管后清理。
- 网络单测（`tests/network-unit.cjs`）**22/22 通过**（含编码/坏数据拒绝、聊天去重/seq、实时首帧/事务、旧快照、降级/重连、停止/取消、配置校验）。
- 真实浏览器网络 E2E（`tests/network-e2e.cjs`）**全部通过**：
  - 实时：3 名玩家加入；并发独立聊天；同房 3 人同时锁定 → 全部进入第 2 回合；`F.view` 仍隐藏 token/对手 order；诊断 UI 绿色/实时；聊天写不改变状态 `s` 的 revision。
  - 降级：故意让 Firebase SDK 加载失败 → 自动转为 REST 轮询（不是手动开关）；2 人聊天正常；B 断网再联网后靠轮询补上错过的准备状态；诊断黄色/轮询。
  - 全部 0 个未捕获页面错误。
- 原回归套件（`online.cjs`、`spectate.cjs` 已改用 `frontier_v6` mock/新传输）：**全部通过**；本报告末节列完整清单。玩法引擎与数值未改。
- 未验证：真实 Firebase RTDB 安全规则/事务/ServerValue/连接状态；Cloudflare Pages 实际 `env.ASSETS` 部署路径；真实公网 50–1000ms 延迟与丢包；iOS Safari PWA、安卓真机、旧主屏幕图标的真实升级。

## 2. 测试环境与数据隔离

- 浏览器：`C:\Program Files\Google\Chrome\Application\chrome.exe`，Playwright `chromium.launch({headless:true})`；测试用独立 browser context / 临时 localStorage，不读写用户真实存档；不连接线上 Firebase（所有 `https://pulsestrikeonline-...` 请求由 Playwright route 或本地 fake server 接管）。
- `tests/update.cjs`、`tests/repair.cjs` 使用真实 HTTP localhost（安全上下文），真实 Service Worker + Cache Storage；临时构建由 `tests/support/make-release.cjs` 从当前工作区复制并把版本号升到 8.0.0.5、重新生成清单。测试结束删除临时目录。
- 旧版 fixture（`tests/support/legacy-site.cjs`）使用从原版 V7.0.0、V8.0.0.2 提取的**真实 `sw.js` 与 `pwa.js`**（`tests/legacy/v700`、`tests/legacy/v8002`），外加最小合成首页与预缓存占位文件；足以复现旧缓存导航拦截与旧更新状态机。注意旧 V7.0 SW 在资源响应带 `Cache-Control: no-store` 时会挂起，因此旧版 fixture 服务器使用通常缓存头（`noStore:false`），新版测试默认 `no-store`。
- 实时 E2E 使用 `tests/support/fake-firebase-backend.cjs` + `fake-firebase-sdk.js`（实现 PSSync 用到的 compat 子集：`.on('value')` 经 SSE、`.transaction` 经 per-path CAS、`push/set/remove`、`ServerValue.TIMESTAMP`、`.info/connected`）；`backend-rest-adapter.cjs` 让初次 REST 请求与实时 SDK 读写**共用同一个内存后端**。这是 API 形状模拟，不是真实 Firebase SDK/网络。
- 自动降级测试使用 `tests/support/rest-mock.cjs`（frontier_v6 root / s.json ETag CAS / c.json push）+ 拦截 Firebase SDK 加载失败；`disableRealtime:true` 只在原 `online.cjs`/`spectate.cjs` 回归里显式用于快速 REST mock（不是降级验证）。

## 3. 更新器 / Service Worker（真实 Chromium）

命令：

```powershell
$env:NODE_PATH="$env:TEMP\ps-pw2\node_modules"
$env:BROWSER_PATH="C:\Program Files\Google\Chrome\Application\chrome.exe"
node tools/build-update-manifest.cjs
node tests/update.cjs
```

实际输出（最后一轮）：

```
A1 first install: all manifest files written + re-read verified 22 files
A2 offline reload served from committed cache
A3 manager panel + repair link present; old race-prone force-clear removed
B upgrade complete: one reload, progress observed, old cache cleaned 120 snapshots
C remote older version ignored (no downgrade)
D 404 failure: old version kept, partial files preserved (7/22), retry resumed with reused=7
E stalled body: failed with timeout, verified 21/22, old page kept
E retry after stalled-body fix succeeded
F in-battle update deferred without reload; activated after returning home
G reload mid-download resumed; reused=0, final verified=22/22
UPDATE TESTS OK
```

测试细节：

| 场景 | 实测断言 |
|---|---|
| 首次安装 | 22 个清单文件逐字节大小 + SHA-256 与页内 `crypto.subtle` 重算一致；`__ps_meta__.committed=true`、`verified=total`；`__ps_progress__` 也存在。 |
| 离线启动 | 安装完成后 `context.setOffline(true)` + reload，首页仍从当前版本缓存启动；恢复联网后自动检查不产生 reload 循环。 |
| 正常升级 | 服务器切换到临时 8.0.0.5 构建后，同时调用 2 次 `checkNow()` + `retry()`；只发生 1 次 `framenavigated` 主框架 reload；旧缓存 `pulse-strike-v8.0.0.4` 被清理，新缓存完整；升级过程观察到 downloading/writing/verifying 等阶段（本地快，共 120 个状态快照）；管理面板无旧 `force-update` 按钮。 |
| 降级保护 | 远端版本改回较旧的 8.0.0.4 后检查：页面仍为 8.0.0.5，缓存不被降级，不 reload。 |
| 单文件 404 | 故意让 `script.js?v=8.0.0.5` 返回 404：状态进入 failed、error.code=`http_404`、页面仍为旧版 8.0.0.4；未提交的 `pulse-strike-v8.0.0.5` 无 `__ps_meta__`，但保留 **7/22** 个已校验文件；失败条显示「更新未完成」且「重试」可用；修复服务器后点击重试成功，最终 `reused=7`。 |
| 响应正文挂起（旧版“19/19 后永久等待”同类问题） | 故意只发响应头并挂起 `network-diagnostics.js` 正文；把临时 SW 的单文件超时缩到 1.1s 且不重试：失败 error.code=`timeout`，进度停在 **21/22**（不得报告 22/22），旧版保留；恢复并重试成功。该断言直接验证“计完成只在正文读取+写入+读回校验后”。 |
| 对局中延迟切换 | 用 `__psGetFrontierState` 模拟 `inBattle:true`：新版已进入 `activating` 且 `waitingForSafe`，1.2s 内 0 reload、版本仍是旧版；弹窗提示“本局结束后”；切回 `home` 并派发 `ps:screen-change` 后自动 reload 到新版，恰好 1 次。 |
| 下载中刷新 | 给静态资源加每请求 220ms 延迟，在 `verified>=2` 但尚未完成时 reload 页面；新页面继续/复用安装，最终 22/22 提交，无错误。该次安装本身未中断，因此最终 `reused=0`；续传复用由上面的 404 用例（`reused=7`）和超时后重试验证。 |
| 无循环/防抖 | 并发触发只 reload 一次；成功后远端与本地相同不 reload；`sessionStorage` reload guard 逻辑在 updater 中；未观察到循环。 |

说明：测试的临时目标版本是 8.0.0.5（仅用于区分“从旧到新”），当前交付版本仍是 8.0.0.4。`tests/update.cjs` 在场景 E 临时改小目标 SW 的超时，以便 1–2s 内验证挂起；生产 `sw.js` 默认单文件 18s、重试 2 次。

## 4. 旧版救援 / 自动迁移（真实旧 SW + 旧 pwa）

命令：`node tests/repair.cjs`。实际输出：

```
--- legacy 7.0.0 repair via /api/hub?repair=1 ---
direct /repair.html is intercepted by old SW as expected; now switch origin to new release
repair 7.0.0 OK: redirected to v8.0.0.4, old cache gone, localStorage preserved
--- legacy 8.0.0.2 repair via /api/hub?repair=1 ---
direct /repair.html is intercepted by old SW as expected; now switch origin to new release
repair 8.0.0.2 OK: redirected to v8.0.0.4, old cache gone, localStorage preserved
--- legacy 8.0.0.2 normal updater migration ---
old pwa migration 8.0.0.2 OK
REPAIR / LEGACY UPGRADE TESTS OK
```

- 真实旧 SW 确认：在旧版 controlled client 上导航 `/repair.html` 返回旧缓存首页（title「旧版焦土战线 V…」）。因此旧版不能靠直接 `/repair.html` 救援。
- `/api/hub?repair=1` 分支由测试服务器等价返回 workspace 的 `repair.html`（模拟 Cloudflare Function 的 `env.ASSETS` 需求；真实函数需部署后自检，见 `DEPLOYMENT.md`）。救援页经旧 SW 放行入口加载后：检查 → 触发新 SW 安装 → 逐文件校验 → 接管 → 自动跳转 8.0.0.4。
- 两版本修复后：`caches.keys()` 只剩 `pulse-strike-v8.0.0.4`；`ps.front2.name`/`sound`/`ps.front8.solo`/自定义 sentinel localStorage 完全保留；控制器 GET_SW_VERSION=8.0.0.4。
- 旧版 `pwa.js` 正常更新路径（V8.0.0.2 → 8.0.0.4）：新版 SW 识别旧缓存无 `updater.js`（`meta.legacyMigration:true`），安装完成后自动 `skipWaiting()`；旧 pwa `controllerchange` 在首页 reload；升级成功、旧缓存清理、localStorage 保留。
- 已修复一个真实死锁：`skipWaiting()` 在 install 的 `waitUntil` 中被 `await` 时，它会等激活、激活等安装结束 → 永远 waiting。现改为 install 内 fire-and-forget + 250ms 后重试，实测旧版自动迁移通过。新版（8.0.0.4+）之间不会自动 skip，仍由 updater 在安全时发送 `SKIP_WAITING`。

## 5. 网络单测（Node）

`node tests/network-unit.cjs` → **22 passed, 0 failed, 22 total**（约 3.3s）。覆盖（摘要）：

- 版本/编码：PSGZ1 往返（中文、长 history）、PSRAW1 兼容、坏 base64/gzip/超长/缺字段拒绝；玩家 token 校验、房间号。
- 聊天：独立数据、作者由当前房间 token 玩家决定、文本 1–80、key 去重、seq 单调、裁剪最近 40、坏聊天条目不崩。
- 请求/实时：初始 REST、watch 后 SDK 事务写、无整房 PUT、旧版本快照丢弃、chatOnly 视图、重复 watch 不累积监听、stop/取消。
- 降级/重连：SDK 加载失败/首帧超时/监听 error/info 断开宽限；REST ETag 412 重试；轮询退避；`retry()` 重连回实时；不把网络抖动当致命 `onError`。
- 致命错误：房间不存在、协议不兼容、玩家被移出 → onError 后停止；坏 payload 不崩循环。

## 6. 实时 / 降级浏览器 E2E

命令：`node tests/network-e2e.cjs`。最后一轮输出：

```
realtime room 035702
A1 3 players joined; all watches connected via realtime SDK (sdkLoaded=true)
A2 diagnostics UI: green/realtime/connected, explicit app-RTT-not-Ping note, retry control present
A3 concurrent 3-player chat delivered; all three clients see all messages
A4 chat separate from state: s revision unchanged; stored state is PSGZ1 compressed
A5 lobby start with three humans OK
A6 all 3 lock concurrently -> round 2 on all; last-lock-to-all-visible ~90ms (this run); SDK transactions +3
A7 F.view still hides tokens and opponent orders through the new transport
REALTIME E2E OK
fallback room 40B461
B1 SDK failed to load -> automatic REST polling fallback (no manual mode switch)
B2 polling fallback: chat delivered via POST c.json, no state PUT for chat
B3 offline -> online reconnect: missed bless event caught up via REST polling
B4 fallback diagnostics: yellow/polling with app-RTT note
FALLBACK E2E OK
NETWORK E2E TESTS OK
```

- A6 的本地无人工延迟（fake backend latency 0）三轮锁定实测 `~73–90ms`（三次运行：73/78/90ms），含 Playwright 点击/UI 渲染；这是 socket 都在本机进程内的**乐观上限**，不能代表公网。
- 降级 B：Firebase SDK 加载被故意阻断（不是 `disableRealtime`），PSSync 自动进入 REST 轮询（`fallback:true, transport:'polling'`），并持续同步。B 离线 0.9s 期间 A 献祭/关闭机缘，B 联网后下一次轮询补上「机缘已关闭」。
- 诊断 UI：实时主机 `#ps-net-diag` 属性 `data-state=connected / data-transport=realtime / data-color=green`；轮询时 `transport=polling / color=yellow`；面板每次都含「应用请求耗时，非 Ping」与重试按钮。Shadow DOM 布局/安全区由模块作者另做 CDP 检查（393×852、320×568、844×390 等，0 个与可见主要控件重叠）；本轮 E2E 未发现遮挡主流程点击。
- 本轮还修复了 **spectate-only 路径** 的首个真实集成缺陷：观战/恢复在没有任何先导 `request` 时直接 `watch`，gzip 组件尚未加载导致 `房间数据需要解压组件`。`network.js` 现在在 `watch()` 前与 `runRequest()` 前 `ensureFflate()`；已有真实 E2E `spectate.cjs` 回归通过。

## 7. 数据量：状态压缩与聊天独立（真实引擎样本，非公网抓包）

使用 Alpha3 引擎（hunt、3 人、全 AI 自动推进）生成真实房间状态 `g`，再测 JSON 与 fflate gzip(level 6)+base64 的载荷（Node；仅测载荷，不是线路总字节）：

| 回合 | 完整 JSON | 其中 history | gzip 原始 | 线格式 PSGZ1（base64） | 占原 JSON |
|---:|---:|---:|---:|---:|---:|
| 2 | 10,338 B | 814 B | 2,211 B | 2,948 B | 28.5% |
| 21 | 34,611 B | 20,281 B | 5,084 B | 6,780 B | 19.6% |
| 41 | 56,324 B | 41,030 B | 6,983 B | 9,312 B | 15.8% |

- 压缩 level 6 约 5ms、解压约 2ms（本机 Node，单次样本）；gzip/base64 往返逐字段一致。长局 history 是主要增长项（R41 约 73%），整房压缩对它最有效；本轮没有拆分 history，以保持 `state+history` 单对象与 `F.apply` 原子性。
- 聊天独立：一条普通聊天消息对象约 **123 B** JSON（`key/seat/name/body/ts`，示例含中文与转义）。旧版聊天随整房 CAS PUT；新版只 `POST/push c`，不改 `s`。R21 状态约 6.8 KB、R41 约 9.3 KB（线格式），因此单条聊天写入的载荷差约 **55×–75×**（只算状态载荷；不含 HTTP/SSE 开销与真实 TLS）。
- 整包离线安装：当前清单 22 个文件，合计约 **1.95 MB**（包含 677 KB script.js、168 KB style.css、Firebase SDK 等）。更新器按文件校验/续传，单文件失败不清空已完成项。
- 实时正常时不再周期拉整房；仅在降级时回退 REST 轮询（默认 1350ms）。需要说明：fake SDK 的 SSE 不是真实 RTDB 的增量协议，本报告没有伪造“真实公网流量”数字。

## 8. 延迟/断线模拟与新旧同步耗时（`tests/network-bench.cjs`）

> 使用本地 fake backend / REST mock 人为延迟每次后端或 REST 请求；测「玩家 B 点击准备就绪 → 玩家 A 页面显示已就绪」的墙钟时间，含 Playwright 点击与 UI 渲染。轮询模式为自动降级路径、间隔 1350ms（与旧页面的固定轮询间隔一致），**不是原 Alpha3 客户端代码本身**。属于本地模拟，不是公网/真机成绩。

| 每次后端/REST 请求人工延迟 | 实时通道中位数（3 次） | 自动降级轮询中位数（3 次，1350ms 间隔） |
|---:|---:|---:|
| 50 ms | 222 ms（216/222/270） | 1312 ms（1309/1312/1431） |
| 200 ms | 687 ms（681/687/705） | 1430 ms（1420/1430/1458） |
| 500 ms | 1573 ms（1571/1573/1574） | 1731 ms（1714/1731/1754） |
| 1000 ms | 3111 ms（3109/3111/3114） | 2260 ms（2229/2260/4452） |

原始数据：`tests/network-bench-results.json`。重要说明：

- 实时路径在低延迟（50–200ms）明显快于 1350ms 轮询；但本次 **fake SDK** 用「SSE 通知 → 再 GET 根节点」模拟实时更新、每个请求都吃人工延迟，因此高延迟（1000ms）出现了 3× 延迟的放大（3111ms），轮询反而中位数较低（2260ms，另有一次 4452ms 的相位离群值）。真实 Firebase WebSocket 增量推送可能不同；**不能据此声称实时路径在所有公网情况下都更快**。
- 轮询结果受采样相位影响大（每 1350ms 才读一次），这也是旧版用户感觉“操作慢半拍”的来源；新版正常实时模式无固定轮询间隔，降级时才回退。
- 这些数字只用于比较本实现两种模式的相对量级与验证机制，不是旧 Alpha3 客户端与新版真机公网对比。未测真实随机丢包、TLS 建连、跨省/跨境 CDN、低端机渲染耗时。

- 另验证的异常/断线：单文件 404、响应正文挂起超时、SDK 不可用自动降级、B 离线 0.9s 后再联网补拉；`tests/update.cjs` 中下载 404/超时后旧版保留并可续传。
- **没有做**：真实公网 50/200/500/1000ms 往返与真实随机丢包；真实 Firebase 事务/WebSocket 长连接断开重连；Cloudflare 线上 404/超时；iOS 后台挂起时 SW 安装被系统终止的恢复。

## 9. 回归清单（最终状态）

最终一轮（本报告生成前）需重跑并记录于 `TEST_REPORT.md` 的 V8.0.0.4 节；计划覆盖：

- 原 15 个脚本：`tutorial`、`mobility`、`raid`、`rooms`、`devhub`、`forge-mobile`、`earthworks-mobile`、`mobile`、`motion-mobile`、`online`、`raid-mobile`、`results`、`spectate`、`earthworks`、`terrain8 20`（`sim8` 可另跑）。
- 本轮：`network-unit`、`update`、`repair`、`network-e2e`、`network-bench`。
- `online.cjs` 与 `spectate.cjs` 的 mock 已迁移到 `frontier_v6`：聊天独立（`assert chatPosts>=2`、不再要求聊天 CAS 冲突），ETag 冲突改在后续锁/状态写验证；观战新增 `spectate` watch 与断线恢复断言。玩法断言保持原样。

## 10. 未验证与已知限制

1. 真实 Firebase 项目：`.info/connected`、真实 RTDB 事务重试与 `applyLocally=false`、`ServerValue`、空节点 `X-Firebase-ETag`、安全规则（尤其 `frontier_v6` 的 `s`/`c` 权限）。上线前须按 `DEPLOYMENT.md` 第 5 节确认；本报告不声称线上已可用。
2. 真实 Cloudflare Pages Functions：`/api/hub?repair=1` 由本地等价 route 验证 HTML 返回语义；实际 `env.ASSETS`、`_headers` 与路由需部署后自检。
3. GitHub Pages 旧版无法纯静态绕过旧 SW；必须 Cloudflare Pages 入口或手工清站点数据（先备份），见 `REPAIR_GUIDE.md`。
4. 真机：iOS Safari/主屏幕 PWA（SW 安装可能被后台挂起中断）、安卓 Chrome/鸿蒙、热点 LAN、弱网省电；未测试。旧版主屏幕图标更新后可能仍显示旧图标，需系统刷新/重装。
5. 事务超时后无法真正撤销已发出的写；结果不明的写不自动重试。聊天 `c` 节点不服务端裁剪；长房间可持续增长。
6. 实时连接正常但 Firebase 静默假死的情况，依赖首帧超时/信息连接事件/手动重连；真实 SDK 行为未验证。
