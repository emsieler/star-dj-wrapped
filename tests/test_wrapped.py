from __future__ import annotations

import hashlib
import json
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest
from sqlcipher3 import dbapi2 as sqlcipher

from wrapped import rekordbox, server, stats
from wrapped.key import master_db_key


def make_library(folder: Path) -> Path:
    """A tiny encrypted Rekordbox library in folder/master.db, with cover art in folder/share."""
    folder.mkdir(parents=True, exist_ok=True)
    db = folder / "master.db"
    conn = sqlcipher.connect(str(db))
    conn.execute(f"PRAGMA key='{master_db_key()}'")
    conn.executescript(
        """
        CREATE TABLE djmdArtist (ID TEXT PRIMARY KEY, Name TEXT);
        CREATE TABLE djmdContent (ID TEXT PRIMARY KEY, Title TEXT, ArtistID TEXT, ImagePath TEXT,
          DJPlayCount INTEGER, rb_local_deleted INTEGER DEFAULT 0);
        CREATE TABLE djmdHistory (ID TEXT PRIMARY KEY, Name TEXT, Attribute INTEGER, DateCreated TEXT,
          rb_local_deleted INTEGER DEFAULT 0);
        CREATE TABLE djmdSongHistory (ID TEXT PRIMARY KEY, HistoryID TEXT, ContentID TEXT, TrackNo INTEGER,
          rb_local_deleted INTEGER DEFAULT 0);
        INSERT INTO djmdArtist VALUES ('a1', 'GRRL'), ('a2', 'Ninajirachi & GRRL'), ('a3', 'grrl');
        INSERT INTO djmdContent VALUES
          ('c1', 'Honeybee', 'a1', '/PIONEER/Artwork/x/honeybee.jpg', 54, 0),
          ('c2', 'Collab', 'a2', '', 7, 0),
          ('c3', 'Leafhopper', 'a3', '', 3, 0),
          ('c4', 'Deleted', 'a1', '', 99, 1);
        INSERT INTO djmdHistory VALUES
          ('f1', '2026', 1, '2026-01-01 00:00:00', 0),
          ('h1', 'HISTORY 2026-03-01', 0, '2026-03-01 21:00:00', 0),
          ('h2', 'HISTORY 2026-05-02', 0, '2026-05-02 20:00:00', 0),
          ('h3', 'HISTORY 2025-12-31', 0, '2025-12-31 23:00:00', 0);
        INSERT INTO djmdSongHistory VALUES
          ('s1', 'h1', 'c2', 1, 0), ('s2', 'h1', 'c2', 2, 0), ('s3', 'h2', 'c1', 1, 0),
          ('s4', 'h2', 'c3', 2, 1), ('s5', 'h3', 'c1', 1, 0);
        """
    )
    conn.commit()
    conn.close()
    art = folder / "share" / "PIONEER" / "Artwork" / "x"
    art.mkdir(parents=True)
    (art / "honeybee.jpg").write_bytes(b"\xff\xd8\xff fake jpeg")
    return db


def digest(folder: Path) -> dict[str, tuple[str, int]]:
    return {
        str(p.relative_to(folder)): (hashlib.sha256(p.read_bytes()).hexdigest(), p.stat().st_mtime_ns)
        for p in sorted(folder.rglob("*")) if p.is_file()
    }


@pytest.fixture
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("STAR_DJ_WRAPPED_HOME", str(tmp_path / "work"))
    return tmp_path


def test_split_artists():
    assert stats.split_artists("A, B & C feat. D x E vs. F ft. G; a") == ["A", "B", "C", "D", "E", "F", "G"]
    assert stats.split_artists("Charli XCX") == ["Charli XCX"]


def test_reads_a_copy_and_never_changes_the_library(home):
    source = home / "rekordbox"
    make_library(source)
    before = digest(source)

    lib = rekordbox.load(source)  # the folder works as well as master.db itself
    assert lib.source == (source / "master.db")
    assert (home / "work" / "library-copy" / "master.db").is_file()
    cover = rekordbox.cover_copy(lib, "c1")
    assert cover is not None and cover.parent == home / "work" / "covers"

    assert digest(source) == before


def test_a_year_comes_from_history_and_all_time_from_play_counts(home):
    lib = rekordbox.load(make_library(home / "rekordbox"))
    assert stats.years(lib) == ["2026", "2025"]

    year = stats.for_year(lib, "2026")
    assert [(t["name"], t["plays"]) for t in year["top_tracks"]] == [("Collab", 2), ("Honeybee", 1)]
    # GRRL and grrl are one artist; Collab counts for Ninajirachi and GRRL.
    assert {a["name"]: a["plays"] for a in year["top_artists"]} == {"GRRL": 3, "Ninajirachi": 2}
    assert (year["sessions"], year["from"], year["to"]) == (2, "2026-03-01", "2026-05-02")

    every = stats.all_time(lib)
    assert [(t["name"], t["plays"]) for t in every["top_tracks"]] == [("Honeybee", 54), ("Collab", 7), ("Leafhopper", 3)]
    assert every["top_artists"][0] == {"rank": 1, "name": "GRRL", "plays": 64, "tracks": 3, "cover_id": "c1"}


def test_a_wrong_file_is_refused(home):
    bogus = home / "not-rekordbox" / "master.db"
    bogus.parent.mkdir()
    bogus.write_bytes(b"hello")
    with pytest.raises(ValueError, match="Rekordbox"):
        rekordbox.load(bogus)
    with pytest.raises(FileNotFoundError):
        rekordbox.load(home / "nowhere")


def test_server_loads_a_library_and_serves_wrapped(home):
    source = make_library(home / "rekordbox")
    ready = threading.Event()
    urls = []
    thread = threading.Thread(
        target=server.serve, kwargs={"on_ready": lambda url: (urls.append(url), ready.set())}, daemon=True
    )
    thread.start()
    ready.wait(5)
    base = urls[0]

    def call(path, body=None, origin=None):
        req = urllib.request.Request(base + path.lstrip("/"), data=None if body is None else json.dumps(body).encode())
        if body is not None:
            req.add_header("Content-Type", "application/json")
        if origin:
            req.add_header("Origin", origin)
        with urllib.request.urlopen(req) as res:
            return json.loads(res.read())

    assert urllib.request.urlopen(base).read().startswith(b"<!doctype html>")
    assert urllib.request.urlopen(base + "app.js").headers["Content-Type"].startswith("text/javascript")
    state = call("/api/load", {"path": str(source)})
    assert state["loaded"] and state["years"] == ["2026", "2025"]
    assert call("/api/wrapped?period=2026")["top_tracks"][0]["name"] == "Collab"
    assert call("/api/wrapped?period=all")["plays"] == 64
    assert urllib.request.urlopen(base + "api/cover/c1").read().startswith(b"\xff\xd8")
    # Another website can't drive it.
    with pytest.raises(urllib.error.HTTPError) as refused:
        call("/api/load", {"path": str(source)}, origin="https://example.com")
    assert refused.value.code == 403
    call("/api/quit", {})
    thread.join(5)
    assert not thread.is_alive()


def test_website_shares_the_apps_page_files():
    """docs/ (the website) uses copies of these; keep them the same."""
    root = Path(__file__).resolve().parent.parent
    for name in ("image.js", "style.css", "star-logo.png", "star-cover.png"):
        assert (root / "docs" / name).read_bytes() == (root / "wrapped" / "web" / name).read_bytes(), name


def test_website_uses_the_same_key():
    """docs/rekordbox.js carries the same obfuscated key as wrapped/key.py."""
    from wrapped import key

    text = (Path(__file__).resolve().parent.parent / "docs" / "rekordbox.js").read_text()
    assert f'const BLOB = "{key._BLOB.decode()}";' in text
    assert f'const BLOB_KEY = "{key._BLOB_KEY.decode()}";' in text
