# V8.0.0.2 山河易势 · Alpha 2
从此包继续，先读 AGENTS.md。原始基线为工作区 Pulse-Strike-V7.1.zip，不要用早期 V7.0 仓库替换。未推送、未部署。以本包为准，Alpha1 只作中途备份。
## 代码入口
script.js 的 Frontier 供单机、Firebase、Node 及安卓共用。area 计算终局中心和预报，prepare 每轮重建地图，finaleShape 生成一次地貌，fracture 选连通边缘，evacuate 在攻击及地形结算后扣血和强制转移。g.fall 仅记录当前波，g.lost 按格保存塌陷回合。圈外按原始半径3和 storm 时钟结算。断层不可走，不阻挡视线。
fieldWork 按本轮动作生成 g.works，overlayWorks 应用于下一轮地图。只在视野内返回 buildings 的精确耐久，地形记忆仍由 discover 管理。tileMap 绘制倒计时和断层，zoneChip 预警。workshops.forge 为第10章。存档使用 ps.front8，旧版存档未删除。协议82/83，不混用 V7.1 和 Alpha1。
## 恢复与验收
Node 22、Playwright、Chromium。设 BROWSER_PATH 指向浏览器，逐个运行 node tests/*.cjs 下各文件。node tests/terrain8.cjs 20 为160局模拟。改教程后 node tests/tutorial.cjs --write-guide。新版本按 AGENTS.md 更新并盖时间戳。MobileHost/README.md 说明 APK 构建，私钥未放入包。构建 APK 后在根目录运行 python3 tools/preview8.py 生成外层单文件预览。联机前全部使用同一版并新开房。
## 下一步
按 DEVELOPMENT_PLAN.md，先做真机测试。注意隐蔽目标遗留脚印、强制转移同格及相邻敌人打断疾行。没有实测跨设备热点、外网 Firebase 或高负载功耗。测试 APK 和稳定版可并存，端口都是 8787，请先退出另一房主端。
