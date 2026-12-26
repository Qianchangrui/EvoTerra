@echo off
setlocal
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1 || goto missing
where.exe npm.cmd >nul 2>&1 || goto missing
if not exist "node_modules\vite\bin\vite.js" (
  call npm.cmd ci
  if errorlevel 1 goto failed
)
if /I "%~1"=="--check" (
  call npm.cmd run check
) else (
  call npm.cmd run dev -- --open
)
if errorlevel 1 goto failed
popd
exit /b 0

:missing
echo This project requires Node.js 24 and npm. See README.md.
:failed
echo EvoTerra could not start. Check the command output above.
popd
if /I not "%~1"=="--check" pause
exit /b 1
