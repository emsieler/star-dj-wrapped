"""Find a Rekordbox library, copy it, and read plays from the copy.

The DJ's Rekordbox files are only ever read, never opened as a database or
written: master.db (with its -wal and -shm files) is copied into Star DJ
Wrapped's own work folder first, and only that copy is opened. Cover art is
copied into the work folder too before it is shown.

What is read:
- History (djmdHistory / djmdSongHistory): every play, dated by its session.
  This gives the per-year Wrapped.
- djmdContent.DJPlayCount: each track's lifetime play count, for All time.
"""
from __future__ import annotations

import json
import os
import shutil
import sys
import time
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

from .key import master_db_key

SIDE_FILES = ("-wal", "-shm")
APP_NAME = "Star DJ Wrapped"


def work_dir() -> Path:
    """Star DJ Wrapped's own folder, the only place it writes."""
    override = os.environ.get("STAR_DJ_WRAPPED_HOME", "").strip()
    if override:
        return Path(override).expanduser()
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_NAME
    if os.name == "nt":
        return Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local") / APP_NAME
    return Path.home() / ".star-dj-wrapped"


def _rekordbox_dirs() -> tuple[Path, Path]:
    """(Rekordbox's data folder, the agent's options.json) for this computer."""
    if os.name == "nt":
        roaming = Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")
        return roaming / "Pioneer" / "rekordbox", roaming / "Pioneer" / "rekordboxAgent" / "storage" / "options.json"
    return (
        Path.home() / "Library" / "Pioneer" / "rekordbox",
        Path.home() / "Library" / "Application Support" / "Pioneer" / "rekordboxAgent" / "storage" / "options.json",
    )


def candidate_locations() -> list[Path]:
    """master.db files Rekordbox is likely using, best guess first.

    Rekordbox can keep its library on an external drive; its own settings
    (options.json) say where, so that comes first.
    """
    data_dir, options = _rekordbox_dirs()
    found: list[Path] = []
    try:
        for key, value in json.loads(options.read_text(encoding="utf-8")).get("options", []):
            if key == "db-path" and value:
                found.append(Path(value))
    except (OSError, ValueError, TypeError):
        pass
    found.append(data_dir / "master.db")
    unique: list[Path] = []
    for path in found:
        if path.is_file() and path not in unique:
            unique.append(path)
    return unique


def resolve_master(path: str | Path) -> Path:
    """The master.db a DJ pointed at: the file itself, or a folder holding it
    (the Rekordbox folder, or a drive's PIONEER/Master folder)."""
    target = Path(str(path).strip().strip('"')).expanduser()
    if target.is_dir():
        for option in (target / "master.db", target / "PIONEER" / "Master" / "master.db", target / "Master" / "master.db"):
            if option.is_file():
                return option
        raise FileNotFoundError(f"No master.db in {target}")
    if not target.is_file():
        raise FileNotFoundError(f"Not found: {target}")
    return target


def _source_state(live: Path) -> tuple:
    files = [live] + [Path(f"{live}{suffix}") for suffix in SIDE_FILES]
    return tuple((p.stat().st_size, p.stat().st_mtime_ns) if p.exists() else None for p in files)


def copy_library(live: Path, dest_dir: Path) -> Path:
    """Copy master.db and its -wal/-shm into dest_dir; return the copy.

    Rekordbox may be writing while we copy, so the copy is retried until the
    files didn't change during it. Refuses to copy onto the source.
    """
    live = live.resolve()
    dest_dir = dest_dir.resolve()
    if dest_dir == live.parent:
        raise ValueError("The work folder can't be the Rekordbox folder")
    dest_dir.mkdir(parents=True, exist_ok=True)
    staging = dest_dir / "incoming"
    for _ in range(3):
        if staging.exists():
            shutil.rmtree(staging)
        staging.mkdir()
        before = _source_state(live)
        shutil.copyfile(live, staging / "master.db")
        for suffix in SIDE_FILES:
            side = Path(f"{live}{suffix}")
            if side.exists():
                shutil.copyfile(side, staging / f"master.db{suffix}")
        if _source_state(live) == before:
            break
        time.sleep(0.5)
    for name in ["master.db"] + [f"master.db{s}" for s in SIDE_FILES]:
        (dest_dir / name).unlink(missing_ok=True)
    for item in staging.iterdir():
        item.rename(dest_dir / item.name)
    staging.rmdir()
    return dest_dir / "master.db"


def open_copy(path: Path):
    from sqlcipher3 import dbapi2 as sqlcipher

    conn = sqlcipher.connect(str(path))
    conn.execute(f"PRAGMA key='{master_db_key()}'")
    return conn


@dataclass
class Track:
    id: str
    name: str
    artist: str
    image_path: str
    play_count: int


@dataclass
class Library:
    source: Path
    share_dir: Path
    copied_at: str
    tracks: dict[str, Track] = field(default_factory=dict)
    # (content_id, "YYYY-MM-DD HH:MM:SS" session start, session id)
    plays: list[tuple[str, str, str]] = field(default_factory=list)


def read_library(copy: Path, source: Path) -> Library:
    conn = open_copy(copy)
    try:
        try:
            rows = conn.execute(
                """
                SELECT c.ID, COALESCE(c.Title, ''), COALESCE(a.Name, ''), COALESCE(c.ImagePath, ''),
                  COALESCE(c.DJPlayCount, 0)
                FROM djmdContent c LEFT JOIN djmdArtist a ON a.ID = c.ArtistID
                WHERE COALESCE(c.rb_local_deleted, 0) = 0
                """
            ).fetchall()
        except Exception as exc:  # a wrong file, or a Rekordbox version with another key
            raise ValueError(f"That doesn't look like a Rekordbox 6 or 7 library ({exc})") from exc
        plays = conn.execute(
            """
            SELECT s.ContentID, h.DateCreated, h.ID
            FROM djmdSongHistory s JOIN djmdHistory h ON h.ID = s.HistoryID
            WHERE COALESCE(s.rb_local_deleted, 0) = 0
              AND COALESCE(h.rb_local_deleted, 0) = 0
              AND COALESCE(h.Attribute, 0) = 0
            ORDER BY h.DateCreated, s.TrackNo
            """
        ).fetchall()
    finally:
        conn.close()
    lib = Library(source=source, share_dir=source.parent / "share", copied_at=datetime.now().isoformat(timespec="seconds"))
    for cid, title, artist, image, count in rows:
        try:
            count = max(0, int(count or 0))
        except (TypeError, ValueError):
            count = 0
        lib.tracks[str(cid)] = Track(str(cid), title, artist, image, count)
    lib.plays = [(str(cid), str(at or ""), str(hid)) for cid, at, hid in plays]
    return lib


def load(source: str | Path, dest_dir: Path | None = None) -> Library:
    """Copy the library at source into the work folder and read the copy."""
    live = resolve_master(source)
    dest = dest_dir or work_dir() / "library-copy"
    return read_library(copy_library(live, dest), live)


def cover_copy(lib: Library, content_id: str, dest_dir: Path | None = None) -> Path | None:
    """A copy of a track's cover art in the work folder, or None."""
    track = lib.tracks.get(content_id)
    if not track or not track.image_path:
        return None
    original = lib.share_dir / track.image_path.lstrip("/\\")
    suffix = original.suffix.lower() if original.suffix.lower() in (".jpg", ".jpeg", ".png") else ".jpg"
    dest_dir = dest_dir or work_dir() / "covers"
    dest = dest_dir / f"{content_id}{suffix}"
    if dest.is_file():
        return dest
    if not original.is_file():
        return None
    dest_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(original, dest)
    return dest
