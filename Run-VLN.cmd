@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1 || goto missing
if not exist "node_modules\tsx\package.json" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if /i "%~1"=="--check" (
  if "%~2"=="" (
    node.exe --import tsx scripts\vln.ts --check
  ) else (
    node.exe --import tsx scripts\vln.ts --check --agent "%~2"
  )
) else if "%~1"=="" (
  node.exe --import tsx scripts\vln.ts --open
) else if not "%~2"=="" (
  node.exe --import tsx scripts\vln.ts --agent "%~f1" --baseline "%~f2" --open
) else (
  node.exe --import tsx scripts\vln.ts --agent "%~f1" --open
)
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Install Node.js 24 before running this program.
:failed
echo See docs\VLN.md for the local controller interface.
popd
if /i not "%~1"=="--check" pause
exit /b 1
