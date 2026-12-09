// Phone-sized PNGs of Star DJ Wrapped's top tracks or top artists, drawn on a
// canvas in the browser so they can be shared to a phone. 390 x 844 points at
// 3x, the size of an iPhone screen (1170 x 2532 pixels).

export const PHONE = { width: 390, height: 844, scale: 3 };

const FONT = '"Helvetica Neue", Helvetica, Arial, sans-serif';
const COLORS = { bg: "#0b0b0f", text: "#f4f1ea", muted: "#9a958c", line: "#2a2a36", rowLine: "#22222c", accent: "#ff4d8d", mint: "#7cffd4" };
const number = new Intl.NumberFormat("en-US");

/** The file name for a download, e.g. star-dj-wrapped-2026-top-tracks.png. */
export function imageFileName(kind, period) {
  return `star-dj-wrapped-${period === "all" ? "all-time" : period}-top-${kind}.png`;
}

/** The text cut to fit maxWidth, ending in "…" when it had to be cut. */
export function fitText(measure, text, maxWidth) {
  const value = String(text ?? "");
  if (measure(value) <= maxWidth) return value;
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (measure(`${value.slice(0, mid).trimEnd()}…`) <= maxWidth) low = mid;
    else high = mid - 1;
  }
  return `${value.slice(0, low).trimEnd()}…`;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

const apiCover = (id) => `/api/cover/${encodeURIComponent(id)}`;

async function coverFor(id, fallback, coverUrl) {
  const src = id && coverUrl(id);
  return (src && (await loadImage(src))) || fallback;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawCover(ctx, img, x, y, size, round) {
  ctx.save();
  roundRect(ctx, x, y, size, size, round ? size / 2 : 7);
  ctx.fillStyle = "#1f1f2a";
  ctx.fill();
  ctx.clip();
  if (img) {
    // Fill the square, cropping the longer side, like object-fit: cover.
    const side = Math.min(img.naturalWidth, img.naturalHeight) || 1;
    ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, x, y, size, size);
  }
  ctx.restore();
}

function drawBackground(ctx, { width, height }) {
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, width, height);
  const base = ctx.createLinearGradient(0, 0, width * 0.35, height);
  base.addColorStop(0, "#24102a");
  base.addColorStop(0.55, COLORS.bg);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);
  for (const [x, y, r, color] of [
    [width, 0, width * 0.75, "rgba(124, 255, 212, 0.28)"],
    [0, height, width * 1.2, "rgba(255, 77, 141, 0.42)"],
  ]) {
    const glow = ctx.createRadialGradient(x, y, 0, x, y, r);
    glow.addColorStop(0, color);
    glow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
  }
}

/**
 * Draw the image. data is a /api/wrapped answer; kind is "tracks" or
 * "artists"; label is the period shown, e.g. "2026" or "All time".
 * Returns the canvas.
 */
export async function renderWrappedImage(data, { kind, label, coverUrl = apiCover }) {
  const { width, height, scale } = PHONE;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.textBaseline = "alphabetic";

  const artists = kind === "artists";
  const items = (artists ? data.top_artists : data.top_tracks) || [];
  const [logo, fallback] = await Promise.all([loadImage("star-logo.png"), loadImage("star-cover.png")]);
  const covers = await Promise.all(
    items.map((item) => coverFor(artists ? item.cover_id : item.has_cover ? item.id : null, fallback, coverUrl))
  );

  drawBackground(ctx, PHONE);

  // Heading.
  const left = 24;
  if (logo) ctx.drawImage(logo, left, 62, 20, 20);
  ctx.font = `700 11px ${FONT}`;
  ctx.letterSpacing = "1.8px";
  ctx.fillStyle = COLORS.mint;
  ctx.fillText(`STAR DJ WRAPPED · ${String(label).toUpperCase()}`, left + 28, 77);
  ctx.letterSpacing = "-1.9px";
  ctx.font = `600 38px ${FONT}`;
  ctx.fillStyle = COLORS.text;
  ctx.fillText("Your top ", left, 132);
  ctx.fillStyle = COLORS.accent;
  ctx.fillText(artists ? "artists" : "tracks", left + ctx.measureText("Your top ").width, 132);
  ctx.letterSpacing = "0px";
  ctx.font = `400 13px ${FONT}`;
  ctx.fillStyle = COLORS.muted;
  const total = artists ? data.artists_played : data.tracks_played;
  const sessions = data.sessions ? ` · ${number.format(data.sessions)} sessions` : "";
  ctx.fillText(`${number.format(data.plays)} plays across ${number.format(total)} ${kind}${sessions}`, left, 158);

  // The list.
  const panel = { x: 16, y: 178, w: width - 32, rowH: 56 };
  const panelH = items.length * panel.rowH + 8;
  roundRect(ctx, panel.x, panel.y, panel.w, panelH, 22);
  ctx.fillStyle = "rgba(20, 20, 28, 0.82)";
  ctx.fill();
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 1;
  ctx.stroke();

  items.forEach((item, index) => {
    const top = panel.y + 4 + index * panel.rowH;
    const mid = top + panel.rowH / 2;
    if (index) {
      ctx.fillStyle = COLORS.rowLine;
      ctx.fillRect(panel.x + 14, top, panel.w - 28, 1);
    }
    ctx.font = `700 16px ${FONT}`;
    ctx.textAlign = "right";
    ctx.fillStyle = index === 0 ? COLORS.accent : COLORS.muted;
    ctx.fillText(String(item.rank), panel.x + 36, mid + 6);
    ctx.textAlign = "left";

    const coverX = panel.x + 48;
    drawCover(ctx, covers[index], coverX, mid - 22, 44, artists);
    if (index === 0) {
      ctx.save();
      roundRect(ctx, coverX - 1, mid - 23, 46, 46, artists ? 23 : 8);
      ctx.strokeStyle = COLORS.accent;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    const playsRight = panel.x + panel.w - 14;
    const textX = coverX + 56;
    const textMax = playsRight - 48 - textX;
    ctx.font = `600 15px ${FONT}`;
    ctx.fillStyle = COLORS.text;
    ctx.fillText(fitText((t) => ctx.measureText(t).width, item.name || "Untitled", textMax), textX, mid - 3);
    ctx.font = `400 12px ${FONT}`;
    ctx.fillStyle = COLORS.muted;
    const sub = artists ? `${number.format(item.tracks)} tracks` : item.artist || "Unknown artist";
    ctx.fillText(fitText((t) => ctx.measureText(t).width, sub, textMax), textX, mid + 14);

    ctx.textAlign = "right";
    ctx.font = `700 15px ${FONT}`;
    ctx.fillStyle = COLORS.text;
    ctx.fillText(number.format(item.plays), playsRight, mid - 1);
    ctx.font = `500 10px ${FONT}`;
    ctx.letterSpacing = "0.6px";
    ctx.fillStyle = COLORS.muted;
    ctx.fillText("PLAYS", playsRight, mid + 13);
    ctx.letterSpacing = "0px";
    ctx.textAlign = "left";
  });

  ctx.font = `400 11px ${FONT}`;
  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.muted;
  ctx.fillText(
    `★ star dj · ${data.source === "history" ? "from Rekordbox History" : "from Rekordbox play counts"}`,
    width / 2,
    height - 28
  );
  return canvas;
}

/** Draw the image and download it as a PNG. */
export async function downloadWrappedImage(data, { kind, label, period, coverUrl }) {
  const canvas = await renderWrappedImage(data, { kind, label, coverUrl });
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = imageFileName(kind, period);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
