import { downloadWrappedImage } from "./image.js";
import { decryptLibrary, readLibrary } from "./rekordbox.js";
import { allTime, forYear, years } from "./stats.js";
import { pageview, track } from "./analytics.js";

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat();
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const plural = (n, word) => `${number.format(n)} ${word}${n === 1 ? "" : "s"}`;
const day = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

let lib = null; // {tracks, plays, hasCover(id), cover(id) -> Promise<url|null>, withWal, readAt}
let period = null;
let data = null;
const coverUrls = new Map(); // track id -> object URL, for the covers on screen
let attempts = 0; // libraries chosen since the page opened

function status(text) {
  $("status").hidden = !text;
  $("status").textContent = text || "";
}

const isWindows = /Windows/i.test(navigator.userAgent);
const HELP_MAC = `
  <ol>
    <li>Most libraries are in <code>~/Library/Pioneer/rekordbox</code> (the folder with <code>master.db</code> in it).
      Finder hides <code>Library</code>: click <b>Choose your Rekordbox folder</b>, press <kbd>⌘</kbd><kbd>⇧</kbd><kbd>G</kbd>,
      paste <code>~/Library/Pioneer/rekordbox</code>, press Return, then click <b>Upload</b> (or <b>Select</b>).</li>
    <li>If your library is on an external drive, plug it in and choose the <code>PIONEER/Master</code> folder on the drive.</li>
    <li>Not sure which? In Rekordbox, open <b>Preferences → Advanced → Database</b>; it shows where your library is.</li>
  </ol>`;
const HELP_WINDOWS = `
  <ol>
    <li>Most libraries are in <code>%APPDATA%\\Pioneer\\rekordbox</code>
      (<code>C:\\Users\\<i>you</i>\\AppData\\Roaming\\Pioneer\\rekordbox</code>, the folder with <code>master.db</code> in it).
      <code>AppData</code> is hidden: click <b>Choose your Rekordbox folder</b>, paste <code>%APPDATA%\\Pioneer\\rekordbox</code>
      into the address bar, press Enter, then click <b>Upload</b> (or <b>Select Folder</b>).</li>
    <li>If your library is on an external drive, plug it in and choose the <code>PIONEER\\Master</code> folder on the drive.</li>
    <li>Not sure which? In Rekordbox, open <b>Preferences → Advanced → Database</b>; it shows where your library is.</li>
  </ol>`;

function showSetup(error = "") {
  $("wrapped").hidden = true;
  $("setup").hidden = false;
  $("change").hidden = true;
  $("setup-error").hidden = !error;
  $("setup-error").textContent = error;
  $("help-body").innerHTML =
    (isWindows ? HELP_WINDOWS : HELP_MAC) +
    `<p>Choosing just <code>master.db</code> works too: select <code>master.db</code> and <code>master.db-wal</code> together
      to include your latest plays. Cover art needs the whole folder.</p>`;
}

// --- Finding the library in what was chosen ---------------------------------

const clean = (path) => path.replace(/\\/g, "/").replace(/^\/+/, "");
const dirOf = (path) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "");

/** From an <input type=file> list (a folder, or loose files). */
function fromFiles(list) {
  const files = new Map();
  for (const file of list) files.set(clean(file.webkitRelativePath || file.name), file);
  const masters = [...files.keys()].filter((p) => /(^|\/)master\.db$/i.test(p)).sort((a, b) => a.split("/").length - b.split("/").length);
  if (!masters.length) return null;
  const dir = dirOf(masters[0]);
  return {
    db: files.get(masters[0]),
    wal: files.get(`${masters[0]}-wal`) || null,
    cover: async (imagePath) => files.get(`${dir}share/${clean(imagePath)}`) || null,
    folder: Boolean(list[0]?.webkitRelativePath),
  };
}

const entryFile = (entry) => new Promise((resolve, reject) => entry.file(resolve, reject));
const getEntry = (dir, path) =>
  new Promise((resolve) => dir.getFile(path, {}, resolve, () => resolve(null)));

/** From a drag and drop: a folder (read lazily), or loose files. */
async function fromDrop(items) {
  const entries = [...items].map((item) => item.webkitGetAsEntry?.()).filter(Boolean);
  const folder = entries.find((e) => e.isDirectory);
  if (folder) {
    for (const base of ["", "PIONEER/Master/", "Master/"]) {
      const db = await getEntry(folder, `${base}master.db`);
      if (!db) continue;
      const wal = await getEntry(folder, `${base}master.db-wal`);
      return {
        db: await entryFile(db),
        wal: wal ? await entryFile(wal) : null,
        cover: async (imagePath) => {
          const entry = await getEntry(folder, `${base}share/${clean(imagePath)}`);
          return entry ? entryFile(entry) : null;
        },
        folder: true,
      };
    }
    return null;
  }
  const files = await Promise.all(entries.filter((e) => e.isFile).map(entryFile));
  return fromFiles(files);
}

// Why loading failed, as a category (never the file or its contents).
function failure(err) {
  const text = String(err?.message || err);
  if (/isn't a Rekordbox/.test(text)) return "not_rekordbox";
  if (/doesn't look like a Rekordbox/.test(text)) return "unexpected_tables";
  if (err?.name === "NotReadableError" || err?.name === "NotFoundError") return "file_unreadable";
  return "other";
}

async function load(source, method) {
  attempts += 1;
  const attempt = attempts;
  const started = performance.now();
  track("library_chosen", {
    method,
    attempt,
    found_master_db: Boolean(source),
    has_wal: Boolean(source?.wal),
    folder: Boolean(source?.folder),
  });
  if (!source) {
    track("library_failed", { method, attempt, reason: "no_master_db" });
    return showSetup("Couldn't find master.db there. Choose the folder that has master.db in it (see below).");
  }
  $("setup").hidden = true;
  status("Reading your Rekordbox library…");
  try {
    const [db, wal] = await Promise.all([source.db.arrayBuffer(), source.wal?.arrayBuffer()]);
    status("Unlocking it…");
    const bytes = await decryptLibrary(new Uint8Array(db), wal ? new Uint8Array(wal) : null, (done) =>
      status(`Unlocking it… ${Math.round(done * 100)}%`)
    );
    status("Counting your plays…");
    const { tracks, plays } = await readLibrary(bytes);
    for (const url of coverUrls.values()) if (url) URL.revokeObjectURL(url);
    coverUrls.clear();
    lib = {
      tracks,
      plays,
      // Without the folder there are no covers to show.
      hasCover: () => source.folder,
      cover: source.cover,
      withWal: Boolean(source.wal),
      folder: source.folder,
      readAt: new Date(),
    };
    status("");
    period = years(lib)[0] || "all";
    await showWrapped();
    track("wrapped_made", {
      method,
      attempt,
      seconds: Math.round((performance.now() - started) / 100) / 10,
      years: years(lib).length,
      latest_year: years(lib)[0] || null,
      has_history: lib.plays.length > 0,
      has_wal: lib.withWal,
      covers_shown: coverUrls.size > 0 && [...coverUrls.values()].some(Boolean),
    });
  } catch (err) {
    console.error(err);
    track("library_failed", { method, attempt, reason: failure(err), error: err?.name || "Error" });
    status("");
    showSetup(err.message || String(err));
  }
}

// --- Showing it ---------------------------------------------------------------

/** Object URLs for the covers of the given track ids (null where there's none). */
async function loadCovers(ids) {
  await Promise.all(
    ids
      .filter((id) => id && !coverUrls.has(id))
      .map(async (id) => {
        const track = lib.tracks.get(id);
        const file = track?.imagePath ? await lib.cover(track.imagePath).catch(() => null) : null;
        coverUrls.set(id, file ? URL.createObjectURL(file) : null);
      })
  );
}
const coverUrl = (id) => (id && coverUrls.get(id)) || null;

function tabs() {
  const options = [...years(lib).map((y) => [y, y]), ["all", "All time"]];
  $("tabs").innerHTML = options
    .map(([value, label]) => `<button type="button" role="tab" data-period="${value}" aria-selected="${value === period}">${label}</button>`)
    .join("");
}

function row(item, artists) {
  const src = coverUrl(artists ? item.cover_id : item.has_cover ? item.id : null) || "star-cover.png";
  return `<li><span class="rank">${item.rank}</span><img src="${esc(src)}" alt="" onerror="this.onerror=null;this.src='star-cover.png'">
    <span class="name"><span>${esc(item.name || "Untitled")}</span><small>${esc(artists ? plural(item.tracks, "track") : item.artist || "Unknown artist")}</small></span>
    <span class="plays">${plural(item.plays, "play")}</span></li>`;
}

async function showWrapped() {
  $("setup").hidden = true;
  $("wrapped").hidden = false;
  $("change").hidden = false;
  tabs();
  const yearly = period !== "all";
  data = yearly ? forYear(lib, period) : allTime(lib);
  await loadCovers([...data.top_tracks.map((t) => (t.has_cover ? t.id : null)), ...data.top_artists.map((a) => a.cover_id)]);
  const label = yearly ? period : "all time";
  const [track] = data.top_tracks;
  const [artist] = data.top_artists;
  document.querySelectorAll("[data-export]").forEach((b) => (b.disabled = !data.plays));
  if (!data.plays) {
    $("content").innerHTML = `<p class="status">No plays ${yearly ? `in ${period}` : "yet"}.</p>`;
    $("note").textContent = "";
    return;
  }
  $("content").innerHTML = `
    <header class="hero">
      <p class="kicker">Star DJ Wrapped · ${esc(label)}</p>
      <h1>${yearly ? `In ${period} you played` : "You've played"} <strong>${esc(artist.name)}</strong> ${plural(artist.plays, "time")},
        and <strong>${esc(track.name)}</strong> more than anything else.</h1>
      <dl class="stats">
        <div><dt>Plays</dt><dd>${number.format(data.plays)}</dd></div>
        ${data.sessions ? `<div><dt>Sessions</dt><dd>${number.format(data.sessions)}</dd></div>` : ""}
        <div><dt>Tracks played</dt><dd>${number.format(data.tracks_played)}</dd></div>
        <div><dt>Artists</dt><dd>${number.format(data.artists_played)}</dd></div>
      </dl>
    </header>
    <div class="lists">
      <div class="list"><h2>Top tracks</h2><ol>${data.top_tracks.map((t) => row(t, false)).join("")}</ol></div>
      <div class="list artists"><h2>Top artists</h2><ol>${data.top_artists.map((a) => row(a, true)).join("")}</ol></div>
    </div>`;
  const read = `Read ${lib.readAt.toLocaleString()}.`;
  const missing = lib.withWal ? "" : " Your latest plays may be missing: choose master.db-wal too, or the whole folder.";
  $("note").textContent =
    (yearly
      ? `From Rekordbox's History: ${plural(data.sessions, "session")}, ${day(data.from)} to ${day(data.to)}. ${read}`
      : `From Rekordbox's play counts, every play ever. ${read}`) + (lib.folder ? "" : missing);
}

$("tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-period]");
  if (!button) return;
  period = button.dataset.period;
  track("tab_switched", { period: period === "all" ? "all_time" : "year" });
  showWrapped();
});

document.querySelectorAll("[data-export]").forEach((button) =>
  button.addEventListener("click", async () => {
    if (!data?.plays) return;
    button.disabled = true;
    track("image_saved", { kind: button.dataset.export, period: period === "all" ? "all_time" : "year" });
    try {
      await downloadWrappedImage(data, { kind: button.dataset.export, label: period === "all" ? "All time" : period, period, coverUrl });
    } finally {
      button.disabled = false;
    }
  })
);

$("pick-folder").addEventListener("click", () => $("folder").click());
$("pick-files").addEventListener("click", () => $("files").click());
for (const id of ["folder", "files"]) {
  $(id).addEventListener("change", (event) => {
    const list = [...event.target.files];
    event.target.value = "";
    if (list.length) load(fromFiles(list), id === "folder" ? "folder" : "files");
  });
}

const drop = $("drop");
document.addEventListener("dragover", (event) => {
  event.preventDefault();
  if (!$("setup").hidden) drop.classList.add("over");
});
document.addEventListener("dragleave", (event) => {
  if (!event.relatedTarget) drop.classList.remove("over");
});
document.addEventListener("drop", async (event) => {
  event.preventDefault();
  drop.classList.remove("over");
  if ($("setup").hidden) return;
  load(await fromDrop(event.dataTransfer.items), "drop");
});

$("change").addEventListener("click", () => {
  track("change_library_clicked");
  showSetup();
});
$("pick-folder").addEventListener("click", () => track("picker_opened", { method: "folder" }));
$("pick-files").addEventListener("click", () => track("picker_opened", { method: "files" }));
document.querySelectorAll("[data-track]").forEach((link) => link.addEventListener("click", () => track(link.dataset.track)));

showSetup();
pageview();
