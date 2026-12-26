@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1 || goto missing
where.exe npm.cmd >nul 2>&1 || goto missing
if not exist "node_modules\vite\bin\vite.js" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if /i "%~1"=="--check" (
  node.exe --import tsx scripts\vln.ts --check --agent field
) else (
  call npm.cmd run vln:continuous
)
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Install Node.js 24 and npm first.
:failed
echo Continuous navigation could not start. See docs\CONTINUOUS.md.
popd
if /i not "%~1"=="--check" pause
exit /b 1
