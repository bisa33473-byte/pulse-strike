# 稳链更新 · 当前路线

## 已交付（2026-12-18，本地完成，未发布）

- **8.0.0.3 山河易势 · 地脉改道**（上一轮）：浅河/木桥/裂崖与石工子菜单、AI/教程/图鉴/第 11 章实操；15 组回归 + 600 局模拟；真实旧版 8.0.0.3 未推 GitHub/未上线。
- **8.0.0.4 稳链更新**（本轮）：不改玩法；重做自动更新器与 Service Worker（逐文件校验/续传/真实进度/安全切换/防循环）；新增独立救援页与 Cloudflare `/api/hub?repair=1` 入口；云端联机迁移到 `frontier_v6` 实时监听+原子事务，状态 gzip 压缩、聊天独立，失败自动降级轮询；新增网络诊断与 CDN 配置。详见 `NETWORK_CHANGES.md`、`NETWORK_TEST_REPORT.md`、`REPAIR_GUIDE.md`、`DEPLOYMENT.md`。

## 本轮验收优先级（未完成）

1. **真实环境验证**：Cloudflare Pages 预发（`/api/hub?repair=1`、`_headers`、`env.ASSETS`）+ 真实 Firebase 测试项目（`frontier_v6` 规则、SDK 事务/实时/断线）；不能用本地 fake SDK 结果代替上线。
2. **真机验收**：iPhone Safari 主屏幕 PWA 首次安装/升级/后台挂起恢复；安卓旧 Alpha3 自动迁移与 APK 安装（`cn.pulsestrike.frontieralpha4`，本地签名密钥不在包内）；真实 2–3 人跨网络联机/观战/聊天。
3. **弱网**：真实 50/200/500/1000ms + 随机丢包/断网恢复；核对实时连接假死、轮询退避上限、事务超时后重复提交风险。
4. **运维**：确定旧 `frontier_v5` 房间与旧 `chat` 的保留/清理策略；观察聊天 `c` 节点增长并决定服务端裁剪/TTL；旧版用户迁移公告与 GitHub Pages 手工救援说明。
5. 合并分支后重新生成 `update-manifest.json`、重跑 `tests/update.cjs` / `tests/repair.cjs` / `tests/network-e2e.cjs` / `tests/online.cjs`；不要手工改清单哈希。

## 后续玩法路线（未开始，需重新评估）

- Alpha 下一轮候选：天气潮汐与战场机关（烽火台、水闸、祭坛等）、双层地图与地下 AI、终局底牌/战争遗迹时间轴与完整复盘。
- 任何玩法变化都要另做设计、手机操作密度与联机带宽评估；本轮的网络/更新改动不应与玩法合并发布时混用版本号。
- Alpha2/V7.1 回退包仍在 Downloads，未改动。
