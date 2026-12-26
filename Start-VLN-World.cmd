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
  node.exe node_modules\vite\bin\vite.js --host 127.0.0.1 --open "/?drive&lang=zh&seed=42&biome=Grassland"
)
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Install Node.js 24 and npm first.
:failed
echo VLN Drive could not start. See docs\WORLD.md.
popd
if /I not "%~1"=="--check" pause
exit /b 1
