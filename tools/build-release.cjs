#!/usr/bin/env node
'use strict';

/*
 * Pulse Strike 增量发布工具（可重复使用，无第三方依赖）
 * ============================================================================
 * 对比「当前项目目录」与「基准目录 / git 提交 / 版本标签」，按文件内容 SHA-256
 * 识别 新增 / 修改 / 删除 / 重命名（完全不看 mtime），然后：
 *   1. 生成完整项目 zip（默认带一层 Pulse-Strike-V<version>/ 顶层目录）；
 *   2. 生成只含新增 + 修改文件的增量 zip（相对项目根目录，无顶层目录）；
 *   3. 生成中文增量说明、删除文件清单、版本说明摘要、机器可读发布清单；
 *   4. 把增量包真正应用到基准副本（先按删除清单删除，再解压覆盖），与当前项目
 *      及 Full zip 解压结果逐字节比较；同时确认基准目录未被改动；
 *   5. 打印新增 / 修改 / 删除的数量与体积，并明确提示 GitHub 网页上传 100 文件上限。
 *
 * ZIP 由脚本内置的 PKZIP 写入器生成（只用 Node 自带 zlib / crypto / fs），
 * 不依赖系统 zip、Python、PowerShell 或任何 npm 包；UTF-8 中文文件名可正确保存。
 * 验证时用内置的 ZIP 读取器解包并逐字节比较。
 *
 * 用法：node tools/build-release.cjs --help
 * 退出码：0 成功；1 运行时错误；2 用法/基准错误；3 预检/一致性失败；4 解包验证失败。
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const TOOL_VERSION = '1.0.0';
const MANIFEST_SCHEMA = 1;
const DEFAULT_MAX_UPLOAD_FILES = 100;
const FIXED_ZIP_EPOCH_MS = Date.UTC(2000, 0, 1, 0, 0, 0);
const DEFAULT_PROJECT_ROOT = path.resolve(__dirname, '..');
const CRITICAL_RELEASE_FILES = [
  'version.json',
  'update-manifest.json',
  'sw.js',
  'index.html',
  'manifest.webmanifest',
  'pwa.js',
  'updater.js'
];

/* -------------------------------------------------------------------------- */
/* 错误与通用工具                                                              */
/* -------------------------------------------------------------------------- */

class ReleaseError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = 'ReleaseError';
    this.exitCode = exitCode;
  }
}
class UsageError extends ReleaseError {
  constructor(message) { super(message, 2); this.name = 'UsageError'; }
}
class BaselineError extends ReleaseError {
  constructor(message) { super(message, 2); this.name = 'BaselineError'; }
}
class PreflightError extends ReleaseError {
  constructor(message) { super(message, 3); this.name = 'PreflightError'; }
}
class VerificationError extends ReleaseError {
  constructor(message) { super(message, 4); this.name = 'VerificationError'; }
}

function comparePaths(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}
function sortPaths(list) {
  return list.slice().sort(comparePaths);
}
function toPosixPath(p) {
  return p.split(path.sep).join('/');
}
function normalizeRel(p) {
  let s = String(p).replace(/\\/g, '/');
  while (s.startsWith('./')) s = s.slice(2);
  s = s.replace(/\/+/g, '/');
  while (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
  return s;
}
function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
/** child 是否严格位于 parent 之内（纯路径比较）。 */
function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}
function hashBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}
function formatInt(n) {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = -1;
  do { v /= 1024; i++; } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v >= 100 ? 1 : 2)} ${units[i]}`;
}
/** 同时给出人类可读体积与精确字节数，例如 "1.20 MB / 1,258,291 字节"。 */
function formatVolume(n) {
  return `${formatBytes(n)} / ${formatInt(n)} 字节`;
}

/** 把任意来源的 ZIP 条目名 / 删除清单路径校验为安全的相对路径（只用 / 分隔）。 */
function safeRelativePath(input, label = 'path') {
  if (typeof input !== 'string') throw new Error(`${label}: 路径不是字符串`);
  let s = input.replace(/\\/g, '/');
  while (s.startsWith('./')) s = s.slice(2);
  if (!s || s === '.' || s.includes('\0')) throw new Error(`${label}: 空路径或非法路径 ${JSON.stringify(input)}`);
  if (s.startsWith('/') || s.startsWith('//') || /^[A-Za-z]:/.test(s)) throw new Error(`${label}: 不允许绝对路径 ${JSON.stringify(input)}`);
  const parts = s.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) throw new Error(`${label}: 含非法路径片段 ${JSON.stringify(input)}`);
  return parts.join('/');
}

/* -------------------------------------------------------------------------- */
/* CLI 参数                                                                    */
/* -------------------------------------------------------------------------- */

const BOOL_OPTION_MAP = new Map([
  ['flat-full', 'flatFull'],
  ['write-repo-readme', 'writeRepoReadme'],
  ['include-internal', 'includeInternal'],
  ['skip-integrity', 'skipIntegrity'],
  ['allow-version-mismatch', 'allowVersionMismatch'],
  ['strict-upload', 'strictUpload'],
  ['dry-run', 'dryRun'],
  ['keep-temp', 'keepTemp']
]);
const VALUE_OPTION_MAP = new Map([
  ['baseline', 'baseline'],
  ['baseline-git', 'baselineGit'],
  ['project', 'project'],
  ['out-dir', 'outDir'],
  ['version', 'version'],
  ['name', 'name'],
  ['full-prefix', 'fullPrefix'],
  ['notes-file', 'notesFile'],
  ['exclude', 'exclude'],
  ['max-upload-files', 'maxUploadFiles']
]);

function usageText() {
  return [
    'Pulse Strike 增量发布工具 v' + TOOL_VERSION,
    '',
    '用法：',
    '  node tools/build-release.cjs [基准目录 | git:<ref>] [选项]',
    '  node tools/build-release.cjs --baseline <旧版目录>',
    '  node tools/build-release.cjs --baseline-git <提交或标签>',
    '',
    '不传基准时会自动寻找：环境变量 PS_RELEASE_BASELINE → 同级 <项目名>-baseline 目录 →',
    '同级唯一的 *-baseline 目录 → 项目 .git 的 HEAD；都没有则报错并提示用法。',
    '',
    '基准：',
    '  --baseline <dir|git:<ref>>  旧版项目目录，或 git:<ref>（如 git:HEAD、git:v8.1.0）',
    '  --baseline-git <ref>        以 git 提交 / 标签为基准（需要本机 git CLI 与 .git 仓库）',
    '',
    '常规选项：',
    '  --project <dir>             当前新版项目目录（默认：本脚本上一级目录）',
    '  --out-dir <dir>             输出目录（默认：项目目录的上一级目录；不能是项目本身或基准内）',
    '  --version <x.y.z>           版本号（默认读取 <项目>/version.json）',
    '  --name <前缀>               输出文件名前缀（默认 Pulse-Strike-V<version>）',
    '  --full-prefix <目录>        Full.zip 内顶层目录（默认 Pulse-Strike-V<version>）',
    '  --flat-full                 Full.zip 不包顶层目录（文件直接位于 zip 根）',
    '  --write-repo-readme         打包前生成并写入 <项目>/PATCH-README.md 并计入本次差异',
    '                              （会覆盖同名文件；不加此参数时只在输出目录生成说明副本）',
    '  --notes-file <path>         附加到版本说明（Version-Notes）的更新公告 / 日志文本',
    '  --exclude <glob>            追加排除规则（可多次；dir/ 排除目录，*.ext 排除文件）',
    '  --include-internal          不排除内部文档（_task_doc.txt、_user_request.txt、',
    '                              V82_CONTRACT.md、tools/PATCH-README.draft.md）',
    '',
    '检查与上传：',
    '  --skip-integrity            跳过 update-manifest.json 与 index.html 资源引用校验（不推荐）',
    '  --allow-version-mismatch    --version 与 version.json 不一致时仍继续（不推荐）',
    '  --max-upload-files <n>      GitHub 网页单次上传文件上限（默认 100）',
    '  --strict-upload             增量包超过上传上限时以退出码 3 结束且不生成产物',
    '  --dry-run                   只分析并打印计划，不写任何文件（含 PATCH-README.md）',
    '  --keep-temp                 验证后保留临时解包目录（排障用）',
    '  -h, --help                  显示本帮助',
    '',
    '输出（写入 --out-dir）：',
    '  <name>-Full.zip             完整项目（默认内含一层 <name>/ 目录）',
    '  <name>-Patch.zip            只含新增 + 修改文件，解压到基准版本根目录',
    '  <name>-Deleted-Files.txt    删除文件清单（补丁 zip 无法表达删除）',
    '  <name>-Version-Notes.md     版本说明 / 日志摘要',
    '  <name>-Patch-README.md      中文增量上传教程（基准、清单、删除清单、验证）',
    '  <name>-Release-Manifest.json 机器可读清单（全部 SHA-256、计数、验证结果）',
    '',
    '退出码：0 成功；1 运行时错误；2 用法 / 基准错误；3 预检 / 一致性失败；4 解包验证失败。',
    ''
  ].join('\n');
}

function parseArgs(argv) {
  const opts = {
    help: false,
    baseline: null,
    project: null,
    outDir: null,
    version: null,
    name: null,
    fullPrefix: null,
    flatFull: false,
    writeRepoReadme: false,
    notesFile: null,
    excludes: [],
    includeInternal: false,
    skipIntegrity: false,
    allowVersionMismatch: false,
    maxUploadFiles: DEFAULT_MAX_UPLOAD_FILES,
    strictUpload: false,
    dryRun: false,
    keepTemp: false,
    positionals: []
  };
  let baselineGitRef = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') { opts.positionals.push(...argv.slice(i + 1)); break; }
    if (arg === '-h' || arg === '--help') { opts.help = true; continue; }
    if (arg.startsWith('--')) {
      let raw = arg.slice(2);
      let inline = null;
      const eq = raw.indexOf('=');
      if (eq >= 0) { inline = raw.slice(eq + 1); raw = raw.slice(0, eq); }
      if (BOOL_OPTION_MAP.has(raw)) {
        if (inline !== null) throw new UsageError(`选项 --${raw} 不接受参数值`);
        opts[BOOL_OPTION_MAP.get(raw)] = true;
        continue;
      }
      if (VALUE_OPTION_MAP.has(raw)) {
        const key = VALUE_OPTION_MAP.get(raw);
        let val;
        if (inline !== null) val = inline;
        else {
          if (i + 1 >= argv.length) throw new UsageError(`选项 --${raw} 缺少参数值`);
          val = argv[++i];
        }
        if (raw === 'exclude') opts.excludes.push(val);
        else if (raw === 'baseline-git') baselineGitRef = val;
        else if (key === 'maxUploadFiles') {
          const n = Number(val);
          if (!Number.isInteger(n) || n < 1) throw new UsageError(`--max-upload-files 必须是正整数：${val}`);
          opts.maxUploadFiles = n;
        } else opts[key] = val;
        continue;
      }
      throw new UsageError(`未知选项：${arg}`);
    }
    if (arg.startsWith('-') && arg !== '-') throw new UsageError(`未知选项：${arg}`);
    opts.positionals.push(arg);
  }
  if (opts.positionals.length > 1) throw new UsageError(`多余的参数：${opts.positionals.slice(1).join(' ')}（只接受一个基准目录或 git:<ref> 位置参数）`);
  if (opts.positionals.length === 1) {
    if (opts.baseline !== null || baselineGitRef !== null) throw new UsageError('位置参数与 --baseline / --baseline-git 只能使用一种');
    opts.baseline = opts.positionals[0];
  }
  if (opts.baseline !== null && baselineGitRef !== null) throw new UsageError('--baseline 与 --baseline-git 不能同时使用');
  if (baselineGitRef !== null) {
    const ref = String(baselineGitRef).trim();
    if (!ref) throw new UsageError('--baseline-git 不能为空');
    opts.baseline = ref.startsWith('git:') ? ref : `git:${ref}`;
  }
  if (opts.flatFull && opts.fullPrefix !== null) throw new UsageError('--flat-full 与 --full-prefix 不能同时使用');
  return opts;
}

/* -------------------------------------------------------------------------- */
/* 排除规则                                                                    */
/* -------------------------------------------------------------------------- */

// 默认排除：版本控制、依赖、缓存/临时/无关构建产物、密钥与凭据、系统垃圾、发布旁产物、
// 个人 / 内部工作文档（可 --include-internal 取消最后一类）。对基准与新版同时生效。
const DEFAULT_EXCLUDES = [
  // 版本控制
  { type: 'segment', value: '.git', category: '版本控制' },
  { type: 'segment', value: '.hg', category: '版本控制' },
  { type: 'segment', value: '.svn', category: '版本控制' },
  // 依赖目录
  { type: 'segment', value: 'node_modules', category: '依赖目录' },
  { type: 'segment', value: 'bower_components', category: '依赖目录' },
  { type: 'segment', value: 'jspm_packages', category: '依赖目录' },
  // 缓存 / 临时 / 工具产物
  { type: 'segment', value: '.cache', category: '缓存/临时' },
  { type: 'segment', value: 'cache', category: '缓存/临时' },
  { type: 'segment', value: '.parcel-cache', category: '缓存/临时' },
  { type: 'segment', value: '__pycache__', category: '缓存/临时' },
  { type: 'segment', value: '.pytest_cache', category: '缓存/临时' },
  { type: 'segment', value: '.mypy_cache', category: '缓存/临时' },
  { type: 'segment', value: '.ruff_cache', category: '缓存/临时' },
  { type: 'segment', value: '.nyc_output', category: '缓存/临时' },
  { type: 'segment', value: 'coverage', category: '缓存/临时' },
  { type: 'segment', value: '.next', category: '缓存/临时' },
  { type: 'segment', value: '.nuxt', category: '缓存/临时' },
  { type: 'segment', value: '.turbo', category: '缓存/临时' },
  { type: 'segment', value: '.vite', category: '缓存/临时' },
  { type: 'segment', value: '.sass-cache', category: '缓存/临时' },
  { type: 'segment', value: '.gradle', category: '缓存/临时' },
  { type: 'segment', value: 'tmp', category: '缓存/临时' },
  { type: 'segment', value: 'temp', category: '缓存/临时' },
  { type: 'segment', value: '.tmp', category: '缓存/临时' },
  { type: 'segment', value: 'release-out', category: '缓存/临时' },
  { type: 'segment', value: '.release-out', category: '缓存/临时' },
  { type: 'segment', value: '.idea', category: '缓存/临时' },
  { type: 'segment', value: '.vscode', category: '缓存/临时' },
  { type: 'segment', value: '.vs', category: '缓存/临时' },
  { type: 'segment', value: '.claude', category: '缓存/临时' },
  { type: 'segment', value: '.cursor', category: '缓存/临时' },
  { type: 'segment', value: '.codex', category: '缓存/临时' },
  { type: 'glob', glob: '*.tsbuildinfo', category: '缓存/临时' },
  // 系统垃圾 / 编辑器临时文件
  { type: 'glob', glob: '.DS_Store', category: '系统/临时文件' },
  { type: 'glob', glob: 'Thumbs.db', category: '系统/临时文件' },
  { type: 'glob', glob: 'desktop.ini', category: '系统/临时文件' },
  { type: 'glob', glob: '*.tmp', category: '系统/临时文件' },
  { type: 'glob', glob: '*.temp', category: '系统/临时文件' },
  { type: 'glob', glob: '*~', category: '系统/临时文件' },
  { type: 'glob', glob: '*.swp', category: '系统/临时文件' },
  { type: 'glob', glob: '*.swo', category: '系统/临时文件' },
  { type: 'glob', glob: '*.bak', category: '系统/临时文件' },
  { type: 'glob', glob: '*.orig', category: '系统/临时文件' },
  { type: 'glob', glob: '*.rej', category: '系统/临时文件' },
  // 密钥 / 凭据 / 私人配置
  { type: 'segment', value: 'secrets', category: '密钥/凭据' },
  { type: 'segment', value: '.secrets', category: '密钥/凭据' },
  { type: 'glob', glob: '.env', category: '密钥/凭据' },
  { type: 'glob', glob: '.env.*', category: '密钥/凭据' },
  { type: 'glob', glob: '*.pem', category: '密钥/凭据' },
  { type: 'glob', glob: '*.key', category: '密钥/凭据' },
  { type: 'glob', glob: '*.p12', category: '密钥/凭据' },
  { type: 'glob', glob: '*.pfx', category: '密钥/凭据' },
  { type: 'glob', glob: '*.jks', category: '密钥/凭据' },
  { type: 'glob', glob: '*.keystore', category: '密钥/凭据' },
  { type: 'glob', glob: '*.ppk', category: '密钥/凭据' },
  { type: 'glob', glob: 'id_rsa*', category: '密钥/凭据' },
  { type: 'glob', glob: 'id_ed25519*', category: '密钥/凭据' },
  { type: 'glob', glob: '.npmrc', category: '密钥/凭据' },
  { type: 'glob', glob: '.netrc', category: '密钥/凭据' },
  { type: 'glob', glob: 'credentials.json', category: '密钥/凭据' },
  { type: 'glob', glob: 'service-account*.json', category: '密钥/凭据' },
  { type: 'glob', glob: 'secrets.json', category: '密钥/凭据' },
  { type: 'glob', glob: '*.secret', category: '密钥/凭据' },
  // 本工具 / 以前版本留下的发布旁产物（避免递归打进压缩包）
  { type: 'glob', glob: '*-Full.zip', category: '发布产物' },
  { type: 'glob', glob: '*-Patch.zip', category: '发布产物' },
  { type: 'glob', glob: 'Pulse-Strike-V*.zip', category: '发布产物' },
  { type: 'glob', glob: '*-Release-Manifest.json', category: '发布产物' },
  { type: 'glob', glob: '*-Deleted-Files.txt', category: '发布产物' },
  { type: 'glob', glob: '*-Version-Notes.md', category: '发布产物' },
  { type: 'glob', glob: '*-Patch-README.md', category: '发布产物' },
  // 个人 / 内部工作文档（--include-internal 可取消）
  { type: 'glob', glob: '_task_doc.txt', category: '个人/内部文档', internal: true },
  { type: 'glob', glob: '_user_request.txt', category: '个人/内部文档', internal: true },
  { type: 'glob', glob: 'V82_CONTRACT.md', category: '个人/内部文档', internal: true },
  { type: 'glob', glob: 'tools/PATCH-README.draft.md', slash: true, category: '个人/内部文档', internal: true }
];

function globToRegExp(glob, basenameOnly) {
  let g = String(glob).replace(/\\/g, '/');
  let out = '^';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*') {
      if (g[i + 1] === '*') {
        i++;
        if (g[i + 1] === '/') { i++; out += '(?:.*/)?'; } else out += '.*';
      } else out += '[^/]*';
    } else if (c === '?') {
      out += '[^/]';
    } else if ('\\^$+?.()|{}[]'.includes(c)) {
      out += '\\' + c;
    } else {
      out += c;
    }
  }
  out += '$';
  return new RegExp(out, process.platform === 'win32' ? 'i' : '');
}

function parseCustomPattern(raw, category) {
  let s = String(raw).trim().replace(/\\/g, '/');
  if (!s || s.startsWith('#')) return null;
  if (s.startsWith('./')) s = s.slice(2);
  if (s.startsWith('/')) s = s.slice(1);
  if (!s) return null;
  if (s.endsWith('/')) return { type: 'prefix', value: s.replace(/\/+$/, ''), category };
  if (/[*?]/.test(s)) return { type: 'glob', glob: s, slash: s.includes('/'), category };
  if (s.includes('/')) return { type: 'prefix', value: s, category };
  return { type: 'glob', glob: s, slash: false, category };
}

function createExcluder({ includeInternal = false, outDirRel = null, customRules = [] } = {}) {
  const defs = [];
  for (const d of DEFAULT_EXCLUDES) {
    if (d.internal && includeInternal) continue;
    defs.push({ ...d });
  }
  if (outDirRel) defs.push({ type: 'prefix', value: outDirRel, category: '输出目录（位于项目内）' });
  for (const c of customRules) {
    const def = parseCustomPattern(c.raw, c.category || '自定义排除');
    if (def) defs.push(def);
  }
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const rules = defs.map((d) => {
    const r = { ...d };
    if (r.type === 'segment') r.valueCmp = fold(normalizeRel(r.value));
    else if (r.type === 'prefix') r.valueCmp = fold(normalizeRel(r.value).replace(/\/+$/, ''));
    else if (r.type === 'glob') r.regex = globToRegExp(r.glob, !r.slash);
    return r;
  });
  function test(rel, isDirFlag = false) {
    const relCmp = fold(normalizeRel(rel));
    const parts = relCmp.split('/');
    const base = parts[parts.length - 1];
    for (const r of rules) {
      if (r.type === 'segment') {
        const parents = isDirFlag ? parts : parts.slice(0, -1);
        if (parents.includes(r.valueCmp)) return r;
      } else if (r.type === 'prefix') {
        if (relCmp === r.valueCmp || relCmp.startsWith(r.valueCmp + '/')) return r;
      } else if (r.type === 'glob') {
        if (r.slash ? r.regex.test(relCmp) : r.regex.test(base)) return r;
      }
    }
    return null;
  }
  return { test, rules };
}

function readReleaseIgnore(projectRoot) {
  const custom = [];
  const warnings = [];
  const file = path.join(projectRoot, '.releaseignore');
  if (!isFile(file)) return { custom, warnings };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const s = line.trim();
    if (!s || s.startsWith('#')) return;
    if (s.startsWith('!')) {
      warnings.push(`.releaseignore 第 ${i + 1} 行使用了不支持的取反语法（!），已忽略：${s}`);
      return;
    }
    custom.push({ raw: s, category: '自定义排除（.releaseignore）' });
  });
  return { custom, warnings };
}

/* -------------------------------------------------------------------------- */
/* 扫描与快照                                                                  */
/* -------------------------------------------------------------------------- */

/** 递归扫描目录：files Map<相对路径(/) → {size, sha256, buffer, mtimeMs}>。不跟随符号链接。 */
function scanDirectoryTree(root, excluder) {
  const files = new Map();
  const excluded = [];
  const warnings = [];
  function walk(absDir, relDir) {
    let ents;
    try {
      ents = fs.readdirSync(absDir, { withFileTypes: true });
    } catch (err) {
      throw new ReleaseError(`无法读取目录 ${absDir}: ${err.message}`);
    }
    ents.sort((a, b) => comparePaths(a.name, b.name));
    for (const ent of ents) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      const abs = path.join(absDir, ent.name);
      let st;
      try { st = fs.lstatSync(abs); } catch (err) { throw new ReleaseError(`无法访问 ${rel}: ${err.message}`); }
      if (st.isSymbolicLink()) {
        excluded.push({ path: rel, kind: 'symlink', category: '符号链接（不跟随，已跳过）' });
        warnings.push(`跳过符号链接：${rel}`);
        continue;
      }
      if (st.isDirectory()) {
        const hit = excluder.test(rel, true);
        if (hit) {
          excluded.push({ path: rel, kind: 'dir', category: hit.category || '排除', internal: !!hit.internal });
          continue;
        }
        walk(abs, rel);
      } else if (st.isFile()) {
        const hit = excluder.test(rel, false);
        if (hit) {
          excluded.push({ path: rel, kind: 'file', category: hit.category || '排除', internal: !!hit.internal });
          continue;
        }
        let buf;
        try { buf = fs.readFileSync(abs); } catch (err) { throw new ReleaseError(`无法读取文件 ${rel}: ${err.message}`); }
        files.set(rel, { size: buf.length, sha256: hashBuffer(buf), buffer: buf, mtimeMs: st.mtimeMs });
      } else {
        excluded.push({ path: rel, kind: 'other', category: '非普通文件（已跳过）' });
      }
    }
  }
  walk(root, '');
  const sorted = new Map([...files.entries()].sort((a, b) => comparePaths(a[0], b[0])));
  excluded.sort((a, b) => comparePaths(a.path, b.path));
  return { files: sorted, excluded, warnings };
}

function totalBytes(files) {
  let n = 0;
  for (const f of files.values()) n += f.size;
  return n;
}
function snapshotView(files) {
  const m = new Map();
  for (const [rel, f] of files) m.set(rel, { size: f.size, sha256: f.sha256 });
  return m;
}
function readSnapshotJson(files, rel) {
  const f = files.get(rel);
  if (!f) return null;
  try { return JSON.parse(f.buffer.toString('utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}
function readSnapshotText(files, rel) {
  const f = files.get(rel);
  return f ? f.buffer.toString('utf8') : null;
}
function writeSnapshotToDir(files, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const [rel, f] of files) {
    const target = path.join(dest, ...rel.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.buffer);
  }
}
/** 从磁盘目录重新计算文件（不需要过滤器；用于校验解包结果的实际落盘内容）。 */
function listDiskTree(root) {
  const out = new Map();
  (function walk(absDir, relDir) {
    const ents = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => comparePaths(a.name, b.name));
    for (const ent of ents) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      const abs = path.join(absDir, ent.name);
      const st = fs.lstatSync(abs);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) walk(abs, rel);
      else if (st.isFile()) {
        const buf = fs.readFileSync(abs);
        out.set(rel, { size: buf.length, sha256: hashBuffer(buf) });
      }
    }
  })(root, '');
  return out;
}

/* -------------------------------------------------------------------------- */
/* 内容差异（新增 / 修改 / 删除 / 重命名）                                      */
/* -------------------------------------------------------------------------- */

function diffSnapshots(baselineFiles, currentFiles) {
  const added = [];
  const modified = [];
  const deleted = [];
  const unchanged = [];
  for (const [rel, cur] of currentFiles) {
    const base = baselineFiles.get(rel);
    if (!base) added.push(rel);
    else if (base.sha256 !== cur.sha256 || base.size !== cur.size) modified.push(rel);
    else unchanged.push(rel);
  }
  for (const rel of baselineFiles.keys()) {
    if (!currentFiles.has(rel)) deleted.push(rel);
  }
  added.sort(comparePaths);
  modified.sort(comparePaths);
  deleted.sort(comparePaths);
  unchanged.sort(comparePaths);

  // 重命名识别：内容哈希完全相同的一对「基准中消失的文件 → 新出现的文件」。
  // 只做精确内容匹配（可靠）；移动并修改内容会按 删除 + 新增 处理。
  const addByHash = new Map();
  const delByHash = new Map();
  for (const rel of added) {
    const h = currentFiles.get(rel).sha256;
    if (!addByHash.has(h)) addByHash.set(h, []);
    addByHash.get(h).push(rel);
  }
  for (const rel of deleted) {
    const h = baselineFiles.get(rel).sha256;
    if (!delByHash.has(h)) delByHash.set(h, []);
    delByHash.get(h).push(rel);
  }
  const renamed = [];
  for (const h of [...delByHash.keys()].sort(comparePaths)) {
    const adds = addByHash.get(h);
    const dels = delByHash.get(h);
    if (!adds || !dels) continue;
    const n = Math.min(adds.length, dels.length);
    for (let i = 0; i < n; i++) {
      renamed.push({ from: dels[i], to: adds[i], sha256: h, size: currentFiles.get(adds[i]).size });
    }
  }
  renamed.sort((a, b) => comparePaths(a.from, b.from) || comparePaths(a.to, b.to));

  const addedSet = new Set(added);
  const modifiedSet = new Set(modified);
  const deletedSet = new Set(deleted);
  const unchangedSet = new Set(unchanged);
  const patchFiles = [...added, ...modified].sort(comparePaths);
  const fullFiles = [...currentFiles.keys()].sort(comparePaths);
  return {
    added, modified, deleted, unchanged, renamed,
    addedSet, modifiedSet, deletedSet, unchangedSet,
    patchFiles, fullFiles
  };
}

function computeStats(baselineFiles, currentFiles, diff) {
  const sum = (files, list) => list.reduce((n, rel) => n + files.get(rel).size, 0);
  const addedBytes = sum(currentFiles, diff.added);
  const modifiedBytes = sum(currentFiles, diff.modified);
  const deletedBytes = sum(baselineFiles, diff.deleted);
  const unchangedBytes = sum(currentFiles, diff.unchanged);
  const baselineBytes = totalBytes(baselineFiles);
  const currentBytes = totalBytes(currentFiles);
  return {
    baselineFiles: baselineFiles.size,
    baselineBytes,
    currentFiles: currentFiles.size,
    currentBytes,
    added: diff.added.length,
    modified: diff.modified.length,
    deleted: diff.deleted.length,
    renamed: diff.renamed.length,
    unchanged: diff.unchanged.length,
    addedBytes,
    modifiedBytes,
    deletedBytes,
    unchangedBytes,
    patchFiles: diff.patchFiles.length,
    patchBytes: addedBytes + modifiedBytes
  };
}

/* -------------------------------------------------------------------------- */
/* 最小 ZIP 读写（PKZIP 2.0 / deflate / UTF-8，不使用外部命令）                  */
/* -------------------------------------------------------------------------- */

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function defaultZipEpochMs() {
  const raw = process.env.SOURCE_DATE_EPOCH;
  if (raw !== undefined && raw !== '' && /^-?\d+$/.test(String(raw).trim())) {
    const sec = Number(raw);
    if (Number.isFinite(sec)) return Math.max(0, sec * 1000);
  }
  return FIXED_ZIP_EPOCH_MS;
}
function toDosDateTime(epochMs) {
  const d = new Date(epochMs);
  let year = d.getUTCFullYear();
  if (year < 1980) year = 1980;
  if (year > 2107) year = 2107;
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const min = d.getUTCMinutes();
  const sec = Math.floor(d.getUTCSeconds() / 2);
  return {
    time: ((hour & 31) << 11) | ((min & 63) << 5) | (sec & 31),
    date: (((year - 1980) & 127) << 9) | ((month & 15) << 5) | (day & 31)
  };
}

/**
 * 写 ZIP（固定时间戳 → 同样输入得到字节完全相同的 zip；不写目录条目）。
 * entries: [{name, data}]；name 必须是相对路径。
 */
function writeZip(entries, options = {}) {
  if (!Array.isArray(entries)) throw new Error('writeZip: entries 必须是数组');
  const epoch = options.mtimeMs !== undefined ? options.mtimeMs : defaultZipEpochMs();
  const dos = toDosDateTime(epoch);
  const seen = new Set();
  const prepared = [];
  let offset = 0;
  for (const e of entries) {
    if (!e || typeof e.name !== 'string') throw new Error('writeZip: 条目缺少 name');
    const name = safeRelativePath(e.name, 'zip 条目');
    if (seen.has(name)) throw new Error(`writeZip: 重名条目 ${name}`);
    seen.add(name);
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data === undefined || e.data === null ? '' : e.data);
    const crc = crc32(data);
    let method = 0;
    let payload = data;
    if (data.length) {
      const deflated = zlib.deflateRawSync(data, { level: 9 });
      if (deflated.length < data.length) { method = 8; payload = deflated; }
    }
    if (data.length > 0xFFFFFFFF || payload.length > 0xFFFFFFFF || offset > 0xFFFFFFFF) {
      throw new Error('数据过大，需要 ZIP64（当前工具不支持单文件或单包 >4GB）');
    }
    const extMode = /\.(?:sh|cmd|bat|ps1)$/i.test(name) ? 0o100755 : 0o100644;
    const nameBuf = Buffer.from(name, 'utf8');
    prepared.push({ name, nameBuf, data, crc, method, payload, offset, extAttrs: extMode * 65536 });
    offset += 30 + nameBuf.length + payload.length;
  }
  if (prepared.length > 0xFFFF) throw new Error('文件数超过 65535，当前工具不支持 ZIP64');
  if (offset > 0xFFFFFFFF) throw new Error('中央目录偏移超过 4GB，当前工具不支持 ZIP64');

  const localParts = [];
  const centralParts = [];
  for (const e of prepared) {
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // general purpose bit 11: UTF-8 文件名
    lh.writeUInt16LE(e.method, 8);
    lh.writeUInt16LE(dos.time, 10);
    lh.writeUInt16LE(dos.date, 12);
    lh.writeUInt32LE(e.crc, 14);
    lh.writeUInt32LE(e.payload.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(e.nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, e.nameBuf, e.payload);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4); // made by: Unix, ZIP 2.0
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(e.method, 10);
    ch.writeUInt16LE(dos.time, 12);
    ch.writeUInt16LE(dos.date, 14);
    ch.writeUInt32LE(e.crc, 16);
    ch.writeUInt32LE(e.payload.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(e.nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(e.extAttrs, 38);
    ch.writeUInt32LE(e.offset, 42);
    centralParts.push(ch, e.nameBuf);
  }
  const central = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(prepared.length, 8);
  eocd.writeUInt16LE(prepared.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, central, eocd]);
}

function findEndOfCentralDirectory(buf) {
  if (buf.length < 22) throw new Error('不是有效的 ZIP 文件（长度不足）');
  const min = Math.max(0, buf.length - 22 - 0xFFFF);
  let fallback = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) !== 0x06054b50) continue;
    if (fallback < 0) fallback = i;
    if (i + 22 + buf.readUInt16LE(i + 20) === buf.length) return i;
  }
  if (fallback >= 0) return fallback;
  throw new Error('不是有效的 ZIP 文件（找不到中央目录结尾）');
}

/** 读 ZIP → [{name, data, isDir, method, mode, externalAttrs}]，校验 CRC / 大小。 */
function readZip(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  const eocd = findEndOfCentralDirectory(buf);
  const diskNo = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const entriesDisk = buf.readUInt16LE(eocd + 8);
  const entriesTotal = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (diskNo !== 0 || cdDisk !== 0 || entriesDisk !== entriesTotal) throw new Error('不支持分卷 ZIP');
  if (entriesTotal === 0xFFFF || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF) throw new Error('不支持 ZIP64 的 ZIP 文件');
  const out = [];
  let off = cdOffset;
  for (let i = 0; i < entriesTotal; i++) {
    if (off + 46 > buf.length || buf.readUInt32LE(off) !== 0x02014b50) throw new Error(`ZIP 中央目录损坏（条目 ${i}）`);
    const flags = buf.readUInt16LE(off + 8);
    const method = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const compSize = buf.readUInt32LE(off + 20);
    const uncompSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const extAttrs = buf.readUInt32LE(off + 38);
    const localOffset = buf.readUInt32LE(off + 42);
    if (compSize === 0xFFFFFFFF || uncompSize === 0xFFFFFFFF || localOffset === 0xFFFFFFFF) throw new Error('不支持 ZIP64 的 ZIP 文件');
    if (off + 46 + nameLen + extraLen + commentLen > buf.length) throw new Error(`ZIP 中央目录条目越界（条目 ${i}）`);
    const name = buf.subarray(off + 46, off + 46 + nameLen).toString('utf8');
    off += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`ZIP 本地文件头损坏：${name}`);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buf.length) throw new Error(`ZIP 文件数据越界：${name}`);
    const rawPayload = buf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(rawPayload);
    else if (method === 8) {
      try { data = zlib.inflateRawSync(rawPayload); } catch (err) { throw new Error(`ZIP 解压失败：${name}（${err.message}）`); }
    } else throw new Error(`不支持的 ZIP 压缩方式 ${method}：${name}`);
    if (data.length !== uncompSize) throw new Error(`ZIP 条目大小校验失败：${name}（期望 ${uncompSize}，实际 ${data.length}）`);
    const actualCrc = crc32(data);
    if (actualCrc !== crc) throw new Error(`ZIP 条目 CRC 校验失败：${name}`);
    const isDir = name.endsWith('/');
    out.push({ name, data, isDir, method, flags, mode: (extAttrs >>> 16) & 0xFFFF, externalAttrs: extAttrs });
  }
  return out;
}

function extractEntriesToDir(entries, destRoot) {
  const root = path.resolve(destRoot);
  fs.mkdirSync(root, { recursive: true });
  for (const e of entries) {
    if (e.isDir) continue;
    const rel = safeRelativePath(e.name, 'zip 条目');
    const target = path.resolve(root, ...rel.split('/'));
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`拒绝越界解压路径：${e.name}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.data);
  }
}

/* -------------------------------------------------------------------------- */
/* 基准：目录或 git                                                            */
/* -------------------------------------------------------------------------- */

function resolveBaseline(opts, projectRoot) {
  let raw = opts.baseline;
  if (raw === null && process.env.PS_RELEASE_BASELINE && process.env.PS_RELEASE_BASELINE.trim()) {
    raw = process.env.PS_RELEASE_BASELINE.trim();
  }
  if (raw === null) {
    const parent = path.dirname(projectRoot);
    const baseName = path.basename(projectRoot);
    const exact = path.join(parent, baseName + '-baseline');
    if (isDir(exact)) return { kind: 'dir', dir: exact, auto: true };
    let siblings = [];
    try {
      siblings = fs.readdirSync(parent, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /-baseline$/i.test(e.name))
        .map((e) => path.join(parent, e.name))
        .sort(comparePaths);
    } catch { /* ignore */ }
    if (siblings.length === 1) return { kind: 'dir', dir: siblings[0], auto: true };
    if (siblings.length > 1) {
      throw new BaselineError(
        '自动识别基准失败：同级存在多个 *-baseline 目录：\n' +
        siblings.map((s) => '  - ' + s).join('\n') +
        '\n请用 --baseline <旧版目录> 明确指定一个。'
      );
    }
    if (fs.existsSync(path.join(projectRoot, '.git'))) return { kind: 'git', ref: 'HEAD', auto: true };
    throw new BaselineError([
      '未指定基准，且没有找到可自动使用的旧版目录或 Git 仓库。',
      '请用下列方式之一指定比较基准：',
      '  node tools/build-release.cjs --baseline "<旧版项目目录>"',
      '  node tools/build-release.cjs --baseline-git <提交或标签>',
      '提示：本机没有 git CLI 也可以使用——把 V8.1.0 的只读副本目录传给 --baseline 即可，',
      '例如 --baseline "..\\Pulse-Strike-V8.1.0-baseline"；或者把副本命名为 "<项目名>-baseline" 放在同级。'
    ].join('\n'));
  }
  raw = String(raw).trim();
  if (!raw) throw new UsageError('基准不能为空');
  const m = /^git:(.*)$/i.exec(raw);
  if (m) {
    const ref = m[1].trim();
    if (!ref) throw new UsageError('git: 后必须跟提交或标签名，例如 git:HEAD 或 git:v8.1.0');
    return { kind: 'git', ref, auto: false };
  }
  const dir = path.resolve(raw);
  if (!isDir(dir)) {
    throw new BaselineError(`基准目录不存在或不是文件夹：${dir}\n请检查路径；也可用 --baseline-git <提交/标签>（需要 git CLI）。`);
  }
  return { kind: 'dir', dir, auto: false };
}

function gitSpawn(projectRoot, args, { maxBuffer = 512 * 1024 * 1024 } = {}) {
  const gitBin = process.env.PS_GIT || 'git';
  // PS_GIT 可指向真实 git 可执行文件；测试时也允许指向一个 .js 伪 git（用 node 执行），
  // 以便在没有安装 git 的机器上验证 git 基准分支的命令编排。
  if (/\.(?:cjs|mjs|js)$/i.test(gitBin)) {
    return spawnSync(process.execPath, [gitBin, '-C', projectRoot, ...args], { maxBuffer, windowsHide: true });
  }
  return spawnSync(gitBin, ['-C', projectRoot, ...args], { maxBuffer, windowsHide: true });
}

function gitNotFoundMessage() {
  return [
    '无法使用 Git 基准：未找到可执行的 git 命令（本机可能没有安装 Git CLI，或它不在 PATH 中）。',
    '这不影响使用旧版目录作为基准。请改用电目录方式，例如：',
    '  node tools/build-release.cjs --baseline "..\\Pulse-Strike-V8.1.0-baseline"',
    '如果旧版只读副本放在项目同级并命名为 *-baseline，也可以不带参数直接运行（自动识别）。'
  ].join('\n');
}

function scanGitBaseline(projectRoot, ref, excluder) {
  const probe = gitSpawn(projectRoot, ['--version']);
  if (probe.error && probe.error.code === 'ENOENT') throw new BaselineError(gitNotFoundMessage());
  if (probe.error) throw new BaselineError(`无法启动 git：${probe.error.message}\n请改用 --baseline <旧版目录> 指定基准目录。`);
  const isRepo = gitSpawn(projectRoot, ['rev-parse', '--is-inside-work-tree']);
  if (isRepo.status !== 0 || isRepo.stdout.toString('utf8').trim() !== 'true') {
    throw new BaselineError(
      '当前项目目录不是 Git 仓库，无法使用 Git 基准（--baseline-git / git:<ref>）。\n' +
      '请改用旧版项目目录：node tools/build-release.cjs --baseline "<旧版目录>"。'
    );
  }
  const rev = gitSpawn(projectRoot, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (rev.status !== 0) {
    const detail = rev.stderr ? rev.stderr.toString('utf8').trim() : '';
    throw new BaselineError(
      `无法解析 Git 基准引用 "${ref}"（提交 / 标签不存在或不是提交）。${detail ? '\n' + detail : ''}\n` +
      '请检查名称（例如 HEAD、v8.1.0、40eda3a）；也可以改用 --baseline <旧版目录>。'
    );
  }
  const commit = rev.stdout.toString('utf8').trim();
  const topRes = gitSpawn(projectRoot, ['rev-parse', '--show-toplevel']);
  let treeish = commit;
  if (topRes.status === 0) {
    const top = topRes.stdout.toString('utf8').trim();
    let rel = '';
    try { rel = path.relative(fs.realpathSync(top), fs.realpathSync(projectRoot)); } catch { rel = ''; }
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) treeish = `${commit}:${toPosixPath(rel)}`;
  }
  const archive = gitSpawn(projectRoot, ['archive', '--format=zip', treeish]);
  if (archive.status !== 0) {
    const detail = archive.stderr ? archive.stderr.toString('utf8').trim() : '';
    throw new BaselineError(`git archive 失败（${ref} → ${treeish}）：${detail || '未知错误'}\n请确认 git 支持 archive 且该提交含项目文件；也可改用 --baseline <旧版目录>。`);
  }
  let rawEntries;
  try {
    rawEntries = readZip(archive.stdout);
  } catch (err) {
    throw new BaselineError(`无法读取 git archive 产物：${err.message}`);
  }
  const files = new Map();
  const excluded = [];
  const warnings = [];
  for (const e of rawEntries) {
    if (e.isDir) continue;
    const mode = e.mode & 0o170000;
    let rel;
    try { rel = safeRelativePath(e.name, 'git archive 条目'); } catch (err) {
      warnings.push(`跳过 git archive 中的非法路径：${e.name}`);
      continue;
    }
    if (mode === 0o120000) { excluded.push({ path: rel, kind: 'symlink', category: '符号链接（不跟随，已跳过）' }); warnings.push(`跳过 git 基准中的符号链接：${rel}`); continue; }
    const hit = excluder.test(rel, false);
    if (hit) { excluded.push({ path: rel, kind: 'file', category: hit.category || '排除', internal: !!hit.internal }); continue; }
    const buf = Buffer.from(e.data);
    files.set(rel, { size: buf.length, sha256: hashBuffer(buf), buffer: buf });
  }
  const sorted = new Map([...files.entries()].sort((a, b) => comparePaths(a[0], b[0])));
  excluded.sort((a, b) => comparePaths(a.path, b.path));
  return {
    files: sorted,
    excluded,
    warnings,
    commit,
    shortCommit: commit.slice(0, 10),
    label: `git ${ref} @ ${commit.slice(0, 10)}`
  };
}

/* -------------------------------------------------------------------------- */
/* 发布一致性检查（update-manifest / index.html 本地资源引用 / assets）           */
/* -------------------------------------------------------------------------- */

function collectHtmlAssetRefs(html) {
  const refs = new Set();
  const tagRe = /<(?:script|link|img)\b[^>]*>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    const tag = m[0];
    const attr = /\b(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (!attr) continue;
    const val = (attr[1] !== undefined ? attr[1] : attr[2] || '').trim();
    if (!val) continue;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(val)) continue;
    let clean = val.split('#')[0].split('?')[0].trim();
    if (!clean || clean === '.' || clean === './' || clean.endsWith('/')) continue;
    clean = clean.replace(/^\.\//, '').replace(/^\/+/, '');
    if (!clean) continue;
    refs.add(clean);
  }
  return [...refs].sort(comparePaths);
}

function runIntegrityChecks({ currentFiles, version, versionInfo }) {
  const issues = [];
  const warnings = [];
  const result = {
    skipped: false,
    updateManifest: { present: false, checked: false, listed: 0, mismatchFiles: 0, missingFiles: 0 },
    htmlRefs: { checked: false, count: 0, refs: [], missingFiles: [], notInManifest: [] },
    assets: { checked: false, missing: [] },
    versionRefs: { checked: false, found: [], mismatches: [] },
    issues,
    warnings
  };

  // --- update-manifest.json -------------------------------------------------
  let listed = null;
  let manifest = null;
  const manifestFile = currentFiles.get('update-manifest.json');
  if (!manifestFile) {
    warnings.push('未找到 update-manifest.json：跳过离线缓存清单校验（如项目使用 Service Worker，请在发布前运行 node tools/build-update-manifest.cjs 生成清单）。');
  } else {
    result.updateManifest.present = true;
    try { manifest = JSON.parse(manifestFile.buffer.toString('utf8').replace(/^\uFEFF/, '')); } catch (err) {
      issues.push(`update-manifest.json 不是合法 JSON：${err.message}`);
    }
    if (manifest) {
      result.updateManifest.checked = true;
      listed = new Set();
      if (!Array.isArray(manifest.files) || manifest.files.length === 0) issues.push('update-manifest.json 的 files 数组为空或缺失。');
      if (String(manifest.version || '') !== String(version)) {
        issues.push(`update-manifest.json 的版本 (${manifest.version === undefined ? '缺失' : manifest.version}) 与发布版本 (${version}) 不一致；请运行 node tools/build-update-manifest.cjs 重新生成。`);
      }
      if (versionInfo && typeof versionInfo.build === 'string' && String(manifest.build || '') !== versionInfo.build) {
        warnings.push(`update-manifest.json 的 build (${manifest.build === undefined ? '缺失' : manifest.build}) 与 version.json (${versionInfo.build}) 不一致，清单可能未重新生成。`);
      }
      const filesList = Array.isArray(manifest.files) ? manifest.files : [];
      for (const f of filesList) {
        if (!f || typeof f.url !== 'string' || !f.url) { issues.push('update-manifest.json 含无效文件项（缺少 url）。'); continue; }
        let rel;
        try { rel = safeRelativePath(decodeURIComponent(String(f.url).split('?')[0]).replace(/^\.\//, ''), 'update-manifest.json'); }
        catch (err) { issues.push(`update-manifest.json 中的 URL 无法解析：${f.url}（${err.message}）`); continue; }
        if (listed.has(rel)) { issues.push(`update-manifest.json 重复列出文件：${rel}`); continue; }
        listed.add(rel);
        const cur = currentFiles.get(rel);
        if (!cur) {
          issues.push(`update-manifest.json 列出的文件在当前项目中不存在或被排除：${rel}`);
          result.updateManifest.missingFiles++;
          continue;
        }
        if (cur.size !== f.size || cur.sha256 !== f.sha256) {
          issues.push(`update-manifest.json 与当前文件不一致：${rel}（清单 ${f.size} 字节 / ${String(f.sha256 || '').slice(0, 12)}…，实际 ${cur.size} 字节 / ${cur.sha256.slice(0, 12)}…）`);
          result.updateManifest.mismatchFiles++;
        }
      }
      result.updateManifest.listed = listed.size;

      // assets/ 应全部进入离线缓存清单
      result.assets.checked = true;
      const assetMissing = [];
      for (const rel of currentFiles.keys()) {
        if (rel.startsWith('assets/') && !listed.has(rel)) assetMissing.push(rel);
      }
      if (assetMissing.length) {
        issues.push(`assets/ 下 ${assetMissing.length} 个文件未收录进 update-manifest.json（离线缓存会缺失）：${assetMissing.slice(0, 8).join('、')}${assetMissing.length > 8 ? ' 等' : ''}`);
      }
      result.assets.missing = assetMissing;
    }
  }

  // --- index.html 本地资源引用 ----------------------------------------------
  const htmlFile = currentFiles.get('index.html');
  if (htmlFile) {
    result.htmlRefs.checked = true;
    const refs = collectHtmlAssetRefs(htmlFile.buffer.toString('utf8'));
    result.htmlRefs.refs = refs;
    result.htmlRefs.count = refs.length;
    const directNetwork = new Set(['version.json', 'update-manifest.json', 'sw.js', 'repair.html']);
    const missingFiles = [];
    const notInManifest = [];
    for (const ref of refs) {
      let rel;
      try { rel = safeRelativePath(decodeURIComponent(ref), 'index.html 引用'); }
      catch (err) { issues.push(`index.html 中的本地引用路径非法：${ref}`); continue; }
      if (!currentFiles.has(rel)) {
        missingFiles.push(rel);
        issues.push(`index.html 引用的本地资源不存在（或被排除）：${rel}`);
        continue;
      }
      if (listed && !listed.has(rel) && !directNetwork.has(rel) && !rel.startsWith('functions/')) notInManifest.push(rel);
    }
    if (notInManifest.length) {
      issues.push(`index.html 引用的资源未收录进 update-manifest.json（离线缓存 / PWA 更新可能缺失）：${notInManifest.join('、')}。请把它们加入 tools/build-update-manifest.cjs 的文件列表并重新生成清单。`);
    }
    result.htmlRefs.missingFiles = missingFiles;
    result.htmlRefs.notInManifest = notInManifest;
  }

  // --- 版本引用提示（仅警告，不阻断；版本同步约定见 AGENTS.md） ----------------
  const versionRefs = result.versionRefs;
  const recordVersionRef = (file, value, kind) => {
    versionRefs.found.push({ file, value, kind });
    if (String(value) !== String(version)) versionRefs.mismatches.push({ file, value, kind, expected: version });
  };
  const indexText = htmlFile ? htmlFile.buffer.toString('utf8') : null;
  const appVersionFile = ['sw.js', 'network.js', 'pwa.js', 'updater.js'].find((rel) => currentFiles.has(rel));
  if (indexText !== null || appVersionFile) versionRefs.checked = true;
  if (indexText !== null) {
    const am = /__PS_APP_VERSION__\s*=\s*["']([^"']+)["']/.exec(indexText);
    if (am) recordVersionRef('index.html', am[1], 'appVersion');
    const seenQ = new Set();
    const qre = /[?&]v=([^"'&\s<>]+)/g;
    let qm;
    while ((qm = qre.exec(indexText))) seenQ.add(qm[1]);
    for (const rawValue of [...seenQ].sort(comparePaths)) {
      let value = rawValue;
      try { value = decodeURIComponent(rawValue); } catch { /* keep raw */ }
      recordVersionRef('index.html', value, 'query');
    }
  }
  for (const rel of ['sw.js', 'network.js', 'pwa.js', 'updater.js']) {
    const f = currentFiles.get(rel);
    if (!f) continue;
    const vm = /APP_VERSION[\s\S]{0,180}?["'](\d+\.\d+(?:\.\d+)*(?:[-+._][0-9A-Za-z.-]+)?)["']/.exec(f.buffer.toString('utf8'));
    if (vm) recordVersionRef(rel, vm[1], 'appVersion');
  }
  for (const mm of versionRefs.mismatches) {
    warnings.push(`版本引用提示：${mm.file} 的${mm.kind === 'query' ? '资源 ?v= 版本' : ' APP_VERSION'} 为 ${mm.value}，与发布版本 ${version} 不一致；请确认版本号已全部同步（AGENTS.md 要求）。`);
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* 验证：Full 解压 == 新版；Patch 应用到基准副本 == 新版 == Full 解压             */
/* -------------------------------------------------------------------------- */

function compareMaps(actual, expected) {
  const missing = [];
  const extra = [];
  const changed = [];
  for (const [rel, exp] of expected) {
    const act = actual.get(rel);
    if (!act) missing.push(rel);
    else if (act.size !== exp.size || act.sha256 !== exp.sha256) changed.push(rel);
  }
  for (const rel of actual.keys()) if (!expected.has(rel)) extra.push(rel);
  missing.sort(comparePaths);
  extra.sort(comparePaths);
  changed.sort(comparePaths);
  return { equal: missing.length === 0 && extra.length === 0 && changed.length === 0, missing, extra, changed };
}
function describeMapDiff(cmp) {
  const bits = [];
  if (cmp.missing.length) bits.push(`缺少 ${cmp.missing.length} 个（${cmp.missing.slice(0, 8).join('、')}${cmp.missing.length > 8 ? ' 等' : ''}）`);
  if (cmp.extra.length) bits.push(`多出 ${cmp.extra.length} 个（${cmp.extra.slice(0, 8).join('、')}${cmp.extra.length > 8 ? ' 等' : ''}）`);
  if (cmp.changed.length) bits.push(`内容不一致 ${cmp.changed.length} 个（${cmp.changed.slice(0, 8).join('、')}${cmp.changed.length > 8 ? ' 等' : ''}）`);
  return bits.join('；') || '无差异';
}
function parseDeletedList(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    out.push(safeRelativePath(s, '删除清单'));
  }
  return out;
}
function setDelta(expectedList, actualList) {
  const exp = new Set(expectedList);
  const act = new Set(actualList);
  return {
    missing: [...exp].filter((x) => !act.has(x)).sort(comparePaths),
    extra: [...act].filter((x) => !exp.has(x)).sort(comparePaths)
  };
}
function removeEmptyParents(baseDir, startDir) {
  let dir = startDir;
  const base = path.resolve(baseDir);
  while (dir !== base && dir.startsWith(base + path.sep)) {
    try {
      if (fs.readdirSync(dir).length === 0) { fs.rmdirSync(dir); dir = path.dirname(dir); } else break;
    } catch { break; }
  }
}

function verifyRelease({ fullZipPath, patchZipPath, deletedText, baseline, baselineSnapshot, currentSnapshot, projectRoot, excluder, diff, fullPrefix, workDir }) {
  const verifyDir = fs.mkdtempSync(path.join(workDir, 'verify-'));
  const expectedCurrent = snapshotView(currentSnapshot.files);
  const expectedFullPaths = diff.fullFiles.slice().sort(comparePaths);
  const expectedPatchPaths = diff.patchFiles.slice().sort(comparePaths);
  const expectedDeletedPaths = diff.deleted.slice().sort(comparePaths);

  // ---- 1) Full zip：解压 → 与当前项目比 ——————————————————————————————
  const fullRaw = readZip(fs.readFileSync(fullZipPath));
  const prefix = fullPrefix ? normalizeRel(fullPrefix) + '/' : '';
  const fullEntries = [];
  const seenFull = new Set();
  for (const e of fullRaw) {
    if (e.isDir) continue;
    let name = e.name.replace(/\\/g, '/');
    if (prefix) {
      if (!name.startsWith(prefix)) throw new VerificationError(`Full zip 条目不在顶层目录 ${prefix} 下：${e.name}`);
      name = name.slice(prefix.length);
    }
    const rel = safeRelativePath(name, 'Full zip 条目');
    if (seenFull.has(rel)) throw new VerificationError(`Full zip 含重复条目：${rel}`);
    seenFull.add(rel);
    fullEntries.push({ name: rel, data: e.data });
  }
  const fullPathDelta = setDelta(expectedFullPaths, [...seenFull]);
  if (fullPathDelta.missing.length || fullPathDelta.extra.length) {
    throw new VerificationError(
      'Full zip 文件集合与当前项目不一致：' +
      (fullPathDelta.missing.length ? `缺少 ${fullPathDelta.missing.slice(0, 10).join('、')}；` : '') +
      (fullPathDelta.extra.length ? `多出 ${fullPathDelta.extra.slice(0, 10).join('、')}` : '')
    );
  }
  const fullExtractDir = path.join(verifyDir, 'full');
  extractEntriesToDir(fullEntries, fullExtractDir);
  const fullMap = listDiskTree(fullExtractDir);
  const fullCmp = compareMaps(fullMap, expectedCurrent);
  if (!fullCmp.equal) throw new VerificationError(`Full zip 解压结果与当前项目不一致：${describeMapDiff(fullCmp)}`);

  // ---- 2) Patch zip + 删除清单：应用到基准副本 → 与当前 / Full 比 ——————————
  const patchRaw = readZip(fs.readFileSync(patchZipPath));
  const patchEntries = [];
  const seenPatch = new Set();
  for (const e of patchRaw) {
    if (e.isDir) continue;
    const rel = safeRelativePath(e.name.replace(/\\/g, '/'), 'Patch zip 条目');
    if (seenPatch.has(rel)) throw new VerificationError(`Patch zip 含重复条目：${rel}`);
    seenPatch.add(rel);
    patchEntries.push({ name: rel, data: e.data });
  }
  const patchPathDelta = setDelta(expectedPatchPaths, [...seenPatch]);
  if (patchPathDelta.missing.length || patchPathDelta.extra.length) {
    throw new VerificationError(
      'Patch zip 文件集合与“新增 + 修改”不一致：' +
      (patchPathDelta.missing.length ? `缺少 ${patchPathDelta.missing.slice(0, 10).join('、')}；` : '') +
      (patchPathDelta.extra.length ? `多出 ${patchPathDelta.extra.slice(0, 10).join('、')}` : '')
    );
  }
  const deletedPaths = parseDeletedList(deletedText);
  const deletedDelta = setDelta(expectedDeletedPaths, deletedPaths);
  if (deletedDelta.missing.length || deletedDelta.extra.length) {
    throw new VerificationError(
      '删除文件清单与差异结果不一致：' +
      (deletedDelta.missing.length ? `缺少 ${deletedDelta.missing.slice(0, 10).join('、')}；` : '') +
      (deletedDelta.extra.length ? `多出 ${deletedDelta.extra.slice(0, 10).join('、')}` : '')
    );
  }

  const patchBaseDir = path.join(verifyDir, 'patch-base');
  writeSnapshotToDir(baselineSnapshot.files, patchBaseDir);
  let deletedApplied = 0;
  for (const rel of deletedPaths) {
    const target = path.join(patchBaseDir, ...rel.split('/'));
    if (!isFile(target)) {
      throw new VerificationError(`删除清单中的文件不存在于基准副本：${rel}（清单或基准不一致）`);
    }
    fs.unlinkSync(target);
    removeEmptyParents(patchBaseDir, path.dirname(target));
    deletedApplied++;
  }
  extractEntriesToDir(patchEntries, patchBaseDir);
  const appliedMap = listDiskTree(patchBaseDir);
  const appliedCmp = compareMaps(appliedMap, expectedCurrent);
  if (!appliedCmp.equal) throw new VerificationError(`Patch 应用到基准副本后与当前项目不一致：${describeMapDiff(appliedCmp)}`);
  const appliedVsFull = compareMaps(appliedMap, fullMap);
  if (!appliedVsFull.equal) throw new VerificationError(`Patch 应用结果与 Full zip 解压结果不一致：${describeMapDiff(appliedVsFull)}`);

  // ---- 3) 基准原目录未被改动 + 打包期间项目稳定 ——————————————————————————
  let baselineIntact = null;
  if (baseline.kind === 'dir') {
    const rescan = scanDirectoryTree(baseline.dir, excluder);
    const cmp = compareMaps(snapshotView(rescan.files), snapshotView(baselineSnapshot.files));
    if (!cmp.equal) throw new VerificationError(`基准目录在运行期间被修改（工具不应改动基准）：${describeMapDiff(cmp)}`);
    baselineIntact = true;
  }
  const afterScan = scanDirectoryTree(projectRoot, excluder);
  const stableCmp = compareMaps(snapshotView(afterScan.files), expectedCurrent);
  if (!stableCmp.equal) {
    throw new VerificationError(`打包期间项目文件发生了变化（可能有其他程序/Agent 正在写入），请等待文件稳定后重新运行：${describeMapDiff(stableCmp)}`);
  }

  return {
    ok: true,
    method: '内置 ZIP 读取器解包到临时目录 → 按相对路径集合 + 文件大小 + SHA-256 逐字节比较（解包时校验 CRC 与大小）',
    full: {
      ok: true,
      entries: fullEntries.length,
      files: fullMap.size,
      expectedFiles: expectedCurrent.size,
      matchesCurrentProject: true
    },
    patch: {
      ok: true,
      entries: patchEntries.length,
      expectedEntries: expectedPatchPaths.length,
      deletedApplied,
      expectedDeleted: expectedDeletedPaths.length,
      matchesCurrentProject: true,
      matchesFullExtraction: true
    },
    baselineIntact,
    projectStableDuringBuild: true
  };
}

/* -------------------------------------------------------------------------- */
/* 说明文档渲染                                                                */
/* -------------------------------------------------------------------------- */

function uploadInfo(stats, maxFiles) {
  const patchOver = stats.patchFiles > maxFiles;
  const fullOver = stats.currentFiles > maxFiles;
  return {
    limit: maxFiles,
    patchFiles: stats.patchFiles,
    fullFiles: stats.currentFiles,
    patchOver,
    fullOver,
    patchExceededBy: Math.max(0, stats.patchFiles - maxFiles),
    fullExceededBy: Math.max(0, stats.currentFiles - maxFiles)
  };
}

function uploadSummaryText(u) {
  if (u.patchOver) {
    return `增量包含 ${u.patchFiles} 个文件，超过 GitHub 网页单次上传上限 ${u.limit} 个（超出 ${u.patchExceededBy} 个）。请分批上传（每批 ≤ ${u.limit} 个）或改用 git 命令行 / GitHub Desktop 一次性提交；完整包含 ${u.fullFiles} 个文件${u.fullOver ? `（同样超过上限 ${u.limit} 个）` : ''}。`;
  }
  return `增量包含 ${u.patchFiles} 个文件，未超过 GitHub 网页单次上传上限 ${u.limit} 个；完整包含 ${u.fullFiles} 个文件${u.fullOver ? `（超过上限 ${u.limit} 个，仅用于本地备份/全新解压，不要用 GitHub 网页整包上传）` : '（也在上限内）'}。`;
}

function baselineDisplay(b) {
  const bits = [];
  if (b.version) bits.push(`V${b.version}`);
  bits.push(`${b.files} 个文件`);
  bits.push(formatBytes(b.bytes));
  return bits.join('，');
}

function renderPatchReadme(c) {
  const s = c.stats;
  const u = c.upload;
  const d = c.diff;
  const L = [];
  const add = (...xs) => { for (const x of xs) L.push(x); };
  const renameTarget = new Map(d.renamed.map((r) => [r.to, r.from]));
  const renameSource = new Map(d.renamed.map((r) => [r.from, r.to]));
  const list = (paths, annotate) => {
    if (!paths.length) return ['（无）'];
    return paths.map((p) => `- \`${p}\`${annotate ? annotate(p) : ''}`);
  };
  const excludedLines = () => {
    if (!c.excluded.length) return ['（无）'];
    const shown = c.excluded.slice(0, 40).map((e) => `- \`${e.path}\`（${e.category}${e.kind === 'dir' ? '，目录' : ''}）`);
    if (c.excluded.length > 40) shown.push(`- ……其余 ${c.excluded.length - 40} 项见 Release-Manifest.json`);
    return shown;
  };
  const hasDeployment = c.repoFiles.has('DEPLOYMENT.md');
  const hasRepair = c.repoFiles.has('REPAIR_GUIDE.md');

  add(`# Pulse Strike V${c.version} 增量更新说明`, '');
  add('> 本说明由 `tools/build-release.cjs` 按实际内容差异自动生成，是交付包的一部分。');
  add('> 增量包**只包含新增与修改的文件**，不能单独运行；请先准备基准版本完整目录，再按本说明应用。');
  add(`> 基准：${c.baseline.kind === 'git' ? c.baseline.label : `目录 \`${c.baseline.dir}\``}（${baselineDisplay(c.baseline)}）。`, '');
  if (c.notes) add(`> 版本说明（version.json）：${c.notes}`, '');

  add('## 1. 基准与交付物', '');
  add('| 项目 | 内容 |', '| --- | --- |');
  add(`| 新版版本 | ${c.version}${c.build ? `（build ${c.build}）` : ''} |`);
  add(`| 比较基准 | ${c.baseline.kind === 'git' ? c.baseline.label : '`' + c.baseline.dir + '`'}（${baselineDisplay(c.baseline)}） |`);
  add(`| 基准文件数 / 体积 | ${s.baselineFiles} 个 / ${formatVolume(s.baselineBytes)} |`);
  add(`| 新版文件数 / 体积 | ${s.currentFiles} 个 / ${formatVolume(s.currentBytes)}（不含排除项） |`);
  add(`| 本次差异 | 新增 ${s.added} · 修改 ${s.modified} · 删除 ${s.deleted} · 重命名 ${s.renamed} · 未变 ${s.unchanged} |`);
  add(`| 增量包 | ${s.patchFiles} 个文件，原始合计 ${formatVolume(s.patchBytes)} |`);
  add(`| 完整包 | ${s.currentFiles} 个文件，原始合计 ${formatVolume(s.currentBytes)} |`);
  add(`| 打包时间戳（zip 内） | ${new Date(c.zipEpochMs).toISOString()}（固定值，保证重复运行得到相同 zip） |`, '');
  add('输出目录中的交付文件：', '');
  add(c.names.fullPrefix
    ? `- \`${c.names.full}\`：完整项目。默认解压得到一层 \`${c.names.fullPrefix}\` 目录。`
    : `- \`${c.names.full}\`：完整项目（--flat-full）。文件直接位于 zip 根目录，没有顶层目录。`);
  add(`- \`${c.names.patch}\`：增量包。**没有顶层目录**，解压到基准版本根目录即可覆盖同名文件。`);
  add(`- \`${c.names.deleted}\`：删除文件清单（补丁 zip 无法表达删除）。`);
  add(`- \`${c.names.versionNotes}\`：版本说明 / 更新日志摘要。`);
  add(`- \`${c.names.manifest}\`：机器可读清单（全部文件 SHA-256、新增/修改/删除/重命名、验证结果、zip 大小与 SHA-256）。`);
  add(`- \`${c.names.readme}\`：本说明的副本。`, '');
  add('> 各 zip 文件的大小、SHA-256 与自动验证结果以 Release-Manifest.json 为准。', '');

  add('## 2. 应用步骤（Windows）', '');
  add('1. **备份**：把当前线上/本地的基准版本完整复制一份（或确认已有版本库 / 旧压缩包可回滚）。不要直接对唯一一份目录或线上文件动手。');
  add(`2. **删除旧文件**：打开 \`${c.names.deleted}\`，在**基准目录副本**中删除其中列出的相对路径（本次共 ${s.deleted} 个；没有则跳过）。重命名的旧路径也在这份清单里。`);
  add(`3. **解压增量包**：把 \`${c.names.patch}\` 解压到基准目录副本的**根目录**并覆盖同名文件。zip 内是相对项目根的路径，不要多套一层文件夹。`);
  add('4. **确认应用结果**：应用补丁后的目录应与 Full.zip 解压出的完整新版逐字节一致（本工具在生成时已自动验证一次）。');
  add('   - 可自检：在最终新版项目目录下执行 `node tools/build-release.cjs --project "<新版项目目录>" --baseline "<应用补丁后的目录>" --dry-run`；显示 `新增 0 / 修改 0 / 删除 0` 即一致。');
  add(`5. **上传 / 部署**：按第 3 节上传 GitHub；部署注意事项见仓库 \`DEPLOYMENT.md\`${hasDeployment ? '' : '（如存在）'}。`);
  if (u.fullOver) add(`6. **关于完整包**：\`${c.names.full}\` 共 ${u.fullFiles} 个文件，超过 GitHub 网页单次 ${u.limit} 个文件上限，只适合本地备份 / 全新解压，不要直接用网页整包上传。`);
  add('', '> 顺序方面：先按清单删除、再解压覆盖（与工具验证流程一致）；如果只是常规的新增/修改文件，先解压再删除通常也没问题，但若清单中含「仅大小写不同」的重命名，务必先删旧路径再解压。', '');

  add('## 3. GitHub 上传教程', '');
  add('**推荐（有 Git 命令行 / GitHub Desktop 时）**：在应用补丁后的目录执行一次性提交，新增、修改、删除会在同一个提交里原子生效：', '');
  add('```', 'git add -A', `git commit -m "release: Pulse Strike V${c.version}"`, 'git push', '```', '');
  add('**纯 GitHub 网页上传（没有 git 时）**：', '');
  add('1. 打开仓库 → **Add file → Upload files**。');
  add(`2. 在应用补丁后的目录中，把本次「新增 + 修改」的文件 / 文件夹拖入上传区，保持相对目录结构（GitHub 会保留子目录路径）。**一次最多上传 ${u.limit} 个文件**。本次增量包含 ${u.patchFiles} 个变更文件。`);
  if (u.patchOver) {
    add(`   - **注意：本次增量包超过 ${u.limit} 个文件（超出 ${u.patchExceededBy} 个）**。网页上传必须分批上传：每批 ≤ ${u.limit} 个文件，全部上传并提交后再做下一步；分批期间站点可能短暂不一致。如不能接受，请改用 GitHub Desktop / git 命令行，或分多次发布。`);
  }
  add(`3. **删除旧文件**：按 \`${c.names.deleted}\`（共 ${s.deleted} 个），在 GitHub 仓库中逐个打开对应文件 → 右上角 \`...\` → **Delete file** → Commit changes。删除较多时，用 git 命令行 \`git rm <路径...>\` 更稳妥。`);
  add('4. 上传的是**文件本身**，不是 zip 包；不要把 zip、Release-Manifest.json 等交付旁文件一起上传（它们已被工具排除在压缩包之外）。');
  add(`5. 提交信息建议：\`Pulse Strike V${c.version} 增量更新\`。`);
  add(`6. 提交后检查：仓库里的 \`version.json\` 是 \`${c.version}\`；\`update-manifest.json\` 已更新；\`sw.js\`、\`index.html\`、\`script.js\` 等（见第 5 节）均已更新。`, '');
  add('> 只上传本说明是不够的：必须上传「新增 / 修改清单」里的全部文件，并按「删除清单」删掉旧文件，否则线上会出现版本不一致或 404。');
  add(`> 上传文件数按增量包内文件数（${u.patchFiles}）计；重命名的目标文件计入新增 / 修改。GitHub 网页单次上限默认按 ${u.limit} 个文件；可用 \`--max-upload-files\` 调整。`, '');

  add('## 4. 本次变更文件清单', '');
  add(`### 4.1 新增（${s.added} 个，其中重命名目标 ${d.renamed.length} 个）`, '');
  add(...list(d.added, (p) => renameTarget.has(p) ? `（重命名目标 ← \`${renameTarget.get(p)}\`）` : ''), '');
  add(`### 4.2 修改（${s.modified} 个）`, '');
  add(...list(d.modified), '');
  add(`### 4.3 重命名（${d.renamed.length} 对；内容完全相同，按内容哈希识别）`, '');
  add(...(d.renamed.length ? d.renamed.map((r) => `- \`${r.from}\` → \`${r.to}\`（${formatBytes(r.size)}）`) : ['（无）']), '');
  add(`### 4.4 删除（${s.deleted} 个；补丁包不会自动删除，请按 Deleted-Files.txt 操作）`, '');
  add(...list(d.deleted, (p) => renameSource.has(p) ? `（重命名为 \`${renameSource.get(p)}\`）` : ''), '');
  add(`### 4.5 未变化（${s.unchanged} 个，不在增量包内）`, '');
  add('未变化的文件保持基准版本原样，无需上传。', '');

  add('## 5. 关键版本 / 缓存文件', '');
  add('| 文件 | 本次状态 | 是否在增量包 |', '| --- | --- | --- |');
  if (c.criticalFiles.length) {
    const statusText = { added: '新增', modified: '修改', unchanged: '未变化' };
    for (const f of c.criticalFiles) add(`| \`${f.path}\` | ${statusText[f.status] || f.status} | ${f.inPatch ? '是' : '否（未变化）'} |`);
  } else {
    add('| （当前项目未包含常见关键文件） | — | — |');
  }
  add('');
  const im = c.integrity.updateManifest;
  if (c.integrity.skipped) add('- 一致性检查：已按 `--skip-integrity` 跳过（未校验 update-manifest.json 与本地资源引用）。');
  else if (im.present && im.checked) add(`- \`update-manifest.json\`：已校验通过，${im.listed} 个文件的大小与 SHA-256 与当前项目一致${c.integrity.htmlRefs.checked ? `；\`index.html\` 的 ${c.integrity.htmlRefs.count} 个本地资源引用均已收录` : ''}。`);
  else add('- `update-manifest.json`：当前项目未提供，未做离线缓存清单校验。');
  add('- 若使用 Service Worker 自动更新：必须在全部文件最终确定后运行 `node tools/build-update-manifest.cjs` 重新生成清单，再重新运行本工具打包；打包后不要再修改任何文件。', '');

  add('## 6. 排除项与说明', '');
  add('- 默认排除（对基准与新版同时生效，不进入任何 zip）：`.git`、`.hg`、`.svn`、`node_modules`、缓存 / 临时目录（`.cache`、`tmp`、`temp` 等）、系统垃圾文件、密钥与凭据（`.env`、`*.pem`、`*.key`、`secrets/` 等）、以前的发布产物（`*-Full.zip`、`*-Patch.zip`、`*-Release-Manifest.json` 等）。');
  add(`- 个人 / 内部工作文档${c.includeInternal ? '：已按 --include-internal **纳入**发布范围。' : '：默认排除 `_task_doc.txt`、`_user_request.txt`、`V82_CONTRACT.md`、\`tools/PATCH-README.draft.md\`（加 --include-internal 可纳入）。'}`);
  add(`- 本次实际排除 ${c.excluded.length} 项（当前项目）：`);
  add(...excludedLines().map((x) => '  ' + x), '');
  add('- **不依据修改时间**：全部差异按文件内容 SHA-256 判断；只改了 mtime、内容没变的文件视为未变化，不会进入增量包。');
  add('- **重命名**：仅当旧路径与新路径内容完全相同时识别为「重命名」；移动并修改了内容的文件按「删除旧路径 + 新增新路径」处理，结果同样正确。');
  add('- **补丁包**：只包含新增（含重命名目标）+ 修改文件的完整新内容；不包含未变化文件，也不包含删除操作。二进制文件同样按内容哈希判断并整文件包含。');
  add('- **符号链接**：不跟随、不打包，只记录警告。');
  add('- **git 基准**：`--baseline-git <ref>` / `git:<ref>` 需要本机 git CLI 和 `.git` 仓库，且会用 `git archive`（会遵守 `.gitattributes` 的 export-ignore）；本机没有 git 时请用 `--baseline <旧版目录>`。');
  add('- **ZIP64**：未实现；单包超过 4GB 或超过 65535 个文件会报错。**ZIP 时间戳固定**为构建常量，重复运行得到字节相同的 zip。');
  add('- 基准目录只读：工具只在临时目录复制基准并应用补丁；不会修改或删除基准原目录。', '');

  add('## 7. 自动验证与复验', '');
  add('工具在写出交付物前会自动完成（默认无法关闭，除非用 `--dry-run` 只分析）：');
  add('1. 重新读取 Full.zip → 解压到临时目录 → 与当前项目（按相同排除规则）逐文件比较路径集合、大小与 SHA-256；');
  add(`2. 把基准复制到临时目录 → 按 \`${c.names.deleted}\` 删除 → 解压覆盖 Patch.zip；`);
  add('3. 比较 Patch 应用后的目录与当前项目、Full.zip 解压结果完全一致；同时复查基准原目录未被修改、打包期间项目文件未发生并发改动；');
  add(`4. 结果写入 \`${c.names.manifest}\` 的 \`verification\` 字段。任一步失败会以退出码 4 结束，且**不会发布本次 zip / 说明**。`, '');
  add('复验命令：', '', '```', 'node tests/release82.cjs', 'node tools/build-release.cjs --baseline "<旧版目录>" --dry-run', '```', '');
  add('第二条应显示 `新增 0 / 修改 0 / 删除 0`（前提：当前项目就是最终新版，且旧版目录已按本说明应用补丁）。', '');

  add('## 8. 回滚与注意', '');
  add('- 上传 / 部署前保留基准版本的完整目录或旧版完整 zip；需要回滚时恢复旧文件，并把 `version.json`、`update-manifest.json`、`sw.js` 一起回退到同一旧版本。');
  add('- 注意 Service Worker 的更新规则（见 `DEPLOYMENT.md`）：线上已安装新版 SW 后，单纯把文件回退到旧版本号可能不会自动降级；应发布更高修复版本，或按 `REPAIR_GUIDE.md` 处理。');
  if (hasRepair) add('- 救援 / 修复说明：`REPAIR_GUIDE.md`。');
  add('- 本工具只生成本地发布物并做本地解包验证；**不代表已上传 GitHub、已部署线上或已同步云端**。', '');
  add('---', `*自动生成：tools/build-release.cjs v${c.toolVersion}；基准：${c.baseline.kind === 'git' ? c.baseline.label : '`' + c.baseline.dir + '`'}；版本：${c.version}。*`, '');
  return L.join('\n');
}

function renderDeletedTxt(c, generatedAt) {
  const d = c.diff;
  const L = [];
  L.push(`# Pulse Strike V${c.version} 删除文件清单`);
  L.push(`# 基准：${c.baseline.kind === 'git' ? c.baseline.label : c.baseline.dir}（${baselineDisplay(c.baseline)}）`);
  L.push(`# 生成时间：${generatedAt}`);
  L.push('# 由 tools/build-release.cjs 自动生成。');
  L.push(`# 补丁 zip 不能删除文件；应用增量包时，请先删除以下相对项目根目录的路径（共 ${d.deleted.length} 个，其中 ${d.renamed.length} 个为重命名旧路径）。`);
  L.push('# 重命名对应关系见 Patch-README.md 与 Release-Manifest.json。');
  L.push('# 以下每行一个相对路径；以 # 开头的行为注释。');
  L.push('# ----------------------------------------------------------------------');
  for (const rel of d.deleted) L.push(rel);
  if (!d.deleted.length) L.push('# （无删除文件）');
  L.push('');
  return L.join('\n');
}

function resolveNotesText(opts, projectRoot, currentFiles, version) {
  if (opts.notesFile !== null) {
    const p = path.resolve(opts.notesFile);
    if (!isFile(p)) throw new UsageError(`--notes-file 指定的文件不存在：${p}`);
    return { text: fs.readFileSync(p, 'utf8').trim(), source: path.basename(p) };
  }
  const mm = version.split('.').slice(0, 2).join('.');
  const major = version.split('.')[0];
  const candidates = [
    `RELEASE_NOTES-V${version}.md`,
    `RELEASE_NOTES-V${mm}.md`,
    `CHANGELOG-V${version}.md`,
    `CHANGELOG-V${mm}.md`,
    `CHANGELOG-V${major}.md`,
    'CHANGELOG.md'
  ];
  for (const rel of candidates) {
    if (currentFiles.has(rel)) return { text: currentFiles.get(rel).buffer.toString('utf8').trim(), source: rel };
  }
  return { text: '', source: null };
}

function renderVersionNotes(c, notesInfo, generatedAt) {
  const s = c.stats;
  const d = c.diff;
  const L = [];
  const add = (...xs) => { for (const x of xs) L.push(x); };
  add(`# Pulse Strike V${c.version} 版本说明`, '');
  add(`- 版本：${c.version}`);
  add(`- 构建：${c.build || '（version.json 未提供）'}`);
  add(`- version.json 摘要：${c.notes || '（无）'}`);
  add(`- 比较基准：${c.baseline.kind === 'git' ? c.baseline.label : c.baseline.dir}（${baselineDisplay(c.baseline)}）`);
  add(`- 生成时间：${generatedAt}`);
  add(`- 差异统计：新增 ${s.added} / 修改 ${s.modified} / 删除 ${s.deleted} / 重命名 ${s.renamed} / 未变化 ${s.unchanged}`);
  add(`- 增量包：${s.patchFiles} 个文件，原始合计 ${formatVolume(s.patchBytes)}；完整包：${s.currentFiles} 个文件，${formatVolume(s.currentBytes)}`);
  add(`- GitHub 网页上传：${uploadSummaryText(c.upload)}`);
  add('', '> 本文件是发布物的自动摘要，不代表已上传 GitHub、已部署线上或已同步云端。', '');

  add('## 更新公告 / 更新日志正文', '');
  if (notesInfo.text) {
    add(notesInfo.source === path.basename(c.opts.notesFile || '') ? `来源：\`${notesInfo.source}\`（--notes-file）` : `来源：仓库 \`${notesInfo.source}\``, '');
    add(notesInfo.text, '');
  } else {
    add('（未找到 RELEASE_NOTES / CHANGELOG 文件；可用 --notes-file 指定公告正文。）', '');
    if (c.notes) add(`version.json 摘要：${c.notes}`, '');
  }

  add(`## 新增文件（${s.added}）`, '');
  if (!d.added.length) add('（无）');
  for (const p of d.added) add(`- \`${p}\``);
  add('', `## 修改文件（${s.modified}）`, '');
  if (!d.modified.length) add('（无）');
  for (const p of d.modified) add(`- \`${p}\``);
  add('', `## 重命名（${s.renamed} 对）`, '');
  if (!d.renamed.length) add('（无）');
  for (const r of d.renamed) add(`- \`${r.from}\` → \`${r.to}\``);
  add('', `## 删除文件（${s.deleted}）`, '');
  if (!d.deleted.length) add('（无）');
  for (const p of d.deleted) add(`- \`${p}\``);
  add('');
  return L.join('\n');
}

function buildManifest(c, extra) {
  const s = c.stats;
  return {
    schema: MANIFEST_SCHEMA,
    tool: { name: 'tools/build-release.cjs', version: TOOL_VERSION, node: process.version },
    generatedAt: extra.generatedAt,
    project: {
      root: c.projectRoot,
      version: c.version,
      build: c.build,
      notes: c.notes,
      files: s.currentFiles,
      bytes: s.currentBytes
    },
    baseline: {
      kind: c.baseline.kind,
      label: c.baseline.label,
      path: c.baseline.kind === 'dir' ? c.baseline.dir : null,
      ref: c.baseline.kind === 'git' ? c.baseline.ref : null,
      commit: c.baseline.kind === 'git' ? c.baseline.commit : null,
      version: c.baseline.version || null,
      files: s.baselineFiles,
      bytes: s.baselineBytes
    },
    zipTime: new Date(c.zipEpochMs).toISOString(),
    counts: {
      baselineFiles: s.baselineFiles,
      currentFiles: s.currentFiles,
      added: s.added,
      modified: s.modified,
      deleted: s.deleted,
      renamed: s.renamed,
      unchanged: s.unchanged,
      addedBytes: s.addedBytes,
      modifiedBytes: s.modifiedBytes,
      deletedBytes: s.deletedBytes,
      unchangedBytes: s.unchangedBytes,
      baselineBytes: s.baselineBytes,
      currentBytes: s.currentBytes,
      patchFiles: s.patchFiles,
      patchBytes: s.patchBytes
    },
    uploadLimit: {
      ...c.upload,
      message: uploadSummaryText(c.upload)
    },
    files: {
      full: {
        name: c.names.full,
        entries: s.currentFiles,
        bytes: s.currentBytes,
        zipBytes: extra.fullZip.size,
        zipSha256: extra.fullZip.sha256,
        prefix: c.names.fullPrefix || ''
      },
      patch: {
        name: c.names.patch,
        entries: s.patchFiles,
        bytes: s.patchBytes,
        zipBytes: extra.patchZip.size,
        zipSha256: extra.patchZip.sha256
      }
    },
    docs: {
      readme: c.names.readme,
      repoReadme: extra.readmeWritten ? 'PATCH-README.md' : null,
      deletedFiles: c.names.deleted,
      versionNotes: c.names.versionNotes,
      releaseManifest: c.names.manifest,
      notesSource: extra.notesSource || null
    },
    lists: {
      added: c.diff.added,
      modified: c.diff.modified,
      deleted: c.diff.deleted,
      renamed: c.diff.renamed,
      unchanged: c.diff.unchanged
    },
    patchFiles: c.diff.patchFiles,
    fullFiles: [...c.currentSnapshot.files].map(([rel, f]) => ({ path: rel, size: f.size, sha256: f.sha256 })),
    criticalFiles: c.criticalFiles,
    integrity: {
      skipped: c.integrity.skipped,
      updateManifest: c.integrity.updateManifest,
      htmlRefs: c.integrity.htmlRefs,
      assets: c.integrity.assets,
      versionRefs: c.integrity.versionRefs,
      issues: c.integrity.issues,
      warnings: c.integrity.warnings
    },
    excluded: c.excluded,
    warnings: c.warnings,
    verification: extra.verification
  };
}

/* -------------------------------------------------------------------------- */
/* 构建上下文与打印                                                            */
/* -------------------------------------------------------------------------- */

function makeContext(parts) {
  const { opts, projectRoot, outDir, names, version, build, notes, vinfo, baseline, baselineSnapshot, currentSnapshot, diff, stats, integrity, warnings, zipEpochMs } = parts;
  const criticalFiles = [];
  for (const rel of CRITICAL_RELEASE_FILES) {
    if (!currentSnapshot.files.has(rel)) continue;
    const status = diff.addedSet.has(rel) ? 'added' : diff.modifiedSet.has(rel) ? 'modified' : 'unchanged';
    criticalFiles.push({ path: rel, status, inPatch: status === 'added' || status === 'modified' });
  }
  const upload = uploadInfo(stats, opts.maxUploadFiles);
  return {
    opts, projectRoot, outDir, names, version, build, notes, versionInfo: vinfo,
    baseline, baselineSnapshot, currentSnapshot, diff, stats, integrity, warnings, zipEpochMs,
    upload,
    criticalFiles,
    excluded: currentSnapshot.excluded,
    includeInternal: !!opts.includeInternal,
    repoFiles: new Set(currentSnapshot.files.keys()),
    toolVersion: TOOL_VERSION
  };
}

function printHeader(c) {
  console.log(`Pulse Strike 增量发布工具 v${TOOL_VERSION}`);
  console.log(`项目目录：${c.projectRoot}`);
  console.log(`发布版本：${c.version}${c.build ? `（build ${c.build}）` : ''}`);
  console.log(`基准版本：${c.baseline.kind === 'git' ? `[git] ${c.baseline.label}` : `[目录] ${c.baseline.dir}`}（${baselineDisplay(c.baseline)}）`);
  console.log(`输出目录：${c.outDir}`);
  console.log('');
}

function printAnalysis(c) {
  const s = c.stats;
  console.log('[对比] 按文件内容 SHA-256 判断差异（不使用修改时间）');
  console.log(`  新增      : ${s.added} 个（${formatVolume(s.addedBytes)}）`);
  console.log(`  修改      : ${s.modified} 个（${formatVolume(s.modifiedBytes)}）`);
  console.log(`  删除      : ${s.deleted} 个（${formatVolume(s.deletedBytes)}）`);
  if (s.renamed) {
    const shown = c.diff.renamed.slice(0, 3).map((r) => `${r.from} -> ${r.to}`).join('；');
    console.log(`  重命名    : ${s.renamed} 对（${shown}${s.renamed > 3 ? ' 等' : ''}）`);
  } else {
    console.log('  重命名    : 0 对');
  }
  console.log(`  未变化    : ${s.unchanged} 个`);
  console.log(`  增量包    : ${s.patchFiles} 个文件，原始合计 ${formatVolume(s.patchBytes)}（= 新增 + 修改）`);
  console.log(`  完整包    : ${s.currentFiles} 个文件，原始合计 ${formatVolume(s.currentBytes)}`);
  console.log('');
}

function printIntegrity(c) {
  const it = c.integrity;
  if (it.skipped) {
    console.log('[一致性] 已按 --skip-integrity 跳过 update-manifest.json / 资源引用校验');
  } else if (it.updateManifest.present && it.updateManifest.checked) {
    const vr = it.versionRefs && it.versionRefs.checked
      ? (it.versionRefs.mismatches.length ? '' : '；版本引用（index/sw/network/pwa/updater）一致')
      : '';
    console.log(`[一致性] update-manifest.json 校验通过：${it.updateManifest.listed} 个文件的大小与 SHA-256 与当前项目一致${it.htmlRefs.checked ? `；index.html 的 ${it.htmlRefs.count} 个本地资源引用均已收录` : ''}${vr}`);
  } else {
    console.log('[一致性] 未提供 update-manifest.json，未做离线缓存清单校验');
  }
}
function printWarnings(list) {
  for (const w of list) console.log(`[警告] ${w}`);
}
function printUploadNotice(u, strict) {
  if (u.patchOver) {
    console.log(`[警告] 增量包含 ${u.patchFiles} 个文件，超过 GitHub 网页单次上传上限 ${u.limit} 个（超出 ${u.patchExceededBy} 个）！`);
    console.log(`  - 请分批上传（每批 ≤ ${u.limit} 个文件），或使用 git 命令行 / GitHub Desktop 一次性提交；`);
    console.log(`  - 完整包含 ${u.fullFiles} 个文件${u.fullOver ? `，同样超过网页单次上限 ${u.limit} 个；不要用网页整包上传` : ''}。`);
    console.log(`  - 具体分批建议见 Patch-README.md 的「GitHub 上传教程」。${strict ? '（已启用 --strict-upload）' : ''}`);
  } else {
    console.log(`[GitHub 上传] 增量包含 ${u.patchFiles} 个文件，未超过 GitHub 网页单次上传上限 ${u.limit} 个，可直接按清单用网页上传；完整包含 ${u.fullFiles} 个文件${u.fullOver ? `（超过上限 ${u.limit} 个，Full zip 仅用于本地备份/全新解压，不要用网页整包上传）` : '（也在上限内）'}。`);
  }
}

function publishOutputs(outDir, outputs) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const o of outputs) {
    const target = path.join(outDir, o.name);
    const tmp = path.join(outDir, `.${o.name}.tmp-${process.pid}-${Date.now()}`);
    fs.writeFileSync(tmp, o.data);
    try {
      fs.renameSync(tmp, target);
    } catch {
      try { fs.rmSync(target, { force: true }); } catch { /* ignore */ }
      fs.renameSync(tmp, target);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 主流程                                                                      */
/* -------------------------------------------------------------------------- */

function readVersionInfo(projectRoot, opts) {
  const vf = path.join(projectRoot, 'version.json');
  let info = null;
  if (isFile(vf)) {
    try { info = JSON.parse(fs.readFileSync(vf, 'utf8').replace(/^\uFEFF/, '')); }
    catch (err) { throw new PreflightError(`无法解析 ${vf}：${err.message}`); }
    if (!info || typeof info !== 'object' || typeof info.version !== 'string' || !info.version.trim()) {
      throw new PreflightError('version.json 缺少有效的 version 字段。');
    }
  }
  const version = opts.version !== null ? String(opts.version).trim() : (info ? info.version.trim() : '');
  if (!version) throw new PreflightError('无法确定版本号：未找到 version.json，且没有传入 --version。');
  if (!/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(version)) throw new UsageError(`版本号含非法字符：${version}`);
  if (info && opts.version !== null && info.version.trim() !== version && !opts.allowVersionMismatch) {
    throw new PreflightError(`--version ${version} 与 version.json 的版本 ${info.version.trim()} 不一致。请统一版本号，或加 --allow-version-mismatch（不推荐）。`);
  }
  return {
    version,
    info,
    build: info && typeof info.build === 'string' ? info.build : '',
    notes: info && typeof info.notes === 'string' ? info.notes : ''
  };
}

function resolveOutputNames(opts, version) {
  const name = String(opts.name !== null ? opts.name : `Pulse-Strike-V${version}`).trim();
  if (!name || /[<>:"/\\|?*\x00-\x1F]/.test(name) || name === '.' || name === '..') throw new UsageError(`输出文件名前缀不合法：${name}`);
  let fullPrefix = opts.flatFull ? '' : (opts.fullPrefix !== null ? String(opts.fullPrefix) : name);
  fullPrefix = fullPrefix.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (fullPrefix && (/^\//.test(fullPrefix) || /^[A-Za-z]:/.test(fullPrefix) || /(^|\/)\.\.?(\/|$)/.test(fullPrefix))) {
    throw new UsageError(`--full-prefix 不合法：${fullPrefix}`);
  }
  return {
    name,
    fullPrefix,
    full: `${name}-Full.zip`,
    patch: `${name}-Patch.zip`,
    readme: `${name}-Patch-README.md`,
    deleted: `${name}-Deleted-Files.txt`,
    versionNotes: `${name}-Version-Notes.md`,
    manifest: `${name}-Release-Manifest.json`
  };
}

function runRelease(opts) {
  const projectRoot = path.resolve(opts.project || DEFAULT_PROJECT_ROOT);
  if (!isDir(projectRoot)) throw new UsageError(`项目目录不存在或不是文件夹：${projectRoot}`);
  const projectReal = fs.realpathSync(projectRoot);

  const vinfo = readVersionInfo(projectRoot, opts);
  const version = vinfo.version;
  const names = resolveOutputNames(opts, version);
  const zipEpochMs = defaultZipEpochMs();

  // ----- 基准 --------------------------------------------------------------
  const bRef = resolveBaseline(opts, projectRoot);
  let baseline;
  if (bRef.kind === 'dir') {
    const dirReal = fs.realpathSync(bRef.dir);
    if (dirReal === projectReal) throw new BaselineError('基准目录与项目目录相同：请指定旧版目录，而不是当前项目本身。');
    if (isInside(projectReal, dirReal) || isInside(dirReal, projectReal)) throw new BaselineError('基准目录与项目目录不能互相包含；请把基准副本放在项目目录之外。');
    baseline = { kind: 'dir', dir: path.resolve(bRef.dir), dirReal, auto: !!bRef.auto, label: '目录 ' + path.resolve(bRef.dir) };
  } else {
    baseline = { kind: 'git', ref: bRef.ref, auto: !!bRef.auto, label: `git ${bRef.ref}` };
  }

  // ----- 输出目录 ----------------------------------------------------------
  const outDir = path.resolve(opts.outDir !== null ? opts.outDir : path.dirname(projectRoot));
  if (fs.existsSync(outDir) && !isDir(outDir)) throw new PreflightError(`输出路径已存在但不是文件夹：${outDir}`);
  if (outDir === projectRoot) throw new PreflightError('输出目录不能是项目目录本身（会把发布产物混进待打包文件）。请用 --out-dir 指定项目之外的目录。');
  if (baseline.kind === 'dir' && (outDir === baseline.dir || isInside(baseline.dir, outDir))) {
    throw new PreflightError('输出目录不能位于基准目录内（绝不能改动基准副本）。请换一个 --out-dir。');
  }
  let outDirRel = null;
  if (isInside(projectRoot, outDir)) outDirRel = toPosixPath(path.relative(projectRoot, outDir));

  // ----- 排除与扫描 --------------------------------------------------------
  const ignore = readReleaseIgnore(projectRoot);
  const customRules = [
    ...ignore.custom,
    ...opts.excludes.map((x) => ({ raw: x, category: '自定义排除（--exclude）' }))
  ];
  const excluder = createExcluder({ includeInternal: !!opts.includeInternal, outDirRel, customRules });

  let baselineScan;
  if (baseline.kind === 'dir') baselineScan = scanDirectoryTree(baseline.dir, excluder);
  else baselineScan = scanGitBaseline(projectRoot, baseline.ref, excluder);
  if (baseline.kind === 'git') {
    baseline.commit = baselineScan.commit;
    baseline.shortCommit = baselineScan.shortCommit;
    baseline.label = baselineScan.label;
  }
  baseline.files = baselineScan.files.size;
  baseline.bytes = totalBytes(baselineScan.files);
  const baseVersionJson = readSnapshotJson(baselineScan.files, 'version.json');
  baseline.version = baseVersionJson && typeof baseVersionJson.version === 'string' ? baseVersionJson.version : null;

  let currentSnapshot = scanDirectoryTree(projectRoot, excluder);
  let diff = diffSnapshots(baselineScan.files, currentSnapshot.files);
  let stats = computeStats(baselineScan.files, currentSnapshot.files, diff);

  // ----- 一致性检查 --------------------------------------------------------
  let integrity;
  if (opts.skipIntegrity) {
    integrity = {
      skipped: true,
      updateManifest: { present: currentSnapshot.files.has('update-manifest.json'), checked: false, listed: 0, mismatchFiles: 0, missingFiles: 0 },
      htmlRefs: { checked: false, count: 0, refs: [], missingFiles: [], notInManifest: [] },
      assets: { checked: false, missing: [] },
      versionRefs: { checked: false, found: [], mismatches: [] },
      issues: [], warnings: []
    };
  } else {
    integrity = runIntegrityChecks({ currentFiles: currentSnapshot.files, version, versionInfo: vinfo.info });
  }
  if (integrity.issues.length) {
    throw new PreflightError(
      `发布一致性检查未通过（${integrity.issues.length} 项）：\n` +
      integrity.issues.map((x) => '  - ' + x).join('\n') +
      '\n请修复后重新运行（如 update-manifest.json 过期：先运行 node tools/build-update-manifest.cjs 再重打包）。' +
      '\n确认只是误报时可加 --skip-integrity（不推荐）。'
    );
  }

  const notesInfo = resolveNotesText(opts, projectRoot, currentSnapshot.files, version);

  function buildWarnings() {
    const set = new Set();
    for (const w of [...ignore.warnings, ...baselineScan.warnings, ...currentSnapshot.warnings, ...integrity.warnings]) set.add(w);
    if (baseline.version && baseline.version === version) set.add(`新旧版本号相同（${version}）：请确认已完成版本号升级（version.json、index.html、sw.js 等）。`);
    if (vinfo.info && opts.version !== null && vinfo.info.version.trim() !== version) set.add(`--version ${version} 与 version.json 的版本 ${vinfo.info.version.trim()} 不一致。`);
    if (stats.patchFiles === 0) set.add('没有任何新增或修改文件：增量包为空，只需按删除清单处理删除（如有）。');
    return [...set];
  }
  let warnings = buildWarnings();

  // ----- 可选：生成并写入仓库根 PATCH-README.md（先写再纳入快照） ----------
  let readmeWritten = false;
  if (opts.writeRepoReadme && !opts.dryRun) {
    const readmePath = path.join(projectRoot, 'PATCH-README.md');
    let converged = false;
    for (let pass = 0; pass < 6; pass++) {
      const ctx = makeContext({ opts, projectRoot, outDir, names, version, build: vinfo.build, notes: vinfo.notes, vinfo: vinfo.info, baseline, baselineSnapshot: baselineScan, currentSnapshot, diff, stats, integrity, warnings, zipEpochMs });
      const text = renderPatchReadme(ctx);
      const prev = isFile(readmePath) ? fs.readFileSync(readmePath, 'utf8') : null;
      if (prev === text) { converged = true; break; }
      fs.writeFileSync(readmePath, text, 'utf8');
      currentSnapshot = scanDirectoryTree(projectRoot, excluder);
      diff = diffSnapshots(baselineScan.files, currentSnapshot.files);
      stats = computeStats(baselineScan.files, currentSnapshot.files, diff);
      warnings = buildWarnings();
    }
    if (!converged) throw new ReleaseError('生成 PATCH-README.md 后差异仍未稳定；请确认没有其他程序同时改写项目文件，然后重试。');
    readmeWritten = true;
    console.log('[说明] 已生成并写入仓库根 PATCH-README.md（已计入本次新增/修改与增量包）。');
  }

  let ctx = makeContext({ opts, projectRoot, outDir, names, version, build: vinfo.build, notes: vinfo.notes, vinfo: vinfo.info, baseline, baselineSnapshot: baselineScan, currentSnapshot, diff, stats, integrity, warnings, zipEpochMs });

  printHeader(ctx);
  printAnalysis(ctx);
  printIntegrity(ctx);
  printWarnings(warnings);

  // ----- 上传上限（strict）-------------------------------------------------
  if (opts.strictUpload && ctx.upload.patchOver) {
    printUploadNotice(ctx.upload, true);
    throw new PreflightError(
      `增量包含 ${stats.patchFiles} 个文件，超过 GitHub 网页单次上传上限 ${opts.maxUploadFiles} 个（超出 ${ctx.upload.patchExceededBy} 个）；` +
      '--strict-upload 已启用，未生成任何产物。请分批上传（每批 ≤ 上限）或改用 git 命令行 / GitHub Desktop 提交。'
    );
  }

  // ----- dry-run -----------------------------------------------------------
  if (opts.dryRun) {
    console.log(`[dry-run] 仅分析，不写入任何文件；计划输出到：${outDir}`);
    console.log(`  将生成：${names.full}、${names.patch}、${names.deleted}、${names.versionNotes}、${names.readme}、${names.manifest}`);
    if (opts.writeRepoReadme) console.log('  （--write-repo-readme 在 dry-run 下同样不写入；正式运行时会先生成 PATCH-README.md 并计入差异）');
    for (const f of [names.full, names.patch]) {
      if (fs.existsSync(path.join(outDir, f))) console.log(`  [提示] 正式运行时将覆盖已有文件：${path.join(outDir, f)}`);
    }
    printUploadNotice(ctx.upload, false);
    console.log('[dry-run] 完成：未做任何修改。');
    return 0;
  }

  // ----- 生成 zip（先写临时目录，验证通过后才发布） -------------------------
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-release-'));
  try {
    const generatedAt = new Date().toISOString();
    const fullPath = path.join(workDir, names.full);
    const patchPath = path.join(workDir, names.patch);
    const prefix = names.fullPrefix ? names.fullPrefix + '/' : '';
    const fullEntries = currentSnapshot.files.size
      ? [...currentSnapshot.files].map(([rel, f]) => ({ name: prefix + rel, data: f.buffer }))
      : [];
    const patchEntries = diff.patchFiles.map((rel) => ({ name: rel, data: currentSnapshot.files.get(rel).buffer }));
    const fullBuf = writeZip(fullEntries, { mtimeMs: zipEpochMs });
    const patchBuf = writeZip(patchEntries, { mtimeMs: zipEpochMs });
    fs.writeFileSync(fullPath, fullBuf);
    fs.writeFileSync(patchPath, patchBuf);

    const deletedText = renderDeletedTxt(ctx, generatedAt);
    console.log('[验证] 解包并逐字节校验中（Full → 当前项目；Patch + 删除清单 → 基准副本）...');
    const verification = verifyRelease({
      fullZipPath: fullPath,
      patchZipPath: patchPath,
      deletedText,
      baseline,
      baselineSnapshot: baselineScan,
      currentSnapshot,
      projectRoot,
      excluder,
      diff,
      fullPrefix: names.fullPrefix,
      workDir
    });

    const fullZipInfo = { size: fullBuf.length, sha256: hashBuffer(fullBuf) };
    const patchZipInfo = { size: patchBuf.length, sha256: hashBuffer(patchBuf) };
    ctx = makeContext({ opts, projectRoot, outDir, names, version, build: vinfo.build, notes: vinfo.notes, vinfo: vinfo.info, baseline, baselineSnapshot: baselineScan, currentSnapshot, diff, stats, integrity, warnings, zipEpochMs });

    let readmeText = renderPatchReadme(ctx);
    if (readmeWritten) {
      const onDisk = fs.readFileSync(path.join(projectRoot, 'PATCH-README.md'), 'utf8');
      if (onDisk !== readmeText) {
        throw new VerificationError('仓库根 PATCH-README.md 在生成后被改动，无法保证说明与差异一致；请重新运行。');
      }
    }
    const versionNotesText = renderVersionNotes(ctx, notesInfo, generatedAt);
    const manifest = buildManifest(ctx, {
      generatedAt,
      fullZip: fullZipInfo,
      patchZip: patchZipInfo,
      verification,
      readmeWritten,
      notesSource: notesInfo.source
    });
    const manifestText = JSON.stringify(manifest, null, 2) + '\n';

    publishOutputs(outDir, [
      { name: names.full, data: fullBuf },
      { name: names.patch, data: patchBuf },
      { name: names.deleted, data: Buffer.from(deletedText, 'utf8') },
      { name: names.versionNotes, data: Buffer.from(versionNotesText, 'utf8') },
      { name: names.manifest, data: Buffer.from(manifestText, 'utf8') },
      { name: names.readme, data: Buffer.from(readmeText, 'utf8') }
    ]);

    console.log('[验证结果]');
    console.log(`  [OK] Full zip 解压后与当前项目逐字节一致（${verification.full.files}/${verification.full.expectedFiles} 个文件）`);
    console.log(`  [OK] Patch zip 应用到基准副本（先删除 ${verification.patch.deletedApplied} 项）后，与当前项目及 Full 解压结果一致（${verification.patch.entries} 个补丁文件，${stats.currentFiles}/${stats.currentFiles} 个文件）`);
    console.log(`  [OK] 基准${baseline.kind === 'git' ? '（git 归档，只读）' : '原目录未被修改'}；打包期间项目文件保持稳定`);
    console.log('');
    console.log(`[完成] 交付物已写入：${outDir}`);
    console.log(`  Full    → ${names.full}（${stats.currentFiles} 个文件，zip ${formatVolume(fullZipInfo.size)}，SHA-256 ${fullZipInfo.sha256}）`);
    console.log(`  Patch   → ${names.patch}（${stats.patchFiles} 个文件，zip ${formatVolume(patchZipInfo.size)}，SHA-256 ${patchZipInfo.sha256}）`);
    console.log(`  删除清单 → ${names.deleted}（${stats.deleted} 项）`);
    console.log(`  版本说明 → ${names.versionNotes}`);
    console.log(`  发布清单 → ${names.manifest}`);
    console.log(`  中文说明 → ${names.readme}`);
    console.log('');
    printUploadNotice(ctx.upload, false);
    console.log('');
    console.log('全部完成。更多细节见 Release-Manifest.json；本次操作未上传 GitHub、未部署线上。');
    console.log(`提示：临时验证目录${opts.keepTemp ? `已保留：${workDir}` : '已清理'}。`);
    return 0;
  } finally {
    if (!opts.keepTemp) {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
    } else {
      console.log(`[提示] --keep-temp：临时目录保留在 ${workDir}`);
    }
  }
}

function printError(err) {
  if (err instanceof ReleaseError) {
    console.error(`[错误] ${err.message}`);
    if (err instanceof UsageError) console.error('使用 --help 查看用法。');
    return;
  }
  console.error('[错误] 未预期的异常：' + (err && err.stack ? err.stack : String(err)));
}

function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    printError(err);
    return err instanceof ReleaseError ? err.exitCode : 1;
  }
  if (opts.help) {
    process.stdout.write(usageText());
    return 0;
  }
  try {
    return runRelease(opts);
  } catch (err) {
    printError(err);
    return err instanceof ReleaseError ? err.exitCode : 1;
  }
}

module.exports = {
  TOOL_VERSION,
  DEFAULT_EXCLUDES,
  CRITICAL_RELEASE_FILES,
  ReleaseError,
  UsageError,
  BaselineError,
  PreflightError,
  VerificationError,
  parseArgs,
  usageText,
  createExcluder,
  diffSnapshots,
  computeStats,
  writeZip,
  readZip,
  crc32,
  formatBytes,
  scanDirectoryTree,
  runRelease,
  main
};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
