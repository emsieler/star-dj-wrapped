// Read a Rekordbox 6 or 7 library (master.db) entirely in the browser.
//
// master.db is a SQLCipher 4 database. The files the DJ chooses are only
// read: they are decrypted into memory here, Rekordbox's recent changes in
// master.db-wal are applied to that in-memory copy, and the copy is opened
// with sql.js. Nothing is uploaded or written anywhere.

const PAGE = 4096;
const RESERVE = 80; // 16-byte IV + 64-byte HMAC-SHA512 at the end of each page
const SALT = 16;
const KDF_ITER = 256000;

// The key every Rekordbox 6/7 install uses, stored obfuscated the way
// pyrekordbox stores it (MIT License, Copyright (c) 2022-2025 Dylan Jones).
const BLOB = "PN_Pq^*N>(JYe*u^8;Yg76HuZ<mR13S?=>)b9;DpoTXV(6ItkU`}8*m6tx_I{Solh_N#dfe{v=";
const BLOB_KEY = "657f48f84c437cc1";
const B85 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~";

/** Python's base64.b85decode. */
export function b85decode(text) {
  const out = [];
  for (let i = 0; i < text.length; i += 5) {
    const chunk = text.slice(i, i + 5);
    const pad = 5 - chunk.length;
    let value = 0;
    for (const c of chunk.padEnd(5, "~")) value = value * 85 + B85.indexOf(c);
    const bytes = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    out.push(...bytes.slice(0, 4 - pad));
  }
  return new Uint8Array(out);
}

export async function masterDbKey() {
  const data = b85decode(BLOB);
  const xored = data.map((b, i) => b ^ BLOB_KEY.charCodeAt(i % BLOB_KEY.length));
  const stream = new Blob([xored]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new TextDecoder().decode(await new Response(stream).arrayBuffer());
}

async function deriveKey(salt) {
  const passphrase = await crypto.subtle.importKey("raw", new TextEncoder().encode(await masterDbKey()), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-512", salt, iterations: KDF_ITER }, passphrase, 256);
  return crypto.subtle.importKey("raw", bits, "AES-CBC", false, ["encrypt", "decrypt"]);
}

// AES-256-CBC without padding. WebCrypto always expects PKCS#7 padding, so
// append the one block that decrypts to a full block of padding: encrypting
// nothing with the last ciphertext block as IV gives exactly that block.
async function decryptRaw(key, iv, data) {
  const last = data.subarray(data.length - 16);
  const pad = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-CBC", iv: last }, key, new Uint8Array(0)));
  const padded = new Uint8Array(data.length + 16);
  padded.set(data);
  padded.set(pad.subarray(0, 16), data.length);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-CBC", iv }, key, padded));
}

/** Decrypt one page in place into out (PAGE bytes). first: is it page 1. */
async function decryptPage(key, page, out, first) {
  const start = first ? SALT : 0;
  const iv = page.slice(PAGE - RESERVE, PAGE - RESERVE + 16);
  const plain = await decryptRaw(key, iv, page.subarray(start, PAGE - RESERVE));
  if (first) out.set(new TextEncoder().encode("SQLite format 3\0"));
  out.set(plain, start);
}

async function inBatches(count, size, work) {
  for (let i = 0; i < count; i += size) {
    const jobs = [];
    for (let j = i; j < Math.min(count, i + size); j++) jobs.push(work(j));
    await Promise.all(jobs);
  }
}

// SQLite's WAL checksum over data (a multiple of 8 bytes).
function walChecksum(view, offset, length, bigEndian, s0, s1) {
  for (let i = offset; i < offset + length; i += 8) {
    s0 = (s0 + view.getUint32(i, !bigEndian) + s1) >>> 0;
    s1 = (s1 + view.getUint32(i + 4, !bigEndian) + s0) >>> 0;
  }
  return [s0, s1];
}

/**
 * The frames of master.db-wal that belong to committed transactions, as
 * [{pgno, offset}] in order, and the database size (pages) after the last
 * commit. Stale frames from before the WAL was last reset are skipped.
 */
export function walFrames(wal) {
  const none = { frames: [], pages: 0 };
  if (!wal || wal.length < 32) return none;
  const view = new DataView(wal.buffer, wal.byteOffset, wal.byteLength);
  const magic = view.getUint32(0);
  if ((magic & 0xfffffffe) !== 0x377f0682 || view.getUint32(8) !== PAGE) return none;
  const bigEndian = (magic & 1) === 1;
  let [s0, s1] = walChecksum(view, 0, 24, bigEndian, 0, 0);
  if (s0 !== view.getUint32(24) || s1 !== view.getUint32(28)) return none;
  const salt1 = view.getUint32(16);
  const salt2 = view.getUint32(20);
  const frames = [];
  let committed = { frames: [], pages: 0 };
  for (let at = 32; at + 24 + PAGE <= wal.length; at += 24 + PAGE) {
    if (view.getUint32(at + 8) !== salt1 || view.getUint32(at + 12) !== salt2) break;
    [s0, s1] = walChecksum(view, at, 8, bigEndian, s0, s1);
    [s0, s1] = walChecksum(view, at + 24, PAGE, bigEndian, s0, s1);
    if (s0 !== view.getUint32(at + 16) || s1 !== view.getUint32(at + 20)) break;
    frames.push({ pgno: view.getUint32(at), offset: at + 24 });
    const size = view.getUint32(at + 4);
    if (size) committed = { frames: frames.slice(), pages: size };
  }
  return committed;
}

/**
 * Decrypt master.db (and apply master.db-wal, if given) into a plain SQLite
 * database in memory. Throws if the key doesn't fit.
 */
export async function decryptLibrary(db, wal, onProgress = () => {}) {
  if (db.length < PAGE || db.length % PAGE) throw new Error("That file isn't a Rekordbox library (master.db).");
  const key = await deriveKey(db.slice(0, SALT));
  const { frames, pages: walPages } = walFrames(wal);
  const latest = new Map(); // page number -> offset of its newest copy in the WAL
  for (const f of frames) latest.set(f.pgno, f.offset);
  const pages = walPages || db.length / PAGE;
  const out = new Uint8Array(pages * PAGE);

  // Page 1 first: if it doesn't decrypt to a SQLite header, it's the wrong file.
  const first = latest.has(1) ? wal.subarray(latest.get(1), latest.get(1) + PAGE) : db.subarray(0, PAGE);
  try {
    await decryptPage(key, first, out.subarray(0, PAGE), true);
  } catch {
    throw new Error("That file isn't a Rekordbox 6 or 7 library (master.db).");
  }
  const header = new DataView(out.buffer, 0, 100);
  if (header.getUint16(16) !== PAGE || out[20] !== RESERVE) {
    throw new Error("That file isn't a Rekordbox 6 or 7 library (master.db).");
  }

  let done = 1;
  await inBatches(pages - 1, 256, async (i) => {
    const n = i + 2;
    const source = latest.has(n)
      ? wal.subarray(latest.get(n), latest.get(n) + PAGE)
      : (n - 1) * PAGE < db.length
        ? db.subarray((n - 1) * PAGE, n * PAGE)
        : null;
    if (source) await decryptPage(key, source, out.subarray((n - 1) * PAGE, n * PAGE), false);
    if (++done % 512 === 0) onProgress(done / pages);
  });
  // Opened in memory with no WAL beside it, so mark it as a plain database.
  out[18] = 1;
  out[19] = 1;
  // The size in the header must match what was rebuilt.
  header.setUint32(28, pages);
  return out;
}

let sqlPromise = null;
function sqlJs() {
  // vendor/sql-wasm.js is loaded by a <script> tag and defines initSqlJs.
  sqlPromise ??= window.initSqlJs({ locateFile: (file) => new URL(`vendor/${file}`, document.baseURI).href });
  return sqlPromise;
}

function rows(db, sql) {
  const [result] = db.exec(sql);
  return result ? result.values : [];
}

/**
 * Read tracks and plays from a decrypted library:
 * {tracks: Map(id -> {id, name, artist, imagePath, playCount}),
 *  plays: [[contentId, "YYYY-MM-DD ...", historyId]]}.
 */
export async function readLibrary(bytes) {
  const SQL = await sqlJs();
  const db = new SQL.Database(bytes);
  try {
    let trackRows;
    try {
      trackRows = rows(
        db,
        `SELECT c.ID, COALESCE(c.Title, ''), COALESCE(a.Name, ''), COALESCE(c.ImagePath, ''), COALESCE(c.DJPlayCount, 0)
         FROM djmdContent c LEFT JOIN djmdArtist a ON a.ID = c.ArtistID
         WHERE COALESCE(c.rb_local_deleted, 0) = 0`
      );
    } catch (err) {
      throw new Error(`That doesn't look like a Rekordbox 6 or 7 library (${err.message}).`);
    }
    const playRows = rows(
      db,
      `SELECT s.ContentID, h.DateCreated, h.ID
       FROM djmdSongHistory s JOIN djmdHistory h ON h.ID = s.HistoryID
       WHERE COALESCE(s.rb_local_deleted, 0) = 0
         AND COALESCE(h.rb_local_deleted, 0) = 0
         AND COALESCE(h.Attribute, 0) = 0
       ORDER BY h.DateCreated, s.TrackNo`
    );
    const tracks = new Map();
    for (const [id, name, artist, imagePath, count] of trackRows) {
      const playCount = Math.max(0, Number.parseInt(count, 10) || 0);
      tracks.set(String(id), { id: String(id), name, artist, imagePath, playCount });
    }
    const plays = playRows.map(([cid, at, hid]) => [String(cid), String(at ?? ""), String(hid)]);
    return { tracks, plays };
  } finally {
    db.close();
  }
}
