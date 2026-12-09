// Top 10 tracks and artists, for a year (from History) or all time. The same
// rules as the app's wrapped/stats.py: a track with several credited artists
// ("A, B & C feat. D") counts for each of them; artists are matched without
// regard to case and shown with the spelling used on most of their tracks.

const TOP = 10;
const ARTIST_SPLIT = /\s*(?:,|;|&|\bfeat\.?\s|\bft\.?\s|\bfeaturing\s|\s[xX]\s|\bvs\.?\s)\s*/;
const fold = (s) => s.toLowerCase();
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function splitArtists(text) {
  const seen = new Set();
  const names = [];
  for (const part of String(text || "").split(ARTIST_SPLIT)) {
    const name = part.trim();
    if (name && !seen.has(fold(name))) {
      seen.add(fold(name));
      names.push(name);
    }
  }
  return names;
}

/** tracks: [{id, name, artist, has_cover, plays}]. */
export function rank(all) {
  const tracks = all.filter((t) => t.plays > 0);
  const artists = new Map();
  for (const track of tracks) {
    for (const name of splitArtists(track.artist)) {
      const key = fold(name);
      const artist = artists.get(key) || { key, plays: 0, tracks: 0, cover: null, spellings: new Map() };
      artists.set(key, artist);
      artist.spellings.set(name, (artist.spellings.get(name) || 0) + 1);
      artist.plays += track.plays;
      artist.tracks += 1;
      if (track.has_cover && (!artist.cover || track.plays > artist.cover.plays)) artist.cover = { plays: track.plays, id: track.id };
    }
  }
  const topTracks = [...tracks].sort((a, b) => b.plays - a.plays || cmp(fold(a.name || ""), fold(b.name || ""))).slice(0, TOP);
  const topArtists = [...artists.values()].sort((a, b) => b.plays - a.plays || b.tracks - a.tracks || cmp(a.key, b.key)).slice(0, TOP);
  // The most used spelling; on a tie, the one seen first.
  const spelling = (a) => [...a.spellings].reduce((best, s) => (s[1] > best[1] ? s : best))[0];
  return {
    plays: tracks.reduce((n, t) => n + t.plays, 0),
    tracks_played: tracks.length,
    artists_played: artists.size,
    top_tracks: topTracks.map((t, i) => ({ rank: i + 1, id: t.id, name: t.name, artist: t.artist, has_cover: t.has_cover, plays: t.plays })),
    top_artists: topArtists.map((a, i) => ({ rank: i + 1, name: spelling(a), plays: a.plays, tracks: a.tracks, cover_id: a.cover ? a.cover.id : null })),
  };
}

function row(lib, id, plays) {
  const track = lib.tracks.get(id);
  return {
    id,
    name: track ? track.name : "Unknown track",
    artist: track ? track.artist : "",
    has_cover: Boolean(track && track.imagePath && lib.hasCover(id)),
    plays,
  };
}

export function years(lib) {
  return [...new Set(lib.plays.map(([, at]) => at.slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))].sort().reverse();
}

export function forYear(lib, year) {
  const plays = lib.plays.filter(([, at]) => at.startsWith(year));
  const counts = new Map();
  for (const [id] of plays) counts.set(id, (counts.get(id) || 0) + 1);
  const result = rank([...counts].map(([id, n]) => row(lib, id, n)));
  const dates = plays.map(([, at]) => at).sort();
  return {
    ...result,
    period: year,
    source: "history",
    sessions: new Set(plays.map(([, , hid]) => hid)).size,
    from: dates.length ? dates[0].slice(0, 10) : null,
    to: dates.length ? dates[dates.length - 1].slice(0, 10) : null,
  };
}

export function allTime(lib) {
  return { ...rank([...lib.tracks.values()].map((t) => row(lib, t.id, t.playCount))), period: "all", source: "play_count" };
}
