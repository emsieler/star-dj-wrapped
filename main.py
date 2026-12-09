"""Star DJ Wrapped: open your Rekordbox Wrapped in the browser."""
from __future__ import annotations

import os
import webbrowser

from wrapped.server import serve


def main() -> None:
    port = int(os.environ.get("STAR_DJ_WRAPPED_PORT", "0"))

    def ready(url: str) -> None:
        print(f"Star DJ Wrapped is running at {url}", flush=True)
        if os.environ.get("STAR_DJ_WRAPPED_NO_OPEN") != "1":
            webbrowser.open(url)

    serve(port, on_ready=ready)


if __name__ == "__main__":
    main()
