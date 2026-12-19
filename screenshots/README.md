# V8.2.0 实际运行截图

均由 `tests/screenshots82.cjs` 通过本机 Chrome + Playwright 加载真实 `index.html`、恢复由真实 `Frontier` 创建/推进的存档状态后截图（1440×900，无概念图、无拼贴）。复现：

```powershell
$env:NODE_PATH='C:\Users\梅小正\AppData\Local\Temp\ps-pw2\node_modules'
$env:BROWSER_PATH='C:\Program Files\Google\Chrome\Application\chrome.exe'
node tests/screenshots82.cjs
```

| 文件 | 展示内容 |
| --- | --- |
| `82-map-split.png` | 「断流双岸」全图：弯曲主河沿公共边延伸、2 座木桥、常开/封滩浅滩、两岸地形差异 |
| `82-map-triple.png` | 「三河洲」全图：三臂汇流分三洲，每洲桥梁与常开浅滩 |
| `82-map-citadel.png` | 「孤城」全图：约 7 格内城被环河围住，3 木 + 1 石桥与渡口 |
| `82-map-marsh.png` | 「千岛水乡」全图：四向支流、多桥多浅滩、多个可绕行区域 |
| `82-bridge-aim.png` | 第 13 章第 4 节：单点预判瞄准木桥，高亮桥梁目标并显示「弹 ×2 · 预计耐久 2→0 / 2 · 共享预判冷却」 |
| `82-bridge-repair.png` | 第 13 章第 5 节：站在桥端抢修断石桥，显示「石桥 0/4 · 已断 → 预计满耐久 · 2 AP」与锁按钮 `/2 AP` |
| `82-finale-river.png` | 「孤城」4 人真实推进到第 20 轮的终局：12 格已塌陷、6 格金 2 预告、2 处风暴眼裂隙，河岸/桥梁边界仍保留且可通行数 ≥14 |

说明：

- 四张模板图使用游戏内「战场预报 → 全图」弹窗（`#fAtlasFull`）显示完整 61 格已探明地图；画面是主 UI 中同一 `tileMap`/`renderMinimap` 的边界图层，而非另画的静态示意图。
- 终局图为 `geo:'citadel'`、4 人、快速、bless=false 的真实 `F.prepare`/`F.evacuate` 序列：R16 进终局，R17/R19 结算塌陷，R20 准备后存档；视角单位移到中心并全图已知，截图未修改地图或边界数据。
- 截图保存的时间为 2026-12-19；具体文件 SHA-256 会随最终重生成更新，发布版本以 `Pulse-Strike-V8.2.0-Release-Manifest.json` 为准。
