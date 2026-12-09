# Build Star-DJ-Wrapped-Windows.exe into release\. Run from the repo root on Windows:
#   powershell -ExecutionPolicy Bypass -File scripts\build_windows.ps1
# Needs Python 3.11+ from python.org (tick "Add python.exe to PATH").
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
if (-not (Test-Path .venv\Scripts\python.exe)) { python -m venv .venv }
.venv\Scripts\python -m pip install -q -r requirements.txt pyinstaller
.venv\Scripts\python -m pytest -q tests
if ($LASTEXITCODE -ne 0) { throw "Tests failed" }
Remove-Item -Recurse -Force build, dist -ErrorAction SilentlyContinue
.venv\Scripts\python -m PyInstaller --noconfirm star_dj_wrapped.spec
New-Item -ItemType Directory -Force release | Out-Null
Copy-Item "dist\Star DJ Wrapped.exe" release\Star-DJ-Wrapped-Windows.exe -Force
Write-Host "Built release\Star-DJ-Wrapped-Windows.exe"
