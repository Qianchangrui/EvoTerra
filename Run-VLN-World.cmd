@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1 || goto missing
where.exe npm.cmd >nul 2>&1 || goto missing
if not exist "node_modules\tsx\package.json" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if /i "%~1"=="--check" (
  node.exe --import tsx scripts\world.ts --list
) else if "%~1"=="" (
  echo Testing the single trusted entry in algorithms\vln or the demo when empty.
  node.exe --import tsx scripts\world.ts --installed --scenario all --lang zh --bundle --open
) else if "%~2"=="" (
  node.exe --import tsx scripts\world.ts --agent "%~f1" --baseline field --scenario all --lang zh --bundle --open
) else (
  node.exe --import tsx scripts\world.ts --agent "%~f1" --baseline "%~f2" --scenario all --lang zh --bundle --open
)
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Install Node.js 24 with npm and Chrome first.
:failed
echo Use a registered file or folder inside algorithms\vln. See docs\WORLD.md for details.
popd
if /i not "%~1"=="--check" if not "%EVOTERRA_NO_OPEN%"=="1" pause
exit /b 1
