@echo off
setlocal
cd /d "%~dp0" || exit /b 1
where bun.exe >nul 2>nul || (echo Instale o Bun para executar a previa. & pause & exit /b 1)
if not exist "node_modules\@cyryx-orbit\engine\src\stretch-budget.ts" (
  echo Dependencias ausentes ou antigas. Consulte docs\orbit-pilot.md.
  pause
  exit /b 1
)
if not exist "apps\web\dist\index.html" (
  echo Compilando a interface local...
  pushd "apps\web" || exit /b 1
  node ..\..\node_modules\vite\bin\vite.js build --logLevel warn
  if errorlevel 1 (popd & pause & exit /b 1)
  popd
)
echo Teste temporario - use apenas dados ficticios. Feche esta janela para encerrar.
bun scripts\pilot-preview.ts 4398 --open
if errorlevel 1 pause
endlocal
