# Pulse Strike V8.2.0 增量更新说明

> 本说明由 `tools/build-release.cjs` 按实际内容差异自动生成，是交付包的一部分。
> 增量包**只包含新增与修改的文件**，不能单独运行；请先准备基准版本完整目录，再按本说明应用。
> 基准：目录 `C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0-baseline`（V8.1.0，120 个文件，5.85 MB）。

> 版本说明（version.json）：山河为界：河桥边界、四类地理模板、桥梁攻防与潮汐终局

## 1. 基准与交付物

| 项目 | 内容 |
| --- | --- |
| 新版版本 | 8.2.0（build 20261219-33） |
| 比较基准 | `C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0-baseline`（V8.1.0，120 个文件，5.85 MB） |
| 基准文件数 / 体积 | 120 个 / 5.85 MB / 6,132,060 字节 |
| 新版文件数 / 体积 | 156 个 / 13.21 MB / 13,847,630 字节（不含排除项） |
| 本次差异 | 新增 36 · 修改 27 · 删除 0 · 重命名 0 · 未变 93 |
| 增量包 | 63 个文件，原始合计 9.74 MB / 10,209,326 字节 |
| 完整包 | 156 个文件，原始合计 13.21 MB / 13,847,630 字节 |
| 打包时间戳（zip 内） | 2000-01-01T00:00:00.000Z（固定值，保证重复运行得到相同 zip） |

输出目录中的交付文件：

- `Pulse-Strike-V8.2.0-Full.zip`：完整项目。默认解压得到一层 `Pulse-Strike-V8.2.0` 目录。
- `Pulse-Strike-V8.2.0-Patch.zip`：增量包。**没有顶层目录**，解压到基准版本根目录即可覆盖同名文件。
- `Pulse-Strike-V8.2.0-Deleted-Files.txt`：删除文件清单（补丁 zip 无法表达删除）。
- `Pulse-Strike-V8.2.0-Version-Notes.md`：版本说明 / 更新日志摘要。
- `Pulse-Strike-V8.2.0-Release-Manifest.json`：机器可读清单（全部文件 SHA-256、新增/修改/删除/重命名、验证结果、zip 大小与 SHA-256）。
- `Pulse-Strike-V8.2.0-Patch-README.md`：本说明的副本。

> 各 zip 文件的大小、SHA-256 与自动验证结果以 Release-Manifest.json 为准。

## 2. 应用步骤（Windows）

1. **备份**：把当前线上/本地的基准版本完整复制一份（或确认已有版本库 / 旧压缩包可回滚）。不要直接对唯一一份目录或线上文件动手。
2. **删除旧文件**：打开 `Pulse-Strike-V8.2.0-Deleted-Files.txt`，在**基准目录副本**中删除其中列出的相对路径（本次共 0 个；没有则跳过）。重命名的旧路径也在这份清单里。
3. **解压增量包**：把 `Pulse-Strike-V8.2.0-Patch.zip` 解压到基准目录副本的**根目录**并覆盖同名文件。zip 内是相对项目根的路径，不要多套一层文件夹。
4. **确认应用结果**：应用补丁后的目录应与 Full.zip 解压出的完整新版逐字节一致（本工具在生成时已自动验证一次）。
   - 可自检：在最终新版项目目录下执行 `node tools/build-release.cjs --project "<新版项目目录>" --baseline "<应用补丁后的目录>" --dry-run`；显示 `新增 0 / 修改 0 / 删除 0` 即一致。
5. **上传 / 部署**：按第 3 节上传 GitHub；部署注意事项见仓库 `DEPLOYMENT.md`。
6. **关于完整包**：`Pulse-Strike-V8.2.0-Full.zip` 共 156 个文件，超过 GitHub 网页单次 100 个文件上限，只适合本地备份 / 全新解压，不要直接用网页整包上传。

> 顺序方面：先按清单删除、再解压覆盖（与工具验证流程一致）；如果只是常规的新增/修改文件，先解压再删除通常也没问题，但若清单中含「仅大小写不同」的重命名，务必先删旧路径再解压。

## 3. GitHub 上传教程

**推荐（有 Git 命令行 / GitHub Desktop 时）**：在应用补丁后的目录执行一次性提交，新增、修改、删除会在同一个提交里原子生效：

```
git add -A
git commit -m "release: Pulse Strike V8.2.0"
git push
```

**纯 GitHub 网页上传（没有 git 时）**：

1. 打开仓库 → **Add file → Upload files**。
2. 在应用补丁后的目录中，把本次「新增 + 修改」的文件 / 文件夹拖入上传区，保持相对目录结构（GitHub 会保留子目录路径）。**一次最多上传 100 个文件**。本次增量包含 63 个变更文件。
3. **删除旧文件**：按 `Pulse-Strike-V8.2.0-Deleted-Files.txt`（共 0 个），在 GitHub 仓库中逐个打开对应文件 → 右上角 `...` → **Delete file** → Commit changes。删除较多时，用 git 命令行 `git rm <路径...>` 更稳妥。
4. 上传的是**文件本身**，不是 zip 包；不要把 zip、Release-Manifest.json 等交付旁文件一起上传（它们已被工具排除在压缩包之外）。
5. 提交信息建议：`Pulse Strike V8.2.0 增量更新`。
6. 提交后检查：仓库里的 `version.json` 是 `8.2.0`；`update-manifest.json` 已更新；`sw.js`、`index.html`、`script.js` 等（见第 5 节）均已更新。

> 只上传本说明是不够的：必须上传「新增 / 修改清单」里的全部文件，并按「删除清单」删掉旧文件，否则线上会出现版本不一致或 404。
> 上传文件数按增量包内文件数（63）计；重命名的目标文件计入新增 / 修改。GitHub 网页单次上限默认按 100 个文件；可用 `--max-upload-files` 调整。

## 4. 本次变更文件清单

### 4.1 新增（36 个，其中重命名目标 0 个）

- `BALANCE_REPORT-V8.2.md`
- `CHANGELOG-V8.2.md`
- `HANDOFF-V8.2.md`
- `MODIFIED_FILES-V8.2.md`
- `PATCH-README.md`
- `Pulse-Strike-V8.2.0.apk`
- `RELEASE_NOTES-V8.2.md`
- `TEST_REPORT-V8.2.md`
- `boundary-ui.css`
- `boundary-ui.js`
- `content-v82.js`
- `geology.js`
- `screenshots/82-bridge-aim.png`
- `screenshots/82-bridge-repair.png`
- `screenshots/82-finale-river.png`
- `screenshots/82-map-citadel.png`
- `screenshots/82-map-marsh.png`
- `screenshots/82-map-split.png`
- `screenshots/82-map-triple.png`
- `screenshots/README.md`
- `tests/boundary-core82.cjs`
- `tests/boundary-ui82-demo.svg`
- `tests/boundary-ui82.cjs`
- `tests/combat82.cjs`
- `tests/content82.cjs`
- `tests/geology82.cjs`
- `tests/release82.cjs`
- `tests/screenshots82.cjs`
- `tests/sim82-edge-result.json`
- `tests/sim82-result.json`
- `tests/sim82-run.log`
- `tests/sim82-summary.md`
- `tests/sim82.cjs`
- `tools/build-release.cjs`
- `tools/release82.cmd`
- `tools/release82.ps1`

### 4.2 修改（27 个）

- `MobileHost/AndroidManifest.xml`
- `MobileHost/README.md`
- `MobileHost/assets.py`
- `Pulse-Strike-LAN.apk`
- `Pulse-Strike-V6.7-Guide.txt`
- `README.md`
- `account.js`
- `devhub.html`
- `index.html`
- `network-diagnostics.js`
- `network.js`
- `pwa.js`
- `script.js`
- `social.js`
- `sw.js`
- `tests/earthworks-mobile.cjs`
- `tests/earthworks.cjs`
- `tests/finale81.cjs`
- `tests/maps81.cjs`
- `tests/mobility.cjs`
- `tests/motion-mobile.cjs`
- `tests/network-unit.cjs`
- `tests/tutorial.cjs`
- `tools/build-update-manifest.cjs`
- `update-manifest.json`
- `updater.js`
- `version.json`

### 4.3 重命名（0 对；内容完全相同，按内容哈希识别）

（无）

### 4.4 删除（0 个；补丁包不会自动删除，请按 Deleted-Files.txt 操作）

（无）

### 4.5 未变化（93 个，不在增量包内）

未变化的文件保持基准版本原样，无需上传。

## 5. 关键版本 / 缓存文件

| 文件 | 本次状态 | 是否在增量包 |
| --- | --- | --- |
| `version.json` | 修改 | 是 |
| `update-manifest.json` | 修改 | 是 |
| `sw.js` | 修改 | 是 |
| `index.html` | 修改 | 是 |
| `manifest.webmanifest` | 未变化 | 否（未变化） |
| `pwa.js` | 修改 | 是 |
| `updater.js` | 修改 | 是 |

- `update-manifest.json`：已校验通过，26 个文件的大小与 SHA-256 与当前项目一致；`index.html` 的 17 个本地资源引用均已收录。
- 若使用 Service Worker 自动更新：必须在全部文件最终确定后运行 `node tools/build-update-manifest.cjs` 重新生成清单，再重新运行本工具打包；打包后不要再修改任何文件。

## 6. 排除项与说明

- 默认排除（对基准与新版同时生效，不进入任何 zip）：`.git`、`.hg`、`.svn`、`node_modules`、缓存 / 临时目录（`.cache`、`tmp`、`temp` 等）、系统垃圾文件、密钥与凭据（`.env`、`*.pem`、`*.key`、`secrets/` 等）、以前的发布产物（`*-Full.zip`、`*-Patch.zip`、`*-Release-Manifest.json` 等）。
- 个人 / 内部工作文档：默认排除 `_task_doc.txt`、`_user_request.txt`、`V82_CONTRACT.md`、`tools/PATCH-README.draft.md`（加 --include-internal 可纳入）。
- 本次实际排除 3 项（当前项目）：
  - `V82_CONTRACT.md`（个人/内部文档）
  - `_task_doc.txt`（个人/内部文档）
  - `tools/PATCH-README.draft.md`（个人/内部文档）

- **不依据修改时间**：全部差异按文件内容 SHA-256 判断；只改了 mtime、内容没变的文件视为未变化，不会进入增量包。
- **重命名**：仅当旧路径与新路径内容完全相同时识别为「重命名」；移动并修改了内容的文件按「删除旧路径 + 新增新路径」处理，结果同样正确。
- **补丁包**：只包含新增（含重命名目标）+ 修改文件的完整新内容；不包含未变化文件，也不包含删除操作。二进制文件同样按内容哈希判断并整文件包含。
- **符号链接**：不跟随、不打包，只记录警告。
- **git 基准**：`--baseline-git <ref>` / `git:<ref>` 需要本机 git CLI 和 `.git` 仓库，且会用 `git archive`（会遵守 `.gitattributes` 的 export-ignore）；本机没有 git 时请用 `--baseline <旧版目录>`。
- **ZIP64**：未实现；单包超过 4GB 或超过 65535 个文件会报错。**ZIP 时间戳固定**为构建常量，重复运行得到字节相同的 zip。
- 基准目录只读：工具只在临时目录复制基准并应用补丁；不会修改或删除基准原目录。

## 7. 自动验证与复验

工具在写出交付物前会自动完成（默认无法关闭，除非用 `--dry-run` 只分析）：
1. 重新读取 Full.zip → 解压到临时目录 → 与当前项目（按相同排除规则）逐文件比较路径集合、大小与 SHA-256；
2. 把基准复制到临时目录 → 按 `Pulse-Strike-V8.2.0-Deleted-Files.txt` 删除 → 解压覆盖 Patch.zip；
3. 比较 Patch 应用后的目录与当前项目、Full.zip 解压结果完全一致；同时复查基准原目录未被修改、打包期间项目文件未发生并发改动；
4. 结果写入 `Pulse-Strike-V8.2.0-Release-Manifest.json` 的 `verification` 字段。任一步失败会以退出码 4 结束，且**不会发布本次 zip / 说明**。

复验命令：

```
node tests/release82.cjs
node tools/build-release.cjs --baseline "<旧版目录>" --dry-run
```

第二条应显示 `新增 0 / 修改 0 / 删除 0`（前提：当前项目就是最终新版，且旧版目录已按本说明应用补丁）。

## 8. 回滚与注意

- 上传 / 部署前保留基准版本的完整目录或旧版完整 zip；需要回滚时恢复旧文件，并把 `version.json`、`update-manifest.json`、`sw.js` 一起回退到同一旧版本。
- 注意 Service Worker 的更新规则（见 `DEPLOYMENT.md`）：线上已安装新版 SW 后，单纯把文件回退到旧版本号可能不会自动降级；应发布更高修复版本，或按 `REPAIR_GUIDE.md` 处理。
- 救援 / 修复说明：`REPAIR_GUIDE.md`。
- 本工具只生成本地发布物并做本地解包验证；**不代表已上传 GitHub、已部署线上或已同步云端**。

---
*自动生成：tools/build-release.cjs v1.0.0；基准：`C:\Users\梅小正\Downloads\Pulse-Strike-V8.1.0-baseline`；版本：8.2.0。*
