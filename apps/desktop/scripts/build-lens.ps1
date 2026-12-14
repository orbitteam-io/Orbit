# Compatibility entrypoint for the shared Windows, macOS and Linux build.
$ErrorActionPreference = "Stop"
python (Join-Path $PSScriptRoot "../lens/build.py") --tauri
if ($LASTEXITCODE) { throw "Lens build failed" }
