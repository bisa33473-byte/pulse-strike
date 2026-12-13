# 项目维护约定

- 每次版本更新都要写更新日志：在 `script.js` 的 `DEVLOG_SEED` 最前面新增有唯一编号、版本、时间和具体变更的条目，同步 `README.md` 与 `devhub.html` 的版本记录。保留历史条目，不覆盖云端人工编辑。没有实际发布时，不声称已同步到云端。
- 同步 `version.json`、首页资源版本、离线缓存、账号和反馈版本。遵循用户指定的版本号，允许四段版本号。
- 玩法变化同步更新游戏内教程、图鉴和必要的实操测试。运行 `node tests/tutorial.cjs --write-guide` 更新离线指南，再运行 `node tests/tutorial.cjs` 验证。不要覆盖玩家存档。
- 新版 AI 初稿请以 `createdAt:null,updatedAt:null` 占位，更新 `version.json` 后运行 `node tools/stamp-devlog.cjs` 一次，写入实际生成时刻。不要手填整点或在玩家打开页面时用当前时间替换历史记录。
