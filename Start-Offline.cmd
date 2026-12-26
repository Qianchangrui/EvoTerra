@echo off
setlocal
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>&1 || goto missing
if not exist "dist\index.html" goto unbuilt
if /I "%~1"=="--check" (
  node.exe --check scripts\offline.mjs
) else (
  node.exe scripts\offline.mjs --open
)
if errorlevel 1 goto failed
popd
exit /b 0
:missing
echo Node.js 24 is required. No npm packages are needed for the compiled edition.
goto failed
:unbuilt
echo Extract the full offline archive. In a source checkout, run npm ci and npm run build first.
:failed
echo The offline launcher could not start.
popd
if /I not "%~1"=="--check" pause
exit /b 1
