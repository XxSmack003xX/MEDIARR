'use strict';
/*
 * Radarr, Sonarr & Lidarr maintenance (v2.25)
 *
 *   Backups:      asks each app for a fresh backup (its own Backup command), downloads it and packs every app's
 *                 backup into one compressed ZIP in <data>/arr-backups/, with a manifest and restore steps.
 *                 On demand or on a schedule, keeping the newest N, optionally also copied to another folder.
 *   Defragment:   asks the app to run its Housekeeping task, which cleans up and then VACUUMs (rewrites and
 *                 compacts) its own database. The app does it itself, so nothing writes to its database from
 *                 outside. With the app's data folder reachable, MEDIARR measures the database (read-only)
 *                 before and after, and can check it for damage.
 *
 * API: /api/admin/arrcare (admins only).
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { Worker } = require('worker_threads');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { runWorker, verdictOf } = require('./plex-maintenance');

const APPS = {
  radarr: { label: 'Radarr', api: '/api/v3', db: 'radarr.db' },
  sonarr: { label: 'Sonarr', api: '/api/v3', db: 'sonarr.db' },
  lidarr: { label: 'Lidarr', api: '/api/v1', db: 'lidarr.db' }
};
const DEFAULTS = { schedule: 'off', keep: 10, copyTo: '', removeFromApps: false, backupBeforeDefrag: true, folders: { radarr: '', sonarr: '', lidarr: '' },
  cleanup: { types: { web: true, bluray: true, remux: true }, tags: [], backupFirst: true, exclusion: true } };   // finished-movies cleanup (2.30)

/* What kind of copy a Radarr movie file is, from its quality (source + modifier, or the name if those are missing).
   web, bluray and remux are "finished"; everything else (cam, screener, dvd, tv, unknown) is kept. */
function fileKind (q) {
  q = (q && q.quality) || q || {};
  const src = String(q.source || '').toLowerCase(), mod = String(q.modifier || '').toLowerCase(), name = String(q.name || '');
  if (mod === 'remux' || /remux/i.test(name)) return 'remux';
  if (mod === 'screener' || /scr\b|screener/i.test(name)) return 'screener';
  if (/^(cam|telesync|telecine|workprint)$/.test(src) || /^(cam|telesync|telecine|workprint|ts|tc|hdcam|hdts)\b/i.test(name)) return 'cam';
  if (src === 'bluray' || /blu-?ray|br-?disk|bdrip|brrip/i.test(name)) return 'bluray';
  if (src === 'webdl' || src === 'webrip' || /^web/i.test(name)) return 'web';
  if (src === 'dvd' || /dvd/i.test(name)) return 'dvd';
  if (src === 'tv' || /hdtv|sdtv|raw-?hd/i.test(name)) return 'tv';
  return 'unknown';
}
/* Radarr's qualities by id: its database stores only the id (these ids are fixed in Radarr's code) */
const RADARR_QUALITY = {
  0: ['Unknown', 'unknown', 0], 24: ['WORKPRINT', 'workprint', 0], 25: ['CAM', 'cam', 0], 26: ['TELESYNC', 'telesync', 0], 27: ['TELECINE', 'telecine', 0],
  28: ['DVDSCR', 'dvd', 480, 'screener'], 29: ['REGIONAL', 'dvd', 480, 'regional'], 1: ['SDTV', 'tv', 480], 2: ['DVD', 'dvd', 0], 23: ['DVD-R', 'dvd', 480],
  8: ['WEBDL-480p', 'webdl', 480], 12: ['WEBRip-480p', 'webrip', 480], 20: ['Bluray-480p', 'bluray', 480], 21: ['Bluray-576p', 'bluray', 576],
  4: ['HDTV-720p', 'tv', 720], 5: ['WEBDL-720p', 'webdl', 720], 14: ['WEBRip-720p', 'webrip', 720], 6: ['Bluray-720p', 'bluray', 720],
  9: ['HDTV-1080p', 'tv', 1080], 3: ['WEBDL-1080p', 'webdl', 1080], 15: ['WEBRip-1080p', 'webrip', 1080], 7: ['Bluray-1080p', 'bluray', 1080], 30: ['Remux-1080p', 'bluray', 1080, 'remux'],
  16: ['HDTV-2160p', 'tv', 2160], 18: ['WEBDL-2160p', 'webdl', 2160], 17: ['WEBRip-2160p', 'webrip', 2160], 19: ['Bluray-2160p', 'bluray', 2160], 31: ['Remux-2160p', 'bluray', 2160, 'remux'],
  22: ['BR-DISK', 'bluray', 1080, 'brdisk'], 10: ['Raw-HD', 'tv', 1080, 'rawhd']
};
const radarrQuality = id => { const q = RADARR_QUALITY[id] || RADARR_QUALITY[0]; return { quality: { id: Number(id) || 0, name: q[0], source: q[1], resolution: q[2], modifier: q[3] || 'none' }, revision: { version: 1, real: 0, isRepack: false } }; };
const parseJson = v => { if (v == null || v === '') return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch (_) { return null; } };
/* the file details Radarr keeps in its database, shaped the way its API shows them (what MEDIARR's pages read) */
function mediaInfoFromDb (raw) {
  const m = parseJson(raw); if (!m) return null;
  const list = v => Array.isArray(v) ? v.filter(Boolean).join('/') : String(v || '');
  const vf = String(m.videoFormat || ''), af = String(m.audioFormat || ''), ap = String(m.audioProfile || '');
  const video = { AVC: 'h264', HEVC: 'h265', AV1: 'AV1', 'VC-1': 'VC1', 'MPEG-2 Video': 'MPEG2', 'MPEG-4 Visual': 'XviD', VP9: 'VP9' }[vf] || vf;
  let audio = { 'AC-3': 'AC3', 'E-AC-3': 'EAC3', DTS: 'DTS', AAC: 'AAC', TrueHD: 'TrueHD', FLAC: 'FLAC', 'MPEG Audio': 'MP3', Opus: 'Opus', PCM: 'PCM' }[af] || af;
  if (af === 'DTS' && /MA/.test(ap)) audio = 'DTS-HD MA'; else if (af === 'DTS' && /X/.test(ap)) audio = 'DTS-X';
  const w = Number(m.width) || 0, h = Number(m.height) || 0;
  return { videoCodec: video, audioCodec: audio, audioChannels: Number(m.audioChannels) || 0, audioBitrate: Number(m.audioBitrate) || 0, audioStreamCount: Number(m.audioStreamCount) || 0,
    audioLanguages: list(m.audioLanguages), subtitles: list(m.subtitles), width: w, height: h, resolution: w && h ? w + 'x' + h : '', runTime: m.runTime || '',
    videoBitDepth: Number(m.videoBitDepth) || 0, videoBitrate: Number(m.videoBitrate) || 0, videoFps: Number(m.videoFps) || 0, scanType: m.scanType || '',
    videoDynamicRange: m.videoHdrFormat ? 'HDR' : '', videoDynamicRangeType: String(m.videoHdrFormat || '') };
}
/* a movie row from Radarr's database, shaped like the movie its API returns (for MEDIARR's kept movies) */
function movieFromDb (r) {
  const sep = /\\/.test(r.Path || '') && !/\//.test(r.Path || '') ? '\\' : '/';
  const images = (parseJson(r.Images) || []).map(i => ({ coverType: i.coverType || i.CoverType || '', remoteUrl: i.remoteUrl || (/^https?:/.test(i.url || '') ? i.url : '') })).filter(i => i.coverType);
  const langs = parseJson(r.fLanguages);
  return { id: r.Id, tmdbId: Number(r.TmdbId) || 0, imdbId: r.ImdbId || '', title: r.Title || '', sortTitle: r.SortTitle || String(r.Title || '').toLowerCase(), year: Number(r.Year) || 0,
    path: r.Path || '', rootFolderPath: '', images, added: r.Added || '', runtime: Number(r.Runtime) || 0, hasFile: true,
    movieFile: { id: r.fId, relativePath: r.fRelativePath || '', path: (r.Path || '') + (r.fRelativePath ? sep + r.fRelativePath : ''), size: Number(r.fSize) || 0, dateAdded: r.fDateAdded || '',
      quality: radarrQuality((parseJson(r.fQuality) || {}).quality && typeof parseJson(r.fQuality).quality === 'object' ? parseJson(r.fQuality).quality.id : (parseJson(r.fQuality) || {}).quality),
      releaseGroup: r.fReleaseGroup || '', edition: r.fEdition || '', sceneName: r.fSceneName || '',
      languages: Array.isArray(langs) ? langs.map(l => typeof l === 'number' ? { id: l, name: l === 1 ? 'English' : String(l) } : l) : [], mediaInfo: mediaInfoFromDb(r.fMediaInfo) } };
}
/* Your own tags for the cleanup (2.37): a file also counts as finished when a tag is a word (or words) in its quality,
   release name, edition or group, or is one of the movie's tags in Radarr. The movie's title doesn't count, and an
   early copy (CAM, TS, TC, screener…) never matches, also when only its name says so.
   Self-contained: its source is also put into the worker that reads radarr.db. */
function tagMatcher (tags) {
  const words = s => String(s || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const early = new Set('cam hdcam camrip hdcamrip ts hdts tsrip hdtsrip telesync hdtelesync tc hdtc hdtcrip telecine hdtelecine scr dvdscr bdscr bluscr webscr hdscr screener dvdscreener bdscreener webscreener workprint wp predvd predvdrip pdvd'.split(' '));
  const want = (tags || []).map(t => ({ name: t, key: words(t).join('') })).filter(t => t.key);
  // "WEB-DL", "WEB DL" and "WEBDL" are the same; "264" isn't in "x264"
  const has = (list, key) => {
    for (let i = 0; i < list.length; i++) { let s = ''; for (let j = i; j < list.length && s.length < key.length; j++) s += list[j]; if (s === key) return true; }
    return false;
  };
  const match = f => {
    if (!want.length || !f || ['none', 'cam', 'screener'].includes(f.kind)) return '';
    const title = words(f.title), lists = [];
    for (const n of f.names || []) {
      let w = words(String(n || '').split(/[\\/]/).pop().replace(/\.(mkv|mp4|avi|ts|m2ts|m4v|wmv|mov|iso|webm|mpe?g|img|vob|flv|divx)$/i, ''));
      if (title.length && title.every((t, i) => w[i] === t)) w = w.slice(title.length);
      if (w.some(x => early.has(x))) return '';
      lists.push(w);
    }
    const r = Number(f.resolution) || 0;
    lists.push(words(f.quality), words(f.edition), words(f.group), r ? [r + 'p'] : [], r === 2160 ? ['4k'] : [], r === 2160 ? ['uhd'] : []);
    const labels = (f.labels || []).map(l => words(l).join(''));
    const t = want.find(x => labels.includes(x.key) || lists.some(l => has(l, x.key)));
    return t ? t.name : '';
  };
  match.key = s => words(s).join(''); match.early = s => words(s).some(x => early.has(x));
  return match;
}
const TAGS = tagMatcher([]);
/* tags as saved: [{ name, on }]. Throws with a reason when one can't be used. */
function checkTags (list) {
  const out = [], seen = new Set();
  for (const t of Array.isArray(list) ? list.slice(0, 100) : []) {
    const name = String((t && typeof t === 'object' ? t.name : t) || '').replace(/[\s\u0000-\u001f]+/g, ' ').trim(), key = TAGS.key(name);
    if (!name) continue;
    if (name.length > 40) throw new Error('A tag can have at most 40 characters');
    if (!key) throw new Error('“' + name + '” has no letters or numbers to look for');
    if (TAGS.early(name)) throw new Error('“' + name + '” can’t be used: CAM, TS and screener copies are always kept');
    if (['web', 'bluray', 'remux'].includes(key)) throw new Error('“' + name + '” is already one of the choices');
    if (seen.has(key)) continue;
    seen.add(key); out.push({ name, on: !(t && typeof t === 'object' && t.on === false) });
    if (out.length > 30) throw new Error('Use at most 30 tags');
  }
  return out;
}
const KIND_LABEL = { web: 'WEB', bluray: 'BluRay', remux: 'Remux', cam: 'CAM / TS / TC', screener: 'Screener', dvd: 'DVD', tv: 'HDTV', unknown: 'Unknown source' };
const TICK = 30 * 60000;
/* a folder to copy backups to: it must exist (or its parent must, then it's made), and be writable.
   (No recursive mkdir: on some system paths, such as /proc, that never returns.) */
function writableDir (dir) {
  dir = path.resolve(String(dir || ''));
  let st = null; try { st = fs.statSync(dir); } catch (_) {}
  if (st && !st.isDirectory()) throw new Error(dir + ' is a file, not a folder');
  if (!st) {
    const parent = path.dirname(dir);
    let ps = null; try { ps = fs.statSync(parent); } catch (_) {}
    if (!ps || !ps.isDirectory()) throw new Error(parent + ' doesn’t exist');
    fs.mkdirSync(dir);
  }
  fs.accessSync(dir, fs.constants.W_OK);
  const probe = path.join(dir, '.mediarr-write-test-' + process.pid);
  fs.writeFileSync(probe, ''); fs.rmSync(probe, { force: true });
  return dir;
}
const CMD_POLL = Number(process.env.MEDIARR_ARRCARE_POLL_MS) || 2000;

/* ---------- a tiny ZIP writer (deflate, CRC-32; entries under 4 GB) ---------- */
const CRC_TABLE = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = buf => { if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0; let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function dosTime (d) { return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; }
async function writeZip (file, entries) {
  // entries: [{ name, data: Buffer, date }]
  const fd = await fs.promises.open(file, 'w');
  let off = 0; const central = [];
  try {
    for (const e of entries) {
      if (e.data.length >= 0xFFFFFFFF) throw new Error(e.name + ' is too big for a ZIP (over 4 GB)');
      const name = Buffer.from(e.name, 'utf8');
      const crc = crc32(e.data);
      const packed = await new Promise((res, rej) => zlib.deflateRaw(e.data, { level: 9 }, (err, b) => err ? rej(err) : res(b)));
      const store = packed.length >= e.data.length;   // already compressed (the apps' own backups are ZIPs): store it
      const body = store ? e.data : packed;
      const { time, date } = dosTime(e.date || new Date());
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(store ? 0 : 8, 8);
      h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(e.data.length, 22);
      h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
      await fd.write(h); await fd.write(name); await fd.write(body);
      central.push({ name, crc, csize: body.length, size: e.data.length, method: store ? 0 : 8, time, date, off });
      off += h.length + name.length + body.length;
    }
    const cdStart = off;
    for (const c of central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(0x0314, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8); h.writeUInt16LE(c.method, 10);
      h.writeUInt16LE(c.time, 12); h.writeUInt16LE(c.date, 14); h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.csize, 20); h.writeUInt32LE(c.size, 24);
      h.writeUInt16LE(c.name.length, 28); h.writeUInt32LE((0o100644 << 16) >>> 0, 38); h.writeUInt32LE(c.off, 42);
      await fd.write(h); await fd.write(c.name);
      off += h.length + c.name.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
    end.writeUInt32LE(off - cdStart, 12); end.writeUInt32LE(cdStart, 16);
    await fd.write(end);
  } finally { await fd.close(); }
}

/* ---------- compacting a database while its app is stopped (2.31) ----------
   Runs in a worker thread (a big database takes minutes). Unlike the read-only Plex worker, this one writes:
   it locks the file so nothing else can open it, backs it up (streamed into a ZIP), checks it, and only then
   VACUUMs and ANALYZEs it. Anything still holding the database open makes it stop before changing anything. */
const OFFLINE_WORKER = `
const tagMatcher = ${tagMatcher.toString()};
const { parentPort, workerData: w } = require('worker_threads');
const fs = require('fs'), zlib = require('zlib');
const say = m => parentPort.postMessage(m);
function dos (d) { return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }; }
// a ZIP written while reading the file, so a database of any size never has to fit in memory
async function zipFiles (out, files, onProgress) {
  const fd = fs.openSync(out, 'w'); let off = 0; const central = [];
  const put = b => { fs.writeSync(fd, b); off += b.length; };
  try {
    for (const f of files) {
      const size = fs.statSync(f.path).size;
      if (size >= 0xFFFFFFFF) throw new Error(f.name + ' is too big for a ZIP (over 4 GB)');
      const name = Buffer.from(f.name, 'utf8'), { time, date } = dos(new Date(fs.statSync(f.path).mtimeMs)), start = off;
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0808, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
      h.writeUInt16LE(name.length, 26); put(h); put(name);
      let crc = 0, csize = 0, read = 0;
      await new Promise((res, rej) => {
        const def = zlib.createDeflateRaw({ level: 6 });
        def.on('data', b => { put(b); csize += b.length; });
        def.on('end', res); def.on('error', rej);
        const rs = fs.createReadStream(f.path, { highWaterMark: 1 << 20 });
        rs.on('data', b => { crc = zlib.crc32(b, crc); read += b.length; if (onProgress) onProgress(read / Math.max(1, size)); });
        rs.on('error', rej);
        rs.pipe(def);
      });
      const dd = Buffer.alloc(16); dd.writeUInt32LE(0x08074b50, 0); dd.writeUInt32LE(crc >>> 0, 4); dd.writeUInt32LE(csize, 8); dd.writeUInt32LE(read, 12); put(dd);
      central.push({ name, crc: crc >>> 0, csize, size: read, time, date, start });
    }
    const cd = off;
    for (const c of central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(0x0314, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0808, 8); h.writeUInt16LE(8, 10);
      h.writeUInt16LE(c.time, 12); h.writeUInt16LE(c.date, 14); h.writeUInt32LE(c.crc, 16); h.writeUInt32LE(c.csize, 20); h.writeUInt32LE(c.size, 24);
      h.writeUInt16LE(c.name.length, 28); h.writeUInt32LE((0o100644 << 16) >>> 0, 38); h.writeUInt32LE(c.start, 42); put(h); put(c.name);
    }
    const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(central.length, 8); e.writeUInt16LE(central.length, 10); e.writeUInt32LE(off - cd, 12); e.writeUInt32LE(cd, 16); put(e);
  } finally { fs.closeSync(fd); }
}
const BUSY = /locked|busy/i;
const { DatabaseSync } = require('node:sqlite');
const inuse = () => Object.assign(new Error('INUSE'), { inuse: true });
// open with an exclusive lock; leaving WAL mode only works when no other connection has it open
function openLocked () {
  let db;
  try { db = new DatabaseSync(w.db); } catch (e) { throw new Error('Couldn’t open the database for writing: ' + e.message + '. MEDIARR needs write access to the data folder for this.'); }
  try {
    db.exec('PRAGMA busy_timeout=0');
    say({ phase: 'Making sure nothing else has the database open' });
    const jm0 = String(db.prepare('PRAGMA journal_mode').get().journal_mode || 'delete').toLowerCase();
    db.exec('PRAGMA locking_mode=EXCLUSIVE');
    if (jm0 === 'wal') {
      let r = '';
      try { r = String(db.prepare('PRAGMA journal_mode=DELETE').get().journal_mode).toLowerCase(); } catch (e) { if (!BUSY.test(e.message)) throw e; }
      if (r !== 'delete') throw inuse();
    }
    try { db.exec('BEGIN EXCLUSIVE'); db.exec('COMMIT'); } catch (e) { if (BUSY.test(e.message)) throw inuse(); throw e; }
    return { db, jm0 };   // the lock is held until it's closed
  } catch (e) { try { db.close(); } catch (_) {} throw e; }
}
function check (db) { return db.prepare('PRAGMA integrity_check(100)').all().map(r => String(r.integrity_check)).filter(r => r !== 'ok'); }
/* Damage that's only in indexes (lookup tables SQLite rebuilds from the data) can be repaired with REINDEX.
   Anything else stops the job. */
const INDEX_ONLY = /^(row [0-9]+ missing from index ([^ ]+)|wrong # of entries in index ([^ ]+)|non-unique entry in UNIQUE index ([^ ]+))$/;   // no backslashes: this code sits in a template string
function repairIndexes (db, problems) {
  if (!problems.length || !problems.every(p => INDEX_ONLY.test(p))) return { problems, repaired: [] };
  const names = [...new Set(problems.map(p => { const m = p.match(INDEX_ONLY); return m[2] || m[3] || m[4]; }))];
  say({ phase: 'Repairing ' + (names.length === 1 ? 'a damaged index' : names.length + ' damaged indexes') + ' (' + names.join(', ') + ')' });
  try { for (const n of names) db.exec('REINDEX ' + qi(n)); }
  catch (e) { return { problems: problems.concat(['Couldn’t rebuild the index: ' + e.message]), repaired: [] }; }
  say({ phase: 'Checking it again' });
  const again = check(db);
  return again.length ? { problems: again, repaired: [] } : { problems: [], repaired: names };
}
function finish (db, jm0, compact, p0) {
  if (compact) { say({ phase: 'Compacting (rewriting it in order)', progress: p0 }); db.exec('VACUUM'); say({ phase: 'Updating its statistics', progress: 0.92 }); db.exec('ANALYZE'); }
  if (jm0 === 'wal') db.exec('PRAGMA journal_mode=WAL');
  db.close();
}
/* Radarr's movies, read from its own tables. Radarr 4.1+ keeps titles and ids in MovieMetadata; older ones in Movies. */
const qi = n => '"' + String(n).replace(/"/g, '""') + '"';
function schema (db) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(r => r.name);
  const cols = t => tables.includes(t) ? db.prepare('PRAGMA table_info(' + qi(t) + ')').all().map(c => c.name) : [];
  if (!tables.includes('Movies')) throw new Error('This doesn’t look like Radarr’s database (no Movies table)');
  const mv = cols('Movies'), md = cols('MovieMetadata'), mf = cols('MovieFiles');
  const meta = md.length && mv.includes('MovieMetadataId');
  const pick = (t, have, c) => have.includes(c) ? t + '.' + qi(c) : 'NULL';
  const src = meta ? 'md' : 'm', srcCols = meta ? md : mv;
  const sel = ['m."Id" AS Id', pick('m', mv, 'Path') + ' AS Path', pick('m', mv, 'Tags') + ' AS Tags', pick('m', mv, 'Added') + ' AS Added',
    ...['TmdbId', 'ImdbId', 'Title', 'SortTitle', 'Year', 'Images', 'Runtime'].map(c => pick(src, srcCols, c) + ' AS ' + c),
    ...['Id', 'RelativePath', 'Size', 'DateAdded', 'Quality', 'MediaInfo', 'ReleaseGroup', 'Edition', 'SceneName', 'Languages'].map(c => pick('f', mf, c) + ' AS f' + c)];
  const join = (meta ? ' JOIN "MovieMetadata" md ON md."Id" = m."MovieMetadataId"' : '')
    + (mf.length ? ' LEFT JOIN "MovieFiles" f ON ' + (mv.includes('MovieFileId') ? 'f."Id" = m."MovieFileId"' : 'f."MovieId" = m."Id"') : ' LEFT JOIN (SELECT NULL AS Id) f ON 0');
  // every table that hangs off a movie by its id: those rows go with it (as Radarr does when it deletes one)
  const linked = tables.filter(t => t !== 'Movies' && cols(t).includes('MovieId'));
  const excl = ['ImportExclusions', 'ImportListExclusions'].find(t => cols(t).includes('TmdbId'));
  const names = new Map(cols('Tags').includes('Label') ? db.prepare('SELECT "Id" AS id, "Label" AS label FROM "Tags"').all().map(t => [t.id, String(t.label || '')]) : []);
  const labels = v => { if (!names.size || !v) return []; try { const l = JSON.parse(v); return Array.isArray(l) ? l.map(i => names.get(Number(i))).filter(Boolean) : []; } catch (_) { return []; } };
  return { labels, sql: 'SELECT ' + sel.join(', ') + ' FROM "Movies" m' + join, linked, excl, exclCols: excl ? cols(excl) : [], meta };
}
const qid = q => { try { const o = JSON.parse(q || 'null'); if (!o) return null; const v = o.quality; return typeof v === 'number' ? v : v && typeof v.id === 'number' ? v.id : null; } catch (_) { return null; } };
(async () => {
  if (w.job === 'moviesPreview') {
    const db = new DatabaseSync(w.db, { readOnly: true });
    try {
      const sc = schema(db), rows = [];
      for (const r of db.prepare(sc.sql).iterate()) rows.push({ id: r.Id, title: r.Title || '', year: r.Year || 0, tmdbId: r.TmdbId || 0, q: r.fId ? qid(r.fQuality) : null, hasFile: !!r.fId, size: r.fSize || 0, path: r.Path || '', rel: r.fRelativePath || '', scene: r.fSceneName || '', group: r.fReleaseGroup || '', edition: r.fEdition || '', labels: sc.labels(r.Tags) });
      say({ done: true, result: { rows } });
    } finally { try { db.close(); } catch (_) {} }
    return;
  }
  const { db, jm0 } = openLocked();
  let open = true;
  try {
    const before = fs.statSync(w.db).size;
    say({ phase: 'Backing up the database', progress: 0 });
    await zipFiles(w.backup, [{ name: w.name, path: w.db }], p => say({ progress: p * 0.3 }));
    say({ phase: 'Checking it for damage', progress: 0.3 });
    const found = check(db);
    const fixed = repairIndexes(db, found), problems = fixed.problems, repaired = fixed.repaired;
    if (problems.length) {
      if (jm0 === 'wal') { try { db.exec('PRAGMA journal_mode=WAL'); } catch (_) {} }
      say({ done: true, result: { ok: false, damaged: true, problems: problems.slice(0, 8), count: problems.length, before, after: before, journal: jm0 } });
      return;
    }
    if (w.job === 'moviesRemove') {
      say({ phase: 'Reading the movies again', progress: 0.4 });
      const sc = schema(db), want = new Set(w.ids), allowed = new Set(w.qualityIds), tagged = tagMatcher(w.tags), recs = [];
      for (const r of db.prepare(sc.sql).iterate()) {
        if (!want.has(r.Id) || !r.fId) continue;
        // only what still qualifies right now
        const id = qid(r.fQuality);
        if (!allowed.has(id)) {
          const k = w.qualities[id] || w.qualities[0];
          const t = tagged({ kind: k.kind, quality: k.name, resolution: k.resolution, title: r.Title, names: [r.fRelativePath, r.fSceneName], edition: r.fEdition, group: r.fReleaseGroup, labels: sc.labels(r.Tags) });
          if (!t) continue;
          r.why = t;
        }
        recs.push(r);
      }
      if (!recs.length) { if (jm0 === 'wal') db.exec('PRAGMA journal_mode=WAL'); db.close(); open = false; say({ done: true, result: { ok: true, removed: [], before, after: before, none: true, repaired } }); return; }
      // MEDIARR remembers them before anything is deleted, then says go
      say({ records: recs });
      const go = await new Promise(res => parentPort.once('message', m => res(m)));
      if (!go || !go.go) throw new Error(go && go.error || 'Stopped before removing anything');
      say({ phase: 'Removing ' + recs.length + ' movies from Radarr’s database', progress: 0.5 });
      const ids = recs.map(r => r.Id), counts = {};
      db.exec('BEGIN IMMEDIATE');
      try {
        if (w.exclusion && sc.excl) {
          const have = new Set(db.prepare('SELECT "TmdbId" FROM ' + qi(sc.excl)).all().map(r => r.TmdbId));
          const cols = ['TmdbId'].concat(sc.exclCols.includes('MovieTitle') ? ['MovieTitle'] : [], sc.exclCols.includes('MovieYear') ? ['MovieYear'] : []);
          const ins = db.prepare('INSERT INTO ' + qi(sc.excl) + ' (' + cols.map(qi).join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')');
          let n = 0;
          for (const r of recs) if (r.TmdbId && !have.has(r.TmdbId)) { ins.run(...[r.TmdbId].concat(cols.includes('MovieTitle') ? [r.Title || ''] : [], cols.includes('MovieYear') ? [r.Year || 0] : [])); have.add(r.TmdbId); n++; }
          counts.exclusions = n;
        }
        for (let i = 0; i < ids.length; i += 500) {
          const part = ids.slice(i, i + 500), qs = part.map(() => '?').join(',');
          for (const t of sc.linked) { const c = db.prepare('DELETE FROM ' + qi(t) + ' WHERE "MovieId" IN (' + qs + ')').run(...part).changes; if (c) counts[t] = (counts[t] || 0) + c; }
          counts.Movies = (counts.Movies || 0) + db.prepare('DELETE FROM "Movies" WHERE "Id" IN (' + qs + ')').run(...part).changes;
          say({ progress: 0.5 + 0.2 * Math.min(1, (i + 500) / ids.length) });
        }
        db.exec('COMMIT');
      } catch (e) { try { db.exec('ROLLBACK'); } catch (_) {} throw e; }
      finish(db, jm0, !!w.compact, 0.72); open = false;
      say({ done: true, result: { ok: true, removed: ids, counts, before, after: fs.statSync(w.db).size, compacted: !!w.compact, journal: jm0, repaired } });
      return;
    }
    // compact
    const free = db.prepare('PRAGMA freelist_count').get().freelist_count, pages = db.prepare('PRAGMA page_count').get().page_count;
    finish(db, jm0, true, 0.45); open = false;
    say({ done: true, result: { ok: true, before, after: fs.statSync(w.db).size, freePages: free, pages, journal: jm0, repaired } });
  } finally { if (open) { try { db.close(); } catch (_) {} } }
})().catch(e => say({ done: true, error: e.inuse ? 'INUSE' : e.message }));
`;
function runOffline (data, onMsg, timeoutMs, onRecords) {
  return new Promise((resolve, reject) => {
    let wk;
    try { wk = new Worker(OFFLINE_WORKER, { eval: true, workerData: data, stderr: true }); } catch (e) { return reject(e); }
    wk.stderr.resume();
    const t = setTimeout(() => { wk.terminate(); reject(new Error('Took too long')); }, timeoutMs || 4 * 3600000);
    wk.on('message', m => {
      if (m.done) { clearTimeout(t); wk.terminate(); if (m.error) reject(new Error(m.error)); else resolve(m.result); }
      else if (m.records) {   // the worker waits for this answer before it deletes anything
        Promise.resolve().then(() => onRecords ? onRecords(m.records) : null).then(() => wk.postMessage({ go: true }), e => wk.postMessage({ go: false, error: e.message }));
      }
      else if (onMsg) onMsg(m);
    });
    wk.on('error', e => { clearTimeout(t); reject(e); });
    wk.on('exit', c => { clearTimeout(t); reject(new Error('Stopped (' + c + ')')); });
  });
}
function freeBytes (dir) { try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch (_) { return Infinity; } }

function createArrCare (d) {
  const DIR = path.join(d.dataDir, 'arr-backups');
  try { fs.mkdirSync(DIR, { recursive: true }); } catch (_) {}
  const FILE = path.join(d.dataDir, 'arr-care.json');
  let st = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch (_) { return {}; } })();
  st.history = Array.isArray(st.history) ? st.history : []; st.measures = st.measures || {}; st.integrity = st.integrity || {}; st.lastAuto = st.lastAuto || 0;
  const save = () => { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(st)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { d.log('arr maintenance: ' + e.message); } };
  const cfg = () => { const c = Object.assign({}, DEFAULTS, d.readConfig().arrCare || {}); c.folders = Object.assign({}, DEFAULTS.folders, c.folders || {}); return c; };
  const appCfg = id => { const a = d.readConfig()[id] || {}; return a.url && a.apiKey ? { base: d.normUrl(a.url), key: a.apiKey } : null; };
  const configured = () => Object.keys(APPS).filter(id => appCfg(id));
  function addHistory (e) { st.history.unshift(Object.assign({ at: Date.now() }, e)); st.history = st.history.slice(0, 80); save(); }
  let job = null;

  /* ---------- talking to the apps ---------- */
  function req (id, method, sub, body, opts) {
    const a = appCfg(id); if (!a) return Promise.reject(new Error(APPS[id].label + ' isn’t set up in MEDIARR'));
    opts = opts || {};
    return new Promise((resolve, reject) => {
      let u; try { u = new URL(a.base + sub); } catch (_) { return reject(new Error('Bad address for ' + APPS[id].label)); }
      if (opts.apikeyQuery) u.searchParams.set('apikey', a.key);
      const lib = u.protocol === 'https:' ? https : http;
      const payload = body ? Buffer.from(JSON.stringify(body)) : null;
      const r = lib.request({ method, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, timeout: opts.timeout || 30000,
        headers: Object.assign({ 'X-Api-Key': a.key, Accept: opts.file ? '*/*' : 'application/json' }, payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}) }, resp => {
        if (opts.file) {
          if (resp.statusCode >= 400) { resp.resume(); return reject(new Error(APPS[id].label + ' answered HTTP ' + resp.statusCode)); }
          const out = fs.createWriteStream(opts.file); let n = 0;
          resp.on('data', c => { n += c.length; });
          resp.pipe(out);
          out.on('finish', () => resolve({ status: resp.statusCode, bytes: n, type: resp.headers['content-type'] || '' }));
          out.on('error', reject); resp.on('error', reject);
          return;
        }
        const chunks = []; resp.on('data', c => chunks.push(c));
        resp.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (resp.statusCode === 401) return reject(new Error(APPS[id].label + ' refused the API key'));
          if (resp.statusCode >= 400) { const e = new Error(APPS[id].label + ' answered HTTP ' + resp.statusCode); e.status = resp.statusCode; return reject(e); }
          try { resolve(text ? JSON.parse(text) : {}); } catch (_) { reject(new Error(APPS[id].label + ' gave an answer MEDIARR doesn’t understand')); }
        });
      });
      r.on('timeout', () => r.destroy(new Error(APPS[id].label + ' took too long to answer')));
      r.on('error', e => reject(new Error(APPS[id].label + ': ' + (e.code === 'ECONNREFUSED' ? 'not reachable' : e.message))));
      if (payload) r.write(payload);
      r.end();
    });
  }
  const api = (id, method, sub, body, opts) => req(id, method, APPS[id].api + sub, body, opts);
  async function runCommand (id, name, phase, maxMs) {
    const c = await api(id, 'POST', '/command', { name });
    const t0 = Date.now();
    while (Date.now() - t0 < (maxMs || 30 * 60000)) {
      await new Promise(r => setTimeout(r, CMD_POLL));
      let s; try { s = await api(id, 'GET', '/command/' + c.id); } catch (_) { continue; }   // busy while it works: keep asking
      if (job && phase) job.phase = phase + (s.status === 'queued' ? ' (waiting its turn)' : '');
      if (s.status === 'completed') return s;
      if (s.status === 'failed' || s.status === 'aborted' || s.status === 'cancelled' || s.status === 'orphaned') throw new Error(APPS[id].label + '’s ' + name + ' ' + s.status + (s.exception ? ': ' + String(s.exception).split('\n')[0] : s.message ? ': ' + s.message : ''));
    }
    throw new Error(APPS[id].label + '’s ' + name + ' is taking more than ' + Math.round((maxMs || 30 * 60000) / 60000) + ' minutes');
  }

  /* ---------- where an app keeps its database (optional, for measuring) ---------- */
  function candidates (id) {
    const L = APPS[id].label, l = id, home = os.homedir();
    return ['/' + l, '/' + l + '-config', '/config/' + l, '/' + l + '/config', '/mnt/user/appdata/' + l, '/mnt/user/appdata/' + L, '/var/lib/' + l, '/var/lib/' + L,
      '/opt/' + l, '/usr/local/' + l, '/volume1/docker/' + l, path.join(home, '.config', L), process.env.ProgramData ? path.join(process.env.ProgramData, L) : ''].filter(Boolean);
  }
  function resolveDb (id, p) {
    if (!p) return null;
    p = String(p).trim().replace(/^~(?=$|[\\/])/, os.homedir());
    for (const f of [p, path.join(p, APPS[id].db), path.join(p, 'config', APPS[id].db)]) {
      try { if (fs.statSync(f).isFile() && path.basename(f) === APPS[id].db) return f; } catch (_) {}
    }
    return null;
  }
  function locate (id) {
    const c = cfg(); const set = c.folders[id];
    if (set) { const f = resolveDb(id, set); return f ? { db: f, how: 'set' } : { error: APPS[id].db + ' isn’t in ' + set, how: 'set' }; }
    for (const p of candidates(id)) { const f = resolveDb(id, p); if (f) return { db: f, how: 'found' }; }
    return null;
  }
  async function measure (id, why) {
    const loc = locate(id); if (!loc || !loc.db) return null;
    const m = await runWorker({ job: 'measure', db: loc.db, deep: true }, x => { if (job && x.progress != null) job.progress = x.progress; }, 30 * 60000);
    st.measures[id] = Object.assign(m, { at: Date.now(), db: loc.db, why: why || '' }); save();
    return st.measures[id];
  }

  /* ---------- jobs ---------- */
  function startJob (kind, title, fn) {
    if (job) { const e = new Error('Busy: ' + job.title); e.status = 409; throw e; }
    job = { kind, title, startedAt: Date.now(), phase: '', progress: null, steps: [] };
    Promise.resolve().then(fn).catch(e => { addHistory({ action: kind, title, ok: false, note: e.message }); d.log('arr maintenance: ' + title + ': ' + e.message); })
      .finally(() => { job = null; });
  }
  const stamp = () => { const t = new Date(), p = n => String(n).padStart(2, '0'); return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate()) + '_' + p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds()); };

  // never the name of a backup that's already there (two in the same second would overwrite it)
  function backupName (tag) {
    const base = 'mediarr-arr-backup_' + stamp();
    for (let i = 1; ; i++) { const n = base + (i > 1 ? '-' + i : '') + tag + '.zip'; if (!fs.existsSync(path.join(DIR, n))) return n; }
  }
  async function backupApp (id) {
    const L = APPS[id].label;
    job.phase = L + ': checking';
    const status = await api(id, 'GET', '/system/status');
    job.phase = L + ': making a backup';
    const before = Date.now() - 5000;
    await runCommand(id, 'Backup', L + ': making a backup', 20 * 60000);
    const list = await api(id, 'GET', '/system/backup');
    const mine = (Array.isArray(list) ? list : []).filter(b => b.type === 'manual' || !b.type).sort((a, b) => new Date(b.time) - new Date(a.time))[0];
    if (!mine || new Date(mine.time).getTime() < before - 120000) throw new Error(L + ' made no new backup');
    job.phase = L + ': downloading ' + mine.name;
    const tmp = path.join(DIR, '.' + id + '-' + process.pid + '.part');
    let got;
    try { got = await req(id, 'GET', mine.path, null, { file: tmp, timeout: 15 * 60000 }); }
    catch (e) { got = await req(id, 'GET', mine.path, null, { file: tmp, timeout: 15 * 60000, apikeyQuery: true }); }
    const data = await fs.promises.readFile(tmp); await fs.promises.rm(tmp, { force: true });
    if (data.length < 22 || data.readUInt32LE(0) !== 0x04034b50) throw new Error(L + ' didn’t hand over the backup file (it sent ' + (got.type || 'something else') + '). Check that its API key is right.');
    if (cfg().removeFromApps && mine.id != null) { try { await api(id, 'DELETE', '/system/backup/' + mine.id); } catch (_) {} }
    return { id, label: L, name: mine.name, data, version: status.version || '', appName: status.appName || L, dbType: status.databaseType || '', time: mine.time };
  }
  function runBackup (ids, who, auto) {
    ids = (ids && ids.length ? ids : configured()).filter(id => APPS[id] && appCfg(id));
    if (!ids.length) { const e = new Error('Connect Radarr, Sonarr or Lidarr in Settings first'); e.status = 400; throw e; }
    startJob('backup', 'Backing up ' + ids.map(i => APPS[i].label).join(', '), async () => {
      const got = [], failed = [];
      for (const id of ids) { try { got.push(await backupApp(id)); } catch (e) { failed.push(APPS[id].label + ': ' + e.message); } }
      if (!got.length) throw new Error(failed.join('; '));
      job.phase = 'Packing the ZIP';
      const name = backupName('');
      const manifest = { created: new Date().toISOString(), by: 'MEDIARR ' + (d.version || ''), apps: got.map(g => ({ app: g.label, version: g.version, database: g.dbType || 'sqlite', file: g.id + '/' + g.name, bytes: g.data.length, sha256: crypto.createHash('sha256').update(g.data).digest('hex'), madeAt: g.time })), failed };
      const readme = ['MEDIARR backup of ' + got.map(g => g.label + ' ' + g.version).join(', '), 'Made ' + new Date().toString(), '',
        'Each folder holds that app’s own backup, exactly as the app made it.', '', 'To restore one:',
        '  1. Unzip this file.', '  2. In the app, go to System → Backup and choose “Restore Backup”.', '  3. Pick the .zip in that app’s folder here (for example radarr/radarr_backup_….zip).',
        '  4. The app restarts with its settings, library and history as they were.', '', failed.length ? 'Not included (failed): ' + failed.join('; ') : ''].join('\r\n');
      const tmp = path.join(DIR, '.' + name + '.part');
      await writeZip(tmp, [...got.map(g => ({ name: g.id + '/' + g.name, data: g.data, date: new Date(g.time || Date.now()) })), { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) }, { name: 'README.txt', data: Buffer.from(readme) }]);
      await fs.promises.rename(tmp, path.join(DIR, name));
      const size = (await fs.promises.stat(path.join(DIR, name))).size;
      let copied = '';
      const c = cfg();
      if (c.copyTo) { try { writableDir(c.copyTo); await fs.promises.copyFile(path.join(DIR, name), path.join(c.copyTo, name)); copied = ' Also copied to ' + c.copyTo + '.'; } catch (e) { copied = ' Couldn’t copy it to ' + c.copyTo + ': ' + e.message + '.'; } }
      prune();
      const note = name + ' · ' + fmtBytes(size) + ' · ' + got.map(g => g.label + ' ' + g.version).join(', ') + (failed.length ? '. Failed: ' + failed.join('; ') : '') + '.' + copied;
      addHistory({ action: 'backup', title: (auto ? 'Scheduled backup' : 'Backup') + (failed.length ? ' (partly)' : ''), ok: !failed.length, note, who: who || '' });
      d.notify('jobs', '🗄️ ' + (auto ? 'Scheduled backup' : 'Backup') + ' of ' + got.map(g => g.label).join(' & '), fmtBytes(size) + (failed.length ? ' — failed: ' + failed.join('; ') : ''), failed.length ? 'warn' : 'good');
    });
  }
  function runDefrag (id, who, backupFirst) {
    if (!APPS[id] || !appCfg(id)) { const e = new Error('That app isn’t connected'); e.status = 400; throw e; }
    const L = APPS[id].label;
    startJob('defrag', 'Defragmenting ' + L, async () => {
      const status = await api(id, 'GET', '/system/status');
      if (/postgres/i.test(status.databaseType || '')) throw new Error(L + ' uses PostgreSQL. Defragmenting here is for its usual SQLite database; PostgreSQL has its own maintenance (VACUUM in PostgreSQL).');
      let packed = '';
      if (backupFirst) { job.phase = L + ': backing up first'; const g = await backupApp(id); const name = backupName('_before-defrag'); await writeZip(path.join(DIR, name), [{ name: id + '/' + g.name, data: g.data }]); packed = name; prune(); }
      let before = null, after = null;
      if (locate(id) && locate(id).db) { job.phase = L + ': measuring the database'; try { before = await measure(id, 'before defragmenting'); } catch (_) {} }
      job.phase = L + ': Housekeeping (cleans up, then compacts the database)'; job.progress = null;
      const t0 = Date.now();
      await runCommand(id, 'Housekeeping', L + ': Housekeeping (cleans up, then compacts the database)', 60 * 60000);
      if (before) { job.phase = L + ': measuring again'; try { after = await measure(id, 'after defragmenting'); } catch (_) {} }
      let note = L + ' cleaned up and compacted its database in ' + Math.max(1, Math.round((Date.now() - t0) / 1000)) + ' s.';
      if (before && after) {
        const vb = verdictOf(before, 15), va = verdictOf(after, 15);
        note = APPS[id].db + ': fragmentation ' + pct(vb.frag) + ' → ' + pct(va.frag) + ', size ' + fmtBytes(before.header.size) + ' → ' + fmtBytes(after.header.size) + '.';
      }
      if (packed) note += ' Backup first: ' + packed + '.';
      addHistory({ action: 'defrag', app: id, title: 'Defragmented ' + L, ok: true, note, who: who || '' });
      d.notify('jobs', '🧹 ' + L + ' database defragmented', note, 'good');
    });
  }

  /* ---------- cleanup: take finished movies (WEB/BluRay/Remux file) off Radarr's list, files kept ---------- */
  const cleanCfg = () => { const c = cfg().cleanup || {}; let tags = []; try { tags = checkTags(c.tags); } catch (_) {} return { types: Object.assign({}, DEFAULTS.cleanup.types, c.types || {}), tags, backupFirst: c.backupFirst !== false, exclusion: c.exclusion !== false }; };
  async function radarrMovies () {
    const list = await api('radarr', 'GET', '/movie', null, { timeout: 180000 });
    const movies = Array.isArray(list) ? list : [];
    // newer Radarr may leave movieFile out of the list: fetch those files by movie id
    const need = movies.filter(m => m.hasFile && !m.movieFile).map(m => m.id);
    for (let i = 0; i < need.length; i += 100) {
      const files = await api('radarr', 'GET', '/moviefile?' + need.slice(i, i + 100).map(x => 'movieId=' + x).join('&'), null, { timeout: 120000 });
      const by = new Map((Array.isArray(files) ? files : []).map(f => [f.movieId, f]));
      for (const m of movies) if (by.has(m.id)) m.movieFile = by.get(m.id);
    }
    // the names of the movies' tags in Radarr (not vital: without them, only quality and file names are matched)
    if (movies.some(m => (m.tags || []).length)) {
      let names = new Map(); try { const l = await api('radarr', 'GET', '/tag', null, { timeout: 30000 }); names = new Map((Array.isArray(l) ? l : []).map(t => [t.id, String(t.label || '')])); } catch (_) {}
      for (const m of movies) m.tagLabels = (m.tags || []).map(i => names.get(i)).filter(Boolean);
    }
    return movies;
  }
  function sortMovies (movies, types, tags) {
    const remove = [], kept = {}, tagged = tagMatcher(tags);
    for (const m of movies) {
      const f = m.movieFile;
      const kind = m.hasFile && f ? fileKind(f.quality) : 'none';
      const q = (f && f.quality && f.quality.quality) || {};
      const tag = kind === 'none' || types[kind] ? '' : tagged({ kind, quality: q.name, resolution: q.resolution, title: m.title, names: [f.relativePath || f.path, f.sceneName, f.originalFilePath], edition: f.edition, group: f.releaseGroup, labels: m.tagLabels });
      if (kind !== 'none' && (types[kind] || tag)) {
        remove.push({ id: m.id, title: m.title, year: m.year || 0, tmdbId: m.tmdbId || 0, kind, tag, label: tag || KIND_LABEL[kind], quality: q.name || KIND_LABEL[kind], size: f.size || m.sizeOnDisk || 0, path: f.path || m.path || '' });
      } else kept[kind] = (kept[kind] || 0) + 1;
    }
    remove.sort((a, b) => String(a.title).localeCompare(String(b.title)) || a.year - b.year);
    return { remove, kept };
  }
  function pickTypes (t) {
    const c = cleanCfg().types, out = {};
    for (const k of ['web', 'bluray', 'remux']) out[k] = t && t[k] != null ? !!t[k] : !!c[k];
    return out;
  }
  // the tags to use: those sent along, or else the saved ones that are ticked
  function pickTags (t) {
    let l; try { l = Array.isArray(t) ? checkTags(t) : cleanCfg().tags; } catch (e) { e.status = 400; throw e; }
    return l.filter(x => x.on).map(x => x.name);
  }
  const wantedText = (types, tags) => Object.keys(types).filter(k => types[k]).map(k => KIND_LABEL[k]).concat(tags).join(', ');
  // Radarr answering: work through it. Stopped: work on radarr.db directly (2.31)
  async function radarrUp () { try { await api('radarr', 'GET', '/system/status', null, { timeout: 6000 }); return true; } catch (_) { return false; } }
  function stoppedDb () {
    const loc = locate('radarr');
    if (!loc || !loc.db) { const e = new Error('Radarr isn’t answering, and MEDIARR can’t see radarr.db. Start Radarr, or pick Radarr’s data folder in its card above to work on its database directly.'); e.status = 400; throw e; }
    return loc.db;
  }
  // movies read from radarr.db, as the same kind of rows the Radarr list gives
  async function dbMovies (db) {
    const r = await runOffline({ job: 'moviesPreview', db }, null, 30 * 60000);
    return r.rows.map(x => ({ id: x.id, title: x.title, year: x.year, tmdbId: x.tmdbId, hasFile: x.hasFile, path: x.path, tagLabels: x.labels, movieFile: x.hasFile ? { relativePath: x.rel, sceneName: x.scene, releaseGroup: x.group, edition: x.edition, quality: radarrQuality(x.q), size: x.size, path: x.path + (x.rel ? '/' + x.rel : '') } : null }));
  }
  const qualityIdsFor = types => Object.keys(RADARR_QUALITY).map(Number).filter(id => types[fileKind(radarrQuality(id))]);
  const qualityTable = () => Object.fromEntries(Object.keys(RADARR_QUALITY).map(id => { const q = radarrQuality(id); return [id, { kind: fileKind(q), name: q.quality.name, resolution: q.quality.resolution }]; }));
  async function cleanupPreview (types, tags) {
    if (!appCfg('radarr') && !locate('radarr')) { const e = new Error('Connect Radarr in Settings first'); e.status = 400; throw e; }
    types = pickTypes(types); tags = pickTags(tags);
    const up = appCfg('radarr') ? await radarrUp() : false;
    const movies = up ? await radarrMovies() : await dbMovies(stoppedDb());
    const { remove, kept } = sortMovies(movies, types, tags);
    return { total: movies.length, types, tags, remove, kept, keptLabels: Object.assign({ none: 'No file yet' }, KIND_LABEL), mode: up ? 'radarr' : 'database' };
  }
  async function runCleanup (ids, opts, who) {
    if (!appCfg('radarr') && !locate('radarr')) { const e = new Error('Connect Radarr in Settings first'); e.status = 400; throw e; }
    const want = new Set((ids || []).map(Number).filter(n => n > 0));
    if (!want.size) { const e = new Error('Pick the movies to remove'); e.status = 400; throw e; }
    if (!(appCfg('radarr') && await radarrUp())) return runCleanupStopped([...want], opts, who);
    const types = pickTypes(opts.types), tags = pickTags(opts.tags);
    startJob('cleanup', 'Removing finished movies from Radarr', async () => {
      job.phase = 'Checking the movies again';
      // only what still qualifies right now: a movie that lost its file or got a CAM since the preview is kept
      const all = await radarrMovies(), rawById = new Map(all.map(m => [m.id, m]));
      const { remove } = sortMovies(all, types, tags);
      const go = remove.filter(m => want.has(m.id));
      if (!go.length) throw new Error('None of those movies have a ' + wantedText(types, tags) + ' file any more, so nothing was removed');
      let packed = '';
      if (opts.backupFirst) {
        job.phase = 'Backing up Radarr first';
        const g = await backupApp('radarr');      // a failed backup stops here: nothing is removed
        const name = backupName('_before-cleanup');
        await writeZip(path.join(DIR, name), [{ name: 'radarr/' + g.name, data: g.data, date: new Date(g.time || Date.now()) },
          { name: 'removed-movies.json', data: Buffer.from(JSON.stringify(go.map(m => ({ title: m.title, year: m.year, tmdbId: m.tmdbId, quality: m.quality, path: m.path })), null, 2)) }]);
        packed = name; prune();
      }
      const qs = 'deleteFiles=false&addImportExclusion=' + (opts.exclusion ? 'true' : 'false');
      let done = 0; const failed = [];
      // MEDIARR remembers each movie just before Radarr lets go of it, so it still shows as added and can be played;
      // if Radarr doesn't remove one, it's forgotten again
      const keep = list => { if (d.kept) d.kept.add(list.map(m => rawById.get(m.id)).filter(Boolean), who); };
      const unkeep = list => { if (d.kept) d.kept.remove(list.map(m => m.tmdbId).filter(Boolean)); };
      for (let i = 0; i < go.length; i += 50) {
        const part = go.slice(i, i + 50);
        job.phase = 'Removing ' + Math.min(go.length, i + part.length) + ' of ' + go.length; job.progress = i / go.length;
        keep(part);
        try { await api('radarr', 'DELETE', '/movie/editor', { movieIds: part.map(m => m.id), deleteFiles: false, addImportExclusion: !!opts.exclusion }, { timeout: 300000 }); done += part.length; }
        catch (e) {
          if (e.status && e.status !== 404 && e.status !== 405) { unkeep(part); failed.push(...part.map(m => m.title + ': ' + e.message)); continue; }
          for (const m of part) { try { await api('radarr', 'DELETE', '/movie/' + m.id + '?' + qs, null, { timeout: 60000 }); done++; } catch (e2) { unkeep([m]); failed.push(m.title + ': ' + e2.message); } }
        }
      }
      if (d.libraryChanged) { try { d.libraryChanged(); } catch (_) {} }
      job.progress = 1;
      const kinds = {}; go.forEach(m => { kinds[m.label] = (kinds[m.label] || 0) + 1; });
      const note = 'Removed ' + done + ' of ' + go.length + ' movie' + (go.length === 1 ? '' : 's') + ' from Radarr (' + Object.keys(kinds).map(k => kinds[k] + ' ' + k).join(', ') + '). Files kept on disk, and MEDIARR still shows and plays them' + (opts.exclusion ? '; import lists won’t add them back' : '') + '.' + (packed ? ' Backup first: ' + packed + '.' : '') + (failed.length ? ' Failed: ' + failed.slice(0, 5).join('; ') + (failed.length > 5 ? ' and ' + (failed.length - 5) + ' more' : '') : '');
      addHistory({ action: 'cleanup', app: 'radarr', title: 'Removed ' + done + ' finished movie' + (done === 1 ? '' : 's') + ' from Radarr', ok: !failed.length && done > 0, note, who: who || '', movies: go.slice(0, 1000).map(m => m.title + (m.year ? ' (' + m.year + ')' : '') + ' · ' + m.quality) });
      d.notify('jobs', '🧽 Finished movies removed from Radarr', note, failed.length ? 'warn' : 'good');
      if (!done) throw new Error(failed.slice(0, 3).join('; ') || 'Nothing was removed');
    });
  }

  /* ---------- the same cleanup with Radarr stopped: straight on radarr.db ---------- */
  function runCleanupStopped (ids, opts, who) {
    const db = stoppedDb(), types = pickTypes(opts.types), tags = pickTags(opts.tags), size = fs.statSync(db).size;
    const need = [[DIR, size, 'MEDIARR’s backup folder']].concat(opts.compact !== false ? [[path.dirname(db), size * 2.1, 'Radarr’s data folder'], [os.tmpdir(), size * 1.1, 'the temporary folder']] : [[path.dirname(db), size * 0.2, 'Radarr’s data folder']]);
    for (const [dir, want, label] of need) {
      const have = freeBytes(dir);
      if (have < want) { const e = new Error('Not enough free space in ' + label + ': about ' + Math.ceil(want / 1e9 * 10) / 10 + ' GB is needed, ' + Math.floor(have / 1e9 * 10) / 10 + ' GB is free.'); e.status = 400; throw e; }
    }
    startJob('cleanup', 'Removing finished movies from radarr.db (Radarr is stopped)', async () => {
      const name = backupName('_before-cleanup');
      let r, kept = [], why = [];
      try {
        r = await runOffline({ job: 'moviesRemove', db, backup: path.join(DIR, name), name: 'radarr/' + path.basename(db), ids, qualityIds: qualityIdsFor(types), qualities: qualityTable(), tags, exclusion: !!opts.exclusion, compact: opts.compact !== false },
          m => { if (m.phase) job.phase = m.phase; if (m.progress != null) job.progress = m.progress; }, 4 * 3600000,
          recs => { kept = recs.map(movieFromDb); why = recs.map(x => x.why || ''); if (d.kept) { d.kept.add(kept, who); d.kept.flush(); } });   // remembered (and saved) before anything is deleted
      } catch (e) {
        if (kept.length && d.kept) d.kept.remove(kept.map(m => m.tmdbId));   // nothing was deleted: forget them again
        try { if (!r && fs.existsSync(path.join(DIR, name))) fs.unlinkSync(path.join(DIR, name)); } catch (_) {}
        if (e.message === 'INUSE') throw new Error('Something still has radarr.db open, so nothing was changed. Make sure Radarr is completely stopped (its container too), then try again.');
        if (/readonly|read-only|permission|EACCES|EPERM|unable to open/i.test(e.message)) throw new Error('MEDIARR can read radarr.db but not change it (' + e.message + '). Give MEDIARR write access to ' + path.dirname(db) + '. Nothing was changed.');
        if (/malformed|corrupt|not a database/i.test(e.message)) r = { ok: false, damaged: true, problems: [e.message], count: 1 };
        else throw e;
      }
      prune();
      if (r.damaged) {
        st.integrity.radarr = { ok: false, problems: r.problems || [], count: r.count || 0, at: Date.now() }; save();
        addHistory({ action: 'cleanup', app: 'radarr', title: 'Radarr’s database is damaged: nothing removed', ok: false, note: r.problems.slice(0, 2).join('; ') + '. Nothing was changed. Restore one of Radarr’s own backups (System → Backup), or the copy just saved: ' + name + '.', who: who || '' });
        return;
      }
      const fixedIdx = (r.repaired || []).length ? ' Repaired ' + (r.repaired.length === 1 ? 'a damaged index' : r.repaired.length + ' damaged indexes') + ' first (' + r.repaired.join(', ') + ': rebuilt from Radarr’s own data).' : '';
      if (r.none) { if (fixedIdx) { st.integrity.radarr = { ok: true, problems: [], count: 0, at: Date.now() }; save(); throw new Error('None of those movies have a ' + wantedText(types, tags) + ' file any more, so nothing was removed.' + fixedIdx + ' Backup: ' + name + '.'); } try { fs.unlinkSync(path.join(DIR, name)); } catch (_) {} throw new Error('None of those movies have a ' + wantedText(types, tags) + ' file any more, so nothing was removed'); }
      st.integrity.radarr = { ok: true, problems: [], count: 0, at: Date.now() }; save();
      if (d.libraryChanged) { try { d.libraryChanged(); } catch (_) {} }
      try { await measure('radarr', 'after removing finished movies'); } catch (_) {}
      const kinds = {}; kept.forEach((m, i) => { const k = why[i] || KIND_LABEL[fileKind(m.movieFile.quality)] || 'other'; kinds[k] = (kinds[k] || 0) + 1; });
      const n = r.removed.length;
      const note = 'Removed ' + n + ' movie' + (n === 1 ? '' : 's') + ' from radarr.db while Radarr was stopped (' + Object.keys(kinds).map(k => kinds[k] + ' ' + k).join(', ') + '). Files kept on disk, and MEDIARR still shows and plays them'
        + (opts.exclusion ? '; import lists won’t add them back' : '') + '.' + fixedIdx + (r.compacted ? ' Database compacted: ' + fmtSize(r.before) + ' → ' + fmtSize(r.after) + '.' : '') + ' Backup first: ' + name + '. Start Radarr again when you’re ready.';
      addHistory({ action: 'cleanup', app: 'radarr', title: 'Removed ' + n + ' finished movie' + (n === 1 ? '' : 's') + ' from radarr.db', ok: true, note, who: who || '', stopped: true, movies: kept.slice(0, 1000).map(m => m.title + (m.year ? ' (' + m.year + ')' : '') + ' · ' + m.movieFile.quality.quality.name) });
      d.notify('jobs', '🧽 Finished movies removed from radarr.db', note, 'good');
    });
  }

  /* ---------- compact while the app is stopped ---------- */
  async function startOffline (id, who) {
    const L = APPS[id].label, loc = locate(id);
    if (!loc || !loc.db) { const e = new Error('MEDIARR can’t see ' + APPS[id].db + ' yet: pick ' + L + '’s data folder first'); e.status = 400; throw e; }
    // the app must be stopped: if it answers, it has the database open
    if (appCfg(id)) {
      let up = false; try { await api(id, 'GET', '/system/status', null, { timeout: 6000 }); up = true; } catch (_) {}
      if (up) { const e = new Error(L + ' is running. Stop it first (or use Defragment, which works while it runs).'); e.status = 409; throw e; }
    }
    const size = fs.statSync(loc.db).size;
    const need = [[path.dirname(loc.db), size * 2.1, L + '’s data folder'], [os.tmpdir(), size * 1.1, 'the temporary folder'], [DIR, size, 'MEDIARR’s backup folder']];
    for (const [dir, want, label] of need) {
      const have = freeBytes(dir);
      if (have < want) { const e = new Error('Not enough free space in ' + label + ': about ' + Math.ceil(want / 1e9 * 10) / 10 + ' GB is needed, ' + Math.floor(have / 1e9 * 10) / 10 + ' GB is free.'); e.status = 400; throw e; }
    }
    startJob('offline', 'Compacting ' + L + '’s database while it’s stopped', async () => {
      const name = backupName('_before-compact');
      let r;
      try {
        r = await runOffline({ job: 'compact', db: loc.db, backup: path.join(DIR, name), name: id + '/' + path.basename(loc.db) }, m => { if (m.phase) job.phase = L + ': ' + m.phase.charAt(0).toLowerCase() + m.phase.slice(1); if (m.progress != null) job.progress = m.progress; });
      } catch (e) {
        try { if (!r && fs.existsSync(path.join(DIR, name))) fs.unlinkSync(path.join(DIR, name)); } catch (_) {}   // only ever this run's half-written file: the name was new
        if (e.message === 'INUSE') throw new Error('Something still has ' + APPS[id].db + ' open, so nothing was changed. Make sure ' + L + ' is completely stopped (its container too), then try again.');
        if (/readonly|read-only|permission|EACCES|EPERM|unable to open/i.test(e.message)) throw new Error('MEDIARR can read ' + APPS[id].db + ' but not change it (' + e.message + '). Give MEDIARR write access to ' + path.dirname(loc.db) + ', then try again. Nothing was changed.');
        // so damaged SQLite can't even read it: same answer as a failed check
        if (/malformed|corrupt|not a database|file is encrypted/i.test(e.message)) r = { ok: false, damaged: true, problems: [e.message], count: 1 };
        else throw e;
      }
      prune();
      st.integrity[id] = { ok: !r.damaged, problems: r.problems || [], count: r.count || 0, at: Date.now() };
      if (r.damaged) {
        save();
        addHistory({ action: 'offline', app: id, title: L + '’s database is damaged: not compacted', ok: false, note: (r.count || r.problems.length) + ' problem' + ((r.count || 0) === 1 ? '' : 's') + ': ' + r.problems.slice(0, 2).join('; ') + '. Nothing was changed. Restore one of ' + L + '’s own backups (System → Backup), or the copy just saved: ' + name + '.', who: who || '' });
        d.notify('jobs', '🧰 ' + L + '’s database is damaged', 'MEDIARR didn’t compact it. Restore a backup in ' + L + '.', 'error');
        return;
      }
      let after = null; try { after = await measure(id, 'after compacting while stopped'); } catch (_) {}
      const saved = Math.max(0, r.before - r.after);
      const fixedNote = (r.repaired || []).length ? ' Repaired ' + (r.repaired.length === 1 ? 'a damaged index' : r.repaired.length + ' damaged indexes') + ' (' + r.repaired.join(', ') + ': rebuilt from ' + L + '’s own data); everything checks out now.' : ' No damage found.';
      const note = 'From ' + fmtSize(r.before) + ' to ' + fmtSize(r.after) + (saved ? ' (' + fmtSize(saved) + ' smaller)' : '') + '.' + fixedNote + ' Backup first: ' + name + '. Start ' + L + ' again when you’re ready.';
      addHistory({ action: 'offline', app: id, title: 'Compacted ' + L + '’s database while it was stopped', ok: true, note, who: who || '', before: r.before, after: r.after, backup: name });
      d.notify('jobs', '🧰 ' + L + '’s database compacted', note, 'good');
    });
  }
  function fmtSize (b) { return b >= 1e9 ? (b / 1e9).toFixed(2) + ' GB' : b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB'; }

  /* ---------- the backup folder ---------- */
  function backups () {
    let list = [];
    try { list = fs.readdirSync(DIR).filter(n => /^mediarr-arr-backup_.*\.zip$/.test(n)); } catch (_) {}
    return list.map(n => { let s = null; try { s = fs.statSync(path.join(DIR, n)); } catch (_) {} return s ? { name: n, bytes: s.size, created: s.mtimeMs, apps: appsIn(path.join(DIR, n)), beforeDefrag: /_before-(defrag|cleanup|compact)\.zip$/.test(n), beforeCleanup: /_before-cleanup\.zip$/.test(n), beforeCompact: /_before-compact\.zip$/.test(n) } : null; })
      .filter(Boolean).sort((a, b) => b.created - a.created);
  }
  const appsCache = new Map();
  function appsIn (file) {   // which apps' folders are in a ZIP (read from its central directory)
    if (appsCache.has(file)) return appsCache.get(file);
    let out = [];
    try {
      const buf = fs.readFileSync(file); const e = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      if (e >= 0) { let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10); const seen = new Set();
        for (let i = 0; i < n && p + 46 <= buf.length; i++) { const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32); const nm = buf.toString('utf8', p + 46, p + 46 + nl); const top = nm.split('/')[0]; if (APPS[top] && nm.includes('/')) seen.add(APPS[top].label); p += 46 + nl + xl + cl; }
        out = [...seen]; }
    } catch (_) {}
    appsCache.set(file, out); return out;
  }
  function prune () {
    const keep = Math.max(1, Number(cfg().keep) || 10);
    const regular = backups().filter(b => !b.beforeDefrag), pre = backups().filter(b => b.beforeDefrag);
    for (const b of regular.slice(keep)) { try { fs.rmSync(path.join(DIR, b.name), { force: true }); } catch (_) {} }
    for (const b of pre.slice(3)) { try { fs.rmSync(path.join(DIR, b.name), { force: true }); } catch (_) {} }
  }
  const safeName = n => /^mediarr-arr-backup_[0-9_-]+(_before-(defrag|cleanup|compact))?\.zip$/.test(String(n || '')) ? String(n) : null;

  /* ---------- schedule ---------- */
  async function tick () {
    const c = cfg();
    if (c.schedule === 'off' || job || !configured().length) return;
    const every = c.schedule === 'weekly' ? 7 * 86400000 : 86400000;
    if (Date.now() - st.lastAuto < every - 3600000) return;
    const h = new Date().getHours(); if (h < 3 || h > 5) return;
    st.lastAuto = Date.now(); save();
    try { runBackup(null, 'schedule', true); } catch (_) {}
  }
  setInterval(() => { tick().catch(() => {}); }, TICK).unref();

  /* ---------- status ---------- */
  async function status () {
    const c = cfg();
    const apps = await Promise.all(Object.keys(APPS).map(async id => {
      const o = { id, label: APPS[id].label, db: APPS[id].db, configured: !!appCfg(id) };
      if (!o.configured) return o;
      try {
        const s = await api(id, 'GET', '/system/status', null, { timeout: 8000 });
        Object.assign(o, { ok: true, version: s.version || '', dbType: s.databaseType || 'sqLite', dbVersion: s.databaseVersion || '', os: [s.osName, s.osVersion].filter(Boolean).join(' '), docker: !!s.isDocker, appData: s.appData || '' });
        try { const b = await api(id, 'GET', '/system/backup', null, { timeout: 8000 }); const l = (Array.isArray(b) ? b : []).sort((x, y) => new Date(y.time) - new Date(x.time)); o.ownBackups = l.length; o.lastOwnBackup = l[0] ? new Date(l[0].time).getTime() : 0; } catch (_) {}
      } catch (e) { o.ok = false; o.error = e.message; }
      const loc = locate(id);
      if (!o.ok) o.stopped = true;   // not answering: its database can be checked and compacted directly
      o.folder = loc && loc.db ? { found: true, db: loc.db, how: loc.how } : { found: false, error: loc && loc.error || '', set: c.folders[id] || '' };
      const m = st.measures[id];
      o.measure = m && o.folder.found && m.db === o.folder.db ? m : null;
      o.verdict = o.measure ? verdictOf(o.measure, 15) : null;
      o.integrity = st.integrity[id] && o.folder.found ? st.integrity[id] : null;
      return o;
    }));
    return { apps, job: job ? Object.assign({}, job) : null, backups: backups(), settings: c, cleanup: cleanCfg(), kept: d.kept ? d.kept.count() : 0, history: st.history.slice(0, 40), dir: DIR };
  }

  /* ---------- API ---------- */
  async function handle (rq, res, u, me) {
    const p = u.pathname;
    if (!me || me.role !== 'admin') return d.sendJSON(res, 403, { message: 'Admins only' });
    try {
      if (p === '/api/admin/arrcare' && rq.method === 'GET') return d.sendJSON(res, 200, await status());
      if (p === '/api/admin/arrcare/kept' && rq.method === 'GET') return d.sendJSON(res, 200, { movies: d.kept ? d.kept.list().map(m => ({ tmdbId: m.tmdbId, title: m.title, year: m.year, quality: m.movieFile && m.movieFile.quality && m.movieFile.quality.quality ? m.movieFile.quality.quality.name : '', size: m.movieFile ? m.movieFile.size : 0, path: m.movieFile ? m.movieFile.path : m.path, keptAt: m.keptAt })) : [] });
      const bm = p.match(/^\/api\/admin\/arrcare\/backups\/([^/]+)$/);
      if (bm) {
        const n = safeName(decodeURIComponent(bm[1])); if (!n) return d.sendJSON(res, 400, { message: 'Not a backup' });
        const f = path.join(DIR, n);
        if (rq.method === 'DELETE') { try { fs.rmSync(f); } catch (_) { return d.sendJSON(res, 404, { message: 'Not found' }); } addHistory({ action: 'delete', title: 'Deleted a backup', ok: true, note: n, who: me.username }); return d.sendJSON(res, 200, { ok: true }); }
        if (rq.method === 'GET') {
          let s; try { s = fs.statSync(f); } catch (_) { return d.sendJSON(res, 404, { message: 'Not found' }); }
          res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': s.size, 'Content-Disposition': 'attachment; filename="' + n + '"', 'Cache-Control': 'no-store' });
          return fs.createReadStream(f).pipe(res);
        }
      }
      if (rq.method !== 'POST') return false;
      let b = {}; try { b = JSON.parse((await d.readBody(rq)) || '{}'); } catch (_) {}
      if (p === '/api/admin/arrcare/backup') { runBackup(Array.isArray(b.apps) ? b.apps : null, me.username); return d.sendJSON(res, 202, { ok: true }); }
      if (p === '/api/admin/arrcare/defrag') { runDefrag(String(b.app || ''), me.username, b.backupFirst != null ? !!b.backupFirst : cfg().backupBeforeDefrag); return d.sendJSON(res, 202, { ok: true }); }
      if (p === '/api/admin/arrcare/kept/forget') {
        const ids = (Array.isArray(b.tmdbIds) ? b.tmdbIds : []).map(Number).filter(Boolean);
        const n = d.kept ? d.kept.remove(ids) : 0;
        if (n && d.libraryChanged) { try { d.libraryChanged(); } catch (_) {} }
        addHistory({ action: 'kept', app: 'radarr', title: 'Forgot ' + n + ' kept movie' + (n === 1 ? '' : 's'), ok: true, note: 'MEDIARR no longer shows ' + (n === 1 ? 'it' : 'them') + ' as in the library.', who: me.username });
        return d.sendJSON(res, 200, { ok: true, forgot: n });
      }
      if (p === '/api/admin/arrcare/cleanup/preview') return d.sendJSON(res, 200, await cleanupPreview(b.types, b.tags));
      if (p === '/api/admin/arrcare/cleanup') {
        const c = cleanCfg();
        await runCleanup(b.ids, { types: b.types, tags: b.tags, backupFirst: b.backupFirst != null ? !!b.backupFirst : c.backupFirst, exclusion: b.exclusion != null ? !!b.exclusion : c.exclusion, compact: b.compact !== false }, me.username);
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/arrcare/offline') {
        const id = String(b.app || ''); if (!APPS[id]) return d.sendJSON(res, 400, { message: 'Which app?' });
        await startOffline(id, me.username);
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/arrcare/measure') {
        const id = String(b.app || ''); if (!APPS[id] || !locate(id) || !locate(id).db) return d.sendJSON(res, 400, { message: 'MEDIARR can’t reach that app’s data folder' });
        startJob('measure', 'Measuring ' + APPS[id].label + '’s database', async () => { await measure(id, 'manual'); });
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/arrcare/integrity') {
        const id = String(b.app || ''); const loc = APPS[id] && locate(id); if (!loc || !loc.db) return d.sendJSON(res, 400, { message: 'MEDIARR can’t reach that app’s data folder' });
        startJob('integrity', 'Checking ' + APPS[id].label + '’s database', async () => {
          const r = await runWorker({ job: 'integrity', db: loc.db, full: true }, null, 2 * 3600000);
          st.integrity[id] = Object.assign(r, { at: Date.now() }); save();
          addHistory({ action: 'integrity', app: id, title: 'Checked ' + APPS[id].label + '’s database', ok: r.ok, note: r.ok ? 'No damage found' : r.indexOnly ? 'Only indexes are damaged (' + (r.count || r.problems.length) + ' problems, e.g. ' + r.problems[0] + '). Repairable: stop ' + APPS[id].label + ' and use Compact while stopped, which rebuilds them from the data.' : (r.count || r.problems.length) + ' problems: ' + r.problems.slice(0, 2).join('; '), who: me.username });
        });
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/arrcare/settings') {
        const c = d.readConfig(), cur = cfg();
        if (['off', 'daily', 'weekly'].includes(b.schedule)) cur.schedule = b.schedule;
        if (b.keep != null && [3, 5, 7, 10, 14, 30, 60].includes(Number(b.keep))) cur.keep = Number(b.keep);
        if (b.removeFromApps != null) cur.removeFromApps = !!b.removeFromApps;
        if (b.backupBeforeDefrag != null) cur.backupBeforeDefrag = !!b.backupBeforeDefrag;
        if (b.cleanup && typeof b.cleanup === 'object') {
          const cc = cleanCfg();
          if (b.cleanup.types && typeof b.cleanup.types === 'object') for (const k of ['web', 'bluray', 'remux']) if (b.cleanup.types[k] != null) cc.types[k] = !!b.cleanup.types[k];
          if (Array.isArray(b.cleanup.tags)) { try { cc.tags = checkTags(b.cleanup.tags); } catch (e) { return d.sendJSON(res, 400, { message: e.message }); } }
          if (b.cleanup.backupFirst != null) cc.backupFirst = !!b.cleanup.backupFirst;
          if (b.cleanup.exclusion != null) cc.exclusion = !!b.cleanup.exclusion;
          cur.cleanup = cc;
        }
        if (b.copyTo !== undefined) {
          const v = String(b.copyTo || '').trim();
          if (v) { try { writableDir(v); } catch (e) { return d.sendJSON(res, 400, { message: 'MEDIARR can’t write to ' + v + ': ' + e.message }); } }
          cur.copyTo = v;
        }
        if (b.folders && typeof b.folders === 'object') for (const id of Object.keys(APPS)) if (b.folders[id] !== undefined) {
          const v = String(b.folders[id] || '').trim();
          if (v && !resolveDb(id, v)) return d.sendJSON(res, 400, { message: APPS[id].db + ' isn’t in that folder. Point it at ' + APPS[id].label + '’s data folder (the one with config.xml).' });
          cur.folders[id] = v;
        }
        c.arrCare = cur; d.writeConfig(c); prune();
        return d.sendJSON(res, 200, { ok: true, settings: cur });
      }
      return false;
    } catch (e) { return d.sendJSON(res, e.status || 400, { message: e.message }); }
  }
  return { handle, status, writeZip };
}
const fmtBytes = n => { n = Number(n) || 0; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i]; };
const pct = x => x == null ? '?' : Math.round(x * 100) + '%';

module.exports = { createArrCare, writeZip, APPS, fileKind, tagMatcher, checkTags, radarrQuality, mediaInfoFromDb, movieFromDb };
