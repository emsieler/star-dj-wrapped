#!/bin/bash
# Build "Star DJ Wrapped.app" and zip it into release/. Run from the repo root on a Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -x .venv/bin/python ]] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt pyinstaller
.venv/bin/python -m pytest -q tests
rm -rf build dist
.venv/bin/python -m PyInstaller --noconfirm star_dj_wrapped.spec
mkdir -p release
ARCH=$(uname -m)
rm -f "release/Star-DJ-Wrapped-mac-$ARCH.zip"
ditto -c -k --keepParent "dist/Star DJ Wrapped.app" "release/Star-DJ-Wrapped-mac-$ARCH.zip"
echo "Built release/Star-DJ-Wrapped-mac-$ARCH.zip"
