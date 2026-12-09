# PyInstaller build for Star DJ Wrapped: a Mac .app or a Windows .exe,
# depending on where it runs. Use scripts/build_mac.sh or scripts/build_windows.ps1.
import sys

block_cipher = None
is_mac = sys.platform == "darwin"

a = Analysis(
    ["main.py"],
    datas=[("wrapped/web", "wrapped/web")],
    hiddenimports=["sqlcipher3.dbapi2"],
    excludes=["tkinter", "numpy", "PIL"],
)
pyz = PYZ(a.pure)

if is_mac:
    exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="Star DJ Wrapped", console=False, icon="assets/icon.icns")
    coll = COLLECT(exe, a.binaries, a.datas, name="Star DJ Wrapped")
    app = BUNDLE(
        coll,
        name="Star DJ Wrapped.app",
        icon="assets/icon.icns",
        bundle_identifier="dj.star.wrapped",
        info_plist={"CFBundleShortVersionString": "1.0.0", "LSUIElement": False, "NSHighResolutionCapable": True},
    )
else:
    # One file: double-click Star DJ Wrapped.exe. console=False hides the black window.
    exe = EXE(pyz, a.scripts, a.binaries, a.datas, [], name="Star DJ Wrapped", console=False, icon="assets/icon.ico")
