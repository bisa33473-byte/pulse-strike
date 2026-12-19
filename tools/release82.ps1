#Requires -Version 5.1
<#
Pulse Strike V8.2.0 增量发布工具 — PowerShell 启动脚本（备选；双击请优先用 release82.cmd）

用法：
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\release82.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\release82.ps1 --baseline "..\Pulse-Strike-V8.1.0-baseline"
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\release82.ps1 --help

无参数运行时（含资源管理器“使用 PowerShell 运行”）：
  - 自动寻找同级 *-baseline 目录作为基准；
  - 仓库根没有 PATCH-README.md 时自动先生成并计入发布；已有同名文件时不覆盖。
  - 结束后等待回车再关闭窗口。带参数运行时不等按键、原样把参数透传给 build-release.cjs。
#>
[CmdletBinding()]
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]] $Rest
)

$ErrorActionPreference = 'Stop'
try {
  [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
  $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
} catch { }

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Split-Path -Parent $here
Set-Location -LiteralPath $root

$interactive = ($null -eq $Rest -or $Rest.Count -eq 0)

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host '[错误] 未找到 Node.js，请先安装 Node.js 18 或更高版本并加入 PATH。'
  Write-Host '       下载：https://nodejs.org/'
  if ($interactive) { Read-Host '按回车键退出' | Out-Null }
  exit 1
}

$toolArgs = @()
if ($Rest) { $toolArgs += $Rest }
if ($interactive -and -not (Test-Path -LiteralPath (Join-Path $root 'PATCH-README.md'))) {
  $toolArgs += '--write-repo-readme'
}

& node (Join-Path $here 'build-release.cjs') @toolArgs
$code = $LASTEXITCODE

if ($interactive) {
  Write-Host ''
  Read-Host '按回车键退出' | Out-Null
}
exit $code
