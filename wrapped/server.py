"""A small web server on 127.0.0.1 that serves the Wrapped page and its API.

Only this computer can reach it. The page pings it while open; when no page
has pinged for IDLE_EXIT seconds, the app quits, so closing the tab is enough.
"""
from __future__ import annotations

import json
import mimetypes
import os
import re
import subprocess
import sys
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import rekordbox, stats

IDLE_EXIT = 180
# Set here rather than asking the system: Windows can map .js to text/plain,
# and browsers refuse to run a module script served that way.
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
}


def web_dir() -> Path:
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
    return base / "wrapped" / "web"


def platform_name() -> str:
    return "mac" if sys.platform == "darwin" else "windows" if os.name == "nt" else "other"


def start_folder() -> Path:
    """Where the file dialog opens: Rekordbox's usual folder, when it exists."""
    data_dir, _ = rekordbox._rekordbox_dirs()
    return data_dir if data_dir.is_dir() else Path.home()


def pick_file() -> str | None:
    """Ask for master.db with the system's own file dialog, opened in
    Rekordbox's usual folder (on a Mac that folder is hidden in Finder)."""
    folder = str(start_folder())
    try:
        if sys.platform == "darwin":
            out = subprocess.run(
                [
                    "osascript",
                    "-e", "on run argv",
                    "-e", 'POSIX path of (choose file with prompt "Choose Rekordbox\'s master.db" '
                          "default location (POSIX file (item 1 of argv)))",
                    "-e", "end run",
                    folder,
                ],
                capture_output=True, text=True, timeout=600,
            )
        elif os.name == "nt":
            script = (
                "Add-Type -AssemblyName System.Windows.Forms;"
                "$d = New-Object System.Windows.Forms.OpenFileDialog;"
                "$d.Title = 'Choose Rekordbox master.db';"
                "$d.Filter = 'Rekordbox library (master.db)|master.db|All files|*.*';"
                "$d.InitialDirectory = $env:STAR_DJ_WRAPPED_START;"
                "if ($d.ShowDialog() -eq 'OK') { $d.FileName }"
            )
            out = subprocess.run(
                ["powershell", "-NoProfile", "-STA", "-Command", script],
                capture_output=True, text=True, timeout=600,
                env={**os.environ, "STAR_DJ_WRAPPED_START": folder},
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        else:
            return None
    except (OSError, subprocess.TimeoutExpired):
        return None
    path = (out.stdout or "").strip()
    return path or None


class State:
    def __init__(self) -> None:
        self.lib: rekordbox.Library | None = None
        self.lock = threading.Lock()
        self.last_ping = time.monotonic()
        self.pinged = False

    def summary(self) -> dict:
        lib = self.lib
        return {
            "loaded": lib is not None,
            "source": str(lib.source) if lib else None,
            "copied_at": lib.copied_at if lib else None,
            "years": stats.years(lib) if lib else [],
            "locations": [str(p) for p in rekordbox.candidate_locations()],
            "work_dir": str(rekordbox.work_dir()),
            "platform": platform_name(),
        }


def make_handler(state: State):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args) -> None:  # keep the console quiet
            pass

        def _json(self, body: dict, status: int = 200) -> None:
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _file(self, path: Path) -> None:
            data = path.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", CONTENT_TYPES.get(path.suffix.lower()) or mimetypes.guess_type(path.name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _body(self) -> dict:
            length = int(self.headers.get("Content-Length") or 0)
            try:
                return json.loads(self.rfile.read(length) or b"{}")
            except ValueError:
                return {}

        def _same_origin(self) -> bool:
            # Refuse requests from other websites the DJ has open.
            origin = self.headers.get("Origin")
            return origin is None or origin == f"http://{self.headers.get('Host')}"

        def do_GET(self) -> None:
            url = urlparse(self.path)
            path = url.path
            if path == "/api/state":
                return self._json(state.summary())
            if path == "/api/wrapped":
                if state.lib is None:
                    return self._json({"detail": "Choose your Rekordbox library first"}, 409)
                period = (parse_qs(url.query).get("period") or ["all"])[0]
                if period != "all" and not re.fullmatch(r"\d{4}", period):
                    return self._json({"detail": "Period must be 'all' or a year"}, 400)
                result = stats.all_time(state.lib) if period == "all" else stats.for_year(state.lib, period)
                return self._json(result)
            match = re.fullmatch(r"/api/cover/([\w-]+)", path)
            if match:
                cover = state.lib and rekordbox.cover_copy(state.lib, match.group(1))
                if not cover:
                    return self._json({"detail": "No cover"}, 404)
                return self._file(cover)
            name = "index.html" if path in ("", "/") else path.lstrip("/")
            target = (web_dir() / name).resolve()
            if web_dir().resolve() in target.parents and target.is_file():
                return self._file(target)
            return self._json({"detail": "Not found"}, 404)

        def do_POST(self) -> None:
            if not self._same_origin():
                return self._json({"detail": "Forbidden"}, 403)
            path = urlparse(self.path).path
            if path == "/api/ping":
                state.last_ping = time.monotonic()
                state.pinged = True
                return self._json({"ok": True})
            if path == "/api/pick":
                return self._json({"path": pick_file()})
            if path == "/api/load":
                source = self._body().get("path") or ""
                try:
                    with state.lock:
                        state.lib = rekordbox.load(source)
                except FileNotFoundError as exc:
                    return self._json({"detail": str(exc)}, 404)
                except Exception as exc:  # noqa: BLE001 - shown to the DJ
                    return self._json({"detail": f"Couldn't read that library: {exc}"}, 400)
                return self._json(state.summary())
            if path == "/api/quit":
                self._json({"ok": True})
                threading.Thread(target=self.server.shutdown, daemon=True).start()
                return None
            return self._json({"detail": "Not found"}, HTTPStatus.NOT_FOUND)

    return Handler


def serve(port: int = 0, on_ready=None, idle_exit: float = IDLE_EXIT) -> None:
    state = State()
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(state))
    url = f"http://127.0.0.1:{server.server_address[1]}/"

    def watchdog() -> None:
        while True:
            time.sleep(5)
            if state.pinged and time.monotonic() - state.last_ping > idle_exit:
                server.shutdown()
                return

    threading.Thread(target=watchdog, daemon=True).start()
    if on_ready:
        on_ready(url)
    try:
        server.serve_forever()
    finally:
        server.server_close()
