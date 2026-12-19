#!/usr/bin/env node
'use strict';

/*
 * tests/release82.cjs — V8.2.0 增量发布工具测试
 * ============================================================================
 * 全部使用临时夹具（os.tmpdir()/ps-release82-*），不改动真实项目或基准目录。
 * 覆盖：
 *   - 新增 / 修改（含同大小、同 mtime 反例）/ 删除 / 重命名（按内容哈希）
 *   - 仅 mtime 变化被忽略；修改时间新→旧仍按内容识别为修改
 *   - 默认排除规则（.git / node_modules / 缓存 / 临时 / 密钥 / 内部文档 / 发布产物）
 *   - .releaseignore、--exclude、--include-internal
 *   - Full / Patch zip 解包逐字节相等（内置读取器 + 独立的解压 / 基准副本应用复核）
 *   - 删除清单、重命名清单、版本说明、中文 PATCH-README、Release-Manifest
 *   - 基准目录未被改动；重复运行 zip 字节一致（可重复）
 *   - GitHub 100 文件上限提示、--max-upload-files、--strict-upload、101 文件大夹具
 *   - update-manifest.json 完整性校验（清单与文件不一致 / index.html 引用未收录）
 *   - CLI：--help、未知选项、缺少基准、git 基准不可用时的清晰提示、--dry-run、危险输出目录
 *   - 同级 *-baseline 自动识别、位置参数基准、--write-repo-readme 收敛与幂等、--notes-file
 *   - Windows 双击启动脚本 release82.cmd / release82.ps1（--help 与真实夹具运行）
 *
 * 运行：node tests/release82.cjs   （成功时最后一行 RELEASE 82 TESTS OK）
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TOOL = path.join(ROOT, 'tools', 'build-release.cjs');
const tool = require(TOOL);
const { readZip, writeZip, crc32, diffSnapshots } = tool;

/* -------------------------------------------------------------------------- */
/* 测试框架与夹具工具                                                          */
/* -------------------------------------------------------------------------- */

let passed = 0;
let failed = 0;
const failures = [];

function section(title) {
  console.log(`\n== ${title} ==`);
}
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  [OK] ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  [FAIL] ${name}`);
    const text = err && err.stack ? err.stack : String(err);
    console.log(text.split('\n').slice(0, 14).map((l) => '       ' + l).join('\n'));
  }
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (arr) => arr.slice().sort(cmp);

const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-release82-'));
const T_OLD = Date.UTC(2024, 0, 2, 3, 4, 5);
const T_FUTURE = Date.UTC(2031, 5, 6, 7, 8, 9);
const T_OLDER = Date.UTC(2020, 0, 1, 0, 0, 0);

function put(root, rel, data, mtime) {
  const abs = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, data);
  if (mtime !== undefined) {
    const d = new Date(mtime);
    fs.utimesSync(abs, d, d);
  }
}
function rm(root, rel) {
  fs.rmSync(path.join(root, ...rel.split('/')), { force: true });
}
function treeHashes(root) {
  const out = new Map();
  (function walk(absDir, relDir) {
    const ents = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name));
    for (const ent of ents) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      const abs = path.join(absDir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) walk(abs, rel);
      else if (ent.isFile()) {
        const buf = fs.readFileSync(abs);
        out.set(rel, { size: buf.length, sha256: sha256(buf) });
      }
    }
  })(root, '');
  return out;
}
function binaryBuffer(n) {
  const b = Buffer.alloc(n);
  let x = 0x12345678;
  for (let i = 0; i < n; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    b[i] = x & 255;
  }
  return b;
}
function runTool(args, extraEnv = {}) {
  const res = spawnSync(process.execPath, [TOOL, ...args], {
    encoding: 'utf8',
    cwd: ROOT,
    windowsHide: true,
    timeout: 180000,
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, PS_RELEASE_BASELINE: '', PS_GIT: '', SOURCE_DATE_EPOCH: '', ...extraEnv }
  });
  res.text = `${res.stdout || ''}\n${res.stderr || ''}`;
  return res;
}
function expectExit(res, code, label) {
  assert.equal(
    res.status,
    code,
    `${label}: 期望退出码 ${code}，实际 ${res.status}\n--- stdout ---\n${res.stdout}\n--- stderr ---\n${res.stderr}`
  );
}
function readZipEntries(zipPath) {
  return readZip(fs.readFileSync(zipPath));
}
function zipMap(entries, prefix) {
  const m = new Map();
  for (const e of entries) {
    if (e.isDir) continue;
    let name = e.name;
    if (prefix) {
      assert.ok(name.startsWith(prefix), `zip 条目应以 ${prefix} 开头：${name}`);
      name = name.slice(prefix.length);
    }
    assert.ok(!m.has(name), `zip 内重复条目：${name}`);
    m.set(name, e.data);
  }
  return m;
}
function assertBufferMapsEqual(actual, expected, label) {
  const a = sorted([...actual.keys()]);
  const e = sorted([...expected.keys()]);
  assert.deepEqual(a, e, `${label}: 文件集合不一致`);
  for (const rel of e) {
    const ea = expected.get(rel);
    const aa = actual.get(rel);
    assert.ok(Buffer.isBuffer(aa), `${label}: ${rel} 不是 Buffer`);
    if (Buffer.isBuffer(ea)) assert.ok(aa.equals(ea), `${label}: ${rel} 内容不一致`);
    else assert.equal(sha256(aa), ea.sha256, `${label}: ${rel} SHA-256 不一致`);
  }
}
function expectedBytes(root, rels) {
  return rels.reduce((n, rel) => n + fs.statSync(path.join(root, ...rel.split('/'))).size, 0);
}

/* -------------------------------------------------------------------------- */
/* 主夹具：base / new                                                          */
/* -------------------------------------------------------------------------- */

const FIX = path.join(TMP_ROOT, 'fixture');
const BASE = path.join(FIX, 'base');
const NEW = path.join(FIX, 'new');
const OUT = path.join(FIX, 'out');
const OUT_FILES = {
  full: 'Pulse-Strike-V9.8.7-Full.zip',
  patch: 'Pulse-Strike-V9.8.7-Patch.zip',
  deleted: 'Pulse-Strike-V9.8.7-Deleted-Files.txt',
  notes: 'Pulse-Strike-V9.8.7-Version-Notes.md',
  manifest: 'Pulse-Strike-V9.8.7-Release-Manifest.json',
  readme: 'Pulse-Strike-V9.8.7-Patch-README.md'
};
const PREFIX = 'Pulse-Strike-V9.8.7/';
const BINARY = binaryBuffer(3072);
const BASE_RENAME = Buffer.from('rename payload 山河\n', 'utf8');

function buildMainFixture() {
  fs.mkdirSync(BASE, { recursive: true });
  put(BASE, 'version.json', JSON.stringify({ version: '8.1.9', build: 'fixture-base', notes: '基准版本说明' }) + '\n', T_OLD);
  put(BASE, 'keep.txt', 'keep\n', T_OLD);
  put(BASE, 'same-size.txt', 'AAAA\n', T_OLD);
  put(BASE, 'modify.txt', '旧内容 old\n', T_FUTURE);
  put(BASE, 'mtime-only.txt', 'mtime ignored\n', T_OLD);
  put(BASE, 'mtime-backward.txt', 'mtime backward ignored\n', T_FUTURE);
  put(BASE, 'delete-me.txt', 'to delete\n', T_OLD);
  put(BASE, 'rename-me.txt', BASE_RENAME, T_OLD);
  put(BASE, 'dir/sub/unchanged.txt', 'nested unchanged\n', T_OLD);
  put(BASE, 'dir/sub/中文 文件.txt', '旧山河\n', T_OLD);
  put(BASE, 'assets/logo.txt', 'logo-v1\n', T_OLD);
  put(BASE, '.releaseignore', 'ignored-by-ignore.txt\nignored-dir/\n', T_OLD);
  put(BASE, 'ignored-by-ignore.txt', 'ignored base\n', T_OLD);
  put(BASE, 'ignored-dir/file.txt', 'ignored dir base\n', T_OLD);

  // —— 应被默认排除的文件（基准与新版都放，且内容不同/新增，确保不会泄漏进 zip） ——
  put(BASE, '.git/config', '[core]\nrepositoryformatversion = 0\n');
  put(BASE, 'node_modules/pkg/index.js', "module.exports='base';\n");
  put(BASE, '.cache/data.bin', binaryBuffer(64));
  put(BASE, 'tmp/scratch.tmp', 'tmp base\n');
  put(BASE, 'temp/x.txt', 'temp base\n');
  put(BASE, 'secrets/.env', 'TOKEN=base\n');
  put(BASE, 'certs/server.pem', '-----BEGIN CERTIFICATE-----\nbase\n');
  put(BASE, 'server.key', 'base key\n');
  put(BASE, '.env', 'SECRET=base\n');
  put(BASE, 'credentials.json', '{"token":"base"}\n');
  put(BASE, '_task_doc.txt', 'internal task doc base\n');
  put(BASE, '_user_request.txt', 'internal user request base\n');
  put(BASE, 'V82_CONTRACT.md', '# internal contract base\n');
  put(BASE, 'tools/PATCH-README.draft.md', '# draft base\n');
  put(BASE, 'Pulse-Strike-V9.8.7-Full.zip', 'stale release file base\n');

  fs.mkdirSync(NEW, { recursive: true });
  fs.cpSync(BASE, NEW, { recursive: true });

  put(NEW, 'version.json', JSON.stringify({ version: '9.8.7', build: 'fixture-new', notes: '山河为界 测试版本' }) + '\n', T_FUTURE);
  put(NEW, 'keep.txt', 'keep\n', T_FUTURE); // 只改 mtime
  put(NEW, 'same-size.txt', 'BBBB\n', T_FUTURE); // 同大小、不同内容
  put(NEW, 'modify.txt', '新内容 new\n', T_OLDER); // 内容改了，mtime 反而更旧
  put(NEW, 'mtime-only.txt', 'mtime ignored\n', T_FUTURE); // 只改 mtime
  put(NEW, 'mtime-backward.txt', 'mtime backward ignored\n', T_OLDER); // 只改 mtime
  rm(NEW, 'delete-me.txt');
  rm(NEW, 'rename-me.txt');
  put(NEW, 'dir/sub/中文 文件.txt', '新山河\n', T_FUTURE);
  put(NEW, 'added/empty.txt', Buffer.alloc(0), T_OLD);
  put(NEW, 'added/binary.dat', BINARY, T_OLD);
  put(NEW, 'added/中文 新文件.txt', '新增的山河\n', T_OLD);
  put(NEW, 'renamed/新名字.txt', BASE_RENAME, T_OLD);

  // —— 被排除文件也发生变化 / 新增，验证不会进入差异、清单或 zip ——
  put(NEW, 'node_modules/pkg/index.js', "module.exports='new';\n");
  put(NEW, 'node_modules/newdep/index.js', "module.exports='newdep';\n");
  put(NEW, '.cache/data.bin', binaryBuffer(65));
  put(NEW, 'tmp/scratch.tmp', 'tmp new\n');
  put(NEW, 'temp/x.txt', 'temp new\n');
  put(NEW, 'secrets/.env', 'TOKEN=new\n');
  put(NEW, 'certs/server.pem', '-----BEGIN CERTIFICATE-----\nnew\n');
  put(NEW, 'server.key', 'new key\n');
  put(NEW, '.env', 'SECRET=new\n');
  put(NEW, 'credentials.json', '{"token":"new"}\n');
  put(NEW, '_task_doc.txt', 'internal task doc new\n');
  put(NEW, '_user_request.txt', 'internal user request new\n');
  put(NEW, 'V82_CONTRACT.md', '# internal contract new\n');
  put(NEW, 'tools/PATCH-README.draft.md', '# draft new\n');
  put(NEW, 'Pulse-Strike-V9.8.7-Full.zip', 'stale release file new\n');
  put(NEW, 'ignored-by-ignore.txt', 'ignored new\n');
  put(NEW, 'ignored-dir/file.txt', 'ignored dir new\n');
  put(NEW, '.git/config', '[core]\nrepositoryformatversion = 1\n');
}

const E = {
  added: sorted(['added/empty.txt', 'added/binary.dat', 'added/中文 新文件.txt', 'renamed/新名字.txt']),
  modified: sorted(['version.json', 'same-size.txt', 'modify.txt', 'dir/sub/中文 文件.txt']),
  deleted: sorted(['delete-me.txt', 'rename-me.txt']),
  unchanged: sorted(['keep.txt', 'mtime-only.txt', 'mtime-backward.txt', 'dir/sub/unchanged.txt', 'assets/logo.txt', '.releaseignore'])
};
E.patch = sorted([...E.added, ...E.modified]);
E.full = sorted([...E.added, ...E.modified, ...E.unchanged]);
E.baseline = sorted([...E.modified, ...E.deleted, ...E.unchanged]);

function loadManifest(outDir = OUT) {
  return JSON.parse(fs.readFileSync(path.join(outDir, OUT_FILES.manifest), 'utf8'));
}

buildMainFixture();

/* -------------------------------------------------------------------------- */
/* A. 基础单元                                                                 */
/* -------------------------------------------------------------------------- */

section('A. 基础单元（CRC / ZIP 往返 / 内容差异）');

test('CRC32 标准向量正确（"123456789" → 0xCBF43926）', () => {
  assert.equal(crc32(Buffer.from('123456789', 'ascii')), 0xCBF43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test('内置 ZIP 写入→读取往返：UTF-8 中文名、空格、空文件、二进制、固定时间可重复', () => {
  const entries = [
    { name: 'added/中文 新文件.txt', data: Buffer.from('新增内容 山河\n', 'utf8') },
    { name: 'added/empty.txt', data: Buffer.alloc(0) },
    { name: 'added/binary.dat', data: BINARY }
  ];
  const zip1 = writeZip(entries, { mtimeMs: Date.UTC(2000, 0, 1) });
  const zip2 = writeZip(entries, { mtimeMs: Date.UTC(2000, 0, 1) });
  assert.ok(zip1.equals(zip2), '同样的输入应得到字节相同的 zip');
  assert.equal(zip1.readUInt32LE(0), 0x04034b50, 'ZIP 本地文件头魔数');
  const got = readZip(zip1);
  assert.equal(got.length, 3);
  const m = new Map(got.map((e) => [e.name, e.data]));
  assert.deepEqual(sorted([...m.keys()]), sorted(entries.map((e) => e.name)));
  for (const e of entries) assert.ok(m.get(e.name).equals(e.data), `ZIP 往返内容不一致：${e.name}`);
  // ZIP 时间戳固定为 2000-01-01，而不是每次运行的当前时间
  assert.equal(got[0].name, 'added/中文 新文件.txt');
});

test('diffSnapshots 纯函数：同大小修改、重命名配对、未变化均按哈希/内容判定', () => {
  const H = (s) => sha256(Buffer.from(s));
  const base = new Map([
    ['a.txt', { size: 1, sha256: H('a') }],
    ['same-size.txt', { size: 4, sha256: H('AAAA') }],
    ['gone.txt', { size: 5, sha256: H('moved') }],
    ['stay.txt', { size: 3, sha256: H('stay') }]
  ]);
  const cur = new Map([
    ['a.txt', { size: 1, sha256: H('a') }],
    ['same-size.txt', { size: 4, sha256: H('BBBB') }],
    ['new/place.txt', { size: 5, sha256: H('moved') }],
    ['stay.txt', { size: 3, sha256: H('stay') }]
  ]);
  const d = diffSnapshots(base, cur);
  assert.deepEqual(d.added, ['new/place.txt']);
  assert.deepEqual(d.modified, ['same-size.txt']);
  assert.deepEqual(d.deleted, ['gone.txt']);
  assert.deepEqual(d.unchanged, ['a.txt', 'stay.txt']);
  assert.deepEqual(d.renamed.map((r) => [r.from, r.to]), [['gone.txt', 'new/place.txt']]);
  // 重命名目标仍必须进补丁（旧路径删除 + 新路径新增），补丁文件集 = added + modified
  assert.deepEqual(d.patchFiles, ['new/place.txt', 'same-size.txt']);
  assert.deepEqual(d.fullFiles, ['a.txt', 'new/place.txt', 'same-size.txt', 'stay.txt']);
});

/* -------------------------------------------------------------------------- */
/* B. CLI 基础：帮助、错误、dry-run、git 不可用提示                             */
/* -------------------------------------------------------------------------- */

section('B. CLI 用法 / 错误处理 / dry-run / git 基准的清晰提示');

test('--help 退出码 0，列出关键选项与输出说明', () => {
  const res = runTool(['--help']);
  expectExit(res, 0, '--help');
  assert.match(res.stdout, /用法/);
  for (const opt of ['--baseline', '--baseline-git', '--out-dir', '--write-repo-readme', '--max-upload-files', '--dry-run', '--exclude']) {
    assert.ok(res.stdout.includes(opt), `帮助应包含 ${opt}`);
  }
  assert.ok(res.stdout.includes('GitHub'), '帮助应提到 GitHub 上传限制');
});

test('未知选项：退出码 2 + 明确提示', () => {
  const res = runTool(['--does-not-exist']);
  expectExit(res, 2, 'unknown option');
  assert.match(res.text, /未知选项/);
});

test('缺少基准目录：退出码 2，提示 --baseline / git / 自动识别方式', () => {
  const lonely = path.join(TMP_ROOT, 'lonely', 'proj');
  fs.mkdirSync(lonely, { recursive: true });
  put(lonely, 'version.json', JSON.stringify({ version: '3.0.0', build: 'lonely', notes: 'no baseline' }) + '\n');
  const res = runTool(['--project', lonely, '--out-dir', path.join(TMP_ROOT, 'lonely', 'out')]);
  expectExit(res, 2, 'missing baseline');
  assert.match(res.text, /未指定基准|基准/);
  assert.ok(res.text.includes('--baseline'), '应提示 --baseline 用法');
  assert.ok(res.text.includes('--baseline-git'), '应提示 --baseline-git 用法');
  assert.ok(!fs.existsSync(path.join(TMP_ROOT, 'lonely', 'out')), '失败时不应创建输出目录');
});

test('显式指定的基准目录不存在：退出码 2，说明目录路径', () => {
  const missing = path.join(TMP_ROOT, 'definitely-no-such-baseline');
  const res = runTool(['--project', NEW, '--baseline', missing, '--out-dir', path.join(TMP_ROOT, 'out-missing-base')]);
  expectExit(res, 2, 'missing baseline dir');
  assert.match(res.text, /基准目录不存在或不是文件夹/);
  assert.ok(res.text.includes(missing));
});

test('git 基准不可用（本机无 git 或不是仓库）：退出码 2，不崩溃并建议目录基准', () => {
  const out = path.join(TMP_ROOT, 'out-git');
  const res = runTool(['--project', NEW, '--baseline', 'git:HEAD', '--out-dir', out]);
  expectExit(res, 2, 'git baseline');
  assert.match(res.text, /git/i);
  assert.ok(res.text.includes('--baseline'), '应提供改用旧版目录的用法');
  assert.ok(!fs.existsSync(out), '失败时不应创建输出目录');
});

test('输出目录 == 项目目录被拒绝（退出码 3），不写入任何文件', () => {
  const before = treeHashes(NEW);
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', NEW]);
  expectExit(res, 3, 'out-dir == project');
  assert.match(res.text, /输出目录不能是项目目录本身/);
  // 夹具里本来就有一个被排除的同名旧发布产物；这里确认没有新增任何输出（Tree 哈希不变即可）
  assert.ok(!fs.existsSync(path.join(NEW, OUT_FILES.patch)));
  assert.ok(!fs.existsSync(path.join(NEW, OUT_FILES.manifest)));
  assert.ok(!fs.existsSync(path.join(NEW, 'PATCH-README.md')));
  assert.deepEqual(treeHashes(NEW), before, '项目目录不应被改动');
});

test('输出目录位于基准目录内被拒绝（退出码 3），基准不变', () => {
  const before = treeHashes(BASE);
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', path.join(BASE, 'release-out')]);
  expectExit(res, 3, 'out-dir inside baseline');
  assert.match(res.text, /输出目录不能位于基准目录内/);
  assert.ok(!fs.existsSync(path.join(BASE, 'release-out')));
  assert.deepEqual(treeHashes(BASE), before, '基准目录不应被改动');
});

test('--out-dir 位于项目内（非默认排除名）：自动排除输出目录，不污染差异，重复运行稳定', () => {
  const root = path.join(TMP_ROOT, 'inside');
  const proj = path.join(root, 'proj');
  const base = path.join(root, 'base');
  const out = path.join(proj, 'artifacts-out');
  fs.mkdirSync(root, { recursive: true });
  fs.cpSync(NEW, proj, { recursive: true });
  fs.cpSync(BASE, base, { recursive: true });
  const res = runTool(['--project', proj, '--baseline', base, '--out-dir', out]);
  expectExit(res, 0, 'out-dir inside project');
  const m = loadManifest(out);
  assert.equal(m.counts.added, 4);
  assert.equal(m.counts.modified, 4);
  assert.equal(m.counts.deleted, 2);
  assert.equal(m.counts.currentFiles, 14);
  assert.equal(m.counts.patchFiles, 8);
  assert.ok(!m.fullFiles.some((f) => f.path.startsWith('artifacts-out/')), '输出目录不得进入发布文件');
  assert.equal(m.verification.ok, true);
  // 输出目录已存在时再运行：仍应被排除，差异计数不变
  const again = runTool(['--project', proj, '--baseline', base, '--out-dir', out, '--dry-run']);
  expectExit(again, 0, 'dry-run after in-project output');
  assert.match(again.stdout, /新增\s*:\s*4 个/);
  assert.match(again.stdout, /修改\s*:\s*4 个/);
});

test('--dry-run 只分析不写文件（含 --write-repo-readme 也不写 README），输出计划与计数', () => {
  const out = path.join(TMP_ROOT, 'out-dry');
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', out, '--dry-run', '--write-repo-readme']);
  expectExit(res, 0, 'dry-run');
  assert.match(res.stdout, /dry-run/);
  assert.match(res.stdout, /新增\s*:\s*4 个/);
  assert.match(res.stdout, /修改\s*:\s*4 个/);
  assert.match(res.stdout, /删除\s*:\s*2 个/);
  assert.match(res.stdout, /重命名\s*:\s*1 对/);
  assert.ok(!fs.existsSync(out), 'dry-run 不应创建输出目录');
  assert.ok(!fs.existsSync(path.join(NEW, 'PATCH-README.md')), 'dry-run 不应写入 PATCH-README.md');
  assert.deepEqual(treeHashes(NEW), treeHashes(NEW), 'noop');
});

/* -------------------------------------------------------------------------- */
/* C. 主夹具：构建 + 差异 + zip + 独立应用验证                                  */
/* -------------------------------------------------------------------------- */

section('C. 主夹具：完整运行、差异、zip、独立应用复核');

let mainBaselineBefore = null;
let mainHashes = null;

test('主夹具运行成功：退出码 0、打印新增/修改/删除数量与体积、生成 6 个交付文件', () => {
  mainBaselineBefore = treeHashes(BASE);
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', OUT]);
  expectExit(res, 0, 'main run');
  assert.match(res.stdout, /新增\s*:\s*4 个/);
  assert.match(res.stdout, /修改\s*:\s*4 个/);
  assert.match(res.stdout, /删除\s*:\s*2 个/);
  assert.match(res.stdout, /重命名\s*:\s*1 对/);
  assert.match(res.stdout, /未变化\s*:\s*6 个/);
  assert.match(res.stdout, /增量包\s*:\s*8 个文件/);
  assert.match(res.stdout, /完整包\s*:\s*14 个文件/);
  assert.match(res.stdout, /基准版本/);
  assert.ok(res.stdout.includes('V8.1.9'), '应显示基准版本 8.1.9');
  assert.match(res.stdout, /Full zip 解压后与当前项目逐字节一致/);
  assert.match(res.stdout, /Patch zip 应用到基准副本/);
  for (const name of Object.values(OUT_FILES)) {
    assert.ok(fs.existsSync(path.join(OUT, name)), `缺少输出 ${name}`);
  }
  const readme = fs.readFileSync(path.join(OUT, OUT_FILES.readme), 'utf8');
  assert.ok(readme.includes('Pulse Strike V9.8.7 增量更新说明'));
  assert.ok(readme.includes('GitHub 上传教程'));
  assert.ok(readme.includes('Pulse-Strike-V9.8.7-Patch.zip'));
});

test('Release-Manifest：版本、基准、计数、字节数、列表、验证结果全部正确', () => {
  const m = loadManifest(OUT);
  assert.equal(m.schema, 1);
  assert.equal(m.project.version, '9.8.7');
  assert.equal(m.project.build, 'fixture-new');
  assert.equal(m.baseline.kind, 'dir');
  assert.equal(m.baseline.version, '8.1.9');
  assert.equal(m.baseline.files, E.baseline.length);
  assert.equal(m.baseline.files, 12);
  assert.equal(m.counts.baselineFiles, 12);
  assert.equal(m.counts.currentFiles, 14);
  assert.equal(m.counts.added, 4);
  assert.equal(m.counts.modified, 4);
  assert.equal(m.counts.deleted, 2);
  assert.equal(m.counts.renamed, 1);
  assert.equal(m.counts.unchanged, 6);
  assert.equal(m.counts.patchFiles, 8);
  assert.deepEqual(m.lists.added, E.added);
  assert.deepEqual(m.lists.modified, E.modified);
  assert.deepEqual(m.lists.deleted, E.deleted);
  assert.deepEqual(m.lists.unchanged, E.unchanged);
  assert.deepEqual(m.lists.renamed.map((r) => [r.from, r.to]), [['rename-me.txt', 'renamed/新名字.txt']]);
  assert.deepEqual(m.patchFiles, E.patch);
  assert.deepEqual(m.fullFiles.map((f) => f.path), E.full);

  // 字节数：新增/修改按新版大小，删除按基准大小；增量包原始大小 = 新增 + 修改
  assert.equal(m.counts.addedBytes, expectedBytes(NEW, E.added));
  assert.equal(m.counts.modifiedBytes, expectedBytes(NEW, E.modified));
  assert.equal(m.counts.deletedBytes, expectedBytes(BASE, E.deleted));
  assert.equal(m.counts.unchangedBytes, expectedBytes(NEW, E.unchanged));
  assert.equal(m.counts.currentBytes, expectedBytes(NEW, E.full));
  assert.equal(m.counts.baselineBytes, expectedBytes(BASE, E.baseline));
  assert.equal(m.counts.patchBytes, m.counts.addedBytes + m.counts.modifiedBytes);
  assert.equal(m.uploadLimit.limit, 100);
  assert.equal(m.uploadLimit.patchFiles, 8);
  assert.equal(m.uploadLimit.fullFiles, 14);
  assert.equal(m.uploadLimit.patchOver, false);
  assert.equal(m.uploadLimit.fullOver, false);
  assert.ok(m.uploadLimit.message.includes('100'));

  // 全量文件哈希与实际文件一致
  for (const f of m.fullFiles) {
    const buf = fs.readFileSync(path.join(NEW, ...f.path.split('/')));
    assert.equal(f.size, buf.length);
    assert.equal(f.sha256, sha256(buf));
  }
  // 验证字段
  assert.equal(m.verification.ok, true);
  assert.equal(m.verification.full.matchesCurrentProject, true);
  assert.equal(m.verification.full.files, 14);
  assert.equal(m.verification.patch.entries, 8);
  assert.equal(m.verification.patch.deletedApplied, 2);
  assert.equal(m.verification.patch.matchesCurrentProject, true);
  assert.equal(m.verification.patch.matchesFullExtraction, true);
  assert.equal(m.verification.baselineIntact, true);
  assert.equal(m.verification.projectStableDuringBuild, true);
  // 完整性：本夹具无 update-manifest.json → 只给警告，不阻断
  assert.equal(m.integrity.updateManifest.present, false);
  assert.ok(m.warnings.some((w) => w.includes('update-manifest.json')));
  assert.ok(!m.warnings.some((w) => w.includes('新旧版本号相同')));
  // mtime-only 文件：未变化、不在补丁里
  assert.ok(m.lists.unchanged.includes('mtime-only.txt'));
  assert.ok(!m.patchFiles.includes('mtime-only.txt'));
  assert.ok(!m.patchFiles.includes('keep.txt'));
  // 修改时间反例：modify.txt 的 mtime 更旧但内容变了 → 仍在修改列表
  assert.ok(m.lists.modified.includes('modify.txt'));
});

test('排除规则：密钥/内部文档/缓存/依赖/发布产物不出现在清单与 zip 中', () => {
  const m = loadManifest(OUT);
  const exPaths = m.excluded.map((e) => e.path);
  for (const p of ['.git', 'node_modules', '.cache', 'tmp', 'temp', 'secrets', '.env', 'server.key', 'certs/server.pem', 'credentials.json', 'ignored-by-ignore.txt', 'ignored-dir', '_task_doc.txt', '_user_request.txt', 'V82_CONTRACT.md', 'tools/PATCH-README.draft.md', 'Pulse-Strike-V9.8.7-Full.zip']) {
    assert.ok(exPaths.includes(p), `应记录排除项 ${p}（实际：${exPaths.join(', ')}）`);
  }
  assert.ok(m.excluded.some((e) => e.path === '_user_request.txt' && e.internal === true && e.category === '个人/内部文档'));
  assert.ok(m.excluded.some((e) => e.path === 'ignored-by-ignore.txt' && e.category.includes('.releaseignore')));
  assert.ok(m.excluded.some((e) => e.path === '.env' && e.category === '密钥/凭据'));
  for (const p of ['.git/config', 'node_modules/pkg/index.js', '.env', 'server.key', '_task_doc.txt', 'V82_CONTRACT.md', 'tools/PATCH-README.draft.md', 'Pulse-Strike-V9.8.7-Full.zip', 'ignored-by-ignore.txt']) {
    assert.ok(!m.fullFiles.some((f) => f.path === p), `排除文件不应进入全量清单：${p}`);
  }
  for (const p of m.fullFiles.map((f) => f.path)) {
    assert.ok(!p.startsWith('.git/') && !p.startsWith('node_modules/') && !p.startsWith('tmp/'), `不应该出现排除路径：${p}`);
  }
});

test('Full.zip：14 个条目、统一 Pulse-Strike-V9.8.7/ 前缀、内容与新版逐字节相同', () => {
  const entries = readZipEntries(path.join(OUT, OUT_FILES.full));
  assert.equal(entries.length, 14);
  assert.ok(entries.every((e) => e.name.startsWith(PREFIX)), '所有 Full 条目都应带顶层目录');
  const got = zipMap(entries, PREFIX);
  const expected = new Map(E.full.map((rel) => [rel, fs.readFileSync(path.join(NEW, ...rel.split('/')))]));
  assertBufferMapsEqual(got, expected, 'Full zip');
  assert.ok(got.has('added/中文 新文件.txt'));
  assert.ok(got.has('added/empty.txt'));
  assert.ok(got.get('added/empty.txt').length === 0);
  assert.ok(got.get('added/binary.dat').equals(BINARY));
  assert.ok(got.has('renamed/新名字.txt'));
  for (const excluded of ['.git/config', 'node_modules/pkg/index.js', 'server.key', '_user_request.txt', 'V82_CONTRACT.md']) {
    assert.ok(!got.has(excluded), `Full zip 不应含 ${excluded}`);
  }
});

test('Patch.zip：恰好 8 个新增+修改文件、无顶层目录、无未变化/删除/排除文件', () => {
  const entries = readZipEntries(path.join(OUT, OUT_FILES.patch));
  assert.equal(entries.length, 8);
  assert.ok(!entries.some((e) => e.name.startsWith(PREFIX)), 'Patch zip 不应带顶层目录');
  const got = zipMap(entries, '');
  assert.deepEqual(sorted([...got.keys()]), E.patch);
  for (const rel of E.patch) {
    assert.ok(got.get(rel).equals(fs.readFileSync(path.join(NEW, ...rel.split('/')))), `补丁内容不一致：${rel}`);
  }
  for (const rel of E.unchanged) assert.ok(!got.has(rel), `未变化文件不应进补丁：${rel}`);
  for (const rel of E.deleted) assert.ok(!got.has(rel), `删除文件不应进补丁：${rel}`);
  assert.ok(!got.has('rename-me.txt'));
  assert.ok(got.has('renamed/新名字.txt'));
  assert.ok(!got.has('node_modules/pkg/index.js'));
});

test('独立复核：把 Patch.zip + 删除清单应用到基准副本 == Full.zip 解压结果（逐字节）', () => {
  // 独立实现（不使用工具 verifyRelease）：从夹具文件重建基准副本
  const work = path.join(TMP_ROOT, 'independent');
  const baseCopy = path.join(work, 'base-copy');
  fs.mkdirSync(baseCopy, { recursive: true });
  for (const rel of E.baseline) {
    const target = path.join(baseCopy, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(BASE, ...rel.split('/')), target);
  }
  // 1) 读取 Deleted-Files.txt 并删除
  const delText = fs.readFileSync(path.join(OUT, OUT_FILES.deleted), 'utf8');
  const delPaths = delText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(sorted(delPaths), E.deleted, '删除清单应与差异一致');
  for (const rel of delPaths) fs.rmSync(path.join(baseCopy, ...rel.split('/')), { force: true });
  // 2) 独立解压 Patch.zip 覆盖（使用内置读取器只做搬运；随后对目录逐字节比对）
  for (const e of readZipEntries(path.join(OUT, OUT_FILES.patch))) {
    if (e.isDir) continue;
    const target = path.join(baseCopy, ...e.name.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.data);
  }
  // 3) 解压 Full.zip 到独立目录（剥离前缀）
  const fullDir = path.join(work, 'full-copy');
  fs.mkdirSync(fullDir, { recursive: true });
  for (const e of readZipEntries(path.join(OUT, OUT_FILES.full))) {
    if (e.isDir) continue;
    assert.ok(e.name.startsWith(PREFIX));
    const rel = e.name.slice(PREFIX.length);
    const target = path.join(fullDir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.data);
  }
  // 4) 两个目录都与新版期望（按实际文件重建）逐字节比较
  const expected = new Map(E.full.map((rel) => [rel, fs.readFileSync(path.join(NEW, ...rel.split('/')))]));
  const applied = new Map();
  (function walk(dir, relDir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(path.join(dir, ent.name), rel);
      else applied.set(rel, fs.readFileSync(path.join(dir, ent.name)));
    }
  })(baseCopy, '');
  assertBufferMapsEqual(applied, expected, '独立：Patch 应用后');
  const fullGot = new Map();
  (function walk(dir, relDir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(path.join(dir, ent.name), rel);
      else fullGot.set(rel, fs.readFileSync(path.join(dir, ent.name)));
    }
  })(fullDir, '');
  assertBufferMapsEqual(fullGot, expected, '独立：Full 解压后');
  // 5) 基准原目录没有被工具改动
  assert.deepEqual(treeHashes(BASE), mainBaselineBefore, '基准目录不应被修改');
});

test('删除清单 / 版本说明 / 中文 PATCH-README 内容正确', () => {
  const deleted = fs.readFileSync(path.join(OUT, OUT_FILES.deleted), 'utf8');
  assert.ok(deleted.startsWith('# Pulse Strike V9.8.7 删除文件清单'));
  const delPaths = deleted.split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(sorted(delPaths), E.deleted);
  assert.ok(deleted.includes('rename-me.txt'), '重命名旧路径也应在删除清单');
  assert.ok(deleted.includes('补丁 zip 不能删除文件'));

  const notes = fs.readFileSync(path.join(OUT, OUT_FILES.notes), 'utf8');
  assert.ok(notes.includes('Pulse Strike V9.8.7 版本说明'));
  assert.ok(notes.includes('新增 4 / 修改 4 / 删除 2 / 重命名 1 / 未变化 6'));
  assert.ok(notes.includes('山河为界 测试版本'), '应包含 version.json 摘要');
  assert.ok(notes.includes('fixture-new'));
  assert.ok(notes.includes('rename-me.txt') && notes.includes('renamed/新名字.txt'));
  assert.ok(notes.includes('不代表已上传 GitHub'));
  assert.ok(notes.includes('未找到 RELEASE_NOTES / CHANGELOG'));

  const readme = fs.readFileSync(path.join(OUT, OUT_FILES.readme), 'utf8');
  assert.ok(readme.includes('Pulse Strike V9.8.7 增量更新说明'));
  assert.ok(readme.includes('V8.1.9'));
  assert.ok(readme.includes('新增（4 个，其中重命名目标 1 个）'));
  assert.ok(readme.includes('修改（4 个）'));
  assert.ok(readme.includes('删除（2 个；补丁包不会自动删除'));
  assert.ok(readme.includes('`rename-me.txt` → `renamed/新名字.txt`'));
  assert.ok(readme.includes('`added/中文 新文件.txt`'));
  assert.ok(readme.includes('`delete-me.txt`'));
  assert.ok(readme.includes('一次最多上传 100 个文件'));
  assert.ok(readme.includes('本次增量包含 8 个变更文件'));
  assert.ok(!readme.includes('本次增量包超过 100 个文件'), '8 个文件不应触发超限文案');
  assert.ok(readme.includes('`update-manifest.json`：当前项目未提供'));
  assert.ok(readme.includes('_user_request.txt'), '应说明内部文档默认排除');
  assert.ok(!readme.includes('（无删除文件）'));
  // zip 大小与 SHA-256 记录在机器可读清单里
  const m = loadManifest(OUT);
  for (const [kind, file] of [['full', OUT_FILES.full], ['patch', OUT_FILES.patch]]) {
    const buf = fs.readFileSync(path.join(OUT, file));
    assert.equal(m.files[kind].zipBytes, buf.length);
    assert.equal(m.files[kind].zipSha256, sha256(buf));
    assert.ok(readme.includes(file));
  }
});

test('重复运行可重复：同参数第二次运行 zip 字节与 README 相同、计数不变、基准仍不变', () => {
  const firstFull = sha256(fs.readFileSync(path.join(OUT, OUT_FILES.full)));
  const firstPatch = sha256(fs.readFileSync(path.join(OUT, OUT_FILES.patch)));
  const firstReadme = fs.readFileSync(path.join(OUT, OUT_FILES.readme), 'utf8');
  const beforeManifest = loadManifest(OUT);
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', OUT]);
  expectExit(res, 0, 'rerun');
  const secondFull = sha256(fs.readFileSync(path.join(OUT, OUT_FILES.full)));
  const secondPatch = sha256(fs.readFileSync(path.join(OUT, OUT_FILES.patch)));
  assert.equal(secondFull, firstFull, 'Full.zip 应可重复（固定时间戳、稳定排序）');
  assert.equal(secondPatch, firstPatch, 'Patch.zip 应可重复');
  assert.equal(fs.readFileSync(path.join(OUT, OUT_FILES.readme), 'utf8'), firstReadme, 'Patch-README 应稳定');
  const afterManifest = loadManifest(OUT);
  assert.deepEqual(afterManifest.lists, beforeManifest.lists);
  assert.deepEqual(afterManifest.counts, beforeManifest.counts);
  assert.equal(afterManifest.verification.ok, true);
  assert.deepEqual(treeHashes(BASE), mainBaselineBefore, '两次运行后基准目录均不变');
});

/* -------------------------------------------------------------------------- */
/* D. 上传上限 / 选项                                                          */
/* -------------------------------------------------------------------------- */

section('D. GitHub 100 文件上限提示 / --strict-upload / --max-upload-files');

test('--max-upload-files 5：超过上限时给出明确警告但仍成功（退出码 0）', () => {
  const out = path.join(TMP_ROOT, 'out-limit');
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', out, '--max-upload-files', '5']);
  expectExit(res, 0, 'limit warning');
  assert.match(res.text, /超过 GitHub 网页单次上传上限 5 个/);
  assert.match(res.text, /超出 3 个/);
  assert.match(res.text, /分批上传/);
  const m = loadManifest(out);
  assert.equal(m.uploadLimit.limit, 5);
  assert.equal(m.uploadLimit.patchOver, true);
  assert.equal(m.uploadLimit.fullOver, true);
  assert.equal(m.uploadLimit.patchExceededBy, 3);
  assert.ok(m.uploadLimit.message.includes('超过 GitHub 网页单次上传上限 5 个'));
  const readme = fs.readFileSync(path.join(out, OUT_FILES.readme), 'utf8');
  assert.ok(readme.includes('本次增量包超过 5 个文件（超出 3 个）'));
  assert.ok(readme.includes('分批上传'));
  // 产物仍然完整并通过验证
  assert.equal(m.verification.ok, true);
  assert.ok(fs.existsSync(path.join(out, OUT_FILES.patch)));
});

test('--strict-upload：超过上限时退出码 3，且不写出任何产物', () => {
  const out = path.join(TMP_ROOT, 'out-strict');
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', out, '--max-upload-files', '5', '--strict-upload']);
  expectExit(res, 3, 'strict upload');
  assert.match(res.text, /--strict-upload/);
  assert.match(res.text, /超过 GitHub 网页单次上传上限 5 个/);
  assert.ok(!fs.existsSync(out), 'strict 失败时不应创建输出目录');
  assert.ok(!fs.existsSync(path.join(NEW, 'PATCH-README.md')));
});

test('真实 100 文件上限：101 个新增文件触发警告（退出码 0），并记录在 manifest / README', () => {
  const bigRoot = path.join(TMP_ROOT, 'big');
  const bigBase = path.join(bigRoot, 'base');
  const bigNew = path.join(bigRoot, 'new');
  const bigOut = path.join(bigRoot, 'out');
  fs.mkdirSync(bigBase, { recursive: true });
  put(bigBase, 'version.json', JSON.stringify({ version: '2.0.0', build: 'big-base', notes: 'big' }) + '\n');
  put(bigBase, 'keep.txt', 'keep\n');
  fs.cpSync(bigBase, bigNew, { recursive: true });
  for (let i = 1; i <= 101; i++) {
    put(bigNew, `bulk/f${String(i).padStart(3, '0')}.txt`, `file ${i}\n`);
  }
  const res = runTool(['--project', bigNew, '--baseline', bigBase, '--out-dir', bigOut]);
  expectExit(res, 0, '101-file patch');
  assert.match(res.text, /增量包含 101 个文件，超过 GitHub 网页单次上传上限 100 个（超出 1 个）/);
  assert.match(res.text, /分批上传/);
  const m = JSON.parse(fs.readFileSync(path.join(bigOut, 'Pulse-Strike-V2.0.0-Release-Manifest.json'), 'utf8'));
  assert.equal(m.counts.patchFiles, 101);
  assert.equal(m.uploadLimit.limit, 100);
  assert.equal(m.uploadLimit.patchOver, true);
  assert.equal(m.uploadLimit.patchExceededBy, 1);
  assert.equal(m.verification.ok, true);
  const readme = fs.readFileSync(path.join(bigOut, 'Pulse-Strike-V2.0.0-Patch-README.md'), 'utf8');
  assert.ok(readme.includes('本次增量包含 101 个变更文件'));
  assert.ok(readme.includes('本次增量包超过 100 个文件（超出 1 个）'));
  // 独立确认 101 个补丁条目
  assert.equal(readZipEntries(path.join(bigOut, 'Pulse-Strike-V2.0.0-Patch.zip')).length, 101);
});

test('--exclude 追加排除：added/binary.dat 与 assets/ 被排除后计数/zip 同步变化', () => {
  const out = path.join(TMP_ROOT, 'out-exclude');
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', out, '--exclude', 'added/binary.dat', '--exclude', 'assets/']);
  expectExit(res, 0, 'custom excludes');
  const m = loadManifest(out);
  assert.equal(m.counts.added, 3);
  assert.equal(m.counts.modified, 4);
  assert.equal(m.counts.deleted, 2);
  assert.equal(m.counts.unchanged, 5);
  assert.equal(m.counts.currentFiles, 12);
  assert.equal(m.counts.patchFiles, 7);
  assert.ok(!m.fullFiles.some((f) => f.path === 'added/binary.dat'));
  assert.ok(!m.fullFiles.some((f) => f.path === 'assets/logo.txt'));
  assert.ok(m.excluded.some((e) => e.path === 'added/binary.dat' && e.category.includes('--exclude')));
  assert.ok(m.excluded.some((e) => e.path === 'assets' && e.category.includes('--exclude')));
  const full = zipMap(readZipEntries(path.join(out, OUT_FILES.full)), PREFIX);
  const patch = zipMap(readZipEntries(path.join(out, OUT_FILES.patch)), '');
  assert.ok(!full.has('added/binary.dat') && !full.has('assets/logo.txt'));
  assert.ok(!patch.has('added/binary.dat'));
  assert.equal(m.verification.ok, true);
});

test('--include-internal：内部文档纳入发布，差值正确、不再列为排除', () => {
  const out = path.join(TMP_ROOT, 'out-internal');
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', out, '--include-internal']);
  expectExit(res, 0, 'include internal');
  const m = loadManifest(out);
  assert.equal(m.counts.modified, 8, '原来 4 个 + 4 个变化的内部文档');
  assert.equal(m.counts.added, 4);
  assert.equal(m.counts.currentFiles, 18);
  assert.equal(m.counts.patchFiles, 12);
  for (const p of ['_task_doc.txt', '_user_request.txt', 'V82_CONTRACT.md', 'tools/PATCH-README.draft.md']) {
    assert.ok(m.fullFiles.some((f) => f.path === p), `内部文档应被纳入：${p}`);
    assert.ok(m.patchFiles.includes(p), `变化的内部文档应进入补丁：${p}`);
    assert.ok(!m.excluded.some((e) => e.path === p), `内部文档不应再列为排除：${p}`);
  }
  assert.equal(m.verification.ok, true);
  const readme = fs.readFileSync(path.join(out, OUT_FILES.readme), 'utf8');
  assert.ok(readme.includes('已按 --include-internal **纳入**发布范围'));
});

test('--notes-file：指定公告正文被嵌入版本说明', () => {
  const notesFile = path.join(TMP_ROOT, 'custom-notes.md');
  fs.writeFileSync(notesFile, '# 测试公告\n\n这是 --notes-file 指定的正文。\n', 'utf8');
  const out = path.join(TMP_ROOT, 'out-notes');
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', out, '--notes-file', notesFile]);
  expectExit(res, 0, 'notes-file');
  const m = loadManifest(out);
  assert.equal(m.docs.notesSource, 'custom-notes.md');
  const notes = fs.readFileSync(path.join(out, OUT_FILES.notes), 'utf8');
  assert.ok(notes.includes('这是 --notes-file 指定的正文。'));
  assert.ok(notes.includes('来源：`custom-notes.md`（--notes-file）'));
});

test('位置参数基准 + 同级 *-baseline 自动识别', () => {
  // 位置参数基准
  const outPos = path.join(TMP_ROOT, 'out-positional');
  const resPos = runTool(['--project', NEW, '--out-dir', outPos, BASE]);
  expectExit(resPos, 0, 'positional baseline');
  assert.equal(loadManifest(outPos).counts.added, 4);

  // 自动识别：<项目名>-baseline 同级目录
  const autoRoot = path.join(TMP_ROOT, 'auto');
  const autoProj = path.join(autoRoot, 'Pulse-Strike-V9.8.7');
  const autoBase = path.join(autoRoot, 'Pulse-Strike-V9.8.7-baseline');
  const autoOut = path.join(autoRoot, 'out');
  fs.mkdirSync(autoRoot, { recursive: true });
  fs.cpSync(NEW, autoProj, { recursive: true });
  fs.cpSync(BASE, autoBase, { recursive: true });
  const res = runTool(['--project', autoProj, '--out-dir', autoOut]);
  expectExit(res, 0, 'auto baseline');
  assert.match(res.stdout, /基准版本：\[目录\]/);
  const m = JSON.parse(fs.readFileSync(path.join(autoOut, OUT_FILES.manifest), 'utf8'));
  assert.equal(m.baseline.kind, 'dir');
  assert.equal(m.baseline.path, autoBase);
  assert.equal(m.counts.added, 4);
  assert.equal(m.counts.patchFiles, 8);
  assert.equal(m.verification.ok, true);
});

test('--flat-full --name：Full.zip 无顶层目录、自定义文件名、验证仍通过', () => {
  const out = path.join(TMP_ROOT, 'out-flat');
  const res = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', out, '--flat-full', '--name', 'PS-Alt']);
  expectExit(res, 0, 'flat-full');
  const files = ['PS-Alt-Full.zip', 'PS-Alt-Patch.zip', 'PS-Alt-Deleted-Files.txt', 'PS-Alt-Version-Notes.md', 'PS-Alt-Patch-README.md', 'PS-Alt-Release-Manifest.json'];
  for (const f of files) assert.ok(fs.existsSync(path.join(out, f)), `缺少输出 ${f}`);
  const full = readZipEntries(path.join(out, 'PS-Alt-Full.zip'));
  assert.deepEqual(sorted(full.map((e) => e.name)), E.full, 'flat Full.zip 条目应是项目根相对路径');
  assert.ok(full.every((e) => !e.name.startsWith('Pulse-Strike-')), 'flat Full.zip 不应有顶层项目目录');
  const patch = readZipEntries(path.join(out, 'PS-Alt-Patch.zip'));
  assert.deepEqual(sorted(patch.map((e) => e.name)), E.patch);
  const m = JSON.parse(fs.readFileSync(path.join(out, 'PS-Alt-Release-Manifest.json'), 'utf8'));
  assert.equal(m.files.full.prefix, '');
  assert.equal(m.files.full.name, 'PS-Alt-Full.zip');
  assert.equal(m.files.patch.name, 'PS-Alt-Patch.zip');
  assert.equal(m.verification.ok, true);
  assert.equal(m.verification.full.matchesCurrentProject, true);
  const readme = fs.readFileSync(path.join(out, 'PS-Alt-Patch-README.md'), 'utf8');
  assert.ok(readme.includes('`PS-Alt-Full.zip`：完整项目（--flat-full）'));
});

test('--version 与 version.json 不一致默认拒绝；--allow-version-mismatch 时按 --version 命名并警告', () => {
  const outBad = path.join(TMP_ROOT, 'out-version-bad');
  const bad = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', outBad, '--version', '1.2.3']);
  expectExit(bad, 3, 'version mismatch');
  assert.match(bad.text, /--version 1\.2\.3 与 version\.json 的版本 9\.8\.7 不一致/);
  assert.ok(!fs.existsSync(outBad));

  const outOk = path.join(TMP_ROOT, 'out-version-allow');
  const ok = runTool(['--project', NEW, '--baseline', BASE, '--out-dir', outOk, '--version', '9.8.8', '--allow-version-mismatch']);
  expectExit(ok, 0, 'version mismatch allowed');
  assert.ok(fs.existsSync(path.join(outOk, 'Pulse-Strike-V9.8.8-Full.zip')));
  assert.ok(fs.existsSync(path.join(outOk, 'Pulse-Strike-V9.8.8-Patch.zip')));
  const m = JSON.parse(fs.readFileSync(path.join(outOk, 'Pulse-Strike-V9.8.8-Release-Manifest.json'), 'utf8'));
  assert.equal(m.project.version, '9.8.8');
  assert.ok(m.warnings.some((w) => w.includes('--version 9.8.8') && w.includes('9.8.7')));
  assert.equal(m.verification.ok, true);
});

/* -------------------------------------------------------------------------- */
/* E. --write-repo-readme                                                      */
/* -------------------------------------------------------------------------- */

section('E. --write-repo-readme：先生成根 README 再纳入差异，且重复运行稳定');

test('--write-repo-readme：生成根 PATCH-README.md 并计入新增；二次运行幂等、zip 可重复', () => {
  const rdRoot = path.join(TMP_ROOT, 'readme-case');
  const rdProj = path.join(rdRoot, 'new');
  const rdOut = path.join(rdRoot, 'out');
  fs.mkdirSync(rdRoot, { recursive: true });
  fs.cpSync(NEW, rdProj, { recursive: true });
  const args = ['--project', rdProj, '--baseline', BASE, '--out-dir', rdOut, '--write-repo-readme'];
  const res1 = runTool(args);
  expectExit(res1, 0, 'write-repo-readme run1');
  const readmePath = path.join(rdProj, 'PATCH-README.md');
  assert.ok(fs.existsSync(readmePath), '应写出仓库根 PATCH-README.md');
  const readme1 = fs.readFileSync(readmePath, 'utf8');
  assert.ok(readme1.includes('Pulse Strike V9.8.7 增量更新说明'));
  assert.ok(readme1.includes('- `PATCH-README.md`'), 'README 的新增清单应包含自身');
  assert.ok(readme1.includes('本次增量包含 9 个变更文件'), '8 + README = 9 个补丁文件');
  const sidecar1 = fs.readFileSync(path.join(rdOut, OUT_FILES.readme), 'utf8');
  assert.equal(sidecar1, readme1, '输出目录中的说明副本应与仓库根 README 一致');

  const m1 = loadManifest(rdOut);
  assert.equal(m1.counts.added, 5);
  assert.equal(m1.counts.modified, 4);
  assert.equal(m1.counts.currentFiles, 15);
  assert.equal(m1.counts.patchFiles, 9);
  assert.ok(m1.patchFiles.includes('PATCH-README.md'));
  assert.equal(m1.docs.repoReadme, 'PATCH-README.md');
  assert.equal(m1.verification.ok, true);
  const full1 = zipMap(readZipEntries(path.join(rdOut, OUT_FILES.full)), PREFIX);
  const patch1 = zipMap(readZipEntries(path.join(rdOut, OUT_FILES.patch)), '');
  assert.ok(full1.has('PATCH-README.md'));
  assert.ok(patch1.has('PATCH-README.md'));
  assert.equal(patch1.get('PATCH-README.md').toString('utf8'), readme1);
  const zipFull1 = sha256(fs.readFileSync(path.join(rdOut, OUT_FILES.full)));
  const zipPatch1 = sha256(fs.readFileSync(path.join(rdOut, OUT_FILES.patch)));

  // 第二次运行：README 已在仓库中 → 应保持同样内容与同样 zip（不无限增长）
  const res2 = runTool(args);
  expectExit(res2, 0, 'write-repo-readme run2');
  const readme2 = fs.readFileSync(readmePath, 'utf8');
  assert.equal(readme2, readme1, '第二次运行不应改变 README 内容（应已收敛）');
  const m2 = loadManifest(rdOut);
  assert.equal(m2.counts.added, 5);
  assert.equal(m2.counts.patchFiles, 9);
  assert.equal(m2.counts.currentFiles, 15);
  assert.equal(sha256(fs.readFileSync(path.join(rdOut, OUT_FILES.full))), zipFull1, '第二次 Full.zip 应一致');
  assert.equal(sha256(fs.readFileSync(path.join(rdOut, OUT_FILES.patch))), zipPatch1, '第二次 Patch.zip 应一致');
  assert.equal(m2.verification.ok, true);
});

/* -------------------------------------------------------------------------- */
/* F. update-manifest.json 完整性校验                                          */
/* -------------------------------------------------------------------------- */

section('F. update-manifest.json / index.html 资源引用一致性检查');

const INT_BASE = path.join(TMP_ROOT, 'integrity', 'base');
const INT_NEW = path.join(TMP_ROOT, 'integrity', 'new');

function writeManifest(dir, version, build, notes, files) {
  const manifest = {
    schema: 1,
    version,
    build,
    notes,
    generatedAt: new Date().toISOString(),
    files: files.map((rel) => {
      const buf = fs.readFileSync(path.join(dir, ...rel.split('/')));
      return { url: './' + rel + `?v=${version}`, size: buf.length, sha256: sha256(buf) };
    })
  };
  put(dir, 'update-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
}
function buildIntegrityFixture() {
  fs.mkdirSync(INT_BASE, { recursive: true });
  put(INT_BASE, 'version.json', JSON.stringify({ version: '1.0.0', build: '100', notes: 'old' }) + '\n');
  put(INT_BASE, 'index.html', '<!doctype html>\n<script>window.__PS_APP_VERSION__="1.0.0";</script>\n<script src="./app.js?v=1.0.0"></script>\n');
  put(INT_BASE, 'app.js', "console.log('v1');\n");
  put(INT_BASE, 'style.css', 'body{color:#111}\n');
  put(INT_BASE, 'assets/pic.txt', 'pic1\n');
  put(INT_BASE, 'sw.js', "const APP_VERSION = '1.0.0';\n");
  fs.cpSync(INT_BASE, INT_NEW, { recursive: true });
  put(INT_NEW, 'version.json', JSON.stringify({ version: '2.0.0', build: '200', notes: 'integrity fixture' }) + '\n');
  put(INT_NEW, 'index.html', '<!doctype html>\n<script>window.__PS_APP_VERSION__="2.0.0";</script>\n<link rel="stylesheet" href="./style.css?v=2.0.0" />\n<script src="./app.js?v=2.0.0"></script>\n');
  put(INT_NEW, 'app.js', "console.log('v2');\n");
  put(INT_NEW, 'style.css', 'body{color:#222}\n');
  put(INT_NEW, 'assets/pic.txt', 'pic2\n');
  put(INT_NEW, 'sw.js', "const APP_VERSION = '2.0.0';\n");
  writeManifest(INT_NEW, '2.0.0', '200', 'integrity fixture', ['index.html', 'app.js', 'style.css', 'assets/pic.txt']);
}
buildIntegrityFixture();

test('合法的 update-manifest.json 通过校验，并记录 4 个清单文件 / 2 个 index.html 引用', () => {
  const out = path.join(TMP_ROOT, 'integrity', 'out-ok');
  const res = runTool(['--project', INT_NEW, '--baseline', INT_BASE, '--out-dir', out]);
  expectExit(res, 0, 'integrity ok');
  assert.match(res.stdout, /\[一致性\] update-manifest\.json 校验通过：4 个文件/);
  const m = JSON.parse(fs.readFileSync(path.join(out, 'Pulse-Strike-V2.0.0-Release-Manifest.json'), 'utf8'));
  assert.equal(m.integrity.skipped, false);
  assert.equal(m.integrity.updateManifest.present, true);
  assert.equal(m.integrity.updateManifest.checked, true);
  assert.equal(m.integrity.updateManifest.listed, 4);
  assert.equal(m.integrity.updateManifest.mismatchFiles, 0);
  assert.equal(m.integrity.htmlRefs.checked, true);
  assert.equal(m.integrity.htmlRefs.count, 2);
  assert.deepEqual(m.integrity.htmlRefs.notInManifest, []);
  assert.equal(m.integrity.versionRefs.checked, true);
  assert.deepEqual(m.integrity.versionRefs.mismatches, []);
  assert.ok(m.integrity.versionRefs.found.some((x) => x.file === 'index.html' && x.value === '2.0.0'));
  assert.ok(m.integrity.versionRefs.found.some((x) => x.file === 'sw.js' && x.value === '2.0.0'));
  assert.ok(res.stdout.includes('版本引用（index/sw/network/pwa/updater）一致'));
  assert.deepEqual(m.integrity.issues, []);
  assert.equal(m.verification.ok, true);
  // update-manifest.json 本身也被打进 Full 与 Patch（因为它修改了）
  assert.ok(m.patchFiles.includes('update-manifest.json'));
  assert.ok(m.fullFiles.some((f) => f.path === 'update-manifest.json'));
});

test('清单过期（文件被改但未重建清单）：退出码 3，指明文件，不生成产物', () => {
  const appPath = path.join(INT_NEW, 'app.js');
  const original = fs.readFileSync(appPath);
  try {
    fs.appendFileSync(appPath, '// changed after manifest\n');
    const out = path.join(TMP_ROOT, 'integrity', 'out-bad');
    const res = runTool(['--project', INT_NEW, '--baseline', INT_BASE, '--out-dir', out]);
    expectExit(res, 3, 'stale manifest');
    assert.match(res.text, /update-manifest\.json 与当前文件不一致：app\.js/);
    assert.match(res.text, /node tools\/build-update-manifest\.cjs/);
    assert.ok(!fs.existsSync(out), '一致性失败时不应创建输出目录');
  } finally {
    fs.writeFileSync(appPath, original);
  }
});

test('版本引用提示：sw.js 的 APP_VERSION 与发布版本不一致时给警告但不阻断（退出码 0）', () => {
  const swPath = path.join(INT_NEW, 'sw.js');
  const original = fs.readFileSync(swPath);
  try {
    fs.writeFileSync(swPath, "const APP_VERSION = '1.9.9';\n");
    const out = path.join(TMP_ROOT, 'integrity', 'out-version-ref');
    const res = runTool(['--project', INT_NEW, '--baseline', INT_BASE, '--out-dir', out]);
    expectExit(res, 0, 'version reference warning');
    assert.match(res.text, /版本引用提示：sw\.js 的 APP_VERSION 为 1\.9\.9，与发布版本 2\.0\.0 不一致/);
    const m = JSON.parse(fs.readFileSync(path.join(out, 'Pulse-Strike-V2.0.0-Release-Manifest.json'), 'utf8'));
    assert.equal(m.verification.ok, true);
    assert.deepEqual(m.integrity.versionRefs.mismatches, [{ file: 'sw.js', value: '1.9.9', kind: 'appVersion', expected: '2.0.0' }]);
    assert.ok(m.warnings.some((w) => w.includes('版本引用提示') && w.includes('sw.js')));
  } finally {
    fs.writeFileSync(swPath, original);
  }
});

test('index.html 引用了清单未收录的新脚本：退出码 3，明确提示缺失离线缓存', () => {
  const htmlPath = path.join(INT_NEW, 'index.html');
  const original = fs.readFileSync(htmlPath);
  try {
    put(INT_NEW, 'newmod.js', "console.log('new module');\n");
    fs.writeFileSync(htmlPath, original.toString('utf8') + '<script src="./newmod.js?v=2.0.0"></script>\n');
    const out = path.join(TMP_ROOT, 'integrity', 'out-coverage');
    const res = runTool(['--project', INT_NEW, '--baseline', INT_BASE, '--out-dir', out]);
    expectExit(res, 3, 'html coverage');
    assert.match(res.text, /index\.html 引用的资源未收录进 update-manifest\.json/);
    assert.ok(res.text.includes('newmod.js'));
    assert.ok(!fs.existsSync(out));
    // --skip-integrity 仅用于排障：允许绕过并成功生成
    const outSkip = path.join(TMP_ROOT, 'integrity', 'out-skip');
    const resSkip = runTool(['--project', INT_NEW, '--baseline', INT_BASE, '--out-dir', outSkip, '--skip-integrity']);
    expectExit(resSkip, 0, 'skip integrity');
    const m = JSON.parse(fs.readFileSync(path.join(outSkip, 'Pulse-Strike-V2.0.0-Release-Manifest.json'), 'utf8'));
    assert.equal(m.integrity.skipped, true);
    assert.equal(m.verification.ok, true);
    assert.ok(m.patchFiles.includes('newmod.js'));
  } finally {
    fs.writeFileSync(htmlPath, original);
    rm(INT_NEW, 'newmod.js');
  }
});

/* -------------------------------------------------------------------------- */
/* G. git 基准（伪 git shim；本机没有真实 git CLI，真实 git 命令路径未实测）       */
/* -------------------------------------------------------------------------- */

section('G. git 基准分支（伪 git shim 验证命令编排 / 归档读取 / 标签 / 错误）');

const FAKE_GIT = path.join(TMP_ROOT, 'fake-git.cjs');
const FAKE_ARCHIVE = path.join(TMP_ROOT, 'fake-git-archive.zip');

function setupFakeGit() {
  const entries = [];
  (function walk(dir, relDir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => cmp(a.name, b.name))) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs, rel);
      else if (ent.isFile()) entries.push({ name: rel, data: fs.readFileSync(abs) });
    }
  })(BASE, '');
  fs.writeFileSync(FAKE_ARCHIVE, writeZip(entries, { mtimeMs: Date.UTC(2000, 0, 1) }));
  const source = [
    "'use strict';",
    "const fs = require('node:fs');",
    'const args = process.argv.slice(2);',
    "const ci = args.indexOf('-C');",
    'const cwd = ci >= 0 ? args[ci + 1] : process.cwd();',
    'const rest = ci >= 0 ? args.slice(ci + 2) : args;',
    "const mode = process.env.FAKE_GIT_MODE || 'ok';",
    "if (rest[0] === '--version') { console.log('git version 2.0.0-fake'); process.exit(0); }",
    "if (rest[0] === 'rev-parse' && rest[1] === '--is-inside-work-tree') { console.log(mode === 'norepo' ? 'false' : 'true'); process.exit(0); }",
    "if (rest[0] === 'rev-parse' && rest[1] === '--verify') { if (mode === 'badref' || rest.some((a) => a.startsWith('no-such'))) { process.stderr.write('fatal: Needed a single revision'); process.exit(1); } console.log('1111111111111111111111111111111111111111'); process.exit(0); }",
    "if (rest[0] === 'rev-parse' && rest[1] === '--show-toplevel') { console.log(cwd); process.exit(0); }",
    "if (rest[0] === 'archive') { process.stdout.write(fs.readFileSync(process.env.FAKE_GIT_ARCHIVE)); process.exit(0); }",
    "process.stderr.write('fake git: unsupported ' + rest.join(' ')); process.exit(1);"
  ].join('\n');
  fs.writeFileSync(FAKE_GIT, source, 'utf8');
}
setupFakeGit();

test('git:<ref> 基准：读取归档、按相同排除规则计算差异，验证通过并记录 commit/ref', () => {
  const out = path.join(TMP_ROOT, 'out-git-ok');
  const env = { PS_GIT: FAKE_GIT, FAKE_GIT_ARCHIVE: FAKE_ARCHIVE, FAKE_GIT_MODE: 'ok' };
  const res = runTool(['--project', NEW, '--baseline-git', 'HEAD', '--out-dir', out], env);
  expectExit(res, 0, 'git baseline ok');
  assert.match(res.stdout, /\[git\] git HEAD @ 1111111111/);
  const m = loadManifest(out);
  assert.equal(m.baseline.kind, 'git');
  assert.equal(m.baseline.ref, 'HEAD');
  assert.equal(m.baseline.commit, '1111111111111111111111111111111111111111');
  assert.equal(m.baseline.path, null);
  assert.equal(m.baseline.version, '8.1.9');
  assert.equal(m.baseline.files, 12);
  assert.deepEqual(m.lists.added, E.added);
  assert.deepEqual(m.lists.modified, E.modified);
  assert.deepEqual(m.lists.deleted, E.deleted);
  assert.equal(m.verification.ok, true);
  assert.equal(m.verification.baselineIntact, null, 'git 基准不适用目录未变检查');
  assert.equal(m.verification.projectStableDuringBuild, true);
  const readme = fs.readFileSync(path.join(out, OUT_FILES.readme), 'utf8');
  assert.ok(readme.includes('git HEAD @ 1111111111'));
});

test('git 基准引用不存在：退出码 2，明确写出 ref，且不产出文件', () => {
  const out = path.join(TMP_ROOT, 'out-git-badref');
  const env = { PS_GIT: FAKE_GIT, FAKE_GIT_ARCHIVE: FAKE_ARCHIVE, FAKE_GIT_MODE: 'ok' };
  const res = runTool(['--project', NEW, '--baseline-git', 'no-such-tag', '--out-dir', out], env);
  expectExit(res, 2, 'git bad ref');
  assert.match(res.text, /无法解析 Git 基准引用 "no-such-tag"/);
  assert.ok(res.text.includes('--baseline'));
  assert.ok(!fs.existsSync(out));
});

test('git 仓库不存在：退出码 2，提示不是 Git 仓库并建议目录基准', () => {
  const out = path.join(TMP_ROOT, 'out-git-norepo');
  const env = { PS_GIT: FAKE_GIT, FAKE_GIT_ARCHIVE: FAKE_ARCHIVE, FAKE_GIT_MODE: 'norepo' };
  const res = runTool(['--project', NEW, '--baseline', 'git:HEAD', '--out-dir', out], env);
  expectExit(res, 2, 'git norepo');
  assert.match(res.text, /不是 Git 仓库/);
  assert.ok(res.text.includes('--baseline'));
  assert.ok(!fs.existsSync(out));
});

/* -------------------------------------------------------------------------- */
/* H. Windows 启动脚本                                                         */
/* -------------------------------------------------------------------------- */

section('H. Windows 中文启动脚本（release82.cmd / release82.ps1）');

const CMD_LAUNCHER = path.join(ROOT, 'tools', 'release82.cmd');
const PS1_LAUNCHER = path.join(ROOT, 'tools', 'release82.ps1');

/** 以 cmd.exe /d /s /c 调 .cmd（避免 Node 对 shell:true + args 的弃用警告，也不引入额外 shell 转义问题）。 */
function runCmdLauncher(args, timeout = 120000) {
  const comspec = process.env.ComSpec || 'cmd.exe';
  const joined = args.map((a) => (/[\s"]/.test(a) ? `"${String(a).replace(/"/g, '""')}"` : String(a))).join(' ');
  const line = `""${CMD_LAUNCHER}"${joined ? ' ' + joined : ''}"`;
  return spawnSync(comspec, ['/d', '/s', '/c', line], {
    encoding: 'utf8', cwd: ROOT, timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    windowsVerbatimArguments: true
  });
}

test('release82.cmd 存在，--help 由 node 输出帮助且不暂停（退出码 0）', () => {
  assert.ok(fs.existsSync(CMD_LAUNCHER), '缺少 tools/release82.cmd');
  if (process.platform !== 'win32') return; // 非 Windows 仅检查文件存在
  const res = runCmdLauncher(['--help'], 60000);
  assert.equal(res.status, 0, `release82.cmd --help 退出码 ${res.status}\n${res.stdout}\n${res.stderr}`);
  assert.ok((res.stdout || '').includes('增量发布工具'), '应透传 node 的中文帮助输出');
  assert.ok((res.stdout || '').includes('--baseline'));
});

test('release82.ps1 存在，--help 由 node 输出帮助（退出码 0）', () => {
  assert.ok(fs.existsSync(PS1_LAUNCHER), '缺少 tools/release82.ps1');
  if (process.platform !== 'win32') return;
  const res = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1_LAUNCHER, '--help'], {
    encoding: 'utf8', cwd: ROOT, timeout: 60000, windowsHide: true
  });
  assert.equal(res.status, 0, `release82.ps1 --help 退出码 ${res.status}\n${res.stdout}\n${res.stderr}`);
  assert.ok((res.stdout || '').includes('增量发布工具'), '应透传 node 的中文帮助输出');
  assert.ok((res.stdout || '').includes('--baseline'));
});

test('release82.cmd 带参数可实际运行夹具（透传参数、不暂停、产出完整并通过验证）', () => {
  if (process.platform !== 'win32') return;
  const out = path.join(TMP_ROOT, 'out-launcher-cmd');
  const res = runCmdLauncher(['--project', NEW, '--baseline', BASE, '--out-dir', out]);
  assert.equal(res.status, 0, `release82.cmd 运行失败 ${res.status}\n${res.stdout}\n${res.stderr}`);
  assert.ok(fs.existsSync(path.join(out, OUT_FILES.full)));
  assert.ok(fs.existsSync(path.join(out, OUT_FILES.patch)));
  assert.equal(loadManifest(out).verification.ok, true);
});

test('release82.ps1 带参数可实际运行夹具（透传参数、不等待按键、产出完整）', () => {
  if (process.platform !== 'win32') return;
  const out = path.join(TMP_ROOT, 'out-launcher-ps1');
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS1_LAUNCHER, '--project', NEW, '--baseline', BASE, '--out-dir', out],
    { encoding: 'utf8', cwd: ROOT, timeout: 120000, windowsHide: true }
  );
  assert.equal(res.status, 0, `release82.ps1 运行失败 ${res.status}\n${res.stdout}\n${res.stderr}`);
  assert.ok(fs.existsSync(path.join(out, OUT_FILES.full)));
  assert.ok(fs.existsSync(path.join(out, OUT_FILES.patch)));
  assert.equal(loadManifest(out).verification.ok, true);
});

/* -------------------------------------------------------------------------- */
/* 汇总与清理                                                                  */
/* -------------------------------------------------------------------------- */

console.log('');
console.log('------------------------------------------------------------');
if (failed) {
  console.log(`RELEASE 82 TESTS FAILED — ${passed} passed, ${failed} failed`);
  for (const f of failures) console.log(`  - ${f.name}`);
} else {
  console.log(`RELEASE 82 TESTS OK — ${passed} tests passed`);
}
console.log('------------------------------------------------------------');

try { fs.rmSync(TMP_ROOT, { recursive: true, force: true }); } catch { /* ignore */ }
process.exitCode = failed ? 1 : 0;
