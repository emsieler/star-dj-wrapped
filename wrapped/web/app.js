import { downloadWrappedImage } from "./image.js";

const $ = (id) => document.getElementById(id);
const number = new Intl.NumberFormat();
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const plural = (n, word) => `${number.format(n)} ${word}${n === 1 ? "" : "s"}`;
const day = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "");

let state = null;
let period = null;
let data = null;

async function api(path, options = {}) {
  const res = await fetch(path, {
    method: options.json !== undefined || options.post ? "POST" : "GET",
    headers: options.json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: options.json !== undefined ? JSON.stringify(options.json) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || "Something went wrong");
  return body;
}

function status(text) {
  $("status").hidden = !text;
  $("status").textContent = text || "";
}

const HELP = {
  mac: `
    <ol>
      <li>Most libraries are <code>master.db</code> in <code>~/Library/Pioneer/rekordbox</code>.
        <b>Browse…</b> opens that folder for you: choose <code>master.db</code>.</li>
      <li>If your library is on an external drive, plug the drive in. It's
        <code>PIONEER/Master/master.db</code> on the drive, e.g. <code>/Volumes/MY_USB/PIONEER/Master/master.db</code>.</li>
      <li>Not sure which? In Rekordbox, open <b>Preferences → Advanced → Database</b>; it shows where your library is.</li>
    </ol>
    <p>Finder hides the <code>Library</code> folder. In the Browse window, press <kbd>⌘</kbd><kbd>⇧</kbd><kbd>G</kbd>,
      paste <code>~/Library/Pioneer/rekordbox</code> and press Return. You can also paste the path (or the folder) into
      the box above.</p>`,
  windows: `
    <ol>
      <li>Most libraries are <code>master.db</code> in <code>%APPDATA%\\Pioneer\\rekordbox</code>
        (that's <code>C:\\Users\\<i>you</i>\\AppData\\Roaming\\Pioneer\\rekordbox</code>).
        <b>Browse…</b> opens that folder for you: choose <code>master.db</code>.</li>
      <li>If your library is on an external drive, plug the drive in. It's
        <code>PIONEER\\Master\\master.db</code> on the drive, e.g. <code>E:\\PIONEER\\Master\\master.db</code>.</li>
      <li>Not sure which? In Rekordbox, open <b>Preferences → Advanced → Database</b>; it shows where your library is.</li>
    </ol>
    <p><code>AppData</code> is a hidden folder. In the Browse window, paste <code>%APPDATA%\\Pioneer\\rekordbox</code>
      into the address bar and press Enter. You can also paste the path (or the folder) into the box above.</p>`,
};

function showSetup(error = "") {
  $("wrapped").hidden = true;
  $("setup").hidden = false;
  $("change").hidden = true;
  $("refresh").hidden = true;
  $("setup-error").hidden = !error;
  $("setup-error").textContent = error;
  const found = state?.locations || [];
  $("found").innerHTML = found
    .map(
      (path, i) => `<button type="button" data-path="${esc(path)}"><b>${i === 0 ? "Found your Rekordbox library" : "Also found"}</b><small>${esc(path)}</small></button>`
    )
    .join("");
  if (found.length && !$("path").value) $("path").value = found[0];
  $("missing").hidden = found.length > 0;
  $("help-body").innerHTML =
    (HELP[state?.platform] || HELP.mac + HELP.windows) +
    "<p>Star DJ Wrapped works with Rekordbox 6 and 7. Rekordbox 5 and older aren't supported.</p>";
  // Open the steps straight away when the library wasn't found, or didn't load.
  $("help").open = !found.length || Boolean(error);
}

async function load(path) {
  if (!path) return showSetup("Choose your Rekordbox library first.");
  $("setup").hidden = true;
  status("Copying your Rekordbox library and reading the copy…");
  try {
    state = await api("/api/load", { json: { path } });
    status("");
    period = state.years[0] || "all";
    showWrapped();
  } catch (err) {
    status("");
    showSetup(err.message);
  }
}

function tabs() {
  const options = [...state.years.map((y) => [y, y]), ["all", "All time"]];
  $("tabs").innerHTML = options
    .map(([value, label]) => `<button type="button" role="tab" data-period="${value}" aria-selected="${value === period}">${label}</button>`)
    .join("");
}

function row(item, artists) {
  const id = artists ? item.cover_id : item.has_cover ? item.id : null;
  const src = id ? `/api/cover/${encodeURIComponent(id)}` : "/star-cover.png";
  return `<li><span class="rank">${item.rank}</span><img src="${src}" alt="" onerror="this.onerror=null;this.src='/star-cover.png'">
    <span class="name"><span>${esc(item.name || "Untitled")}</span><small>${esc(artists ? plural(item.tracks, "track") : item.artist || "Unknown artist")}</small></span>
    <span class="plays">${plural(item.plays, "play")}</span></li>`;
}

async function showWrapped() {
  $("setup").hidden = true;
  $("wrapped").hidden = false;
  $("change").hidden = false;
  $("refresh").hidden = false;
  tabs();
  $("content").innerHTML = "";
  data = await api(`/api/wrapped?period=${period}`);
  const yearly = period !== "all";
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
  $("note").textContent = yearly
    ? `From Rekordbox's History: ${plural(data.sessions, "session")}, ${day(data.from)} to ${day(data.to)}. Read from a copy made ${new Date(state.copied_at).toLocaleString()}.`
    : `From Rekordbox's play counts, every play ever. Read from a copy made ${new Date(state.copied_at).toLocaleString()}.`;
}

$("tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-period]");
  if (!button) return;
  period = button.dataset.period;
  showWrapped();
});

document.querySelectorAll("[data-export]").forEach((button) =>
  button.addEventListener("click", async () => {
    if (!data?.plays) return;
    button.disabled = true;
    try {
      await downloadWrappedImage(data, {
        kind: button.dataset.export,
        label: period === "all" ? "All time" : period,
        period,
      });
    } finally {
      button.disabled = false;
    }
  })
);

$("found").addEventListener("click", (event) => {
  const button = event.target.closest("[data-path]");
  if (button) $("path").value = button.dataset.path;
});
$("pick-form").addEventListener("submit", (event) => {
  event.preventDefault();
  load($("path").value.trim());
});
$("browse").addEventListener("click", async () => {
  const { path } = await api("/api/pick", { post: true });
  if (path) $("path").value = path;
});
$("change").addEventListener("click", () => showSetup());
$("rescan").addEventListener("click", async () => {
  state = { ...state, ...(await api("/api/state")) };
  showSetup();
});
$("refresh").addEventListener("click", () => load(state.source));
$("quit").addEventListener("click", async () => {
  await api("/api/quit", { post: true }).catch(() => {});
  document.body.innerHTML = '<p class="status">Star DJ Wrapped has quit. You can close this tab.</p>';
});

// Tell the app this page is open; it quits a few minutes after the last tab closes.
const ping = () => api("/api/ping", { post: true }).catch(() => {});
ping();
setInterval(ping, 20000);

state = await api("/api/state");
showSetup();
