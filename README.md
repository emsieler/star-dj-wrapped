# Star DJ Wrapped

Your DJ year, wrapped: your top 10 tracks and top 10 artists from Rekordbox,
for any year or all time, with iPhone-sized images to share.

## Use it in your browser

**[emsieler.github.io/star-dj-wrapped](https://emsieler.github.io/star-dj-wrapped/)**:
nothing to install. Choose your Rekordbox folder (the one with `master.db` in
it) and your Wrapped appears. It all happens in your browser tab: your library
is decrypted and read in memory, it's never uploaded, and your files are never
changed. Works in Chrome, Edge, Safari and Firefox.

The website counts anonymous usage with [PostHog](https://posthog.com) to see
whether it works for people: page visits, whether loading a library worked
(or why not, as a category like "not a Rekordbox library"), and whether a
Wrapped was made and an image saved. It never sends anything from your
library (no track or artist names, play counts, file names or paths), sets no
cookies, and sends nothing if your browser asks sites not to track you. See
`docs/analytics.js`. The apps send nothing.

**Website or app?** The website can't look around your computer, so you have
to find and choose your Rekordbox folder yourself (the page shows where it
usually is). The app finds your library automatically, even on an external
drive.

Or download the app. It makes a copy of your library (`master.db`) and works
only from that copy, never the real one (see [Your library is safe](#your-library-is-safe)):

## Download

Get the latest version from **[Releases](https://github.com/emsieler/star-dj-wrapped/releases/latest)**
(copies are also in the [`release/`](release/) folder). Nothing else to install.

- **Mac with Apple Silicon (M1 or newer):** `Star-DJ-Wrapped-Mac-Apple-Silicon.zip`.
- **Mac with Intel:** `Star-DJ-Wrapped-Mac-Intel.zip`.

  Not sure which Mac you have? Apple menu → **About This Mac**: "Chip: Apple M…" is
  Apple Silicon, "Processor: …Intel…" is Intel. Unzip it and open *Star DJ Wrapped*.
- **Windows:** `Star-DJ-Wrapped-Windows.exe`. Double-click it.

It opens in your web browser. Choose your Rekordbox library (it's usually
found for you), click **Make my Wrapped**, then pick a year or *All time*.
**Save for iPhone** downloads a 1170 × 2532 image of your top tracks or top
artists. Click **Quit** when you're done (or just close the tab; the app
stops by itself a few minutes later).

### Where's my Rekordbox library?

Usually you don't need to know: Star DJ Wrapped reads Rekordbox's own settings
and finds it, even on an external drive. If it can't:

- **Mac:** `~/Library/Pioneer/rekordbox/master.db`. Finder hides `Library`; in
  the Browse window press ⌘⇧G and paste `~/Library/Pioneer/rekordbox`.
- **Windows:** `%APPDATA%\Pioneer\rekordbox\master.db`
  (`C:\Users\you\AppData\Roaming\Pioneer\rekordbox`). Paste
  `%APPDATA%\Pioneer\rekordbox` into the Browse window's address bar.
- **On a drive:** plug it in; it's `PIONEER/Master/master.db` on the drive.
- **Still not sure?** In Rekordbox, **Preferences → Advanced → Database** shows
  where your library is.

Rekordbox 6 and 7 only.

### The first time you open it

The app isn't signed with an Apple or Microsoft developer certificate, so your
computer will ask before opening it:

- **Mac:** right-click (or Control-click) *Star DJ Wrapped* and choose
  **Open**, then click **Open** again. You only need to do this once.
  If there's no Open button (newer macOS versions), open **System Settings →
  Privacy & Security**, scroll down and click **Open Anyway** next to
  *Star DJ Wrapped*.
- **Windows:** if SmartScreen says "Windows protected your PC", click **More
  info**, then **Run anyway**.

## Your library is safe

Star DJ Wrapped never changes your Rekordbox library. It copies `master.db`
(and its `-wal` / `-shm` files) into its own folder and reads only that copy;
cover art is copied there too before it's shown. Nothing leaves your computer:
the app runs a small web page on `127.0.0.1` that only your own browser can
reach.

Its folder:

- Mac: `~/Library/Application Support/Star DJ Wrapped`
- Windows: `%LOCALAPPDATA%\Star DJ Wrapped`

Delete it any time.

## Where the numbers come from

- **A year** comes from Rekordbox's **History**: every play in every session
  that year. Plays only count if Rekordbox recorded them (playing from
  Rekordbox, or CDJ history imported into Rekordbox).
- **All time** uses each track's Rekordbox **play count**.
- A track with several artists ("A, B & C feat. D") counts for each artist.

Works with Rekordbox 6 and 7. Your library can be on your computer or on a
drive (`PIONEER/Master/master.db`).

## Building it yourself

Needs Python 3.11 or newer.

- Mac: `scripts/build_mac.sh` → `release/Star-DJ-Wrapped-Mac-Apple-Silicon.zip`
  (or `-Intel.zip`) for this Mac. For Intel on an Apple Silicon Mac, use a python.org Python (it
  includes Intel code) under Rosetta:
  `PYTHON=/Library/Frameworks/Python.framework/Versions/3.12/bin/python3.12 scripts/build_mac.sh x86_64`
- Windows (PowerShell): `powershell -ExecutionPolicy Bypass -File scripts\build_windows.ps1`
  → `release\Star-DJ-Wrapped-Windows.exe`. GitHub also builds it: run the
  *Windows build* workflow in the Actions tab (it runs on every new release too)
  and it's attached to the latest release.

Both scripts set up a virtual environment, run the tests, and package the app with
PyInstaller (`star_dj_wrapped.spec`). To run from source instead:

```
python -m venv .venv
.venv/bin/pip install -r requirements.txt   # Windows: .venv\Scripts\pip
.venv/bin/python main.py
```

Tests: `.venv/bin/python -m pytest -q tests`.

The website is the `docs/` folder, served by GitHub Pages. It shares
`image.js`, `style.css` and the logos with the app (`wrapped/web/`): copy them
across when they change (a test checks). To try it locally:
`python3 -m http.server -d docs 8765`, then open http://127.0.0.1:8765.

Settings for testing: `STAR_DJ_WRAPPED_HOME` (work folder),
`STAR_DJ_WRAPPED_PORT`, and `STAR_DJ_WRAPPED_NO_OPEN=1` (don't open a browser).

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the open-source code it uses.

## License

MIT. See [LICENSE](LICENSE).
