"""Top 10 tracks and artists, for a year (from History) or all time.

A track with several credited artists ("A, B & C feat. D") counts for each of
them. Artists are matched without regard to case, and shown with the spelling
used on most of their tracks.
"""
from __future__ import annotations

import re
from collections import Counter, defaultdict

from .rekordbox import Library

TOP = 10
_ARTIST_SPLIT = re.compile(r"\s*(?:,|;|&|\bfeat\.?\s|\bft\.?\s|\bfeaturing\s|\s[xX]\s|\bvs\.?\s)\s*")


def split_artists(text: str) -> list[str]:
    seen: set[str] = set()
    names = []
    for part in _ARTIST_SPLIT.split(text or ""):
        name = part.strip()
        if name and name.casefold() not in seen:
            seen.add(name.casefold())
            names.append(name)
    return names


def rank(tracks: list[dict]) -> dict:
    """tracks: {"id", "name", "artist", "has_cover", "plays"}."""
    tracks = [t for t in tracks if t["plays"] > 0]
    artists: dict[str, dict] = {}
    spellings: dict[str, Counter] = defaultdict(Counter)
    for track in tracks:
        for name in split_artists(track["artist"]):
            key = name.casefold()
            spellings[key][name] += 1
            artist = artists.setdefault(key, {"plays": 0, "tracks": 0, "cover": None})
            artist["plays"] += track["plays"]
            artist["tracks"] += 1
            if track["has_cover"] and (artist["cover"] is None or track["plays"] > artist["cover"][0]):
                artist["cover"] = (track["plays"], track["id"])
    top_tracks = sorted(tracks, key=lambda t: (-t["plays"], (t["name"] or "").casefold()))[:TOP]
    top_artists = sorted(artists.items(), key=lambda item: (-item[1]["plays"], -item[1]["tracks"], item[0]))[:TOP]
    return {
        "plays": sum(t["plays"] for t in tracks),
        "tracks_played": len(tracks),
        "artists_played": len(artists),
        "top_tracks": [
            {"rank": i, "id": t["id"], "name": t["name"], "artist": t["artist"], "has_cover": t["has_cover"], "plays": t["plays"]}
            for i, t in enumerate(top_tracks, 1)
        ],
        "top_artists": [
            {
                "rank": i,
                "name": spellings[key].most_common(1)[0][0],
                "plays": a["plays"],
                "tracks": a["tracks"],
                "cover_id": a["cover"][1] if a["cover"] else None,
            }
            for i, (key, a) in enumerate(top_artists, 1)
        ],
    }


def _row(lib: Library, cid: str, plays: int) -> dict:
    track = lib.tracks.get(cid)
    return {
        "id": cid,
        "name": track.name if track else "Unknown track",
        "artist": track.artist if track else "",
        "has_cover": bool(track and track.image_path),
        "plays": plays,
    }


def years(lib: Library) -> list[str]:
    return sorted({at[:4] for _, at, _ in lib.plays if at[:4].isdigit()}, reverse=True)


def for_year(lib: Library, year: str) -> dict:
    counts = Counter(cid for cid, at, _ in lib.plays if at.startswith(year))
    result = rank([_row(lib, cid, n) for cid, n in counts.items()])
    dates = sorted(at for _, at, _ in lib.plays if at.startswith(year))
    result.update(
        {
            "period": year,
            "source": "history",
            "sessions": len({hid for _, at, hid in lib.plays if at.startswith(year)}),
            "from": dates[0][:10] if dates else None,
            "to": dates[-1][:10] if dates else None,
        }
    )
    return result


def all_time(lib: Library) -> dict:
    result = rank([_row(lib, cid, t.play_count) for cid, t in lib.tracks.items()])
    result.update({"period": "all", "source": "play_count"})
    return result
