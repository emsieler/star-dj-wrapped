#!/bin/bash
# Build "Star DJ Wrapped.app" and zip it into release/. Run from the repo root on a Mac.
#
#   scripts/build_mac.sh            # this Mac's architecture (arm64 on Apple Silicon)
#   scripts/build_mac.sh x86_64     # Intel, built under Rosetta
#
# For x86_64 the Python used must include Intel code: a python.org installer
# (universal2) does. Set PYTHON to choose one, e.g.
#   PYTHON=/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12 scripts/build_mac.sh x86_64
set -euo pipefail
cd "$(dirname "$0")/.."
ARCH="${1:-$(uname -m)}"
PYTHON="${PYTHON:-python3}"
RUN=(arch "-$ARCH")
VENV=".venv-$ARCH"
case "$ARCH" in arm64) NAME=Apple-Silicon ;; x86_64) NAME=Intel ;; *) NAME=$ARCH ;; esac
ZIP="release/Star-DJ-Wrapped-Mac-$NAME.zip"
[[ -x "$VENV/bin/python" ]] || "${RUN[@]}" "$PYTHON" -m venv "$VENV"
"${RUN[@]}" "$VENV/bin/python" -c "import platform, sys; m = platform.machine(); sys.exit(0 if m == '$ARCH' else 'Python runs as ' + m + ', not $ARCH')"
"${RUN[@]}" "$VENV/bin/python" -m pip install -q -r requirements.txt pyinstaller
"${RUN[@]}" "$VENV/bin/python" -m pytest -q tests
rm -rf "build/$ARCH" "dist/$ARCH"
"${RUN[@]}" "$VENV/bin/python" -m PyInstaller --noconfirm --distpath "dist/$ARCH" --workpath "build/$ARCH" star_dj_wrapped.spec
lipo -archs "dist/$ARCH/Star DJ Wrapped.app/Contents/MacOS/Star DJ Wrapped"
mkdir -p release
rm -f "$ZIP"
ditto -c -k --keepParent "dist/$ARCH/Star DJ Wrapped.app" "$ZIP"
echo "Built $ZIP"
