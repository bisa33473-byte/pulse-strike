@echo off
rem Pulse Strike V8.2.0 incremental release launcher (double-click friendly).
rem This file is intentionally ASCII-only; all Chinese UI text is printed by build-release.cjs.
rem Double-click (no args): auto-detect a sibling *-baseline folder; generate PATCH-README.md
rem first and include it in this release only if the repo root does not have one yet.
chcp 65001 >nul
setlocal EnableExtensions
title Pulse Strike V8.2.0 Release Tool
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install Node.js 18+ and add it to PATH: https://nodejs.org/
  if "%~1"=="" pause
  exit /b 1
)

set "PS_EXTRA="
if "%~1"=="" if not exist "PATCH-README.md" set "PS_EXTRA=--write-repo-readme"

node "%~dp0build-release.cjs" %* %PS_EXTRA%
set "PS_RC=%ERRORLEVEL%"

echo.
if not "%PS_RC%"=="0" (
  echo [FAILED] Release tool exit code %PS_RC%. Read the messages above; nothing was published.
) else (
  echo [DONE] Release tool finished. Deliverables are in the output directory shown above.
)
if "%~1"=="" (
  echo.
  echo Press any key to close this window...
  pause >nul
)
exit /b %PS_RC%
