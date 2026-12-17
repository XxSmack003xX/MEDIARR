'use strict';
/*
 * Plex maintenance (v2.21): keeps Plex Media Server quick.
 *
 *   - Database health: size, wasted (free) space and fragmentation of Plex's library database,
 *     measured read-only from the file itself (SQLite header + the dbstat table, in a worker thread).
 *     Needs Plex's data folder to be reachable from MEDIARR (same computer, or mounted into the container).
 *   - Optimize the database, clean bundles, empty trash, clean old cache files, back up the database,
 *     clear old photo-transcoder cache: all through Plex's own API (photo cache: files older than 30 days).
 *   - Plex's performance settings, with recommended values and why.
 *   - Plex's scheduled (butler) tasks, run on demand; folder sizes; a history of what was done;
 *     optional automatic optimize when the database is fragmented and nobody is watching.
 *
 * State lives in <data>/plex-care.json. API: /api/admin/plexcare (admins only).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');

const DB_NAME = 'com.plexapp.plugins.library.db';
const TICK = 30 * 60000;
const PHOTO_CACHE_DAYS = 30;
const POLL_MS = Number(process.env.MEDIARR_PLEXCARE_POLL_MS) || 3000;
const QUIET_DONE_MS = Number(process.env.MEDIARR_PLEXCARE_QUIET_MS) || 20000;   // a task Plex never lists as an activity counts as done after this
const DEFAULTS = { dataPath: '', autoOptimize: 'off', threshold: 15, onlyIdle: true };

/* Plex settings worth knowing about for speed. Shown only if this Plex has them; a recommendation
   is only offered when the value is one Plex accepts. */
const PREFS = [
  { id: 'GenerateBIFBehavior', rec: 'scheduled', group: 'Background work', why: 'Video preview thumbnails are one of the heaviest jobs Plex does. As a scheduled task they’re made in the maintenance window, not while media is being added or watched.' },
  { id: 'GenerateChapterThumbBehavior', rec: 'scheduled', group: 'Background work', why: 'Chapter thumbnails read through every video. Leave them to the maintenance window.' },
  { id: 'LoudnessAnalysisBehavior', rec: 'scheduled', group: 'Background work', why: 'Loudness analysis reads every music and video file. Running it as a scheduled task keeps the server free during the day.' },
  { id: 'GenerateIntroMarkerBehavior', rec: 'scheduled', group: 'Background work', why: 'Intro detection decodes the audio of every episode. As a scheduled task it doesn’t compete with streams.' },
  { id: 'GenerateCreditsMarkerBehavior', rec: 'scheduled', group: 'Background work', why: 'Credits detection decodes video. As a scheduled task it doesn’t compete with streams.' },
  { id: 'GenerateAdMarkerBehavior', rec: 'scheduled', group: 'Background work', why: 'Ad detection decodes recordings. As a scheduled task it doesn’t compete with streams.' },
  { id: 'GenerateVADBehavior', rec: 'scheduled', group: 'Background work', why: 'Voice activity detection decodes audio. As a scheduled task it doesn’t compete with streams.' },
  { id: 'ScannerLowPriority', rec: true, group: 'Background work', why: 'Library scans run at a lower priority, so playback stays smooth during a scan.' },
  { id: 'ButlerStartHour', group: 'Maintenance window', why: 'When Plex starts its scheduled maintenance. Pick a time nobody watches.' },
  { id: 'ButlerEndHour', group: 'Maintenance window', why: 'When Plex stops starting maintenance tasks.' },
  { id: 'ButlerTaskOptimizeDatabase', rec: true, group: 'Maintenance window', why: 'Plex optimizes its database every week. Keeps browsing and searching quick.' },
  { id: 'ButlerTaskCleanOldBundles', rec: true, group: 'Maintenance window', why: 'Removes artwork and metadata left over from deleted media.' },
  { id: 'ButlerTaskCleanOldCacheFiles', rec: true, group: 'Maintenance window', why: 'Removes old cache files so the cache doesn’t grow forever.' },
  { id: 'ButlerTaskBackupDatabase', rec: true, group: 'Maintenance window', why: 'Keeps a backup of the database, so an optimize or a crash can always be undone.' },
  { id: 'ButlerTaskUpgradeMediaAnalysis', rec: true, group: 'Maintenance window', why: 'Updates media analysis after Plex updates, in the maintenance window.' },
  { id: 'FSEventLibraryUpdatesEnabled', rec: true, group: 'Library scans', why: 'Plex notices new and changed files by itself and scans only those, instead of waiting for a full scan.' },
  { id: 'FSEventLibraryPartialScanEnabled', rec: true, group: 'Library scans', why: 'When something changes, only that folder is scanned. Much less work than a full scan.' },
  { id: 'ScheduledLibraryUpdatesEnabled', group: 'Library scans', why: 'Full scans on a timer. With automatic (partial) scans on, a long interval is enough.' },
  { id: 'ScheduledLibraryUpdateInterval', group: 'Library scans', why: 'How often the full scan runs.' },
  { id: 'autoEmptyTrash', group: 'Library scans', why: 'Empties the trash after every scan. Careful: if a drive or network share is offline during a scan, its items are removed from Plex too.' },
  { id: 'HardwareAcceleratedCodecs', rec: true, group: 'Transcoding', why: 'Uses the graphics chip to decode video (Plex Pass). Far less CPU per stream. Harmless if there’s no supported chip.' },
  { id: 'HardwareAcceleratedEncoders', rec: true, group: 'Transcoding', why: 'Uses the graphics chip to encode video (Plex Pass). Far less CPU per stream.' },
  { id: 'TranscoderTempDirectory', group: 'Transcoding', why: 'Where transcodes are written. A fast SSD, or RAM (e.g. /dev/shm or /transcode on tmpfs), makes conversions start quicker.' },
  { id: 'TranscoderThrottleBuffer', group: 'Transcoding', why: 'Seconds of video Plex converts ahead before slowing down. Higher uses more CPU and disk.' },
  { id: 'TranscoderH264BackgroundPreset', rec: 'veryfast', group: 'Transcoding', why: 'Speed preset for background conversions (Optimize versions, downloads). Faster presets use much less CPU.' },
  { id: 'TranscodeCountLimit', group: 'Transcoding', why: 'Most conversions at the same time. A limit protects playback for everyone on a small server.' },
  { id: 'DlnaEnabled', rec: false, group: 'Network', why: 'The DLNA server announces itself and answers devices on your network all day. Turn it off unless you use DLNA.' },
  { id: 'LogVerbose', rec: false, group: 'Logging', why: 'Verbose logs write a lot to disk. Only needed when troubleshooting.' },
  { id: 'logDebug', rec: false, group: 'Logging', why: 'Debug logs write to disk constantly. Only needed when troubleshooting.' }
];

/* Plex activities that are library scanning or the media work a scan sets off. Never database work. */
const SCAN_RE = /library\.(update|refresh)|scan|refresh|media\.generate|analy[sz]|thumbnail|preview|marker|loudness|credits|intro|chapter|sonic|voice/i;
const NOT_SCAN_RE = /optimi[sz]|database|backup|bundle|trash|clean/i;
const isScanWork = a => { const s = (a.type || '') + ' ' + (a.title || ''); return SCAN_RE.test(s) && !NOT_SCAN_RE.test(s); };

const ACTIONS = {
  optimize: { title: 'Optimize database', req: ['PUT', '/library/optimize?async=1'], watch: /optimi[sz]|database/i, notify: true },
  bundles: { title: 'Clean bundles', req: ['PUT', '/library/clean/bundles?async=1'], watch: /bundle|clean/i },
  trash: { title: 'Empty trash', each: 'emptyTrash', watch: /trash/i },
  cache: { title: 'Clean old cache files', req: ['POST', '/butler/CleanOldCacheFiles'], watch: /cache/i },
  backup: { title: 'Back up database', req: ['POST', '/butler/BackupDatabase'], watch: /back ?up/i },
  photocache: { title: 'Clear old photo cache', local: true }
};

/* ---------- the worker: reads Plex's database and folders, never writes the database ---------- */
const WORKER = `
const { parentPort, workerData: w } = require('worker_threads');
const fs = require('fs'), path = require('path');
const say = m => parentPort.postMessage(m);
function header (p) {
  const fd = fs.openSync(p, 'r'); const b = Buffer.alloc(100); fs.readSync(fd, b, 0, 100, 0); fs.closeSync(fd);
  if (b.toString('latin1', 0, 16) !== 'SQLite format 3\\u0000') throw new Error('This isn’t a SQLite database');
  let ps = b.readUInt16BE(16); if (ps === 1) ps = 65536;
  const size = fs.statSync(p).size;
  const change = b.readUInt32BE(24), pages = b.readUInt32BE(28), free = b.readUInt32BE(36), valid = b.readUInt32BE(92);
  const pageCount = pages && change === valid ? pages : Math.floor(size / ps);
  let wal = 0; try { wal = fs.statSync(p + '-wal').size; } catch (_) {}
  return { pageSize: ps, pageCount, freePages: free, size, wal, wal_mode: b[18] === 2 };
}
function deep (p, h) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(p, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=1');
    const pc = db.prepare('PRAGMA page_count').get().page_count;
    const fc = db.prepare('PRAGMA freelist_count').get().freelist_count;
    const owner = {};
    for (const r of db.prepare("SELECT name, tbl_name, type FROM sqlite_schema WHERE rootpage > 0").all()) owner[r.name] = r.type === 'index' ? r.tbl_name : r.name;
    const per = Object.create(null); let n = 0, leaf = 0, gaps = 0, unused = 0, used = 0;
    for (const r of db.prepare('SELECT name, pageno, pagetype, unused, pgsize FROM dbstat').iterate()) {
      n++;
      if (n % 25000 === 0) say({ progress: Math.min(0.99, n / Math.max(1, pc - fc)) });
      const t = per[r.name] || (per[r.name] = { name: r.name, table: owner[r.name] || r.name, pages: 0, leaf: 0, gaps: 0, prev: 0, unused: 0 });
      t.pages++; t.unused += r.unused || 0; unused += r.unused || 0; used += r.pgsize || 0;
      if (r.pagetype === 'leaf') { if (t.prev && r.pageno !== t.prev + 1) { t.gaps++; gaps++; } t.prev = r.pageno; t.leaf++; leaf++; }
    }
    const tables = Object.values(per).map(t => ({ name: t.name, table: t.table, pages: t.pages, bytes: t.pages * h.pageSize, frag: t.leaf > 1 ? t.gaps / (t.leaf - 1) : 0 }));
    tables.sort((a, b) => b.bytes - a.bytes);
    return { pageCount: pc, freePages: fc, leafPages: leaf, fragmented: gaps, frag: leaf > 1 ? gaps / (leaf - 1) : 0, slack: used ? unused / used : 0, objects: tables.length, biggest: tables.slice(0, 12) };
  } finally { try { db.close(); } catch (_) {} }
}
function integrity (p, full) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(p, { readOnly: true });
  try {
    db.exec('PRAGMA query_only=1');
    let rows;
    // full: also compares every index with its table (quick_check skips that); used for Radarr/Sonarr/Lidarr
    try { rows = full ? db.prepare('PRAGMA integrity_check(100)').all().map(r => r.integrity_check) : db.prepare('PRAGMA quick_check(20)').all().map(r => r.quick_check); }
    catch (e) {
      // Plex's search tables use its own tokenizer, which plain SQLite doesn't have: check every real table
      // (with its indexes) one by one instead. The search tables' data lives in those real tables too.
      if (!/tokenizer|no such module/i.test(e.message)) throw e;
      rows = [];
      const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND rootpage > 0").all().map(r => r.name);
      for (const t of tables) for (const r of db.prepare('PRAGMA quick_check(' + JSON.stringify(t) + ')').all()) if (r.quick_check !== 'ok') rows.push(t + ': ' + r.quick_check);
      if (rows.length && rows[0] === 'ok') rows = rows.slice(1);
      if (!rows.length) rows = ['ok'];
    }
    const problems = [];
    for (const r of rows) for (const line of String(r).split(String.fromCharCode(10))) { const l = line.trim(); if (l && l !== 'ok' && !l.includes('*** in database')) problems.push(l); }
    // damage only in indexes (rebuilt from the data with REINDEX) is repairable
    const indexOnly = problems.length > 0 && problems.every(l => /^(row [0-9]+ missing from index |wrong # of entries in index |non-unique entry in UNIQUE index )/.test(l));
    return { ok: !problems.length, problems: problems.slice(0, 8), count: problems.length, indexOnly };
  }
  finally { try { db.close(); } catch (_) {} }
}
function walk (dir, budgetMs, onFile) {
  const end = Date.now() + budgetMs; let bytes = 0, files = 0, partial = false; const stack = [dir];
  while (stack.length) {
    if (Date.now() > end) { partial = true; break; }
    const d = stack.pop(); let list;
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of list) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) stack.push(f);
      else if (e.isFile()) { try { const s = fs.statSync(f); if (onFile && onFile(f, s) === false) continue; bytes += s.size; files++; } catch (_) {} }
    }
  }
  return { bytes, files, partial };
}
try {
  if (w.job === 'measure') { const h = header(w.db); let d = null, deepError = '';
    if (w.deep) { try { d = deep(w.db, h); } catch (e) { deepError = e.message; } }
    say({ done: true, result: { header: h, deep: d, deepError } }); }
  else if (w.job === 'integrity') say({ done: true, result: integrity(w.db, w.full) });
  else if (w.job === 'folders') { const out = {};
    for (const [k, rel] of w.folders) { const p = path.join(w.root, rel); if (!fs.existsSync(p)) continue; say({ phase: k }); out[k] = walk(p, w.budget); }
    say({ done: true, result: out }); }
  else if (w.job === 'photocache') { const cut = Date.now() - w.days * 86400000; let removed = 0, freed = 0, failed = 0;
    walk(w.dir, w.budget, (f, s) => { if (s.mtimeMs >= cut) return false; try { fs.unlinkSync(f); removed++; freed += s.size; } catch (_) { failed++; } return false; });
    say({ done: true, result: { removed, freed, failed } }); }
} catch (e) { say({ done: true, error: e.message }); }
`;

function runWorker (data, onMsg, timeoutMs) {
  return new Promise((resolve, reject) => {
    let wk;
    try { wk = new Worker(WORKER, { eval: true, workerData: data, stderr: true }); } catch (e) { return reject(e); }
    wk.stderr.resume();   // node:sqlite prints an "experimental" warning; not ours to show
    const t = setTimeout(() => { wk.terminate(); reject(new Error('Took too long')); }, timeoutMs || 30 * 60000);
    wk.on('message', m => {
      if (m.done) { clearTimeout(t); wk.terminate(); if (m.error) reject(new Error(m.error)); else resolve(m.result); }
      else if (onMsg) onMsg(m);
    });
    wk.on('error', e => { clearTimeout(t); reject(e); });
    wk.on('exit', c => { clearTimeout(t); reject(new Error('Stopped (' + c + ')')); });
  });
}

/* where Plex keeps its data, on the usual installs */
function candidates () {
  const home = os.homedir();
  const out = [
    process.env.MEDIARR_PLEX_DATA, process.env.PLEX_MEDIA_SERVER_APPLICATION_SUPPORT_DIR && path.join(process.env.PLEX_MEDIA_SERVER_APPLICATION_SUPPORT_DIR, 'Plex Media Server'),
    '/plex', '/plex-config', '/plexdata', '/plex/config',
    '/config/Library/Application Support/Plex Media Server',
    '/var/lib/plexmediaserver/Library/Application Support/Plex Media Server',
    '/var/snap/plexmediaserver/common/Library/Application Support/Plex Media Server',
    '/usr/local/plexdata/Plex Media Server', '/usr/local/plexdata-plexpass/Plex Media Server',
    '/volume1/PlexMediaServer/AppData/Plex Media Server', '/volume1/Plex/Library/Application Support/Plex Media Server',
    '/share/CACHEDEV1_DATA/.qpkg/PlexMediaServer/Library/Plex Media Server',
    '/mnt/user/appdata/plex/Library/Application Support/Plex Media Server', '/mnt/user/appdata/Plex-Media-Server/Library/Application Support/Plex Media Server',
    path.join(home, 'Library/Application Support/Plex Media Server')
  ];
  if (process.env.LOCALAPPDATA) out.push(path.join(process.env.LOCALAPPDATA, 'Plex Media Server'));
  return out.filter(Boolean);
}
/* a folder (Plex Media Server, Plug-in Support, Databases, or the one above it) or the .db file → { db, root } */
function resolveDb (p) {
  if (!p) return null;
  p = String(p).trim().replace(/^~(?=$|[\\/])/, os.homedir());
  const tries = [
    [p, null],
    [path.join(p, 'Plug-in Support', 'Databases', DB_NAME), p],
    [path.join(p, 'Library', 'Application Support', 'Plex Media Server', 'Plug-in Support', 'Databases', DB_NAME), path.join(p, 'Library', 'Application Support', 'Plex Media Server')],
    [path.join(p, 'Plex Media Server', 'Plug-in Support', 'Databases', DB_NAME), path.join(p, 'Plex Media Server')],
    [path.join(p, 'Databases', DB_NAME), path.dirname(p)],
    [path.join(p, DB_NAME), path.dirname(path.dirname(p))]
  ];
  for (const [f, root] of tries) {
    try { const s = fs.statSync(f); if (s.isFile() && path.basename(f) === DB_NAME) return { db: f, root: root || path.dirname(path.dirname(path.dirname(f))) }; } catch (_) {}
  }
  return null;
}
/* folder browser for picking Plex's data folder: folder names only, never file contents */
function rootsOf () {
  if (process.platform === 'win32') { const out = []; for (const l of 'CDEFGHIJKLMNOPQRSTUVWXYZ') { try { if (fs.statSync(l + ':\\').isDirectory()) out.push(l + ':\\'); } catch (_) {} } return out; }
  return ['/'];
}
function browse (dir, want) {
  want = /^(radarr|sonarr|lidarr)\.db$/.test(String(want || '')) ? String(want) : '';
  const has = p => { if (!want) return false; try { return fs.statSync(path.join(p, want)).isFile() || fs.statSync(path.join(p, 'config', want)).isFile(); } catch (_) { try { return fs.statSync(path.join(p, 'config', want)).isFile(); } catch (_) { return false; } } };
  const roots = rootsOf();
  let p = String(dir || '').trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (!p) return { path: '', parent: null, dirs: roots.map(r => ({ name: r, path: r, plex: want ? has(r) : !!resolveDb(r) })), roots };
  p = path.resolve(p);
  let st; try { st = fs.statSync(p); } catch (_) { const e = new Error('That folder doesn’t exist (here, where MEDIARR runs)'); e.status = 404; throw e; }
  if (!st.isDirectory()) p = path.dirname(p);
  let list;
  try { list = fs.readdirSync(p, { withFileTypes: true }); } catch (e) { const er = new Error(e.code === 'EACCES' || e.code === 'EPERM' ? 'MEDIARR isn’t allowed to open that folder' : 'Couldn’t open that folder'); er.status = 403; throw er; }
  const dirs = [];
  for (const e of list) {
    let isDir = e.isDirectory();
    if (!isDir && e.isSymbolicLink()) { try { isDir = fs.statSync(path.join(p, e.name)).isDirectory(); } catch (_) {} }
    if (!isDir) continue;
    const full = path.join(p, e.name);
    dirs.push({ name: e.name, path: full, hidden: e.name.startsWith('.') || e.name.startsWith('$'), plex: want ? has(full) : (e.name === 'Plex Media Server' || /plex/i.test(e.name) ? !!resolveDb(full) : false) });
  }
  dirs.sort((a, b) => (b.plex - a.plex) || (a.hidden - b.hidden) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const parent = path.dirname(p) === p ? null : path.dirname(p);
  const here = want ? (has(p) ? { db: path.join(p, want), root: p } : null) : resolveDb(p);
  return { path: p, parent, dirs: dirs.slice(0, 2000), more: dirs.length > 2000, roots, plex: here ? { db: here.db, root: here.root } : null };
}
function machineIdOf (root) {
  try { const x = fs.readFileSync(path.join(root, 'Preferences.xml'), 'utf8'); const m = x.match(/\bProcessedMachineIdentifier="([^"]+)"/) || x.match(/\bMachineIdentifier="([^"]+)"/); return m ? m[1] : ''; } catch (_) { return ''; }
}
function verdictOf (m, threshold) {
  if (!m || !m.header) return null;
  const h = m.header, d = m.deep;
  const freePct = h.pageCount ? (d ? d.freePages : h.freePages) / (d ? d.pageCount : h.pageCount) : 0;
  const frag = d ? d.frag : null;
  const t = Math.max(1, Number(threshold) || 15) / 100;
  let level = 'good';
  if ((frag != null && frag >= t * 2) || freePct >= Math.max(0.2, t)) level = 'optimize';
  else if ((frag != null && frag >= t) || freePct >= Math.max(0.1, t / 2)) level = 'soon';
  return { level, freePct, frag, wasted: Math.round(freePct * h.size) };
}
const fmtBytes = n => { n = Number(n) || 0; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; } return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i]; };
const pct = x => x == null ? '?' : Math.round(x * 100) + '%';

function createPlexCare (d) {
  const FILE = path.join(d.dataDir, 'plex-care.json');
  let st = load();
  let job = null;          // { kind, title, startedAt, progress, phase }
  let cache = { at: 0, data: null };

  function load () {
    let s = null;
    try { s = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (_) {}
    s = s && typeof s === 'object' ? s : {};
    s.history = Array.isArray(s.history) ? s.history : [];
    s.measure = s.measure || null;
    s.folders = s.folders || null;
    s.integrity = s.integrity || null;
    s.lastAuto = s.lastAuto || 0;
    return s;
  }
  function save () { try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(st)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { d.log('plex maintenance: ' + e.message); } }
  const cfg = () => Object.assign({}, DEFAULTS, d.readConfig().plexCare || {});
  const plexCfg = () => { const p = d.readConfig().plex || {}; return { base: p.url ? d.normUrl(p.url) : '', token: p.token || '' }; };
  function addHistory (e) { st.history.unshift(Object.assign({ at: Date.now() }, e)); st.history = st.history.slice(0, 60); save(); }

  async function plex (pq, method, timeout) {
    const p = plexCfg();
    if (!p.base || !p.token) throw new Error('Plex isn’t set up in MEDIARR');
    const up = await d.upstream(p.base + pq, { method: method || 'GET', headers: { 'X-Plex-Token': p.token, Accept: 'application/json' }, timeout: timeout || 20000 });
    if (up.status === 401) throw new Error('Plex refused the token (it needs the server owner’s token)');
    if (up.status === 403) throw new Error('Plex refused: this needs the server owner’s token');
    if (up.status >= 400) { const e = new Error('Plex answered HTTP ' + up.status); e.status = up.status; throw e; }
    const t = up.body ? up.body.toString('utf8') : '';
    if (!t.trim()) return {};
    try { return JSON.parse(t).MediaContainer || {}; } catch (_) { return {}; }
  }

  /* ---------- database location ---------- */
  function locate () {
    const c = cfg();
    if (c.dataPath) { const r = resolveDb(c.dataPath); return r ? Object.assign(r, { how: 'set' }) : { error: 'Plex’s database isn’t in ' + c.dataPath, how: 'set' }; }
    for (const p of candidates()) { const r = resolveDb(p); if (r) return Object.assign(r, { how: 'found' }); }
    return null;
  }

  /* ---------- measuring ---------- */
  async function measure (deep, why) {
    const loc = locate();
    if (!loc || !loc.db) throw new Error(loc && loc.error ? loc.error : 'MEDIARR can’t reach Plex’s data folder yet');
    const res = await runWorker({ job: 'measure', db: loc.db, deep: deep !== false }, m => { if (job && m.progress != null) job.progress = m.progress; }, 60 * 60000);
    st.measure = Object.assign(res, { at: Date.now(), db: loc.db, why: why || 'manual' });
    save();
    return st.measure;
  }
  function startJob (kind, title, fn) {
    if (job) { const e = new Error('Busy: ' + job.title); e.status = 409; throw e; }
    job = { kind, title, startedAt: Date.now(), progress: null, phase: '' };
    Promise.resolve().then(fn).catch(e => {
      addHistory({ action: kind, title, ok: false, note: e.message });
      d.log('plex maintenance: ' + title + ': ' + e.message);
    }).finally(() => { job = null; cache.at = 0; });
  }

  /* ---------- actions ---------- */
  async function activities () {
    try { const mc = await plex('/activities'); return (mc.Activity || []).map(a => ({ uuid: a.uuid, type: a.type || '', title: a.title || '', subtitle: a.subtitle || '', cancellable: !!a.cancellable, scan: isScanWork(a), progress: a.progress != null ? Number(a.progress) : null })); } catch (_) { return []; }
  }
  async function watching () { try { const mc = await plex('/status/sessions'); return Number(mc.size || (mc.Metadata || []).length || 0); } catch (_) { return 0; } }
  async function waitForPlex (re, maxMs) {
    const start = Date.now(); let seen = false, quietSince = Date.now();
    while (Date.now() - start < maxMs) {
      await new Promise(r => setTimeout(r, POLL_MS));
      const mine = (await activities()).filter(a => re.test(a.type + ' ' + a.title));
      if (mine.length) { seen = true; quietSince = Date.now(); if (job) { job.phase = mine[0].title + (mine[0].subtitle ? ' — ' + mine[0].subtitle : ''); if (mine[0].progress != null) job.progress = mine[0].progress / 100; } }
      else if (seen || Date.now() - quietSince > QUIET_DONE_MS) return true;
    }
    return false;
  }
  function runAction (name, who, opts) {
    const A = ACTIONS[name];
    if (!A) { const e = new Error('Unknown action'); e.status = 400; throw e; }
    startJob(name, A.title, async () => {
      const t0 = Date.now(); let note = '', before = null, after = null;
      if (name === 'photocache') {
        const loc = locate();
        if (!loc || !loc.root) throw new Error('MEDIARR can’t reach Plex’s data folder');
        const dir = path.join(loc.root, 'Cache', 'PhotoTranscoder');
        if (!fs.existsSync(dir)) throw new Error('Plex has no photo cache folder');
        try { fs.accessSync(dir, fs.constants.W_OK); } catch (_) { throw new Error('MEDIARR can only read Plex’s data folder, so it can’t clear the cache. Mount it writable to use this.'); }
        job.phase = 'Removing cached images older than ' + PHOTO_CACHE_DAYS + ' days';
        const r = await runWorker({ job: 'photocache', dir, days: PHOTO_CACHE_DAYS, budget: 20 * 60000 });
        note = r.removed ? 'Removed ' + r.removed.toLocaleString() + ' old images, freed ' + fmtBytes(r.freed) : 'Nothing older than ' + PHOTO_CACHE_DAYS + ' days';
        if (r.failed) note += ' (' + r.failed + ' couldn’t be removed)';
      } else {
        if (name === 'optimize' && locate() && locate().db) { job.phase = 'Measuring first'; try { before = await measure(true, 'before optimize'); } catch (_) {} }
        if (A.each) {
          const secs = ((await plex('/library/sections')).Directory || []);
          for (const s of secs) { job.phase = A.title + ': ' + s.title; await plex('/library/sections/' + encodeURIComponent(s.key) + '/' + A.each, 'PUT'); }
          note = secs.length + ' ' + (secs.length === 1 ? 'library' : 'libraries');
        } else if (A.req[1].startsWith('/butler/')) await butlerStart(A.req[1].slice(8), A.title);
        else await plex(A.req[1], A.req[0], 60000);
        job.phase = 'Plex is working'; job.progress = null;
        const done = await waitForPlex(A.watch, name === 'optimize' ? 3 * 3600000 : 3600000);
        if (!done) note = (note ? note + '. ' : '') + 'Still running in Plex after a long time';
        if (name === 'optimize' && before) { job.phase = 'Measuring again'; job.progress = null; try { after = await measure(true, 'after optimize'); } catch (_) {} }
        if (before && after) {
          const vb = verdictOf(before, cfg().threshold), va = verdictOf(after, cfg().threshold);
          note = 'Fragmentation ' + pct(vb.frag) + ' → ' + pct(va.frag) + ', size ' + fmtBytes(before.header.size) + ' → ' + fmtBytes(after.header.size);
        }
      }
      const took = Math.round((Date.now() - t0) / 1000);
      addHistory({ action: name, title: A.title, ok: true, note, took, who: who || '' });
      if (A.notify || (opts && opts.auto)) d.notify('jobs', '🧹 Plex: ' + A.title.toLowerCase() + (opts && opts.auto ? ' (automatic)' : ''), note || 'Done in ' + took + ' s', 'good');
    });
  }

  /* ---------- stop scanning ---------- */
  async function scanning () {
    try { const mc = await plex('/library/sections'); return (mc.Directory || []).filter(s => s.refreshing === true || s.refreshing === 1 || s.refreshing === '1').map(s => s.title); } catch (_) { return []; }
  }
  async function stopScans (who) {
    const secs = (await plex('/library/sections')).Directory || [];
    const wasScanning = secs.filter(s => s.refreshing === true || s.refreshing === 1 || s.refreshing === '1').map(s => s.title);
    await plex('/library/sections/all/refresh', 'DELETE').catch(() => {});
    for (const s of secs) await plex('/library/sections/' + encodeURIComponent(s.key) + '/refresh', 'DELETE').catch(() => {});
    const stopped = [], kept = [];
    for (const a of await activities()) {
      if (!a.scan) continue;
      if (!a.cancellable) { kept.push(a.title); continue; }
      try { await plex('/activities/' + encodeURIComponent(a.uuid), 'DELETE'); stopped.push(a.title); } catch (_) { kept.push(a.title); }
    }
    const parts = [];
    parts.push(wasScanning.length ? 'Stopped scanning ' + wasScanning.join(', ') : 'No library was scanning');
    if (stopped.length) parts.push('cancelled ' + [...new Set(stopped)].join(', '));
    if (kept.length) parts.push('Plex wouldn’t cancel ' + [...new Set(kept)].join(', '));
    const note = parts.join('; ');
    addHistory({ action: 'stopscans', title: 'Stopped all scans', ok: true, note, who: who || '' });
    cache.at = 0;
    return { ok: true, note, libraries: wasScanning, cancelled: stopped, notCancelled: kept };
  }

  /* ---------- settings in Plex ---------- */
  function parseEnum (s) {
    if (!s) return null;
    return String(s).split('|').map(x => { const i = x.indexOf(':'); return i < 0 ? { value: x, label: x } : { value: x.slice(0, i), label: x.slice(i + 1) }; });
  }
  const asBool = v => v === true || v === 1 || v === '1' || v === 'true';
  async function prefs () {
    const mc = await plex('/:/prefs');
    const by = {}; for (const s of (mc.Setting || [])) by[s.id] = s;
    const out = [];
    for (const p of PREFS) {
      const s = by[p.id]; if (!s) continue;
      const type = s.type || 'text', choices = parseEnum(s.enumValues);
      let value = s.value, rec = p.rec;
      if (type === 'bool') { value = asBool(value); if (rec != null && typeof rec !== 'boolean') rec = undefined; }
      else if (rec != null) { if (choices && !choices.some(c => String(c.value) === String(rec))) rec = undefined; if (!choices && type !== 'text') rec = undefined; }
      out.push({ id: p.id, group: p.group, label: s.label || p.id, summary: s.summary || '', why: p.why, type, value, default: s.default, choices, rec: rec === undefined ? null : rec, ok: rec == null || String(value) === String(rec) });
    }
    return out;
  }
  async function setPref (id, value) {
    if (!PREFS.some(p => p.id === id)) { const e = new Error('MEDIARR doesn’t change that setting'); e.status = 400; throw e; }
    const v = typeof value === 'boolean' ? (value ? '1' : '0') : String(value == null ? '' : value);
    await plex('/:/prefs?' + encodeURIComponent(id) + '=' + encodeURIComponent(v), 'PUT');
  }

  /* ---------- scheduled tasks in Plex ---------- */
  // Plex starts one of its scheduled (butler) tasks with POST /butler/<name>
  async function butlerStart (name, title) {
    try { await plex('/butler/' + name, 'POST', 60000); }
    catch (e) {
      if (e.status === 404) { const er = new Error('Plex doesn’t have the task “' + (title || name) + '”, or it’s turned off in Plex’s Settings → Scheduled Tasks'); er.status = 400; throw er; }
      throw e;
    }
  }
  async function butler () {
    try { const mc = await plex('/butler'); const list = (mc.ButlerTasks && mc.ButlerTasks.ButlerTask) || mc.ButlerTask || []; return list.map(t => ({ name: t.name, title: t.title || t.name, description: t.description || '', enabled: t.enabled !== false, interval: t.interval || 0 })); } catch (_) { return []; }
  }

  /* ---------- automatic optimize ---------- */
  async function tick () {
    const c = cfg();
    if (c.autoOptimize === 'off' || job) return;
    if (st.integrity && !st.integrity.ok) return;   // damaged: a person needs to look first
    const every = c.autoOptimize === 'monthly' ? 30 * 86400000 : 7 * 86400000;
    if (Date.now() - st.lastAuto < every) return;
    const h = new Date().getHours(); if (h < 3 || h > 5) return;      // at night
    if (!plexCfg().token) return;
    if (c.onlyIdle && (await watching()) > 0) return;
    st.lastAuto = Date.now(); save();
    const loc = locate();
    if (loc && loc.db) {
      let m = null; try { m = await measure(true, 'scheduled check'); } catch (_) {}
      const v = verdictOf(m, c.threshold);
      if (v && v.level === 'good') { addHistory({ action: 'check', title: 'Scheduled check', ok: true, note: 'Database is healthy (fragmentation ' + pct(v.frag) + ', ' + pct(v.freePct) + ' free space). Nothing to do.' }); return; }
    }
    try { runAction('optimize', 'schedule', { auto: true }); } catch (_) {}
  }
  setInterval(() => { tick().catch(() => {}); }, TICK).unref();

  /* ---------- status ---------- */
  async function status () {
    const p = plexCfg(), c = cfg();
    const out = { ready: !!(p.base && p.token), settings: c, job: job ? Object.assign({}, job) : null, history: st.history.slice(0, 30), measure: st.measure, integrity: st.integrity, folders: st.folders, photoCacheDays: PHOTO_CACHE_DAYS };
    const loc = locate();
    out.db = loc && loc.db ? { found: true, path: loc.db, root: loc.root, how: loc.how } : { found: false, error: loc && loc.error || '', tried: c.dataPath ? [c.dataPath] : candidates().slice(0, 8) };
    if (out.db.found) { try { fs.accessSync(path.dirname(loc.db), fs.constants.W_OK); out.db.writable = true; } catch (_) { out.db.writable = false; } }
    if (out.measure && (!out.db.found || out.measure.db !== out.db.path)) out.measure = null;   // measured some other database, or it's out of reach now
    out.verdict = verdictOf(out.measure, c.threshold);
    if (!out.ready) return out;
    const now = Date.now();
    if (!cache.data || now - cache.at > 60000) {
      const info = {};
      try { const mc = await plex('/'); info.name = mc.friendlyName || ''; info.version = mc.version || ''; info.platform = [mc.platform, mc.platformVersion].filter(Boolean).join(' '); info.machineId = mc.machineIdentifier || ''; info.owner = mc.myPlex !== false; } catch (e) { info.error = e.message; }
      let pr = [], prErr = '';
      if (!info.error) { try { pr = await prefs(); } catch (e) { prErr = e.message; } }
      cache = { at: now, data: { info, prefs: pr, prefsError: prErr, butler: info.error ? [] : await butler() } };
    }
    Object.assign(out, cache.data);
    out.activities = out.info.error ? [] : await activities();
    out.watching = out.info.error ? 0 : await watching();
    out.scanning = out.info.error ? [] : await scanning();
    if (out.db.found && out.info.machineId) { const mid = machineIdOf(out.db.root); out.db.sameServer = mid ? mid === out.info.machineId : null; }
    return out;
  }

  /* ---------- API ---------- */
  async function handle (req, res, u, me) {
    const p = u.pathname;
    if (!me || me.role !== 'admin') return d.sendJSON(res, 403, { message: 'Admins only' });
    const body = async () => { if (req.method !== 'POST') return {}; try { return JSON.parse((await d.readBody(req)).toString('utf8') || '{}'); } catch (_) { return {}; } };
    const fail = (e) => d.sendJSON(res, e.status || 400, { message: e.message });
    try {
      if (p === '/api/admin/plexcare' && req.method === 'GET') return d.sendJSON(res, 200, await status());
      if (p === '/api/admin/plexcare/browse' && req.method === 'GET') {
        let want = u.searchParams.get('path') || '';
        if (!want && process.platform !== 'win32') want = '/';
        const wantDb = u.searchParams.get('want') || '';
        const r = browse(want, wantDb);
        r.shortcuts = wantDb ? [] : [...new Set(candidates().map(c => { const x = resolveDb(c); return x ? x.root : ''; }).filter(Boolean))];
        return d.sendJSON(res, 200, r);
      }
      if (req.method !== 'POST') return false;
      const b = await body();
      if (p === '/api/admin/plexcare/measure') {
        if (!locate() || !locate().db) return d.sendJSON(res, 400, { message: 'MEDIARR can’t reach Plex’s data folder yet' });
        startJob('measure', 'Measuring the database', async () => { await measure(b.deep !== false, 'manual'); });
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/plexcare/integrity') {
        const loc = locate(); if (!loc || !loc.db) return d.sendJSON(res, 400, { message: 'MEDIARR can’t reach Plex’s data folder yet' });
        startJob('integrity', 'Checking the database', async () => {
          const r = await runWorker({ job: 'integrity', db: loc.db }, null, 2 * 3600000);
          st.integrity = Object.assign(r, { at: Date.now() }); save();
          addHistory({ action: 'integrity', title: 'Database check', ok: r.ok, note: r.ok ? 'No problems found' : r.problems.slice(0, 3).join('; ') });
        });
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/plexcare/folders') {
        const loc = locate(); if (!loc || !loc.root) return d.sendJSON(res, 400, { message: 'MEDIARR can’t reach Plex’s data folder yet' });
        startJob('folders', 'Measuring folders', async () => {
          const r = await runWorker({ job: 'folders', root: loc.root, budget: 90000, folders: [['databases', 'Plug-in Support/Databases'], ['photo', 'Cache/PhotoTranscoder'], ['cache', 'Cache'], ['metadata', 'Metadata'], ['media', 'Media'], ['logs', 'Logs'], ['codecs', 'Codecs'], ['crash', 'Crash Reports']] }, m => { if (job && m.phase) job.phase = m.phase; }, 20 * 60000);
          st.folders = { at: Date.now(), sizes: r }; save();
        });
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/plexcare/action') {
        if (!plexCfg().token) return d.sendJSON(res, 400, { message: 'Plex isn’t set up in MEDIARR' });
        runAction(String(b.action || ''), me.username);
        return d.sendJSON(res, 202, { ok: true });
      }
      if (p === '/api/admin/plexcare/stopscans') {
        if (!plexCfg().token) return d.sendJSON(res, 400, { message: 'Plex isn’t set up in MEDIARR' });
        return d.sendJSON(res, 200, await stopScans(me.username));
      }
      if (p === '/api/admin/plexcare/butler') {
        const name = String(b.task || '');
        if (!/^[A-Za-z]+$/.test(name)) return d.sendJSON(res, 400, { message: 'Unknown task' });
        await butlerStart(name, b.title);
        addHistory({ action: 'butler', title: 'Started ' + (b.title || name), ok: true, note: 'Plex runs it in the background', who: me.username });
        return d.sendJSON(res, 200, { ok: true });
      }
      if (p === '/api/admin/plexcare/prefs') {
        const list = b.recommended ? (await prefs()).filter(x => x.rec != null && !x.ok) : [{ id: String(b.id || ''), rec: b.value, label: String(b.id || '') }];
        for (const x of list) await setPref(x.id, x.rec);
        cache.at = 0;
        addHistory({ action: 'prefs', title: b.recommended ? 'Applied recommended settings' : 'Changed a setting', ok: true, note: list.map(x => (x.label || x.id) + ' → ' + (typeof x.rec === 'boolean' ? (x.rec ? 'on' : 'off') : x.rec)).join(', ').slice(0, 400), who: me.username });
        return d.sendJSON(res, 200, { ok: true, changed: list.length });
      }
      if (p === '/api/admin/plexcare/settings') {
        const c = d.readConfig(); const cur = Object.assign({}, DEFAULTS, c.plexCare || {});
        if (b.dataPath !== undefined) {
          const v = String(b.dataPath || '').trim();
          if (v && !resolveDb(v)) return d.sendJSON(res, 400, { message: 'Plex’s database isn’t in that folder. Point it at the “Plex Media Server” folder.' });
          cur.dataPath = v;
        }
        if (['off', 'weekly', 'monthly'].includes(b.autoOptimize)) cur.autoOptimize = b.autoOptimize;
        if (b.threshold != null && Number(b.threshold) >= 5 && Number(b.threshold) <= 60) cur.threshold = Math.round(Number(b.threshold));
        if (b.onlyIdle != null) cur.onlyIdle = !!b.onlyIdle;
        c.plexCare = cur; d.writeConfig(c);
        return d.sendJSON(res, 200, { ok: true, settings: cur });
      }
      return false;
    } catch (e) { return fail(e); }
  }

  return { handle, status, verdictOf };
}

module.exports = { createPlexCare, resolveDb, verdictOf, PREFS, runWorker, browse };
